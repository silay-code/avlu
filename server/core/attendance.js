import { RULES, evaluate } from '../../shared/policy.js';
import { distance, isLatLng } from '../../shared/geo.js';
import {
  codeAt, codeValidUntil, verifyCode, qrToken, verifyQrToken, hmac, newSecret, sizeOf, checkinWindow, entryOpen, exitOpen, exitOpensAt,
  CODE_PERIOD, CLOSES_AFTER, SHORT_STAY, NET_WINDOW, NET_MAX, REVIEW_MS, RADIUS_DEFAULT,
} from '../../shared/checkin.js';
import { award, completeTask } from './ledger.js';
import { bad, notFound, forbidden, conflict } from './errors.js';

/*
 * Etkinlik yoklaması.
 *
 *  - Yoklama puan yazmaz; `attendances` tablosuna bir satır ekler (etkinlik ve kişi başına bir satır).
 *  - Puan, etkinlik sahibi sonuçları kesinleştirince deftere işlenir. 48 saatte kesinleştirilmezse yalnızca
 *    otomatik onaylılar işlenir, bekleyenler beklemede kalır (settle).
 *  - Koordinat hiçbir yere yazılmaz: uzaklık istek sırasında hesaplanır, yalnızca sonuç saklanır.
 *  - Cihaz ve ağ adresi etkinliğe özel bir özetle saklanır (iki etkinlik arasında eşleştirilemez) ve
 *    yoklama kapanınca silinir; geriye yalnızca işaretler kalır.
 *
 * Durum: 'pending' (organizatör onayı bekliyor) | 'approved' | 'rejected'. `auto`: kişi kararı olmadan onaylandı.
 */
