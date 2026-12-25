import { CATS, KINDS, TIP_TAGS, FIX_FIELDS, PRICE_LABEL, priceSummary, normName } from '../../shared/civar.js';
import { distance, isLatLng, walkMinutes, walkMeters } from '../../shared/geo.js';
import { indexTransit, plan, planByLines, hasTimes, departures, routeSummary, nearbyStops, dayType, DAY_LABEL, MODE_LABEL } from '../../shared/transit.js';
import { bad, notFound, forbidden, conflict, unavailable } from './errors.js';
import * as sample from '../civar-data.js';
import { inPolygon, mergeCampus, fold } from '../../shared/kampus.js';

/*
 * Civar: kampüs çevresi, mekânlar ve ulaşım.
 *
 * Değişmeyen veriler (altlık çizimi, tarife) depoda tutulmaz; sunucu açılırken verilir (örnek veri ya da
 * scripts/import-gtfs.js çıktısı). Öğrencilerin katkıları (notlar, fiyat bildirimleri, öneriler,
 * düzeltmeler) depodadır ve tüm kurallar burada, sunucuda uygulanır.
 *
 * Gizlilik: rota hesabı için gönderilen konum yalnızca o istekte kullanılır; hiçbir yere yazılmaz,
 * adres çubuğuna (URL) konmaz.
 */
const DAY = 86400000;
const MAP_SHAPES_MAX = 40; // haritaya bütün hat çizgileri en fazla bu kadar güzergâhta gönderilir
const EVENT_RADIUS = 25000; // etkinlik kampüs dışında da olabilir (gezi, buluşma) ama aynı şehirde (m)
const SERVICE_RADIUS = 4000; // öneriler kampüs referans noktasına en fazla bu kadar uzak olabilir (m)

export function sampleCivar() {
  const transit = sample.transit();
  return {
    config: {
      dataKind: 'sample',
      dataNote: 'Örnek veri: hayali bir kampüs ve çevresi. Mekânlar, hatlar ve sefer saatleri gerçek değildir.',
      basemap: { kind: 'sample', attribution: 'Harita: Avlu örnek çizimi' },
      reference: { name: 'Ana giriş', at: transit.stops.find((s) => s.id === 'akr').at },
      realtime: null,
      campus3d: true,
    },
    drawing: { ...sample.basemap(), streets: sample.STREETS, areas: sample.AREAS },
    transit,
    campus: mergeCampus(sample.campusGeo(), sample.CAMPUS_INFO),
  };
}