export function createAttendance({ data, store, now, newId, sha256, requireFeature, mustUser, userById, publicPerson, subject, rate, notify, liveEvent, isOrganizer, eventView, locate }) {
  data.attendances ||= [];
  data.qrSecret ||= newSecret();

  const rowsOf = (eventId) => data.attendances.filter((r) => r.eventId === eventId);
  const rowOf = (eventId, userId) => data.attendances.find((r) => r.eventId === eventId && r.userId === userId) || null;
  const isFull = (r) => !!(r.entryAt && r.exitAt);
  const worth = (r) => (r.status === 'rejected' ? 0 : RULES.event_checkin.points + (isFull(r) ? RULES.event_full.points : 0));
  const times = (r) => [r.entryAt && { at: r.entryAt, net: r.entryNet, dev: r.entryDevice }, r.exitAt && { at: r.exitAt, net: r.exitNet, dev: r.exitDevice }].filter(Boolean);

  const ownEvent = (actor, id) => {
    const u = mustUser(actor);
    const e = liveEvent(id);
    if (!isOrganizer(u.id, e)) throw forbidden('Yoklamayı yalnızca bu etkinliğin sahibi yönetebilir.');
    return { u, e };
  };
  const mustBeOpen = (e, t) => {
    if (e.finalizedAt) throw conflict('Sonuçlar kesinleştirildi; yoklama kapandı.');
    if (checkinWindow(e, t)) return;
    throw conflict(t < e.startsAt ? 'Yoklama etkinlik başlamadan 30 dakika önce açılır.' : 'Bu etkinliğin yoklama süresi doldu.');
  };

  /* ---------- konum ---------- */
  /** Konum kontrolünün yapılacağı nokta: haritadan seçilen yer; yoksa yer adının haritadaki karşılığı. */
  const venueOf = (e) => (e.checkRadius ? locate(e.place, e.loc)?.at || null : null);

  /** Koordinat bu fonksiyondan dışarı çıkmaz. */
  function placeResult(e, location) {
    if (location == null) return 'verilmedi';
    if (!isLatLng(location.at)) throw bad('Konum bilgisi geçersiz.');
    const at = venueOf(e);
    if (!at) return 'verilmedi';
    const radius = e.checkRadius || RADIUS_DEFAULT;
    // Cihaz konumu alanın kendisinden daha belirsizse sonuç çıkarılamaz; öğrenci boş yere şüpheli görünmesin.
    if (Number.isFinite(location.accuracy) && location.accuracy > radius) return 'verilmedi';
    return distance(location.at, at) <= radius ? 'icinde' : 'disinda';
  }
  const worst = (...xs) => ['disinda', 'verilmedi', 'icinde'].find((v) => xs.includes(v)) || 'verilmedi';

  /* ---------- işaretler ve otomatik onay ---------- */
  /** Bir yoklama başkasınınkini de şüpheli yapabilir (aynı cihaz, aynı ağ); etkinliğin bütün satırları yeniden bakılır. */
  function reassess(e) {
    const rows = rowsOf(e.id).filter((r) => r.method === 'kod');
    const byDevice = new Map(), byNet = new Map();
    const push = (m, k, v) => { if (k) (m.get(k) || m.set(k, []).get(k)).push(v); };
    for (const r of rows) for (const x of times(r)) { push(byDevice, x.dev, r); push(byNet, x.net, { at: x.at, r }); }
    const shared = new Set(), crowded = new Set();
    for (const list of byDevice.values()) if (new Set(list.map((r) => r.userId)).size > 1) list.forEach((r) => shared.add(r));
    for (const list of byNet.values()) {
      list.sort((a, b) => a.at - b.at);
      for (let i = 0, j = 0; j < list.length; j++) {
        while (list[j].at - list[i].at > NET_WINDOW) i++;
        if (j - i + 1 >= NET_MAX) for (let k = i; k <= j; k++) crowded.add(list[k].r);
      }
    }
    for (const r of rows) {
      r.flags = [
        shared.has(r) && 'ayni_cihaz',
        crowded.has(r) && 'ayni_ag',
        isFull(r) && r.exitAt - r.entryAt < SHORT_STAY && 'kisa_sure',
        r.loc === 'disinda' && 'alan_disi',
      ].filter(Boolean);
      if (r.decidedBy || r.postedAt) continue; // etkinlik sahibinin kararı kendiliğinden değişmez
      r.auto = r.loc === 'icinde' && !r.flags.length;
      r.status = r.auto ? 'approved' : 'pending';
    }
  }

  function purgeTraces(e) {
    for (const r of rowsOf(e.id)) for (const k of ['entryDevice', 'exitDevice', 'entryNet', 'exitNet']) delete r[k];
  }

  /* ---------- öğrenci ---------- */
  /** Kişisel QR: 30 saniyede bir değişen, sunucunun imzaladığı belirteç. */
  function myQr(actor) {
    const u = mustUser(actor);
    const t = now();
    return { token: qrToken(data.qrSecret, u.id, t, sha256), changesAt: codeValidUntil(t), periodMs: CODE_PERIOD, now: t };
  }

  /** Büyük etkinlik: ekrandaki giriş ya da çıkış kodu. Hangisi olduğuna koddan sunucu karar verir. */
  function checkin(actor, id, body, ctx = {}) {
    const u = requireFeature(actor, 'events.checkin');
    rate(u.id, 'checkin', 12, 10 * 60000);
    body = body && typeof body === 'object' ? body : {};
    const e = liveEvent(id);
    if (isOrganizer(u.id, e)) throw forbidden('Kendi düzenlediğin etkinlikten puan alamazsın.');
    if (sizeOf(e) === 'kucuk') throw conflict('Bu etkinlikte yoklamayı etkinlik sahibi alır. Kişisel QR kodunu göster.');
    const t = now();
    mustBeOpen(e, t);
    const kind = entryOpen(e, t) && verifyCode(e.checkinSecret, 'giris', body.code, t, sha256) ? 'giris'
      : exitOpen(e, t) && verifyCode(e.checkinSecret, 'cikis', body.code, t, sha256) ? 'cikis' : null;
    if (!kind) throw bad('Kod doğru değil ya da süresi geçti. Ekrandaki güncel kodu gir; kod 30 saniyede bir değişir.');

    const trace = (label, v) => (v ? hmac(data.qrSecret, `${label}:${e.id}:${v}`, sha256).slice(0, 32) : undefined);
    const device = trace('cihaz', ctx.device), net = trace('ag', ctx.net);
    let r = rowOf(e.id, u.id);
    if (r?.status === 'rejected') throw conflict('Etkinlik sahibi yoklamanı reddetti; yeniden yoklama veremezsin.');
    if (kind === 'giris') {
      if (r) throw conflict('Bu etkinlik için giriş yoklaman zaten kayıtlı.');
      const loc = placeResult(e, body.location);
      r = { id: newId(), eventId: e.id, userId: u.id, method: 'kod', status: 'pending', auto: false, entryAt: t, entryLoc: loc, loc, entryDevice: device, entryNet: net, flags: [] };
      data.attendances.push(r);
      joinList(e, u.id, t);
    } else {
      if (!r) throw conflict('Çıkış yoklaması için önce giriş yoklaması gerekiyor. Etkinlik sahibinden giriş kodunu iste.');
      if (r.exitAt) throw conflict('Bu etkinlik için çıkış yoklaman zaten kayıtlı.');
      const loc = placeResult(e, body.location);
      Object.assign(r, { exitAt: t, exitLoc: loc, loc: worst(r.entryLoc, loc), exitDevice: device, exitNet: net });
      delete r.decidedBy; delete r.decidedAt; // yeni bilgi geldi; önceki onay yeniden değerlendirilir
    }
    reassess(e);
    store.save();
    return { event: eventView(e, u.id), kind };
  }

  const joinList = (e, userId, t) => {
    if (!data.rsvps.some((x) => x.eventId === e.id && x.userId === userId)) data.rsvps.push({ eventId: e.id, userId, at: t });
  };

  /** Öğrencinin kendi yoklaması. Şüpheli işaretleri gösterilmez; yalnızca durum ve (varsa) ret nedeni. */
  function mineView(eventId, userId) {
    const r = rowOf(eventId, userId);
    return r && {
      status: r.status, method: r.method, entryAt: r.entryAt, exitAt: r.exitAt || null, loc: r.method === 'kod' ? r.loc : null,
      reason: r.status === 'rejected' ? r.rejectReason || null : null, points: r.postedAt ? r.points : worth(r), posted: !!r.postedAt,
    };
  }
  function myAttendances(userId) {
    return data.attendances.filter((r) => r.userId === userId).map((r) => {
      const e = data.events.find((x) => x.id === r.eventId);
      return e && !e.removed ? { ...mineView(e.id, userId), event: { slug: e.slug, title: e.title, startsAt: e.startsAt, ink: e.art?.ink || 'pink' } } : null;
    }).filter(Boolean).sort((a, b) => b.entryAt - a.entryAt).slice(0, 20);
  }

  /* ---------- etkinlik sahibi: yoklama alma ---------- */
  function scan(actor, id, body) {
    const { u, e } = ownEvent(actor, id);
    rate(u.id, 'scan', 300, 10 * 60000);
    if (sizeOf(e) !== 'kucuk') throw conflict('Bu etkinlikte öğrenciler ekrandaki kodu kendileri okutur.');
    const t = now();
    mustBeOpen(e, t);
    const v = verifyQrToken(data.qrSecret, body?.token, t, sha256);
    if (v.error === 'suresi_doldu') throw bad('Bu QR kodunun süresi dolmuş. Öğrenciden uygulamadaki güncel kodu açmasını iste.');
    const s = v.userId && userById(v.userId);
    if (!s) throw bad('Bu geçerli bir Avlu yoklama kodu değil.');
    const person = publicPerson(s.id);
    if (isOrganizer(s.id, e)) throw forbidden('Etkinlik sahibi kendi etkinliğinden puan alamaz.');
    if (!evaluate('events.checkin', subject(s), t).ok) throw conflict(`${person.name} şu an yoklama veremiyor; hesabı askıda.`);
    if (rowOf(e.id, s.id)) throw conflict(`${person.name} için yoklama zaten kayıtlı.`);
    data.attendances.push({ id: newId(), eventId: e.id, userId: s.id, method: 'qr', status: 'approved', auto: true, entryAt: t, scannedBy: u.id, flags: [] });
    joinList(e, s.id, t);
    notify(s.id, 'event', `"${e.title}" yoklaman alındı. Puanın, etkinlik sahibi sonuçları kesinleştirince işlenir.`, `/etkinlikler/${e.slug}`);
    store.save();
    return { person: { name: person.name, dept: person.dept }, count: rowsOf(e.id).length };
  }

  /** Yansıtılacak kodlar. Çıkış kodu açılmadan yanıtta yer almaz. */
  function eventCode(actor, id) {
    const { e } = ownEvent(actor, id);
    if (sizeOf(e) === 'kucuk') throw conflict('Bu etkinlikte kod yansıtılmaz; öğrencilerin QR kodunu okut.');
    const t = now();
    mustBeOpen(e, t);
    const code = (kind) => codeAt(e.checkinSecret, kind, t, sha256);
    const rows = rowsOf(e.id);
    return {
      entry: { code: entryOpen(e, t) ? code('giris') : null, count: rows.length },
      exit: { code: exitOpen(e, t) ? code('cikis') : null, opensAt: exitOpensAt(e), count: rows.filter((r) => r.exitAt).length },
      changesAt: codeValidUntil(t), periodMs: CODE_PERIOD, now: t,
    };
  }

  /* ---------- etkinlik sahibi: sonuçlar ---------- */
  function roster(actor, id) {
    const { e } = ownEvent(actor, id);
    settle();
    const t = now();
    const rows = rowsOf(e.id);
    const count = (f) => rows.filter(f).length;
    return {
      event: { id: e.id, slug: e.slug, title: e.title, startsAt: e.startsAt, endsAt: e.endsAt, ink: e.art?.ink || 'pink' },
      size: sizeOf(e), hasVenue: !!venueOf(e), radius: e.checkRadius || null,
      ended: t > e.endsAt, checkinOpen: !e.finalizedAt && checkinWindow(e, t),
      finalizedAt: e.finalizedAt || null, autoPostedAt: e.autoPostedAt || null, deadline: e.endsAt + REVIEW_MS,
      points: { base: RULES.event_checkin.points, full: RULES.event_full.points },
      counts: {
        total: rows.length, auto: count((r) => r.auto && r.status === 'approved'), pending: count((r) => r.status === 'pending'),
        flagged: count((r) => r.flags?.length), full: count(isFull),
      },
      rows: rows.map((r) => {
        const p = publicPerson(r.userId);
        return {
          id: r.id, person: { name: p.name, dept: p.dept || '' }, method: r.method === 'qr' ? 'qr' : isFull(r) ? 'giris_cikis' : 'giris',
          entryAt: r.entryAt, exitAt: r.exitAt || null, loc: r.method === 'qr' ? null : r.loc, entryLoc: r.entryLoc || null, exitLoc: r.exitLoc || null,
          flags: r.flags || [], status: r.status, auto: !!r.auto, reason: r.rejectReason || null, points: r.postedAt ? r.points : worth(r), posted: !!r.postedAt,
        };
      }),
    };
  }

  const reviewable = (actor, id) => {
    const x = ownEvent(actor, id);
    if (x.e.finalizedAt) throw conflict('Sonuçlar kesinleştirildi; artık değiştirilemez.');
    if (now() <= x.e.endsAt) throw conflict('Sonuçlar etkinlik bitince değerlendirilir.');
    return x;
  };
  const approve = (r, by) => { Object.assign(r, { status: 'approved', auto: false, decidedBy: by, decidedAt: now() }); delete r.rejectReason; };

  function decide(actor, id, rowId, body) {
    const { u, e } = reviewable(actor, id);
    const r = rowsOf(e.id).find((x) => x.id === rowId);
    if (!r) throw notFound('Yoklama bulunamadı.');
    if (r.postedAt) throw conflict('Bu yoklamanın puanı deftere işlendi; artık değiştirilemez.');
    if (body?.action === 'approve') approve(r, u.id);
    else if (body?.action === 'reject') {
      const reason = typeof body.reason === 'string' ? body.reason.trim().replace(/\s+/g, ' ') : '';
      if (reason.length > 200) throw bad('Ret nedeni en fazla 200 karakter olabilir.');
      Object.assign(r, { status: 'rejected', auto: false, decidedBy: u.id, decidedAt: now() });
      if (reason) r.rejectReason = reason; else delete r.rejectReason;
    } else throw bad('Geçersiz karar.');
    store.save();
    return roster(u.id, e.id);
  }

  function approveRest(actor, id) {
    const { u, e } = reviewable(actor, id);
    for (const r of rowsOf(e.id)) if (r.status === 'pending') approve(r, u.id);
    store.save();
    return roster(u.id, e.id);
  }

  /** Onaylı bir satırın puanını deftere işler. Sonradan etkinliğin görevlisi olan kişi puan alamaz. */
  function post(e, r, approvedBy) {
    if (!userById(r.userId)) return;
    if (isOrganizer(r.userId, e)) { Object.assign(r, { status: 'rejected', auto: false, rejectReason: 'Etkinlik sahibi kendi etkinliğinden puan alamaz.' }); return; }
    const reason = r.method === 'qr' ? 'Etkinlik sahibi kişisel QR kodunu okuttu'
      : r.auto ? 'Konum etkinlik alanının içinde, otomatik onaylandı' : 'Etkinlik sahibi yoklamayı onayladı';
    const give = (rule, why) => award(data, { userId: r.userId, rule, ref: e.id, now: now(), newId, approvedBy, reason: why, eventId: e.id })?.entry.points || 0;
    r.points = give('event_checkin', reason);
    if (isFull(r)) r.points += give('event_full', `${reason}; giriş ve çıkış yoklaması var`);
    r.postedAt = now();
    completeTask(data, { userId: r.userId, taskId: 'first_event', now: now(), newId });
    notify(r.userId, 'event', `"${e.title}" katılımın onaylandı: +${r.points} puan.`, `/etkinlikler/${e.slug}`);
  }

  function finalize(actor, id) {
    const { u, e } = reviewable(actor, id);
    const rows = rowsOf(e.id);
    const pending = rows.filter((r) => r.status === 'pending').length;
    if (pending) throw conflict(`${pending} yoklama hâlâ onay bekliyor. Kesinleştirmeden önce onayla ya da reddet.`);
    for (const r of rows) {
      if (r.status === 'approved' && !r.postedAt) post(e, r, u.id);
      else if (r.status === 'rejected') notify(r.userId, 'event', `"${e.title}" yoklaman reddedildi${r.rejectReason ? `: ${r.rejectReason}` : '.'}`, `/etkinlikler/${e.slug}`);
    }
    e.finalizedAt = now(); e.finalizedBy = u.id;
    purgeTraces(e);
    store.save();
    return roster(u.id, e.id);
  }

  /**
   * Zamanı gelen işler; sunucu dakikada bir çağırır. Biten etkinlikte sahibine haber verir, yoklama kapanınca
   * cihaz ve ağ izlerini siler, 48 saat dolunca yalnızca otomatik onaylıların puanını işler.
   */
  function settle() {
    const t = now();
    let changed = false;
    for (const e of data.events) {
      if (e.removed || e.finalizedAt || e.autoPostedAt || t <= e.endsAt) continue;
      const rows = rowsOf(e.id);
      if (!rows.length) continue;
      if (!e.reviewNotifiedAt) {
        e.reviewNotifiedAt = t; changed = true;
        for (const x of data.users) if (isOrganizer(x.id, e)) notify(x.id, 'event', `"${e.title}" bitti. Yoklama sonuçlarını 48 saat içinde kesinleştir.`, `/yoklama/${e.slug}`);
      }
      if (t > e.endsAt + CLOSES_AFTER && rows.some((r) => r.entryDevice || r.entryNet || r.exitDevice || r.exitNet)) { purgeTraces(e); changed = true; }
      if (t > e.endsAt + REVIEW_MS) {
        for (const r of rows) if (r.status === 'approved' && r.auto && !r.postedAt) post(e, r, r.scannedBy || 'sistem');
        e.autoPostedAt = t; changed = true;
      }
    }
    if (changed) store.save();
    return changed;
  }

  /** Etkinlik görünümüne eklenen, kişisel olmayan yoklama bilgisi. */
  function infoFor(e) {
    const t = now();
    const open = !e.finalizedAt && checkinWindow(e, t);
    return {
      size: sizeOf(e), open, entryOpen: open && entryOpen(e, t), exitOpen: open && exitOpen(e, t), exitOpensAt: exitOpensAt(e),
      asksLocation: sizeOf(e) === 'buyuk' && !!venueOf(e), finalized: !!e.finalizedAt,
    };
  }

  return { myQr, checkin, scan, eventCode, roster, decide, approveRest, finalize, settle, infoFor, mineView, myAttendances };
}