export function createCivar(ctx, civar = sampleCivar()) {
  const { data, store, now, newId, requireFeature, mustUser, publicPerson, rate, award } = ctx;
  const notify = ctx.notify || (() => {});
  for (const k of ['places', 'placeSuggestions', 'placeTips', 'placePrices', 'placeFixes']) data[k] ||= [];
  const ix = indexTransit(civar.transit);
  // Sefer saati yoksa (OpenStreetMap'ten gelen hatlar) rota saatsiz, "hangi hat gider" biçiminde hesaplanır.
  const timed = hasTimes(civar.transit);
  const source = { ...civar.transit.source, hasTimes: timed };
  const ref = civar.config.reference;
  const shapesInMap = civar.transit.patterns.length <= MAP_SHAPES_MAX;

  const str = (v, min, max, name) => {
    if (typeof v !== 'string') throw bad(`${name} eksik.`);
    const s = v.trim().replace(/\s+/g, ' ');
    if (s.length < min) throw bad(`${name} en az ${min} karakter olmalı.`);
    if (s.length > max) throw bad(`${name} en fazla ${max} karakter olabilir.`);
    return s;
  };
  const opt = (v, max, name) => (v == null || v === '' ? '' : str(v, 0, max, name));

  const placeById = (id) => data.places.find((p) => p.id === id && p.status === 'active') || null;
  const activeTips = (type, id) => data.placeTips.filter((t) => t.targetType === type && t.targetId === id && t.status === 'active');

  /* ---------- harita ve yapılandırma ---------- */
  function mapData() {
    return {
      config: civar.config,
      drawing: civar.drawing,
      transit: {
        source,
        stops: civar.transit.stops.map((s) => ({ id: s.id, name: s.name, at: s.at, code: s.code || null, routes: [...(ix.routesAtStop.get(s.id) || [])] })),
        routes: civar.transit.routes,
        // Hat çoksa (belediyenin bütün şehir hatları) çizgiler haritada soluk bir yumak olur ve yanıtı büyütür:
        // şekiller gönderilmez. Rota bacakları kendi yol çizgisini /plan yanıtında taşır.
        patterns: civar.transit.patterns.map((p) => ({ id: p.id, routeId: p.routeId, headsign: p.headsign, stops: p.stops, shape: shapesInMap ? p.shape : null })),
      },
      catalog: { CATS, KINDS, TIP_TAGS, FIX_FIELDS, PRICE_LABEL, DAY_LABEL, MODE_LABEL },
    };
  }

  /* ---------- mekânlar ---------- */
  function tipSummary(type, id) {
    const tips = activeTips(type, id);
    const yes = tips.filter((t) => t.recommend === true).length, no = tips.filter((t) => t.recommend === false).length;
    const tags = {};
    for (const t of tips) for (const g of t.tags || []) tags[g] = (tags[g] || 0) + 1;
    return {
      count: tips.length, yes, no,
      // "Öğrenci favorisi": en az 3 tavsiye ve tavsiye edenlerin oranı en az %75.
      favorite: yes >= 3 && yes / (yes + no) >= 0.75,
      tags: Object.entries(tags).filter(([, n]) => n >= 1).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ key: k, label: TIP_TAGS[k], n })),
    };
  }

  function placeLite(p) {
    const prices = data.placePrices.filter((r) => r.placeId === p.id);
    return {
      id: p.id, name: p.name, cat: p.cat, kind: p.kind, at: p.at, address: p.address, hours: p.hours || null, hoursText: p.hoursText || null,
      source: p.source, checkedAt: p.checkedAt || null, price: priceSummary(prices), tips: tipSummary('place', p.id),
    };
  }

  function listPlaces(actor, { cat, q } = {}) {
    // fold: büyük/küçük harf ve şapka farkı aramayı bozmasın ("BIM" = "bim", "corba" = "Çorba").
    const needle = q ? fold(String(q)).slice(0, 60) : '';
    return data.places.filter((p) => p.status === 'active')
      .filter((p) => !cat || p.cat === cat)
      .filter((p) => !needle || fold(`${p.name} ${KINDS[p.kind]?.label || ''} ${p.address || ''}`).includes(needle))
      .map(placeLite);
  }

  function tipView(t, uid) {
    return {
      id: t.id, text: t.text, recommend: t.recommend, tags: (t.tags || []).map((k) => ({ key: k, label: TIP_TAGS[k] })), createdAt: t.createdAt,
      author: publicPerson(t.authorId), isMine: t.authorId === uid, useful: t.usefulBy.length, markedUseful: !!uid && t.usefulBy.includes(uid),
    };
  }

  function getPlace(actor, id) {
    const p = placeById(id);
    if (!p) throw notFound('Mekân bulunamadı ya da artık haritada değil.');
    const mine = actor ? data.placePrices.find((r) => r.placeId === id && r.userId === actor) : null;
    const nearest = nearbyStops(ix, p.at, { maxMin: 12, limit: 3 }).map((n) => ({ id: n.stop.id, name: n.stop.name, min: n.min, routes: [...(ix.routesAtStop.get(n.stop.id) || [])] }));
    return {
      ...placeLite(p), desc: p.desc, features: p.features || [], updates: p.updates || [], publishedAt: p.publishedAt || null,
      suggestedBy: p.suggestedBy ? publicPerson(p.suggestedBy) : null, isMine: !!actor && p.source === 'ogrenci' && p.suggestedBy === actor,
      tipList: activeTips('place', id).sort((a, b) => b.usefulBy.length - a.usefulBy.length || b.createdAt - a.createdAt).map((t) => tipView(t, actor)),
      myPrice: mine?.level || null,
      myTip: actor ? !!activeTips('place', id).find((t) => t.authorId === actor) : false,
      myOpenFix: actor ? data.placeFixes.some((f) => f.placeId === id && f.reporterId === actor && f.status === 'open') : false,
      nearestStops: nearest,
    };
  }

  function reportPrice(actor, placeId, level) {
    const u = requireFeature(actor, 'civar.price');
    const p = placeById(placeId);
    if (!p) throw notFound('Mekân bulunamadı.');
    if (p.cat === 'kampus' && p.kind !== 'yemekhane') throw bad('Bu yer için fiyat bildirilmez.');
    if (![1, 2, 3].includes(level)) throw bad('Fiyat seviyesi 1, 2 ya da 3 olmalı.');
    rate(u.id, 'price', 20, DAY);
    const r = data.placePrices.find((x) => x.placeId === placeId && x.userId === u.id);
    if (r) { r.level = level; r.at = now(); } else data.placePrices.push({ placeId, userId: u.id, level, at: now() });
    store.save();
    return getPlace(u.id, placeId);
  }

  /* ---------- öğrenci notları ---------- */
  function targetOf(type, id) {
    if (type === 'place') { const p = placeById(id); return p && { name: p.name }; }
    if (type === 'stop') { const s = ix.stopById.get(id); return s && { name: s.name }; }
    return null;
  }

  function addTip(actor, body) {
    const u = requireFeature(actor, 'civar.tip');
    body = body && typeof body === 'object' ? body : {};
    const type = body.targetType;
    if (type !== 'place' && type !== 'stop') throw bad('Not yalnızca bir mekân ya da durak için yazılır.');
    if (!targetOf(type, body.targetId)) throw notFound('Not yazılacak yer bulunamadı.');
    if (activeTips(type, body.targetId).some((t) => t.authorId === u.id)) throw conflict('Bu yer için zaten bir notun var. Yenisini yazmak için önce eskisini silebilirsin.');
    const text = str(body.text, 8, 400, 'Not');
    // Telefon numarası ve bağlantı içeren notlar reklam olma ihtimali yüksek olduğu için kabul edilmez.
    if (/https?:\/\/|www\.|\b0?5\d{2}[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}\b/i.test(text)) throw bad('Notlarda bağlantı ya da telefon numarası paylaşılamaz.');
    const tags = Array.isArray(body.tags) ? [...new Set(body.tags)].filter((k) => k in TIP_TAGS).slice(0, 4) : [];
    const recommend = type === 'place' ? (body.recommend === true ? true : body.recommend === false ? false : null) : null;
    rate(u.id, 'tip', 5, DAY);
    const t = { id: newId(), targetType: type, targetId: body.targetId, authorId: u.id, text, tags: type === 'place' ? tags : [], recommend, usefulBy: [], status: 'active', createdAt: now() };
    data.placeTips.push(t);
    store.save();
    return tipView(t, u.id);
  }

  function markTipUseful(actor, tipId) {
    const u = requireFeature(actor, 'civar.tip');
    const t = data.placeTips.find((x) => x.id === tipId && x.status === 'active');
    if (!t) throw notFound('Not bulunamadı.');
    if (t.authorId === u.id) throw bad('Kendi notunu işaretleyemezsin.');
    if (t.usefulBy.includes(u.id)) throw conflict('Bu notu zaten işaretledin.');
    t.usefulBy.push(u.id);
    if (t.usefulBy.length >= 3) {
      const r = award({ userId: t.authorId, rule: 'tip_useful', ref: t.id });
      if (r?.entry.points) notify(t.authorId, 'civar', `${targetOf(t.targetType, t.targetId)?.name || 'Civar'} hakkındaki notun üç öğrencinin işine yaradı. +${r.entry.points} puan.`, t.targetType === 'place' ? `/civar/yer/${t.targetId}` : `/civar/durak/${t.targetId}`);
    }
    store.save();
    return tipView(t, u.id);
  }

  function deleteTip(actor, tipId) {
    const u = mustUser(actor);
    const t = data.placeTips.find((x) => x.id === tipId && x.status === 'active');
    if (!t) throw notFound('Not bulunamadı.');
    if (t.authorId !== u.id) throw forbidden('Yalnızca kendi notunu silebilirsin.');
    t.status = 'deleted';
    store.save();
    return { ok: true };
  }

  /* ---------- bilgi düzeltmesi ---------- */
  function reportFix(actor, placeId, body) {
    const u = requireFeature(actor, 'civar.fix');
    body = body && typeof body === 'object' ? body : {};
    const p = placeById(placeId);
    if (!p) throw notFound('Mekân bulunamadı.');
    if (!(body.field in FIX_FIELDS)) throw bad('Neyin yanlış olduğunu seç.');
    if (data.placeFixes.some((f) => f.placeId === placeId && f.reporterId === u.id && f.status === 'open')) throw conflict('Bu mekân için bildirimin zaten moderatörlerde.');
    rate(u.id, 'fix', 5, DAY);
    data.placeFixes.push({ id: newId(), placeId, reporterId: u.id, field: body.field, note: str(body.note, 5, 300, 'Açıklama'), status: 'open', createdAt: now() });
    store.save();
    return { ok: true };
  }

  /* ---------- yer ekleme: onay beklemeden yayımlanır; yanlışsa ekleyen kaldırır ya da şikâyetle kaldırılır ---------- */
  function suggest(actor, body) {
    const u = requireFeature(actor, 'civar.suggest');
    body = body && typeof body === 'object' ? body : {};
    const name = str(body.name, 3, 60, 'Mekân adı');
    if (!(body.cat in CATS)) throw bad('Kategori seç.');
    const kind = KINDS[body.kind]?.cat === body.cat ? body.kind : 'diger';
    if (!isLatLng(body.at)) throw bad('Mekânın yerini haritada işaretle.');
    if (distance(body.at, ref.at) > SERVICE_RADIUS) throw bad('İşaretlediğin yer kampüs çevresinin dışında kalıyor.');
    const desc = str(body.desc, 10, 300, 'Açıklama');
    if (/https?:\/\/|www\./i.test(desc)) throw bad('Öneride bağlantı paylaşılamaz.');
    const n = normName(name);
    const near = (at) => distance(at, body.at) < 80;
    const same = (other) => { const o = normName(other); return o === n || o.includes(n) || n.includes(o); };
    if (data.places.some((p) => p.status === 'active' && near(p.at) && same(p.name))) throw conflict('Bu mekân haritada zaten var gibi görünüyor.');
    rate(u.id, 'suggest', 3, DAY);
    const s = {
      id: newId(), status: 'pending', suggestedBy: u.id, createdAt: now(), name, cat: body.cat, kind, at: [Number(body.at[0].toFixed(6)), Number(body.at[1].toFixed(6))],
      address: opt(body.address, 100, 'Adres tarifi'), desc, hoursText: opt(body.hoursText, 80, 'Çalışma saatleri'),
    };
    data.placeSuggestions.push(s);
    // Puan verilmez: puan yalnızca başka birinin doğruladığı katkıdan gelir.
    publishSuggestion(s, null);
    s.decidedAt = now();
    store.save();
    return suggestionView(s);
  }

  function publishSuggestion(s, by) {
    const p = {
      id: newId(), name: s.name, cat: s.cat, kind: s.kind, at: s.at, address: s.address || 'Adres tarifi yok', desc: s.desc,
      hours: null, hoursText: s.hoursText || null, features: [], status: 'active', source: 'ogrenci', suggestedBy: s.suggestedBy,
      checkedAt: null, createdAt: s.createdAt, publishedAt: now(), publishedBy: by, updates: [],
    };
    data.places.push(p);
    s.status = 'published'; s.placeId = p.id;
    return p;
  }

  /** Öğrenci kendi eklediği yeri haritadan kaldırır. */
  function deletePlace(actor, id) {
    const u = mustUser(actor);
    const p = placeById(id);
    if (!p) throw notFound('Mekân bulunamadı.');
    if (p.source !== 'ogrenci' || p.suggestedBy !== u.id) throw forbidden('Yalnızca kendi eklediğin yeri kaldırabilirsin.');
    removeTarget('place', id);
    store.save();
    return { ok: true };
  }

  // Yayımlanan yer sonradan haritadan kalktıysa ekleyenin listesinde "Kaldırıldı" görünür.
  const suggestionView = (s) => ({ id: s.id, status: s.status === 'published' && !placeById(s.placeId) ? 'removed' : s.status, name: s.name, cat: s.cat, kind: s.kind, at: s.at, address: s.address, desc: s.desc, hoursText: s.hoursText, createdAt: s.createdAt, decidedAt: s.decidedAt || null, decisionNote: s.decisionNote || null, placeId: s.placeId || null });

  function mySuggestions(actor) {
    const u = mustUser(actor);
    return data.placeSuggestions.filter((s) => s.suggestedBy === u.id).sort((a, b) => b.createdAt - a.createdAt).map(suggestionView);
  }

  /* ---------- ulaşım ---------- */
  function endpoint(e, label) {
    if (!e || typeof e !== 'object') throw bad(`${label} seçilmedi.`);
    if (e.placeId) { const p = placeById(e.placeId); if (!p) throw notFound(`${label}: mekân bulunamadı.`); return { at: p.at, name: p.name }; }
    if (e.stopId) { const s = ix.stopById.get(e.stopId); if (!s) throw notFound(`${label}: durak bulunamadı.`); return { at: s.at, name: s.name }; }
    if (e.ref) return { at: ref.at, name: ref.name };
    if (isLatLng(e.at)) return { at: e.at, name: typeof e.name === 'string' ? e.name.slice(0, 40) : 'Seçtiğin nokta' };
    throw bad(`${label} geçersiz.`);
  }

  // Belediye servisi bağlıysa (anahtarla): gerçek sefer saatleri ve canlı kalkışlar oradan gelir.
  const provider = civar.provider || null;
  const liveSource = provider && {
    kind: provider.id, name: 'Belediye ulaşım servisi', hasTimes: true, live: true,
    note: `${provider.attribution} Rota ve sefer saatleri belediyenin servisinden; durak kalkışları otobüslerin canlı konumundan.`,
  };

  function planTrip(actor, body) {
    body = body && typeof body === 'object' ? body : {};
    const from = endpoint(body.from, 'Başlangıç');
    const to = endpoint(body.to, 'Varış');
    const t = now();
    const at = Number.isFinite(body.at) && Math.abs(body.at - t) < 8 * DAY ? body.at : t;
    if (distance(from.at, to.at) < 40) throw bad('Başlangıç ve varış aynı yer.');
    if (!provider) return localPlan(from, to, at);
    return provider.plan({ from, to, at }).then((r) => ({
      dayType: dayType(at), at, from, to, outside: false, nextMorning: null, source: liveSource,
      options: r.options, walk: r.walk || { minutes: walkMinutes(from.at, to.at), meters: Math.round(walkMeters(from.at, to.at)) },
    })).catch((e) => ({ ...localPlan(from, to, at), notice: `${e.message} Aşağıdaki sonuç yüklenen hat bilgisinden (${source.name}).` }));
  }

  function localPlan(from, to, at) {
    if (!timed) {
      // Gerçek şehirde istemci yürüme bacaklarını yaya yolu rotasıyla (OSRM) yeniden hesaplar ve son elemeyi
      // yapar: biraz geniş bir aday listesi gönderilir.
      const real = civar.config.dataKind === 'real';
      const r = planByLines(ix, { from, to, max: real ? 5 : 3, slack: real ? 1.6 : 1 });
      const outside = !nearbyStops(ix, from.at, { maxMin: 60, limit: 1 }).length || !nearbyStops(ix, to.at, { maxMin: 60, limit: 1 }).length;
      return { ...r, dayType: dayType(at), at, from, to, outside, nextMorning: null, source };
    }
    const r = plan(ix, { from, to, at, max: 3 });
    // Bu saatten sonra sefer yoksa ertesi sabahın ilk seçeneği gösterilir.
    let nextMorning = null;
    if (!r.options.length && r.walk.minutes > 15) {
      const d = new Date(at); d.setDate(d.getDate() + 1); d.setHours(5, 0, 0, 0);
      nextMorning = plan(ix, { from, to, at: d.getTime(), max: 1 }).options[0] || null;
    }
    const outside = !nearbyStops(ix, from.at, { maxMin: 60, limit: 1 }).length || !nearbyStops(ix, to.at, { maxMin: 60, limit: 1 }).length;
    return { ...r, at, from, to, outside, nextMorning, source };
  }

  function stopInfo(actor, id) {
    const base = localStop(actor, id);
    const s = ix.stopById.get(id);
    if (!provider || !s.code) return base;
    return provider.live(s.code)
      .then((deps) => (deps ? { ...base, departures: deps, source: liveSource, live: true } : base))
      .catch((e) => ({ ...base, notice: e.message }));
  }

  function localStop(actor, id) {
    const s = ix.stopById.get(id);
    if (!s) throw notFound('Durak bulunamadı.');
    const t = now();
    return {
      id: s.id, name: s.name, at: s.at, note: s.note || null, code: s.code || null, minibus: !!s.minibus,
      routes: [...(ix.routesAtStop.get(s.id) || [])].map((rid) => ix.routeById.get(rid)),
      // Duraktan geçen her güzergâh ve yönü (pano, saat yokken de hat ve yön gösterir). Son durakta biten yön alınmaz.
      lines: civar.transit.patterns.filter((p) => { const i = p.stops.indexOf(s.id); return i >= 0 && i < p.stops.length - 1; })
        .map((p) => ({ ...ix.routeById.get(p.routeId), headsign: p.headsign, left: p.stops.length - 1 - p.stops.indexOf(s.id) })),
      departures: departures(ix, s.id, t, { limit: 3 }),
      dayType: dayType(t), now: t,
      tipList: activeTips('stop', id).sort((a, b) => b.usefulBy.length - a.usefulBy.length || b.createdAt - a.createdAt).map((x) => tipView(x, actor)),
      myTip: actor ? activeTips('stop', id).some((x) => x.authorId === actor) : false,
      source,
    };
  }

  function nearby(actor, query) {
    const at = [Number(query.lat), Number(query.lng)];
    const point = isLatLng(at) ? at : ref.at;
    const t = now();
    const out = {
      at: point, now: t,
      stops: nearbyStops(ix, point, { maxMin: 15, limit: 4 }).map((n) => ({ id: n.stop.id, name: n.stop.name, at: n.stop.at, min: n.min, meters: n.meters, departures: departures(ix, n.stop.id, t, { limit: 2, horizon: 90 }),
        routes: [...(ix.routesAtStop.get(n.stop.id) || [])].map((rid) => ix.routeById.get(rid)) })),
      hasTimes: timed,
    };
    if (!provider) return out;
    // Canlı kalkışlar yalnızca en yakın iki durak için (belediye servisinin hız sınırına saygı).
    const withCode = out.stops.filter((x) => ix.stopById.get(x.id)?.code).slice(0, 2);
    return Promise.all(withCode.map((x) => provider.live(ix.stopById.get(x.id).code).then((d) => { if (d) { x.departures = d; x.live = true; } }).catch(() => {})))
      .then(() => ({ ...out, hasTimes: out.hasTimes || withCode.some((x) => x.live) }));
  }

  function routesInfo() {
    const dt = dayType(now());
    return { dayType: dt, routes: civar.transit.routes.map((r) => ({ ...r, patterns: routeSummary(ix, r.id, dt) })), source };
  }

  /* ---------- belediyenin CBS servisi: şehirdeki bütün duraklar, hat güzergâhları, kart dolum noktaları ---------- */
  // Sefer saati, canlı otobüs ve varış süresi bu serviste yoktur; yanıtlarda da hiçbir zaman uydurulmaz.
  const cbs = civar.cbs || null;
  // Bu modül tarayıcı önizlemesine de girer; sağlayıcı (node:fs kullanır) burada içe aktarılmaz, nesnesinden okunur.
  const CBS_INFERRED = cbs && `Belediyenin servisi hangi hattın hangi duraktan geçtiğini vermiyor. Bu eşleşme, hattın güzergâh çizgisinin durağa ${cbs.nearMeters} metreden yakın geçmesinden hesaplandı; otobüsün bu durakta durduğu ve yön kesin değildir.`;
  const cbsSource = (r) => ({
    kind: 'cbs', name: 'Denizli Büyükşehir Belediyesi CBS servisi', url: 'https://adres.denizli.bel.tr/arcgis/rest/services/Otobus',
    attribution: cbs.attribution, fetchedAt: r.data.fetchedAt, stale: !!r.stale,
  });

  async function cbsGet() {
    if (!cbs) throw notFound('Bu kampüs için belediyenin durak ve hat servisi bağlı değil.');
    try { return await cbs.get(); }
    catch { throw unavailable('Belediyenin durak ve hat servisine şu an ulaşılamıyor. Biraz sonra tekrar dene.'); }
  }
  const cbsLinesAt = (d, stopId) => [...(d.stopLines.get(stopId)?.entries() || [])]
    .map(([no, dirs]) => ({ no, name: d.lineByNo.get(no)?.name || '', dirs: [...dirs].sort() }))
    .sort((a, b) => (parseInt(a.no, 10) || 0) - (parseInt(b.no, 10) || 0));

  /** Bütün hatlar (güzergâhsız), duraklar ve dolum noktaları. Duraklar yer kazanmak için dizi: [kimlik, no, ad, enlem, boylam]. */
  async function cbsOverview() {
    if (!cbs) return { available: false };
    const r = await cbsGet();
    const d = r.data;
    return {
      available: true, source: cbsSource(r), inferredNote: CBS_INFERRED,
      lines: d.lines.map((l) => ({ no: l.no, name: l.name, dirs: l.dirs.map((x) => x.dir) })),
      stops: d.stops.map((s) => [s.id, s.code, s.name, s.at[0], s.at[1]]),
      topups: d.topups,
    };
  }

  async function cbsLine(no) {
    const r = await cbsGet();
    const l = r.data.lineByNo.get(String(no));
    if (!l) throw notFound('Belediyenin kayıtlarında bu numarada bir hat yok.');
    return {
      no: l.no, name: l.name, source: cbsSource(r), inferredNote: CBS_INFERRED,
      dirs: l.dirs.map((x) => ({ dir: x.dir, paths: x.paths, stops: x.stops })),
    };
  }

  async function cbsStop(actor, id) {
    const r = await cbsGet();
    const s = r.data.stopById.get(String(id));
    if (!s) throw notFound('Belediyenin kayıtlarında böyle bir durak yok.');
    // Aynı numaralı OpenStreetMap durağı varsa onun kartına (öğrenci notları) bağlantı verilir.
    const osm = s.code ? civar.transit.stops.find((x) => x.code === s.code) : null;
    const out = { ...s, lines: cbsLinesAt(r.data, s.id), osmStopId: osm?.id || null, source: cbsSource(r), inferredNote: CBS_INFERRED, live: false, departures: [] };
    // Canlı kalkış yalnızca belediyenin verdiği anahtarla bağlanan ulaşım servisinden gelir (durak numarasıyla).
    if (!provider || !s.code) return out;
    try {
      const deps = await provider.live(s.code);
      if (deps) Object.assign(out, { departures: deps, live: true, liveSource });
    } catch (e) { out.notice = e.message; }
    return out;
  }

  /* ---------- moderasyon ---------- */
  function modCivar(actor) {
    requireFeature(actor, 'mod.review');
    return {
      suggestions: data.placeSuggestions.filter((s) => s.status === 'pending').sort((a, b) => a.createdAt - b.createdAt)
        .map((s) => ({ ...suggestionView(s), by: publicPerson(s.suggestedBy), isMine: s.suggestedBy === actor, catLabel: CATS[s.cat].label, kindLabel: KINDS[s.kind]?.label })),
      fixes: data.placeFixes.filter((f) => f.status === 'open').sort((a, b) => a.createdAt - b.createdAt).map((f) => {
        const p = data.places.find((x) => x.id === f.placeId);
        return { id: f.id, placeId: f.placeId, placeName: p?.name || 'Silinmiş mekân', field: f.field, fieldLabel: FIX_FIELDS[f.field], note: f.note, createdAt: f.createdAt, by: publicPerson(f.reporterId), isMine: f.reporterId === actor };
      }),
    };
  }

  function decideSuggestion(actor, id, body) {
    const u = requireFeature(actor, 'mod.review');
    body = body && typeof body === 'object' ? body : {};
    const s = data.placeSuggestions.find((x) => x.id === id);
    if (!s || s.status !== 'pending') throw conflict('Bu öneri için karar verilmiş.');
    if (s.suggestedBy === u.id) throw forbidden('Kendi önerin hakkında karar veremezsin.');
    let earned = null;
    if (body.action === 'publish') {
      const p = publishSuggestion(s, u.id);
      earned = award({ userId: s.suggestedBy, rule: 'place_published', ref: p.id });
      notify(s.suggestedBy, 'civar', `Önerdiğin "${s.name}" haritada yayımlandı.${earned?.entry.points ? ` +${earned.entry.points} puan.` : ''}`, `/civar/yer/${p.id}`);
    } else if (body.action === 'reject') {
      const note = str(body.note, 5, 200, 'Ret nedeni'); // önce doğrula, sonra değiştir
      s.status = 'rejected';
      s.decisionNote = note;
      notify(s.suggestedBy, 'civar', `Önerdiğin "${s.name}" yayımlanmadı. Neden: ${note}`, '/civar');
    } else throw bad('Geçersiz karar.');
    s.decidedAt = now(); s.decidedBy = u.id;
    store.save();
    return { ok: true, placeId: s.placeId || null, awarded: earned?.entry ? earned.entry.points : 0 };
  }

  function decideFix(actor, id, body) {
    const u = requireFeature(actor, 'mod.review');
    body = body && typeof body === 'object' ? body : {};
    const f = data.placeFixes.find((x) => x.id === id);
    if (!f || f.status !== 'open') throw conflict('Bu bildirim için karar verilmiş.');
    if (f.reporterId === u.id) throw forbidden('Kendi bildirimin hakkında karar veremezsin.');
    const p = data.places.find((x) => x.id === f.placeId);
    let earned = null;
    if (body.action === 'accept') {
      const text = f.field === 'closed' ? null : str(body.note, 5, 200, 'Güncel bilgi');
      if (p) {
        if (f.field === 'closed') { p.status = 'closed'; p.closedAt = now(); }
        else p.updates = [...(p.updates || []), { at: now(), field: f.field, text }];
        p.checkedAt = now();
      }
      f.status = 'accepted';
      earned = award({ userId: f.reporterId, rule: 'place_fix', ref: f.id });
      notify(f.reporterId, 'civar', `${p?.name || 'Mekân'} için bildirdiğin düzeltme kabul edildi.${earned?.entry.points ? ` +${earned.entry.points} puan.` : ''}`, p && p.status === 'active' ? `/civar/yer/${p.id}` : '/civar');
    } else if (body.action === 'dismiss') {
      f.status = 'dismissed';
    } else throw bad('Geçersiz karar.');
    f.decidedAt = now(); f.decidedBy = u.id;
    store.save();
    return { ok: true, awarded: earned?.entry ? earned.entry.points : 0 };
  }

  /* ---------- şikâyet sistemi için hedefler ---------- */
  function reportTarget(type, id) {
    if (type === 'tip') {
      const t = data.placeTips.find((x) => x.id === id);
      const where = t && targetOf(t.targetType, t.targetId);
      return t && { ownerId: t.authorId, removed: t.status !== 'active', kind: 'Civar notu', title: where ? `${where.name} hakkında not` : 'Civar notu', text: t.text, link: t.targetType === 'place' ? `/civar/yer/${t.targetId}` : `/civar/durak/${t.targetId}` };
    }
    if (type === 'place') {
      const p = data.places.find((x) => x.id === id);
      return p && { ownerId: p.suggestedBy || null, removed: p.status !== 'active', kind: 'Civar mekânı', title: p.name, text: p.desc, link: `/civar/yer/${p.id}` };
    }
    return null;
  }
  function removeTarget(type, id) {
    if (type === 'tip') data.placeTips.find((x) => x.id === id).status = 'removed';
    if (type === 'place') { const p = data.places.find((x) => x.id === id); p.status = 'removed'; p.removedAt = now(); }
  }
  function earnedVia(type, id) {
    if (type === 'tip') return data.ledger.filter((e) => e.rule === 'tip_useful' && e.ref === id);
    if (type === 'place') return data.ledger.filter((e) => e.rule === 'place_published' && e.ref === id);
    return [];
  }

  function refTitle(e) {
    if (e.rule === 'place_published') return data.places.find((p) => p.id === e.ref)?.name;
    if (e.rule === 'tip_useful') { const t = data.placeTips.find((x) => x.id === e.ref); return t && targetOf(t.targetType, t.targetId)?.name; }
    if (e.rule === 'place_fix') { const f = data.placeFixes.find((x) => x.id === e.ref); return f && data.places.find((p) => p.id === f.placeId)?.name; }
    return undefined;
  }

  /** Ana sayfa için kısa özet. */
  function civarPulse() {
    const t = now();
    // Ana sayfadaki tabela: örnek veride Ana Kapı, gerçek kampüste hat geçen en yakın durak (yoksa en yakın durak).
    const near = nearbyStops(ix, ref.at, { maxMin: 20, limit: 30 });
    const gate = civar.transit.stops.find((s) => s.id === 'ak') || near.find((n) => ix.routesAtStop.get(n.stop.id)?.size)?.stop || near[0]?.stop;
    const cheap = data.places.filter((p) => p.status === 'active' && priceSummary(data.placePrices.filter((r) => r.placeId === p.id)).level === 1).length;
    return {
      dataKind: civar.config.dataKind,
      hasTimes: timed,
      gate: gate ? { id: gate.id, name: gate.name, departures: departures(ix, gate.id, t, { limit: 2, horizon: 90 }).filter((d) => d.next.length).slice(0, 3),
        routes: [...(ix.routesAtStop.get(gate.id) || [])].map((rid) => ix.routeById.get(rid)) } : null,
      cheapCount: cheap,
      placeCount: data.places.filter((p) => p.status === 'active').length,
    };
  }

  /* ---------- etkinlik yeri -> haritadaki konum ---------- */
  /*
   * Etkinliğin "Nerede" yazısı ("Mühendislik Fakültesi, Z-12") kampüsün binalarıyla, sonra mekân listesiyle
   * eşleştirilir. Önce virgülden önceki kısım, olmazsa sondan sözcük atılarak denenir ("Kütüphane Seminer
   * Salonu" -> "Kütüphane"). Bulunamazsa null: arayüz haritada göster düğmesini hiç göstermez, yanlış bir yere
   * götürmektense hiç götürmemek daha iyi. Eşleşen yerin adı her zaman yanıtta döner, öğrenci neyin
   * işaretlendiğini görür.
   */
  const locCache = new Map();
  const GENERIC = new Set(['ana', 'kampus', 'fakulte', 'fakultesi', 'merkez', 'merkezi', 'salon', 'salonu', 'bina', 'binasi', 'ogrenci', 'spor', 'fen', 'cim', 'acik', 'kuzey', 'guney', 'dogu', 'bati', 'buyuk', 'kucuk', 'yeni', 'eski']);
  const words = (t) => fold(t).replace(/[-–/.]/g, ' ').split(' ').filter(Boolean);
  function findByName(q) {
    const ws = words(q);
    if (!ws.length) return null;
    // Kısa sözcükler tam eşleşmeli ("ana" "Anaokulu"na gitmesin); uzunlarda ek farkı tolere edilir ("kütüphane" = "kütüphanesi").
    const hit = (name) => { const f = ` ${words(name).join(' ')} `; return ws.every((w) => f.includes(w.length >= 5 ? ` ${w}` : ` ${w} `)); };
    const exact = (name) => words(name).join(' ') === ws.join(' ');
    const bs = allBuildings().filter((b) => b.name && (hit(`${b.name} ${b.short || ''}`)));
    const b = bs.find((x) => exact(x.name)) || bs.sort((x, y) => x.name.length - y.name.length)[0];
    if (b) return { at: b.at, name: b.name, buildingId: b.id };
    const ps = data.places.filter((x) => x.status === 'active' && hit(x.name));
    const pl = ps.find((x) => exact(x.name)) || ps.sort((x, y) => x.name.length - y.name.length)[0];
    if (pl) return { at: pl.at, name: pl.name, placeId: pl.id };
    return null;
  }
  function locate(text, explicit = null) {
    if (explicit && isLatLng(explicit.at)) return { at: explicit.at, name: explicit.name || text, exact: true };
    if (typeof text !== 'string' || !text.trim()) return null;
    const key = `${text}|${data.places.length}`; // yeni mekân eklenince eşleşme yeniden denenir
    if (locCache.has(key)) return locCache.get(key);
    const main = text.replace(/^\s*buluşma\s*:\s*/i, '').split(',')[0].replace(/\s+(önü|yanı|arkası|girişi)$/i, '').trim();
    let out = null;
    // "Ana kapı": referans noktası gerçekten bir giriş ise (örnek kampüste öyle; Denizli'de kampüsün ortası)
    if (/^ana (kapı|giriş)/i.test(main) && /giriş|kapı/i.test(ref.name)) out = { at: ref.at, name: ref.name };
    const all = main.split(/\s+/);
    for (let n = all.length; !out && n > 0; n--) {
      // Tek sözcüğe inildiyse genel sözcüklerle ("Kampüs", "Spor") yanlış binaya gidilmesin.
      if (n === 1 && all.length > 1 && GENERIC.has(fold(all[0]))) break;
      out = findByName(all.slice(0, n).join(' '));
    }
    // Kampüs referansından çok uzak bir eşleşme (başka şehirdeki aynı adlı yer) kabul edilmez.
    if (out && distance(out.at, ref.at) > SERVICE_RADIUS) out = null;
    if (locCache.size > 500) locCache.clear();
    locCache.set(key, out);
    return out;
  }

  /** Etkinlik için haritadan seçilen nokta: geçerli ve şehrin çevresinde mi? */
  function checkSpot(at) {
    if (!isLatLng(at)) throw bad('Etkinlik yerini haritada işaretle.');
    if (distance(at, ref.at) > EVENT_RADIUS) throw bad('İşaretlediğin yer kampüsten çok uzakta.');
    return at.map((v) => Number(v.toFixed(6)));
  }

  /* ---------- kampüs binaları (3B görünüm ve bina rehberi) ---------- */
  // Bütün yerleşkelerin binaları (etkinlik yeri eşleştirmesi için); tek kampüste yalnızca civar.campus.
  const allBuildings = () => (civar.yerleskeler ? civar.yerleskeler.flatMap((y) => y.campus.buildings) : civar.campus?.buildings || []);
  /** Bir yerleşkenin binaları; kimlik verilmezse ya da bilinmiyorsa ana kampüs. */
  function campusData(yid) {
    const y = civar.yerleskeler?.find((x) => x.id === yid);
    const c = y ? y.campus : civar.campus;
    if (!c) throw notFound('Bu kampüs için bina bilgisi yüklenmedi.');
    const places = data.places.filter((p) => p.status === 'active');
    return {
      source: c.source, note: c.note, checkedAt: c.checkedAt, unitsVerified: c.unitsVerified,
      buildings: c.buildings.map((b) => ({
        ...b,
        // Binanın içinde kayıtlı mekânlar (kafe, ATM, kütüphane): kartta "Bu binada" diye gösterilir.
        places: places.filter((p) => inPolygon(p.at, b.poly)).map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
      })),
      points: c.points || [],
      programs: c.programs || [],
      paths: c.paths, areas: c.areas,
      yerleske: y ? y.id : (civar.yerleskeler ? 'ana' : null),
    };
  }

  return {
    locate, checkSpot, mapData, campusData, listPlaces, getPlace, reportPrice, addTip, markTipUseful, deleteTip, reportFix, suggest, deletePlace, mySuggestions,
    planTrip, stopInfo, nearby, routesInfo, cbsOverview, cbsLine, cbsStop, modCivar, decideSuggestion, decideFix,
    reportTarget, removeTarget, earnedVia, refTitle, civarPulse,
  };
}
