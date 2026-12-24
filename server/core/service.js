import { evaluate, FEATURES, LEVELS, RULES, TASKS, levelFor, DAILY_TOTAL_CAP } from '../../shared/policy.js';
import { award, completeTask, pointsOf } from './ledger.js';
import { ApiError, bad, notFound, forbidden, unauthenticated, conflict, tooMany } from './errors.js';
import { verifyCode, codeAt, codeValidUntil, newSecret, CODE_PERIOD, CODE_LENGTH } from '../../shared/checkin.js';
import { createCivar } from './civar.js';
import { parsePhoto, parseAttachment, memoryPhotos, PHOTO_MAX, NOTE_FILES_MAX } from '../../shared/photo.js';
import { ANN_CATEGORIES, excerptOf as schoolExcerpt } from '../../shared/duyuru.js';

/*
 * Alan mantığı. Taşıma katmanından (HTTP) bağımsızdır; tüm yetki ve puan kuralları burada uygulanır.
 * `actor` her zaman oturumdan gelen kullanıcı kimliğidir (userId) ya da null; istemcinin gönderdiği
 * hiçbir alan (puan, seviye, doğrulama durumu) güvenilir kabul edilmez.
 */

const DAY = 86400000;
const EVENT_CATEGORIES = ['Kulüp', 'Akademik', 'Spor', 'Kültür', 'Kariyer', 'Gönüllülük'];
const SWAP_CATEGORIES = ['Kitap', 'Ders materyali', 'Elektronik', 'Yurt ve ev', 'Spor', 'Diğer'];
const POST_TYPES = ['yardim', 'soru', 'not', 'calisma'];
const REPORT_REASONS = {
  ucretli: 'Para ya da ücretli hizmet içeriyor',
  kopya: 'Kopya ya da sınav kurallarına aykırı',
  yaniltici: 'Yanıltıcı ya da sahte',
  saygisiz: 'Saygısız, taciz edici ya da ayrımcı',
  diger: 'Başka bir kural ihlali',
};
// 'event' yalnızca öğrencilerin önerdiği etkinlikler içindir; kulüp ve okul etkinlikleri şikâyetle kaldırılmaz.
const REPORT_TYPES = ['listing', 'post', 'response', 'event_message', 'event', 'swap_message', 'tip', 'place'];
// Etkinlik mesajının türü: düz mesaj, düzenleyene soru ya da birlikte gitmek için arkadaş arayışı.
const EVENT_MESSAGE_KINDS = { mesaj: 'Mesaj', soru: 'Soru', birlikte: 'Birlikte gidelim' };

export const CATALOG = { EVENT_CATEGORIES, ANN_CATEGORIES, SWAP_CATEGORIES, POST_TYPES, REPORT_REASONS, EVENT_MESSAGE_KINDS };

const str = (v, { min = 1, max = 200, name = 'Alan' } = {}) => {
  if (typeof v !== 'string') throw bad(`${name} eksik.`);
  const s = v.trim().replace(/\s+/g, ' ');
  if (s.length < min) throw bad(`${name} en az ${min} karakter olmalı.`);
  if (s.length > max) throw bad(`${name} en fazla ${max} karakter olabilir.`);
  return s;
};
const longStr = (v, opts) => {
  if (typeof v !== 'string') throw bad(`${opts.name} eksik.`);
  const s = v.trim();
  if (s.length < (opts.min ?? 1)) throw bad(`${opts.name} en az ${opts.min} karakter olmalı.`);
  if (s.length > opts.max) throw bad(`${opts.name} en fazla ${opts.max} karakter olabilir.`);
  return s;
};
const oneOf = (v, list, name) => { if (!list.includes(v)) throw bad(`${name} geçersiz.`); return v; };

/** Kayıtta kabul edilen e-posta alan adları (AVLU_EMAIL_DOMAINS). "edu.tr", "ogr.okul.edu.tr" gibi alt alan adlarını da kapsar. */
export const DEFAULT_EMAIL_DOMAINS = ['edu.tr'];
/** Yetkilinin verebildiği görevler. Puanla açılmazlar. */
export const ROLE_LABELS = { moderator: 'Moderatör', duyuru_yayinci: 'Duyuru yayıncısı', yetkili: 'Yetkili' };

export function createService(store, { now = () => Date.now(), sha256, civar, photos = memoryPhotos(), passwords = null, emailDomains = DEFAULT_EMAIL_DOMAINS, selfRegister = false, school = null } = {}) {
  const data = store.data;
  let seq = Date.now() % 100000;
  const newId = () => (++seq).toString(36) + Math.random().toString(36).slice(2, 6);

  /* ---------- yardımcılar ---------- */
  const userById = (id) => data.users.find((u) => u.id === id) || null;
  const mustUser = (actor) => { const u = actor && userById(actor); if (!u) throw unauthenticated(); return u; };
  data.reports ||= [];
  data.eventMessages ||= [];
  // Açık şikâyet sayısı saklanmaz, her seferinde şikâyetlerden hesaplanır.
  const openReportsOf = (userId) => data.reports.filter((r) => r.ownerId === userId && r.status === 'open').length;
  data.sanctions ||= [];
  /** Süren askı (yoksa null). Askı süresi dolunca kendiliğinden biter; itiraz kabul edilirse erken kalkar. */
  const activeSuspension = (uid) => data.sanctions.find((x) => x.userId === uid && x.kind === 'suspension' && !x.liftedAt && x.until > now()) || null;
  const subject = (u) => u && ({ points: pointsOf(data, u.id), verified: u.verified, createdAt: u.createdAt, openReports: openReportsOf(u.id), roles: u.roles || [], suspendedUntil: activeSuspension(u.id)?.until || null });
  data.eventProposals ||= [];
  // Kulüp etkinliğinde kulübün görevlileri, öğrencinin önerdiği etkinlikte öneren öğrenci düzenleyendir.
  const isOrganizer = (uid, e) => !!uid && (!!e.organizerIds?.includes(uid) || !!userById(uid)?.organizes?.includes(e.org));
  const checkinWindow = (e, t) => t >= e.startsAt - 30 * 60000 && t <= e.endsAt + 60 * 60000;

  function requireFeature(actor, featureId) {
    const u = actor ? userById(actor) : null;
    const res = evaluate(featureId, subject(u), now());
    if (res.ok) return u;
    if (res.needsLogin) throw unauthenticated();
    throw forbidden(`Bu özellik henüz açık değil: ${FEATURES[featureId].label}.`, { feature: featureId, checks: res.checks, why: res.reason });
  }

  // Kişisel veriyi korumak için herkese açık görünümde yalnızca ad ve soyadın baş harfi.
  const publicPerson = (id) => {
    const u = userById(id);
    if (!u) return { name: 'Silinmiş hesap' };
    return { name: u.lastName ? `${u.firstName} ${u.lastName[0]}.` : u.firstName, dept: u.dept || '', level: levelFor(pointsOf(data, u.id)).name };
  };

  const rate = (actor, kind, max, windowMs) => {
    const t = now();
    data.rate ||= {};
    const key = `${actor}:${kind}`;
    const arr = (data.rate[key] || []).filter((x) => x > t - windowMs);
    if (arr.length >= max) throw tooMany('Kısa sürede çok fazla işlem yaptın. Biraz sonra tekrar dene.');
    arr.push(t);
    data.rate[key] = arr;
  };

  /*
   * Bildirimler: başka birinin yaptığı ve öğrenciyi ilgilendiren olaylar (teklif geldi, yanıt yazıldı,
   * önerin yayımlandı...). Kişi kendi yaptığı işlem için bildirim almaz. Kişi başına son 100 bildirim tutulur.
   * Metinlerde yalnızca herkese açık ad (Ad S.) geçer.
   */
  data.notifications ||= [];
  const NOTIFY_KEEP = 100;
  function notify(userId, kind, text, link = null, except = null) {
    if (!userId || userId === except || !userById(userId)) return;
    data.notifications.push({ id: newId(), userId, kind, text, link, at: now(), read: false });
    const mine = data.notifications.filter((n) => n.userId === userId);
    if (mine.length > NOTIFY_KEEP) {
      const drop = new Set(mine.slice(0, mine.length - NOTIFY_KEEP).map((n) => n.id));
      data.notifications = data.notifications.filter((n) => !drop.has(n.id));
    }
  }
  const nameOf = (uid) => publicPerson(uid).name;
  const unreadOf = (uid) => data.notifications.filter((n) => n.userId === uid && !n.read).length;

  function notifications(actor) {
    const u = mustUser(actor);
    // Yeniden eskiye; aynı anda oluşanlarda sonra ekleneni önce (reverse + kararlı sıralama).
    const items = data.notifications.filter((n) => n.userId === u.id).reverse().sort((a, b) => b.at - a.at).slice(0, 50)
      .map(({ id, kind, text, link, at, read }) => ({ id, kind, text, link, at, read }));
    return { items, unread: unreadOf(u.id) };
  }
  function unreadCount(actor) {
    return { unread: actor && userById(actor) ? unreadOf(actor) : 0 };
  }
  /** Okundu işareti: ids verilirse yalnızca onlar, verilmezse hepsi. */
  function markNotificationsRead(actor, ids) {
    const u = mustUser(actor);
    const only = Array.isArray(ids) ? new Set(ids.filter((x) => typeof x === 'string')) : null;
    for (const n of data.notifications) if (n.userId === u.id && !n.read && (!only || only.has(n.id))) n.read = true;
    store.save();
    return { unread: unreadOf(u.id) };
  }

  const awardAndTask = (args) => {
    const r = award(data, { ...args, now: now(), newId });
    return r;
  };

  /* ---------- profil ---------- */
  function me(actor) {
    const u = mustUser(actor);
    const pts = pointsOf(data, u.id);
    const lv = levelFor(pts);
    const next = LEVELS.find((l) => l.min > pts) || null;
    const ledger = data.ledger.filter((e) => e.userId === u.id).sort((a, b) => b.at - a.at);
    const stamps = ledger.filter((e) => e.rule !== 'task').map((e) => ({
      rule: e.rule, domain: RULES[e.rule].domain, label: RULES[e.rule].label, points: e.points, at: e.at, note: e.note, ref: refTitle(e),
    }));
    const tasks = TASKS.map((t) => ({ ...t, done: ledger.some((e) => e.rule === 'task' && e.ref === t.id) }));
    const rsvps = data.rsvps.filter((r) => r.userId === u.id).map((r) => eventView(data.events.find((e) => e.id === r.eventId && !e.removed), u.id)).filter(Boolean)
      .sort((a, b) => a.startsAt - b.startsAt);
    const today = new Date(now()); today.setHours(0, 0, 0, 0);
    // Günlük sınır yalnızca doğrulanan katkılara uygulanır; tek seferlik görevler sayılmaz.
    const todayPts = ledger.filter((e) => e.at >= today.getTime() && e.points > 0 && e.rule !== 'task').reduce((a, e) => a + e.points, 0);
    return {
      id: u.id, firstName: u.firstName, lastName: u.lastName || '', dept: u.dept || '', year: u.year ?? null, verified: !!u.verified, demo: !!u.demo,
      deptFromSchool: !!u.deptFromSchool, yearFromSchool: !!u.yearFromSchool,
      interests: u.interests, follows: u.follows, createdAt: u.createdAt,
      email: u.email || null, approval: approvalOf(u), approvalNote: approvalOf(u) === 'rejected' ? u.approvalNote || null : null, admin: isAdmin(u),
      moderator: !!u.roles?.includes('moderator'), organizes: u.organizes || [], publishesAs: u.roles?.includes('duyuru_yayinci') ? u.publishesAs || 'Avlu' : null,
      points: pts, level: lv, nextLevel: next, todayPoints: todayPts, dailyCap: DAILY_TOTAL_CAP,
      stamps, tasks, rsvps, unreadNotifications: unreadOf(u.id),
      suspendedUntil: activeSuspension(u.id)?.until || null,
      sanctions: data.sanctions.filter((x) => x.userId === u.id).sort((a, b) => b.createdAt - a.createdAt).map(sanctionView),
      helpedCount: ledger.filter((e) => e.rule === 'help_resolved' || e.rule === 'answer_accepted').length,
    };
  }

  function refTitle(e) {
    if (e.rule === 'event_checkin') return data.events.find((x) => x.id === e.ref)?.title;
    if (['help_resolved', 'answer_accepted', 'note_useful'].includes(e.rule)) return data.posts.find((x) => x.id === e.ref)?.title;
    if (e.rule === 'swap_completed') { const o = data.offers.find((x) => x.id === e.ref); return o && data.listings.find((l) => l.id === o.listingId)?.title; }
    if (['place_published', 'tip_useful', 'place_fix'].includes(e.rule)) return cv.refTitle(e);
    return TASKS.find((t) => t.id === e.ref)?.label;
  }

  function updateProfile(actor, body) {
    const u = mustUser(actor);
    body = body && typeof body === 'object' ? body : {};
    if (body.dept != null) {
      const dept = str(body.dept, { min: 2, max: 80, name: 'Bölüm' });
      if (u.deptFromSchool && dept !== u.dept) throw bad('Bölümün okul hesabından gelir; yanlışsa öğrenci işlerine başvur.', { field: 'dept' });
      u.dept = dept;
    }
    if (body.year !== undefined) {
      const year = body.year === null || body.year === '' ? null : Number(body.year);
      if (year !== null && (!Number.isInteger(year) || year < 0 || year > 7)) throw bad('Sınıf geçersiz.', { field: 'year' });
      if (u.yearFromSchool && year !== u.year) throw bad('Sınıfın okul hesabından gelir; yanlışsa öğrenci işlerine başvur.', { field: 'year' });
      u.year = year;
    }
    if (body.interests != null) {
      if (!Array.isArray(body.interests) || body.interests.length > 8) throw bad('İlgi alanları en fazla 8 tane olabilir.');
      u.interests = body.interests.map((x) => str(x, { min: 2, max: 30, name: 'İlgi alanı' }));
    }
    let task = null;
    if (u.dept && u.interests?.length) task = completeTask(data, { userId: u.id, taskId: 'profile', now: now(), newId });
    store.save();
    return { me: me(actor), award: task?.entry || null };
  }

  function access(actor) {
    const u = actor ? userById(actor) : null;
    const s = subject(u);
    const out = {};
    for (const id of Object.keys(FEATURES)) out[id] = { ...evaluate(id, s, now()), label: FEATURES[id].label };
    return out;
  }

  function rules() {
    return { levels: LEVELS, rules: RULES, features: FEATURES, tasks: TASKS, dailyCap: DAILY_TOTAL_CAP, catalog: CATALOG, code: { length: CODE_LENGTH, periodMs: CODE_PERIOD } };
  }

  /* ---------- e-posta ve şifreyle kayıt, yetkili onayı ---------- */
  /*
   * Öğrenci okul e-postası ve şifreyle hesap açar. Hesap hemen kullanılır (etkinlik, mesaj, soru gibi giriş
   * isteyen özellikler açıktır) ama öğrenci kimliği DOĞRULANMAMIŞ sayılır: takas, ilan, etkinlik önerisi gibi
   * doğrulama isteyen özellikler, bir yetkili (roles: ['yetkili']) kaydı onaylayana kadar kilitlidir.
   * Reddedilen hesap giriş yapamaz. Şifrenin yalnızca scrypt özeti saklanır (server/passwords.js).
   */
  const isAdmin = (u) => !!u?.roles?.includes('yetkili');
  const approvalOf = (u) => u.approval || (u.verified ? 'approved' : 'pending');
  const normEmail = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
  const EMAIL_RE = /^[a-z0-9._%+-]+@([a-z0-9-]+\.)+[a-z]{2,}$/;
  const domains = (emailDomains || []).map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
  const emailAllowed = (email) => {
    const d = email.split('@')[1] || '';
    return !domains.length || domains.some((x) => d === x || d.endsWith('.' + x));
  };
  // Hesap yoksa da şifre doğrulaması yapılır; yanıt süresinden hangi e-postaların kayıtlı olduğu anlaşılmasın.
  let dummyHash = null;

  function authOptions() {
    // Kendi kendine kayıt varsayılan olarak kapalı: öğrenciler okul hesabıyla (OIDC) gelir, bilgileri okuldan alınır.
    // Okulla entegrasyon yoksa AVLU_KAYIT=acik ile açılır; altyapı (form, yetkili onayı) hazır durur.
    // Şifreyle giriş, şifresi olan hesap varsa (ör. kayıt açıkken açılmış hesaplar) yine çalışır.
    const login = !!passwords && (selfRegister || data.users.some((u) => u.passwordHash));
    return { login, register: !!passwords && selfRegister, domains };
  }

  function register(body) {
    if (!passwords || !selfRegister) throw forbidden('Bu ortamda kayıt kapalı; okul hesabınla giriş yap.');
    body = body && typeof body === 'object' ? body : {};
    const firstName = str(body.firstName, { min: 2, max: 40, name: 'Ad' });
    const lastName = str(body.lastName, { min: 2, max: 40, name: 'Soyad' });
    const email = normEmail(body.email);
    if (!EMAIL_RE.test(email) || email.length > 120) throw bad('Geçerli bir e-posta adresi yaz.', { field: 'email' });
    if (!emailAllowed(email)) throw bad(`Yalnızca okul e-postasıyla kayıt olunur (${domains.map((d) => '…' + d).join(', ')}).`, { field: 'email' });
    const studentNo = str(body.studentNo, { min: 5, max: 12, name: 'Öğrenci numarası' });
    if (!/^\d+$/.test(studentNo)) throw bad('Öğrenci numarası yalnızca rakamlardan oluşur.', { field: 'studentNo' });
    const dept = str(body.dept, { min: 2, max: 80, name: 'Bölüm' });
    const year = Number(body.year);
    if (!Number.isInteger(year) || year < 0 || year > 7) throw bad('Sınıf geçersiz.', { field: 'year' });
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 8) throw bad('Şifre en az 8 karakter olmalı.', { field: 'password' });
    if (password.length > 128) throw bad('Şifre en fazla 128 karakter olabilir.', { field: 'password' });
    if (!/\p{L}/u.test(password) || !/\d/.test(password)) throw bad('Şifrede en az bir harf ve bir rakam olmalı.', { field: 'password' });
    if (password.toLowerCase().includes(studentNo) || password.toLowerCase() === email) throw bad('Şifren öğrenci numaranı ya da e-postanı içermesin.', { field: 'password' });
    if (body.kvkk !== true) throw bad('Kayıt için aydınlatma metnini onaylaman gerekiyor.', { field: 'kvkk' });
    if (data.users.some((u) => normEmail(u.email) === email)) throw conflict('Bu e-postayla açılmış bir hesap var. Giriş yapmayı dene.');
    if (data.users.some((u) => u.studentNo === studentNo)) throw conflict('Bu öğrenci numarasıyla açılmış bir hesap var. Numaranı kontrol et ya da Öğrenci İşleri\'ne başvur.');
    rate('kayit', 'tum', 60, 3600000); // toplu sahte kayda karşı genel sınır (saatte 60)

    const u = {
      id: newId(), firstName, lastName, email, studentNo, dept, year,
      verified: false, approval: 'pending', passwordHash: passwords.hash(password),
      createdAt: now(), lastLoginAt: now(), interests: [], follows: [], roles: [], organizes: [],
    };
    data.users.push(u);
    for (const a of data.users.filter(isAdmin)) notify(a.id, 'mod', `Yeni kayıt onay bekliyor: ${firstName} ${lastName[0]}. (${dept}).`, '/yonetim');
    store.save();
    return u.id;
  }

  function loginWithPassword(body) {
    if (!passwords) throw forbidden('Bu ortamda şifreyle giriş kapalı.');
    const email = normEmail(body?.email);
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!email || !password) throw bad('E-posta ve şifreni yaz.');
    rate(`giris:${email}`, 'deneme', 10, 15 * 60000); // aynı hesaba 15 dakikada en fazla 10 deneme
    const u = data.users.find((x) => x.passwordHash && normEmail(x.email) === email);
    dummyHash ||= passwords.hash('avlu-sahte-sifre-1');
    const ok = passwords.verify(password, u ? u.passwordHash : dummyHash) && !!u;
    if (!ok) throw new ApiError(401, 'bad_credentials', 'E-posta ya da şifre hatalı.');
    if (approvalOf(u) === 'rejected') {
      throw forbidden(`Kaydın onaylanmadı${u.approvalNote ? `: ${u.approvalNote}` : '.'} Bilgi için Öğrenci İşleri'ne başvurabilirsin.`);
    }
    u.lastLoginAt = now();
    store.save();
    return u.id;
  }

  function adminUserView(u) {
    return {
      id: u.id, firstName: u.firstName, lastName: u.lastName || '', email: u.email || null, studentNo: u.studentNo || null,
      dept: u.dept || '', year: u.year ?? null, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt || null,
      verified: !!u.verified, approval: approvalOf(u), approvalNote: u.approvalNote || null,
      approvedBy: u.approvedBy ? nameOf(u.approvedBy) : null, approvedAt: u.approvedAt || null,
      roles: u.roles || [], publishesAs: u.publishesAs || null, organizes: u.organizes || [],
      demo: !!u.demo, points: pointsOf(data, u.id), hasPassword: !!u.passwordHash,
    };
  }

  function adminOverview(actor, query = {}) {
    const me = requireFeature(actor, 'admin.users');
    const q = typeof query.q === 'string' ? query.q.trim().toLocaleLowerCase('tr-TR') : '';
    const pending = data.users.filter((u) => approvalOf(u) === 'pending').sort((a, b) => a.createdAt - b.createdAt);
    const match = (u) => !q || [`${u.firstName} ${u.lastName || ''}`, u.email || '', u.studentNo || '', u.dept || '']
      .some((x) => x.toLocaleLowerCase('tr-TR').includes(q));
    const list = data.users.filter(match)
      .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`, 'tr'));
    return {
      me: me.id,
      roles: ROLE_LABELS,
      counts: {
        total: data.users.length,
        approved: data.users.filter((u) => approvalOf(u) === 'approved').length,
        pending: pending.length,
        rejected: data.users.filter((u) => approvalOf(u) === 'rejected').length,
      },
      pending: pending.map(adminUserView),
      users: list.slice(0, 100).map(adminUserView),
      more: Math.max(0, list.length - 100),
    };
  }

  /** Kaydı onaylar ya da reddeder. Reddedilen hesabın oturumları kapanır. */
  function adminDecide(actor, userId, body) {
    const me = requireFeature(actor, 'admin.users');
    const u = userById(userId);
    if (!u) throw notFound('Hesap bulunamadı.');
    if (u.id === me.id) throw forbidden('Kendi hesabın hakkında karar veremezsin.');
    const decision = oneOf(body?.decision, ['approve', 'reject'], 'Karar');
    const cur = approvalOf(u);
    if (decision === 'approve') {
      if (cur === 'approved') throw conflict('Bu kayıt zaten onaylı.');
      Object.assign(u, { verified: true, approval: 'approved', approvedBy: me.id, approvedAt: now() });
      delete u.approvalNote;
      notify(u.id, 'mod', 'Kaydın onaylandı: öğrenci kimliğin doğrulandı. Doğrulama isteyen özellikler puan koşulları sağlanınca açılır.', '/ben');
    } else {
      if (cur === 'rejected') throw conflict('Bu kayıt zaten reddedilmiş.');
      if (isAdmin(u)) throw forbidden('Bir yetkilinin hesabı reddedilemez; önce yetkili görevi kaldırılmalı.');
      const note = str(body?.note, { min: 5, max: 300, name: 'Gerekçe' });
      Object.assign(u, { verified: false, approval: 'rejected', approvalNote: note, approvedBy: me.id, approvedAt: now() });
      data.sessions = data.sessions.filter((x) => x.userId !== u.id);
    }
    store.save();
    return adminUserView(u);
  }

  /** Görev verir ya da alır: moderatör, duyuru yayıncısı (birim adıyla), kulüp görevlisi, yetkili. */
  function adminSetRoles(actor, userId, body) {
    const me = requireFeature(actor, 'admin.users');
    const u = userById(userId);
    if (!u) throw notFound('Hesap bulunamadı.');
    body = body && typeof body === 'object' ? body : {};
    if (!Array.isArray(body.roles)) throw bad('Görevler eksik.');
    const roles = [...new Set(body.roles)];
    for (const r of roles) if (!ROLE_LABELS[r]) throw bad('Bilinmeyen görev.');
    if (u.id === me.id && !roles.includes('yetkili')) throw forbidden('Kendi yetkili görevini kaldıramazsın; başka bir yetkili yapmalı.');
    const organizes = Array.isArray(body.organizes) ? [...new Set(body.organizes.map((x) => str(x, { min: 2, max: 60, name: 'Kulüp adı' })))] : (u.organizes || []);
    if (organizes.length > 5) throw bad('Bir kişi en fazla 5 kulübün görevlisi olabilir.');
    if ((roles.length || organizes.length) && approvalOf(u) !== 'approved') throw conflict('Görev vermeden önce kaydı onayla.');
    let publishesAs = null;
    if (roles.includes('duyuru_yayinci')) publishesAs = str(body.publishesAs, { min: 2, max: 60, name: 'Yayımlayan birim' });

    const before = new Set([...(u.roles || []), ...(u.organizes || []).map((o) => 'kulup:' + o)]);
    u.roles = roles;
    u.organizes = organizes;
    if (publishesAs) u.publishesAs = publishesAs; else delete u.publishesAs;
    const added = [...roles.filter((r) => !before.has(r)).map((r) => ROLE_LABELS[r]), ...organizes.filter((o) => !before.has('kulup:' + o)).map((o) => `${o} görevlisi`)];
    if (added.length) notify(u.id, 'mod', `Hesabına görev verildi: ${added.join(', ')}.`, '/ben', me.id);
    store.save();
    return adminUserView(u);
  }

  /* ---------- okul hesabıyla giriş ve KVKK ---------- */
  /**
   * Kimlik sağlayıcıdan (OIDC) doğrulanmış kişi: önce sağlayıcıdaki kimliğiyle (iss|sub), yoksa öğrenci
   * numarasıyla bulunur; ikisi de yoksa ilk girişte hesap oluşturulur. Ad ve e-posta her girişte güncellenir.
   * verified yalnızca sağlayıcı öğrenci olduğunu söylerse true olur; e-posta alan adına güvenilmez.
   */
  function userFromIdentity(p) {
    if (!p?.subject) throw bad('Kimlik bilgisi eksik.');
    let u = data.users.find((x) => x.oidcSubject === p.subject)
      || (p.studentNo ? data.users.find((x) => !x.demo && !x.oidcSubject && x.studentNo === p.studentNo) : null);
    if (!u) {
      u = { id: newId(), createdAt: now(), interests: [], follows: [] };
      data.users.push(u);
    }
    Object.assign(u, {
      oidcSubject: p.subject, firstName: p.firstName, lastName: p.lastName || '', email: p.email || u.email || null,
      studentNo: p.studentNo || u.studentNo || null, verified: !!p.student, lastLoginAt: now(),
    });
    // Bölüm ve sınıf okuldan geliyorsa her girişte güncellenir (yatay geçiş, sınıf atlama) ve profilde kilitlenir.
    if (p.dept) Object.assign(u, { dept: p.dept, deptFromSchool: true });
    if (Number.isInteger(p.year)) Object.assign(u, { year: p.year, yearFromSchool: true });
    store.save();
    return u.id;
  }

  /** Kişinin Avlu'daki bütün verisi (KVKK: verinin taşınabilirliği). Başkalarının kişisel verisi eklenmez. */
  function exportData(actor) {
    const u = mustUser(actor);
    const mine = (arr, key) => (arr || []).filter((x) => x[key] === u.id);
    const { oidcSubject, passwordHash, ...profile } = u;
    return {
      exportedAt: now(),
      note: 'Avlu hesabındaki veriler. Başka öğrencilerin kişisel bilgileri bu dosyaya eklenmez.',
      profile,
      points: pointsOf(data, u.id),
      ledger: mine(data.ledger, 'userId').map(({ pairWith, ...e }) => e),
      rsvps: mine(data.rsvps, 'userId'),
      eventMessages: mine(data.eventMessages, 'authorId'),
      eventProposals: mine(data.eventProposals, 'proposedBy'),
      listings: mine(data.listings, 'ownerId'),
      offers: mine(data.offers, 'fromId').map(({ confirmedBy, ...o }) => o),
      swapMessages: mine(data.swapMessages, 'authorId'),
      posts: mine(data.posts, 'authorId').map(({ usefulBy, ...p }) => ({ ...p, useful: usefulBy?.length || 0 })),
      responses: mine(data.responses, 'authorId'),
      reportsFiled: mine(data.reports, 'reporterId').map(({ ownerId, ...r }) => r),
      civar: {
        tips: mine(data.placeTips, 'authorId').map(({ usefulBy, ...t }) => ({ ...t, useful: usefulBy?.length || 0 })),
        prices: mine(data.placePrices, 'userId'),
        suggestions: mine(data.placeSuggestions, 'suggestedBy'),
        fixes: mine(data.placeFixes, 'reporterId'),
      },
      notifications: mine(data.notifications, 'userId'),
    };
  }

  /**
   * Hesabı siler (KVKK: silme hakkı). Kişisel kayıt, oturumlar, bildirimler, katılım bildirimleri, fiyat bildirimleri
   * ve puan defteri silinir. Açık ilanlar kaldırılır, açık teklifler geri çekilir, kabul edilmiş takaslar iptal olur.
   * Yazılan gönderi, yanıt ve mesajlar konuşmaların anlamı bozulmasın diye kalır ama "Silinmiş hesap" adıyla görünür
   * ve kimseyle ilişkilendirilemez. Silme geri alınamaz.
   */
  function deleteAccount(actor, body) {
    const u = mustUser(actor);
    if (u.demo) throw forbidden('Demo hesapları silinemez.');
    if (body?.confirm !== 'SİL' && body?.confirm !== 'SIL') throw bad('Onaylamak için kutuya SİL yaz.');
    const id = u.id;
    for (const l of data.listings.filter((x) => x.ownerId === id && (x.status === 'open' || x.status === 'reserved'))) {
      l.status = 'removed'; l.removedBy = 'account_deleted'; l.removedAt = now();
      for (const o of offersOf(l.id)) {
        if (!['pending', 'set_aside', 'accepted'].includes(o.status)) continue;
        close(o, 'closed', 'system', 'listing_removed');
        notify(o.fromId, 'swap', `Teklif verdiğin "${l.title}" ilanı kaldırıldı (ilan sahibi hesabını sildi).`, null);
      }
    }
    for (const o of data.offers.filter((x) => x.fromId === id)) {
      const l = data.listings.find((x) => x.id === o.listingId);
      if (o.status === 'pending' || o.status === 'set_aside') close(o, 'withdrawn', 'offerer');
      else if (o.status === 'accepted' && l) {
        close(o, 'cancelled', 'offerer'); o.confirmedBy = [];
        l.status = 'open'; l.reservedOfferId = null;
        for (const x of offersOf(l.id)) if (x.status === 'set_aside') x.status = 'pending';
        notify(l.ownerId, 'swap', `"${l.title}" takası iptal oldu (karşı taraf hesabını sildi). İlan yeniden teklif alıyor.`, `/takas/${l.id}`);
      }
    }
    for (const p of data.eventProposals.filter((x) => x.proposedBy === id && x.status === 'pending')) { p.status = 'withdrawn'; p.decidedAt = now(); }
    for (const s of (data.placeSuggestions || []).filter((x) => x.suggestedBy === id && x.status === 'pending')) { s.status = 'withdrawn'; s.decidedAt = now(); }
    for (const e of data.events) if (e.organizerIds?.includes(id)) e.organizerIds = e.organizerIds.filter((x) => x !== id);
    data.sessions = data.sessions.filter((x) => x.userId !== id);
    data.notifications = data.notifications.filter((x) => x.userId !== id);
    data.rsvps = data.rsvps.filter((x) => x.userId !== id);
    data.ledger = data.ledger.filter((x) => x.userId !== id);
    if (data.placePrices) data.placePrices = data.placePrices.filter((x) => x.userId !== id);
    for (const k of Object.keys(data.rate || {})) if (k.startsWith(`${id}:`)) delete data.rate[k];
    data.users = data.users.filter((x) => x.id !== id);
    store.save();
    return { ok: true };
  }

  /* ---------- etkinlikler ---------- */
  function eventView(e, uid) {
    if (!e) return null;
    const going = data.rsvps.filter((r) => r.eventId === e.id).length;
    // Gizli anahtar ve iç kimlikler yanıtta yer almaz; öneren öğrenci yalnızca adı ve soyadının baş harfiyle görünür.
    const { checkinSecret, organizerIds, proposedBy, publishedBy, proposalId, ...pub } = e;
    return {
      ...pub, going,
      proposed: !!proposedBy,
      proposer: proposedBy ? publicPerson(proposedBy) : null,
      canManage: isOrganizer(uid, e),
      seatsLeft: e.capacity ? Math.max(0, e.capacity - going) : null,
      mine: uid ? {
        going: data.rsvps.some((r) => r.eventId === e.id && r.userId === uid),
        checkedIn: data.ledger.some((l) => l.userId === uid && l.rule === 'event_checkin' && l.ref === e.id),
      } : null,
      checkinOpen: checkinWindow(e, now()),
      messageCount: data.eventMessages.filter((m) => m.eventId === e.id && !m.removed).length,
      // Haritadaki konum (bulunamazsa null). Düzenleyen açıkça koordinat verdiyse o kullanılır.
      loc: cv.locate(e.place, e.loc),
    };
  }

  function listEvents(actor, { category, past } = {}) {
    const t = now();
    return data.events
      .filter((e) => !e.removed)
      // Geçmiş: son 90 günde biten etkinlikler (liste sınırsız büyümesin).
      .filter((e) => (past ? e.endsAt < t && e.endsAt >= t - 90 * DAY : e.endsAt >= t - 2 * 3600000))
      .filter((e) => !category || e.category === category)
      .sort((a, b) => a.startsAt - b.startsAt)
      .map((e) => eventView(e, actor));
  }

  function getEvent(actor, id) {
    const e = data.events.find((x) => x.id === id || x.slug === id);
    if (!e || e.removed) throw notFound('Etkinlik bulunamadı ya da kaldırıldı.');
    return eventView(e, actor);
  }
  /** İşlem yapılacak etkinlik: kaldırılmış etkinlikte katılım, yoklama ve mesaj yok. */
  const liveEvent = (id) => {
    const e = data.events.find((x) => x.id === id);
    if (!e || e.removed) throw notFound('Etkinlik bulunamadı.');
    return e;
  };

  function rsvp(actor, id, going = true) {
    const u = requireFeature(actor, 'events.rsvp');
    const e = liveEvent(id);
    if (e.endsAt < now()) throw conflict('Bu etkinlik sona erdi.');
    const i = data.rsvps.findIndex((r) => r.eventId === id && r.userId === u.id);
    if (going) {
      if (i < 0) {
        const n = data.rsvps.filter((r) => r.eventId === id).length;
        if (e.capacity && n >= e.capacity) throw conflict('Etkinlikte boş yer kalmadı.');
        data.rsvps.push({ eventId: id, userId: u.id, at: now() });
      }
    } else if (i >= 0) data.rsvps.splice(i, 1);
    store.save();
    // Katılacağını bildirmek puan kazandırmaz: katkı, yoklama ile doğrulanan katılımdır.
    return eventView(e, u.id);
  }

  /**
   * Hatırlatma: katılacağını bildirenlere etkinlik başlamadan en fazla 60 dakika önce bir bildirim.
   * Sunucu bunu dakikada bir çağırır (index.js). Her katılım bildirimi için bir kez; sonradan katılım
   * bildirilen ve zaten başlamış etkinlik için hatırlatma gönderilmez.
   */
  const REMIND_BEFORE = 60 * 60000;
  function sendReminders() {
    const t = now();
    let sent = 0;
    for (const e of data.events) {
      if (e.removed || e.startsAt <= t || e.startsAt - t > REMIND_BEFORE) continue;
      for (const r of data.rsvps) {
        if (r.eventId !== e.id || r.remindedAt) continue;
        r.remindedAt = t;
        const min = Math.max(1, Math.round((e.startsAt - t) / 60000));
        notify(r.userId, 'event', `Hatırlatma: "${e.title}" ${min} dakika sonra başlıyor. Yer: ${e.place}.`, `/etkinlikler/${e.slug}`);
        sent += 1;
      }
    }
    if (sent) store.save();
    return sent;
  }

  /** Görevli ekranı: güncel yoklama kodu. Yalnızca etkinliği düzenleyen kulübün görevlisine. */
  function eventCode(actor, id) {
    const u = mustUser(actor);
    const e = liveEvent(id);
    if (!isOrganizer(u.id, e)) throw forbidden('Yoklama kodunu yalnızca etkinliği düzenleyen kulübün görevlileri görebilir.');
    const t = now();
    if (!checkinWindow(e, t)) {
      throw conflict(t < e.startsAt ? 'Yoklama etkinlik başlamadan 30 dakika önce açılır.' : 'Bu etkinliğin yoklama süresi doldu.');
    }
    const checkedIn = data.ledger.filter((l) => l.rule === 'event_checkin' && l.ref === e.id).length;
    return { code: codeAt(e.checkinSecret, t, sha256), changesAt: codeValidUntil(t), periodMs: CODE_PERIOD, checkedIn, now: t };
  }

  function checkin(actor, id, code) {
    const u = requireFeature(actor, 'events.checkin');
    rate(u.id, 'checkin', 8, 10 * 60000);
    const e = liveEvent(id);
    // Öğrencinin önerdiği etkinlikte kodu öneren görür; kendi etkinliğinden puan alamaz.
    if (e.organizerIds?.includes(u.id)) throw forbidden('Kendi düzenlediğin etkinlik için yoklama puanı alamazsın.');
    const t = now();
    if (t < e.startsAt - 30 * 60000) throw conflict('Yoklama etkinlik başlamadan 30 dakika önce açılır.');
    if (t > e.endsAt + 60 * 60000) throw conflict('Bu etkinliğin yoklama süresi doldu.');
    if (!verifyCode(e.checkinSecret, code, t, sha256)) throw bad('Yoklama kodu doğru değil ya da süresi geçti. Görevlinin ekranındaki güncel kodu gir; kod 5 dakikada bir değişir.');
    const r = awardAndTask({ userId: u.id, rule: 'event_checkin', ref: e.id });
    if (!r) throw conflict('Bu etkinlik için katılımın zaten kayıtlı.');
    if (!data.rsvps.some((x) => x.eventId === id && x.userId === u.id)) data.rsvps.push({ eventId: id, userId: u.id, at: t });
    completeTask(data, { userId: u.id, taskId: 'first_event', now: t, newId });
    store.save();
    return { event: eventView(e, u.id), award: r.entry };
  }

  /*
   * Etkinlik altındaki konuşma: "tek gitmek istemiyorum", "otopark var mı?" gibi.
   * Etkinlik bitene kadar yazılabilir, sonra yalnızca okunur. Puan kazandırmaz.
   * Düzenleyen kulübün görevlisinin mesajı ayrıca işaretlenir; katılacağını bildirenler de.
   */
  const discussOpen = (e) => e.endsAt >= now();

  /*
   * Yanıtlar tek seviyelidir: bir yanıta yanıt verilince yeni mesaj yine ilk mesajın altına girer
   * (`replyTo` her zaman kök mesaj), kime yanıt verildiği `replyToName` ile gösterilir.
   */
  function messageView(m, e, uid) {
    const parent = m.replyParent && data.eventMessages.find((x) => x.id === m.replyParent);
    return {
      id: m.id, kind: m.kind, body: m.body, createdAt: m.createdAt,
      author: publicPerson(m.authorId), isMine: m.authorId === uid,
      byOrganizer: isOrganizer(m.authorId, e),
      going: data.rsvps.some((r) => r.eventId === e.id && r.userId === m.authorId),
      replyTo: m.replyTo || null,
      replyToName: parent && !parent.removed ? publicPerson(parent.authorId).name : null,
    };
  }

  function eventMessages(actor, id) {
    const e = data.events.find((x) => x.id === id);
    if (!e) throw notFound('Etkinlik bulunamadı.');
    const all = data.eventMessages.filter((m) => m.eventId === e.id);
    const live = all.filter((m) => !m.removed);
    // Kaldırılmış bir mesajın yanıtları kaybolmasın: yerinde içeriksiz bir iz kalır.
    const orphanRoots = new Set(live.filter((m) => m.replyTo).map((m) => m.replyTo));
    const messages = all.filter((m) => !m.removed || (!m.replyTo && orphanRoots.has(m.id)))
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((m) => (m.removed ? { id: m.id, removed: true, createdAt: m.createdAt, replyTo: null } : messageView(m, e, actor)));
    return { open: discussOpen(e), count: live.length, messages };
  }

  function postEventMessage(actor, id, body) {
    const u = requireFeature(actor, 'events.discuss');
    body = body && typeof body === 'object' ? body : {};
    const e = liveEvent(id);
    if (!discussOpen(e)) throw conflict('Bu etkinlik sona erdi; konuşma artık yalnızca okunabilir.');
    let parent = null;
    if (body.replyTo != null) {
      parent = data.eventMessages.find((m) => m.id === body.replyTo && m.eventId === e.id && !m.removed);
      if (!parent) throw notFound('Yanıt verdiğin mesaj bulunamadı ya da kaldırıldı.');
    }
    const kind = oneOf(body.kind ?? 'mesaj', Object.keys(EVENT_MESSAGE_KINDS), 'Mesaj türü');
    const text = longStr(body.body, { min: 2, max: 500, name: 'Mesaj' });
    rate(u.id, 'event_message', 10, 3600000);
    data.eventMessages.push({
      id: newId(), eventId: e.id, authorId: u.id, createdAt: now(),
      // Yanıtın türü olmaz; soru ya da "birlikte gidelim" yalnızca yeni bir konu açar.
      kind: parent ? 'mesaj' : kind, body: text,
      ...(parent ? { replyTo: parent.replyTo || parent.id, replyParent: parent.id } : {}),
    });
    const link = `/etkinlikler/${e.slug}`;
    if (parent) {
      notify(parent.authorId, 'event', `${nameOf(u.id)}, "${e.title}" altındaki mesajına yanıt verdi.`, link, u.id);
      const root = parent.replyTo && data.eventMessages.find((m) => m.id === parent.replyTo);
      if (root && root.authorId !== parent.authorId) notify(root.authorId, 'event', `"${e.title}" altında başlattığın konuşmaya yeni bir yanıt var.`, link, u.id);
    } else if (kind === 'soru') {
      // Soru düzenleyenlere gider: kulüp görevlileri ya da öneren öğrenci.
      for (const x of data.users) if (isOrganizer(x.id, e)) notify(x.id, 'event', `"${e.title}" için yeni bir soru var.`, link, u.id);
    }
    store.save();
    return eventMessages(u.id, e.id);
  }

  function deleteEventMessage(actor, messageId) {
    const u = mustUser(actor);
    const m = data.eventMessages.find((x) => x.id === messageId);
    if (!m || m.removed) throw notFound('Mesaj bulunamadı.');
    if (m.authorId !== u.id) throw forbidden('Yalnızca kendi mesajını silebilirsin.');
    m.removed = true; m.removedBy = 'author'; m.removedAt = now();
    store.save();
    return eventMessages(u.id, m.eventId);
  }

  /*
   * Öğrenci etkinliği önerisi (events.propose: 120 puan, doğrulanmış hesap).
   * Öneri moderatör onayına düşer; yayımlanınca takvime girer, yoklama anahtarı o anda üretilir ve kodu
   * öneren öğrenci görür. Öneri puan kazandırmaz; öneren kendi etkinliğinden yoklama puanı alamaz.
   * Yayımlanan öğrenci etkinliği şikâyet edilebilir; moderatör kaldırırsa o etkinlikten kazanılan
   * yoklama puanları geri alınır (sahte etkinlikle arkadaşlara puan dağıtmayı önler).
   */
  const ART_INKS = ['pink', 'blue', 'yellow', 'green'];
  const ART_SHAPES = ['grid', 'sun', 'stripes', 'checker', 'orbit', 'wave', 'ball', 'arch', 'drop'];
  const PROPOSAL_MAX_DAYS = 90;
  const PROPOSAL_MAX_HOURS = 12;

  const slugFor = (title) => {
    const base = title.toLocaleLowerCase('tr-TR')
      .replace(/[çğıöşüâîû]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' })[c])
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'etkinlik';
    let slug = base, n = 2;
    while (data.events.some((e) => e.slug === slug)) slug = `${base}-${n++}`;
    return slug;
  };

  const proposalView = (p, uid) => ({
    id: p.id, status: p.status, title: p.title, category: p.category, org: p.org, place: p.place, summary: p.summary,
    startsAt: p.startsAt, endsAt: p.endsAt, capacity: p.capacity, art: p.art, createdAt: p.createdAt,
    decidedAt: p.decidedAt || null, decisionNote: p.decisionNote || null,
    eventSlug: p.eventId ? data.events.find((e) => e.id === p.eventId)?.slug || null : null,
    by: publicPerson(p.proposedBy), isMine: p.proposedBy === uid,
  });

  function proposeEvent(actor, body) {
    const u = requireFeature(actor, 'events.propose');
    body = body && typeof body === 'object' ? body : {};
    const t = now();
    const title = str(body.title, { min: 6, max: 80, name: 'Başlık' });
    const category = oneOf(body.category, EVENT_CATEGORIES, 'Kategori');
    const place = str(body.place, { min: 3, max: 100, name: 'Yer' });
    const summary = longStr(body.summary, { min: 20, max: 600, name: 'Açıklama' });
    const org = body.org == null || body.org === '' ? 'Öğrenci etkinliği' : str(body.org, { min: 2, max: 60, name: 'Düzenleyen' });
    const startsAt = Number(body.startsAt), endsAt = Number(body.endsAt);
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) throw bad('Başlangıç ve bitiş saatini seç.');
    if (startsAt < t + 3600000) throw bad('Etkinlik en erken bir saat sonrası için önerilebilir; moderatörün bakması zaman alır.');
    if (startsAt > t + PROPOSAL_MAX_DAYS * DAY) throw bad(`Etkinlik en fazla ${PROPOSAL_MAX_DAYS} gün sonrası için önerilebilir.`);
    if (endsAt <= startsAt) throw bad('Bitiş saati başlangıçtan sonra olmalı.');
    if (endsAt - startsAt > PROPOSAL_MAX_HOURS * 3600000) throw bad(`Etkinlik en fazla ${PROPOSAL_MAX_HOURS} saat sürebilir.`);
    let capacity = null;
    if (body.capacity != null && body.capacity !== '') {
      capacity = Number(body.capacity);
      if (!Number.isInteger(capacity) || capacity < 2 || capacity > 2000) throw bad('Kontenjan 2 ile 2000 arasında bir sayı olmalı.');
    }
    const a = body.art && typeof body.art === 'object' ? body.art : {};
    const wordRaw = typeof a.word === 'string' && a.word.trim() ? a.word : title.split(' ')[0];
    const art = {
      ink: ART_INKS.includes(a.ink) ? a.ink : 'pink',
      shape: ART_SHAPES.includes(a.shape) ? a.shape : 'grid',
      word: wordRaw.trim().toLocaleUpperCase('tr-TR').replace(/\s+/g, ' ').slice(0, 10),
    };
    if (/https?:\/\/|www\./i.test(`${title} ${summary} ${place}`)) throw bad('Öneride bağlantı paylaşılamaz; ayrıntıları açıklamaya yaz.');
    if (data.eventProposals.filter((p) => p.proposedBy === u.id && p.status === 'pending').length >= 3) throw conflict('Aynı anda en fazla 3 önerin moderatör kontrolünde bekleyebilir.');
    rate(u.id, 'event_propose', 3, DAY);
    const p = { id: newId(), status: 'pending', proposedBy: u.id, createdAt: t, title, category, org, place, summary, startsAt, endsAt, capacity, art };
    data.eventProposals.push(p);
    store.save();
    return proposalView(p, u.id);
  }

  function myEventProposals(actor) {
    const u = mustUser(actor);
    return data.eventProposals.filter((p) => p.proposedBy === u.id).sort((a, b) => b.createdAt - a.createdAt).map((p) => proposalView(p, u.id));
  }

  function modEvents(actor) {
    const u = requireFeature(actor, 'mod.review');
    return data.eventProposals.filter((p) => p.status === 'pending').sort((a, b) => a.startsAt - b.startsAt)
      .map((p) => ({ ...proposalView(p, u.id), loc: cv.locate(p.place) }));
  }

  function decideEventProposal(actor, id, body) {
    const u = requireFeature(actor, 'mod.review');
    body = body && typeof body === 'object' ? body : {};
    const p = data.eventProposals.find((x) => x.id === id);
    if (!p || p.status !== 'pending') throw conflict('Bu öneri için karar verilmiş.');
    if (p.proposedBy === u.id) throw forbidden('Kendi önerin hakkında karar veremezsin.');
    let event = null;
    if (body.action === 'publish') {
      if (p.endsAt < now()) throw conflict('Bu etkinliğin saati geçti; yayımlanamaz. Önerinin reddedilmesi gerekiyor.');
      event = {
        id: newId(), slug: slugFor(p.title), title: p.title, org: p.org, category: p.category, place: p.place, summary: p.summary,
        startsAt: p.startsAt, endsAt: p.endsAt, capacity: p.capacity, featured: false, art: p.art,
        checkinSecret: newSecret(), organizerIds: [p.proposedBy], proposedBy: p.proposedBy, publishedBy: u.id, proposalId: p.id,
      };
      data.events.push(event);
      p.status = 'published'; p.eventId = event.id;
      notify(p.proposedBy, 'event', `Önerdiğin "${p.title}" etkinliği yayımlandı. Yoklama kodunu etkinlik panelinde görürsün.`, `/etkinlikler/${event.slug}`);
    } else if (body.action === 'reject') {
      p.decisionNote = str(body.note, { min: 5, max: 200, name: 'Ret nedeni' }); // önce doğrula, sonra değiştir
      p.status = 'rejected';
      notify(p.proposedBy, 'event', `Önerdiğin "${p.title}" etkinliği yayımlanmadı. Neden: ${p.decisionNote}`, '/etkinlikler');
    } else throw bad('Geçersiz karar.');
    p.decidedAt = now(); p.decidedBy = u.id;
    store.save();
    return { ok: true, eventSlug: event?.slug || null };
  }

  /* ---------- duyurular ---------- */
  function listAnnouncements(actor, { category, importance } = {}) {
    const u = actor ? userById(actor) : null;
    const t = now();
    return data.announcements
      .filter((a) => !a.removed && a.publishedAt <= t && (!a.until || a.until >= t - 7 * DAY))
      .filter((a) => !category || a.category === category)
      .filter((a) => !importance || a.importance === importance)
      .sort((a, b) => {
        const w = { kritik: 0, onemli: 1, bilgi: 2 };
        const pinA = a.importance !== 'bilgi' && (!a.until || a.until >= t) ? w[a.importance] : 3;
        const pinB = b.importance !== 'bilgi' && (!b.until || b.until >= t) ? w[b.importance] : 3;
        return pinA - pinB || b.publishedAt - a.publishedAt;
      })
      .map(({ publishedBy, removed, ...a }) => ({ ...a, followed: !!u?.follows?.includes(a.category), expired: !!a.until && a.until < t,
        // Yayımlayan birim kendi duyurusunu düzenler ya da kaldırır (aynı birimden başka bir yayıncı da).
        canManage: !!u && canPublish(u) && (publishedBy === u.id || (!!u.publishesAs && a.source === u.publishesAs)) }));
  }

  /*
   * Duyuru yönetimi: rolü 'duyuru_yayinci' olan hesaplar (okul birimleri, Öğrenci Konseyi) birimleri adına
   * (`publishesAs`) duyuru yayımlar. Yayımlanınca o kategoriyi takip edenlere bildirim gider.
   */
  const IMPORTANCE = ['kritik', 'onemli', 'bilgi'];
  const canPublish = (u) => !!u?.roles?.includes('duyuru_yayinci');
  function annFields(body) {
    body = body && typeof body === 'object' ? body : {};
    const t = now();
    let until = null;
    if (body.until != null && body.until !== '') {
      until = Number(body.until);
      if (!Number.isFinite(until) || until <= t) throw bad('Geçerlilik tarihi ileri bir tarih olmalı.');
      if (until > t + 365 * DAY) throw bad('Geçerlilik en fazla bir yıl olabilir.');
    }
    return {
      title: str(body.title, { min: 6, max: 120, name: 'Başlık' }),
      body: longStr(body.body, { min: 20, max: 2000, name: 'Metin' }),
      category: oneOf(body.category, ANN_CATEGORIES, 'Kategori'),
      importance: oneOf(body.importance, IMPORTANCE, 'Önem derecesi'),
      until,
    };
  }
  const manageable = (u, id) => {
    const a = data.announcements.find((x) => x.id === id && !x.removed);
    if (!a) throw notFound('Duyuru bulunamadı.');
    if (a.publishedBy !== u.id && !(u.publishesAs && a.source === u.publishesAs)) throw forbidden('Yalnızca duyuruyu yayımlayan birim düzenleyebilir.');
    return a;
  };
  function createAnnouncement(actor, body) {
    const u = requireFeature(actor, 'announcements.publish');
    const f = annFields(body);
    rate(u.id, 'announce', 20, DAY);
    const a = { id: newId(), ...f, source: u.publishesAs || 'Avlu', publishedAt: now(), publishedBy: u.id };
    data.announcements.push(a);
    const tag = f.importance === 'kritik' ? 'Önemli duyuru' : 'Yeni duyuru';
    for (const x of data.users) if (x.follows?.includes(a.category)) notify(x.id, 'ann', `${tag} (${a.category}): ${a.title}`, `/duyurular/${a.id}`, u.id);
    store.save();
    return listAnnouncements(u.id).find((x) => x.id === a.id);
  }
  function updateAnnouncement(actor, id, body) {
    const u = requireFeature(actor, 'announcements.publish');
    const a = manageable(u, id);
    Object.assign(a, annFields(body), { editedAt: now() });
    store.save();
    return listAnnouncements(u.id).find((x) => x.id === a.id) || null;
  }
  function removeAnnouncement(actor, id) {
    const u = requireFeature(actor, 'announcements.publish');
    const a = manageable(u, id);
    Object.assign(a, { removed: true, removedAt: now(), removedBy: u.id });
    store.save();
    return { ok: true };
  }

  /*
   * Okulun sitesindeki duyurular (server/providers/pau-duyuru.js). Avlu'da yayımlanmaz, düzenlenmez;
   * kaynağıyla ve okulun sayfasına bağlantıyla gösterilir. Bağlantı yoksa ya da site yanıt vermezse
   * son bilinen kopya döner ve `source.error` nedenini söyler.
   */
  const schoolItem = (u, it) => ({
    id: `okul-${it.slug}`, slug: it.slug, title: it.title, category: it.category || 'Genel', url: it.url,
    publishedAt: it.detail?.addedAt || it.date, updatedAt: it.detail?.updatedAt && it.detail.updatedAt > (it.detail.addedAt || 0) + 3600000 ? it.detail.updatedAt : null,
    excerpt: it.detail ? schoolExcerpt(it.detail.blocks) : null, files: it.detail ? it.detail.links.filter((l) => l.file).length : 0,
    followed: !!u?.follows?.includes(it.category),
  });
  async function schoolAnnouncements(actor) {
    if (!school) return { available: false, items: [] };
    const u = actor ? userById(actor) : null;
    const items = await school.list();
    return { available: true, source: school.status(), items: items.map((it) => schoolItem(u, it)) };
  }
  async function schoolAnnouncement(actor, slug) {
    if (!school) throw notFound('Okulun duyuruları bu kurulumda bağlı değil.');
    const it = await school.detail(String(slug || ''));
    if (!it) throw notFound('Bu duyuru okulun son duyuruları arasında yok.');
    const u = actor ? userById(actor) : null;
    return { ...schoolItem(u, it), source: school.status(),
      blocks: it.detail?.blocks || null, links: it.detail?.links || [], images: it.detail?.images || 0 };
  }

  function setFollows(actor, cats) {
    const u = requireFeature(actor, 'announcements.follow');
    if (!Array.isArray(cats)) throw bad('Kategori listesi bekleniyor.');
    u.follows = [...new Set(cats)].filter((c) => ANN_CATEGORIES.includes(c));
    let task = null;
    if (u.follows.length >= 2) task = completeTask(data, { userId: u.id, taskId: 'follow', now: now(), newId });
    store.save();
    return { follows: u.follows, award: task?.entry || null };
  }

  /* ---------- takas ---------- */
  /*
   * Durumlar ve geçişler (her geçiş yalnızca aşağıdaki kişiye açıktır; sunucu her seferinde kontrol eder):
   *
   * İlan:   open ──kabul──> reserved ──iki onay──> done
   *           ^                │
   *           └────iptal───────┘          open | reserved ──kaldır──> removed   (sahibi ya da moderatör)
   *
   * Teklif: pending ──kabul (sahibi)──> accepted ──iki onay──> done
   *         pending ──geri çek (teklif veren)──> withdrawn
   *         pending ──reddet (sahibi)──> declined
   *         pending ──başka teklif kabul edildi──> set_aside ──o takas iptal edildi──> pending
   *         accepted ──iptal (taraflardan biri)──> cancelled
   *         pending | set_aside | accepted ──ilan kaldırıldı ya da başka takas tamamlandı──> closed
   *
   * Yeniden teklif: teklifini geri çeken ya da takası kendisi iptal eden öğrenci yeniden teklif verebilir;
   * ilan sahibinin reddettiği ya da iptal ettiği öğrenci aynı ilana yeniden teklif veremez.
   */
  const CONDITIONS = ['Yeni gibi', 'İyi', 'Kullanılmış'];
  const offersOf = (listingId) => data.offers.filter((o) => o.listingId === listingId);
  const close = (o, status, by, reason = null) => { o.status = status; o.closedBy = by; o.closedReason = reason; o.closedAt = now(); };

  function offerBlocked(l, uid) {
    const mine = offersOf(l.id).filter((o) => o.fromId === uid);
    if (mine.some((o) => o.status === 'declined')) return 'İlan sahibi bu ilan için teklifini reddetti.';
    if (mine.some((o) => o.status === 'cancelled' && o.closedBy === 'owner')) return 'İlan sahibi bu takası iptal etti; aynı ilana yeniden teklif veremezsin.';
    if (mine.some((o) => ['pending', 'set_aside', 'accepted'].includes(o.status))) return 'Bu ilana zaten açık bir teklifin var.';
    return null;
  }

  function listingView(l, uid) {
    const owner = !!uid && l.ownerId === uid;
    const mine = uid ? offersOf(l.id).filter((o) => o.fromId === uid).sort((a, b) => b.createdAt - a.createdAt) : [];
    const v = {
      id: l.id, title: l.title, category: l.category, condition: l.condition, wants: l.wants, desc: l.desc, art: l.art,
      photos: (l.photos || []).map((p) => photos.url(p)).filter(Boolean),
      createdAt: l.createdAt, status: l.status, owner: publicPerson(l.ownerId), isMine: owner,
      offerCount: offersOf(l.id).filter((o) => o.status === 'pending').length,
      myOffer: mine[0] ? offerView(mine[0], uid) : null,
      // Arayüz yalnızca gösterir; aynı koşullar ilgili işlemlerde sunucuda yeniden kontrol edilir.
      offerBlock: !uid || owner ? null : l.status !== 'open' ? 'Bu ilan şu an teklif kabul etmiyor.' : offerBlocked(l, uid),
      canRemove: owner && (l.status === 'open' || l.status === 'reserved'),
      // Kabul edilmiş bir takasın şartları sonradan değişmesin: yalnızca açık ilan düzenlenir.
      canEdit: owner && l.status === 'open',
      editedAt: l.editedAt || null,
    };
    if (owner) v.offers = offersOf(l.id).sort((a, b) => a.createdAt - b.createdAt).map((o) => offerView(o, uid));
    return v;
  }

  function offerView(o, uid) {
    const l = data.listings.find((x) => x.id === o.listingId);
    const isOwner = l.ownerId === uid, isFrom = o.fromId === uid;
    const v = {
      id: o.id, listingId: o.listingId, message: o.message, status: o.status, createdAt: o.createdAt,
      closedBy: o.closedBy || null, closedReason: o.closedReason || null, from: publicPerson(o.fromId),
      confirmedByMe: o.confirmedBy.includes(uid), confirmedCount: o.confirmedBy.length,
      canAccept: isOwner && o.status === 'pending' && l.status === 'open',
      canDecline: isOwner && o.status === 'pending',
      canWithdraw: isFrom && (o.status === 'pending' || o.status === 'set_aside'),
      canCancel: (isOwner || isFrom) && o.status === 'accepted',
      canConfirm: (isOwner || isFrom) && o.status === 'accepted' && !o.confirmedBy.includes(uid),
      // Takas mesajları: yalnızca iki taraf; kabul edilmiş takasta yazılır, sonra yalnızca okunur.
      canMessage: (isOwner || isFrom) && o.status === 'accepted',
      messageCount: (isOwner || isFrom) && SWAP_THREAD.includes(o.status) ? data.swapMessages.filter((m) => m.offerId === o.id && !m.removed).length : 0,
    };
    // İletişim bilgisi yalnızca kabul edilmiş ya da tamamlanmış bir takasta ve yalnızca iki tarafa açılır.
    // Reddedilen, geri çekilen ya da iptal edilen tekliflerde kapalı kalır.
    if ((o.status === 'accepted' || o.status === 'done') && (isOwner || isFrom)) {
      const other = userById(isFrom ? l.ownerId : o.fromId);
      v.contact = other ? { name: `${other.firstName} ${other.lastName}`.trim(), email: other.email || null } : { name: 'Silinmiş hesap', email: null };
    }
    return v;
  }

  function listListings(actor, { category } = {}) {
    return data.listings.filter((l) => l.status === 'open' || l.status === 'reserved')
      .filter((l) => !category || l.category === category)
      .sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.createdAt - a.createdAt)
      .map((l) => listingView(l, actor));
  }
  function getListing(actor, id) {
    const l = data.listings.find((x) => x.id === id);
    if (!l || l.status === 'removed') throw notFound('İlan bulunamadı ya da kaldırıldı.');
    return listingView(l, actor);
  }

  function createListing(actor, body) {
    const u = requireFeature(actor, 'swap.create');
    const active = data.listings.filter((l) => l.ownerId === u.id && (l.status === 'open' || l.status === 'reserved')).length;
    if (active >= 3) throw conflict('Aynı anda en fazla 3 açık ilanın olabilir. Yeni ilan için önce birini kaldır ya da takası tamamla.');
    const l = {
      id: newId(), ownerId: u.id, createdAt: now(), status: 'open',
      title: str(body.title, { min: 3, max: 70, name: 'Başlık' }),
      category: oneOf(body.category, SWAP_CATEGORIES, 'Kategori'),
      condition: oneOf(body.condition, CONDITIONS, 'Durum'),
      wants: str(body.wants, { min: 2, max: 120, name: 'Karşılığında' }),
      desc: longStr(body.desc ?? '', { min: 0, max: 600, name: 'Açıklama' }),
      art: { icon: ['book', 'calc', 'cable', 'lamp', 'plant', 'ball', 'headphones'].includes(body.art?.icon) ? body.art.icon : 'box' },
    };
    // Fotoğraflar isteğe bağlı. Önce hepsi doğrulanır, sonra kaydedilir: biri hatalıysa hiçbiri yazılmaz.
    const raw = body.photos ?? [];
    if (!Array.isArray(raw)) throw bad('Fotoğraflar okunamadı.');
    if (raw.length > PHOTO_MAX) throw bad(`Bir ilana en fazla ${PHOTO_MAX} fotoğraf eklenebilir.`);
    const parsed = raw.map((d, i) => {
      try { return parsePhoto(d); } catch (e) { throw bad(raw.length > 1 ? `${i + 1}. fotoğraf: ${e.message}` : e.message); }
    });
    // Hız sınırı doğrulamadan sonra sayılır: formu hatalı gönderen öğrenci günlük hakkını boşa harcamasın.
    rate(u.id, 'listing', 5, DAY);
    l.photos = parsed.map(({ mime, bytes }) => { const id = newId(); photos.save(id, mime, bytes); return id; });
    data.listings.push(l);
    store.save();
    return listingView(l, u.id);
  }

  /** Bir ilan fotoğrafı. Kaldırılan ilanın fotoğrafı yalnızca moderatöre açıktır (şikâyeti inceleyebilsin). */
  function photo(actor, photoId) {
    // İlan fotoğrafı ya da ders notu eki. Kaldırılan içeriğin dosyası yalnızca moderatöre açıktır.
    const l = data.listings.find((x) => x.photos?.includes(photoId));
    const p = !l && data.posts.find((x) => x.files?.some((f) => f.id === photoId));
    const owner = l || p;
    if (!owner || !photos.read) throw notFound('Dosya bulunamadı.');
    if (owner.status === 'removed' && !userById(actor)?.roles?.includes('moderator')) throw notFound('Dosya bulunamadı.');
    const f = photos.read(photoId);
    if (!f) throw notFound('Dosya bulunamadı.');
    return p ? { ...f, name: p.files.find((x) => x.id === photoId).name } : f;
  }

  function removeListing(actor, listingId) {
    const u = mustUser(actor);
    const l = data.listings.find((x) => x.id === listingId);
    if (!l || l.status === 'removed') throw notFound('İlan bulunamadı ya da zaten kaldırılmış.');
    if (l.ownerId !== u.id) throw forbidden('Yalnızca ilan sahibi ilanı kaldırabilir.');
    if (l.status === 'done') throw conflict('Tamamlanan takaslar geçmişte kalır; kaldırılamaz.');
    l.status = 'removed'; l.removedBy = 'owner'; l.removedAt = now();
    for (const o of offersOf(l.id)) {
      if (!['pending', 'set_aside', 'accepted'].includes(o.status)) continue;
      close(o, 'closed', 'owner', 'listing_removed');
      notify(o.fromId, 'swap', `Teklif verdiğin "${l.title}" ilanı sahibi tarafından kaldırıldı.`, null);
    }
    store.save();
    return { ok: true };
  }

  function makeOffer(actor, listingId, message) {
    const u = requireFeature(actor, 'swap.offer');
    const l = data.listings.find((x) => x.id === listingId);
    if (!l || l.status !== 'open') throw conflict('Bu ilan şu an teklif kabul etmiyor.');
    if (l.ownerId === u.id) throw bad('Kendi ilanına teklif veremezsin.');
    const blocked = offerBlocked(l, u.id);
    if (blocked) throw conflict(blocked);
    const text = str(message, { min: 5, max: 300, name: 'Teklif mesajı' });
    rate(u.id, 'offer', 10, DAY);
    const o = { id: newId(), listingId, fromId: u.id, message: text, status: 'pending', createdAt: now(), confirmedBy: [] };
    data.offers.push(o);
    notify(l.ownerId, 'swap', `${nameOf(u.id)}, "${l.title}" ilanına teklif verdi.`, `/takas/${l.id}`);
    store.save();
    return listingView(l, u.id);
  }

  /** Teklifi ve ilanını bulur; teklif yoksa ya da ilan kaldırılmışsa hata. */
  function offerAndListing(offerId) {
    const o = data.offers.find((x) => x.id === offerId);
    if (!o) throw notFound('Teklif bulunamadı.');
    const l = data.listings.find((x) => x.id === o.listingId);
    if (!l || l.status === 'removed') throw conflict('Bu ilan kaldırıldı.');
    return { o, l };
  }

  function withdrawOffer(actor, offerId) {
    const u = mustUser(actor);
    const { o, l } = offerAndListing(offerId);
    if (o.fromId !== u.id) throw forbidden('Yalnızca teklifi veren kişi geri çekebilir.');
    if (o.status !== 'pending' && o.status !== 'set_aside') throw conflict(o.status === 'accepted' ? 'Kabul edilmiş bir teklif geri çekilemez; takası iptal edebilirsin.' : 'Bu teklif artık geri çekilemez.');
    close(o, 'withdrawn', 'offerer');
    store.save();
    return listingView(l, u.id);
  }

  function declineOffer(actor, offerId) {
    const u = mustUser(actor);
    const { o, l } = offerAndListing(offerId);
    if (l.ownerId !== u.id) throw forbidden('Yalnızca ilan sahibi teklif reddedebilir.');
    if (o.status !== 'pending') throw conflict('Yalnızca yanıt bekleyen bir teklif reddedilebilir.');
    close(o, 'declined', 'owner');
    notify(o.fromId, 'swap', `"${l.title}" ilanına verdiğin teklif reddedildi.`, `/takas/${l.id}`);
    store.save();
    return listingView(l, u.id);
  }

  function acceptOffer(actor, offerId) {
    const u = mustUser(actor);
    const { o, l } = offerAndListing(offerId);
    if (l.ownerId !== u.id) throw forbidden('Yalnızca ilan sahibi teklif kabul edebilir.');
    if (o.status !== 'pending' || l.status !== 'open') throw conflict('Bu teklif artık kabul edilemez.');
    o.status = 'accepted'; o.acceptedAt = now(); o.confirmedBy = [];
    l.status = 'reserved'; l.reservedOfferId = o.id;
    // Diğer bekleyen teklifler kapanmaz, bekletilir: bu takas iptal olursa yeniden değerlendirilir.
    for (const x of offersOf(l.id)) if (x.id !== o.id && x.status === 'pending') x.status = 'set_aside';
    notify(o.fromId, 'swap', `"${l.title}" için teklifin kabul edildi. İletişim bilgileri ikinize de açıldı.`, `/takas/${l.id}`);
    store.save();
    return listingView(l, u.id);
  }

  function cancelSwap(actor, offerId) {
    const u = mustUser(actor);
    const { o, l } = offerAndListing(offerId);
    const by = u.id === l.ownerId ? 'owner' : u.id === o.fromId ? 'offerer' : null;
    if (!by) throw forbidden('Bu takasın tarafı değilsin.');
    if (o.status !== 'accepted') throw conflict(o.status === 'done' ? 'Tamamlanan bir takas iptal edilemez.' : 'Yalnızca kabul edilmiş bir takas iptal edilebilir.');
    close(o, 'cancelled', by);
    o.confirmedBy = [];
    l.status = 'open'; l.reservedOfferId = null;
    // Bekletilen teklifler yeniden yanıt bekler.
    for (const x of offersOf(l.id)) if (x.status === 'set_aside') x.status = 'pending';
    notify(by === 'owner' ? o.fromId : l.ownerId, 'swap', `"${l.title}" takası karşı tarafça iptal edildi.`, `/takas/${l.id}`);
    store.save();
    return listingView(l, u.id);
  }

  function confirmSwap(actor, offerId) {
    const u = mustUser(actor);
    const { o, l } = offerAndListing(offerId);
    if (![o.fromId, l.ownerId].includes(u.id)) throw forbidden('Bu takasın tarafı değilsin.');
    if (o.status !== 'accepted') throw conflict('Yalnızca kabul edilmiş bir takas onaylanabilir.');
    if (!o.confirmedBy.includes(u.id)) o.confirmedBy.push(u.id);
    const other = u.id === l.ownerId ? o.fromId : l.ownerId;
    let mine = null;
    if (o.confirmedBy.length === 2) {
      o.status = 'done'; o.doneAt = now();
      l.status = 'done';
      for (const x of offersOf(l.id)) if (x.status === 'set_aside' || x.status === 'pending') close(x, 'closed', 'system', 'other_done');
      for (const [a, b] of [[o.fromId, l.ownerId], [l.ownerId, o.fromId]]) {
        const r = award(data, { userId: a, rule: 'swap_completed', ref: o.id, pairWith: b, now: now(), newId });
        if (r && a === u.id) mine = r.entry;
      }
      notify(other, 'swap', `"${l.title}" takası tamamlandı. Katkı kartına işlendi.`, `/takas/${l.id}`);
    } else {
      notify(other, 'swap', `Karşı taraf "${l.title}" takasının gerçekleştiğini onayladı. Sen de onaylayınca tamamlanır.`, `/takas/${l.id}`);
    }
    store.save();
    return { offer: offerView(o, u.id), listing: listingView(l, u.id), award: mine };
  }

  /*
   * Takas mesajları. Teklif kabul edilince iki taraf buluşma yerini ve saatini uygulama içinde konuşur;
   * e-posta ya da telefon paylaşmak gerekmez. Yalnızca iki taraf okur. Takas tamamlanınca ya da iptal edilince
   * konuşma salt okunur kalır. Karşı taraf bir mesajı şikâyet edebilir; moderatör yalnızca o mesajı görür.
   */
  data.swapMessages ||= [];
  const SWAP_THREAD = ['accepted', 'done', 'cancelled'];
  function swapParty(actor, offerId) {
    const u = mustUser(actor);
    const o = data.offers.find((x) => x.id === offerId);
    const l = o && data.listings.find((x) => x.id === o.listingId);
    if (!o || !l || (u.id !== o.fromId && u.id !== l.ownerId)) throw notFound('Konuşma bulunamadı.');
    if (!SWAP_THREAD.includes(o.status)) throw conflict('Mesajlaşma, teklif kabul edilince açılır.');
    return { u, o, l, other: u.id === l.ownerId ? o.fromId : l.ownerId };
  }
  function swapMessages(actor, offerId) {
    const { u, o } = swapParty(actor, offerId);
    const messages = data.swapMessages.filter((m) => m.offerId === o.id).sort((a, b) => a.createdAt - b.createdAt)
      .map((m) => (m.removed ? { id: m.id, removed: true, createdAt: m.createdAt } : { id: m.id, body: m.body, createdAt: m.createdAt, isMine: m.authorId === u.id, author: publicPerson(m.authorId) }));
    return { open: o.status === 'accepted', messages };
  }
  function postSwapMessage(actor, offerId, body) {
    const { u, o, l, other } = swapParty(actor, offerId);
    if (o.status !== 'accepted') throw conflict('Bu takas kapandı; konuşma artık yalnızca okunabilir.');
    const text = longStr(body, { min: 1, max: 500, name: 'Mesaj' });
    rate(u.id, 'swap_message', 30, 3600000);
    data.swapMessages.push({ id: newId(), offerId: o.id, authorId: u.id, body: text, createdAt: now() });
    // Aynı konuşmada art arda gelen mesajlar için tek okunmamış bildirim yeter.
    const link = `/takas/${l.id}`;
    if (!data.notifications.some((n) => n.userId === other && !n.read && n.kind === 'swap' && n.link === link && n.text.startsWith('Takas mesajı'))) {
      notify(other, 'swap', `Takas mesajı: ${nameOf(u.id)}, "${l.title}" takası hakkında yazdı.`, link);
    }
    store.save();
    return swapMessages(u.id, o.id);
  }

  /** İlanı düzenler (yalnızca sahibi, yalnızca açıkken). Bekleyen teklif verenlere ilanın değiştiği bildirilir. */
  function updateListing(actor, listingId, body) {
    const u = mustUser(actor);
    body = body && typeof body === 'object' ? body : {};
    const l = data.listings.find((x) => x.id === listingId);
    if (!l || l.status === 'removed') throw notFound('İlan bulunamadı ya da kaldırılmış.');
    if (l.ownerId !== u.id) throw forbidden('Yalnızca ilan sahibi ilanı düzenleyebilir.');
    if (l.status !== 'open') throw conflict('Bir teklif kabul edildiği için ilan düzenlenemez. Takası iptal edersen yeniden düzenleyebilirsin.');
    const next = {
      title: str(body.title, { min: 3, max: 70, name: 'Başlık' }),
      category: oneOf(body.category, SWAP_CATEGORIES, 'Kategori'),
      condition: oneOf(body.condition, CONDITIONS, 'Durum'),
      wants: str(body.wants, { min: 2, max: 120, name: 'Karşılığında' }),
      desc: longStr(body.desc ?? '', { min: 0, max: 600, name: 'Açıklama' }),
    };
    const changed = Object.keys(next).some((k) => next[k] !== l[k]);
    if (!changed) return listingView(l, u.id);
    rate(u.id, 'edit', 30, DAY);
    Object.assign(l, next, { editedAt: now() });
    for (const o of offersOf(l.id)) if (o.status === 'pending') notify(o.fromId, 'swap', `Teklif verdiğin "${l.title}" ilanı güncellendi. Değişikliklere göz at.`, `/takas/${l.id}`);
    store.save();
    return listingView(l, u.id);
  }

  /* ---------- yardımlaşma ---------- */
  function postView(p, uid, full = false) {
    const responses = data.responses.filter((r) => r.postId === p.id && !r.removed);
    const chosen = responses.find((r) => r.id === p.resolvedResponseId);
    const v = {
      id: p.id, type: p.type, title: p.title, body: p.body, course: p.course, createdAt: p.createdAt, status: p.status,
      meet: p.meet || null, author: publicPerson(p.authorId), isMine: p.authorId === uid,
      responseCount: responses.length, useful: p.usefulBy?.length || 0, markedUseful: !!uid && !!p.usefulBy?.includes(uid),
      resolvedWith: chosen ? publicPerson(chosen.authorId) : null,
      editedAt: p.editedAt || null,
      files: (p.files || []).map((f) => ({ name: f.name, mime: f.mime, size: f.size, url: photos.url(f.id) })).filter((f) => f.url),
      // Açık gönderiyi yazarı düzenler ya da siler; çözülmüş talep kayıt olarak kalır.
      canEdit: p.authorId === uid && p.status === 'open',
    };
    if (full) v.responses = responses.sort((a, b) => a.createdAt - b.createdAt).map((r) => ({
      id: r.id, body: r.body, createdAt: r.createdAt, author: publicPerson(r.authorId), isMine: r.authorId === uid,
      chosen: p.resolvedResponseId === r.id,
      canDelete: r.authorId === uid && p.resolvedResponseId !== r.id,
    }));
    return v;
  }

  function listPosts(actor, { type, course } = {}) {
    return data.posts.filter((p) => p.status !== 'removed').filter((p) => !type || p.type === type).filter((p) => !course || p.course === course)
      .sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.createdAt - a.createdAt)
      .map((p) => postView(p, actor));
  }
  function getPost(actor, id) {
    const p = data.posts.find((x) => x.id === id);
    if (!p || p.status === 'removed') throw notFound('Gönderi bulunamadı ya da kaldırıldı.');
    return postView(p, actor, true);
  }

  function createPost(actor, body) {
    // Giriş yapmamış ziyaretçi önce "giriş yap" yanıtını alsın; tür doğrulaması ondan sonra.
    const u = requireFeature(actor, body.type === 'calisma' ? 'help.studygroup' : 'help.post');
    const type = oneOf(body.type, POST_TYPES, 'Gönderi türü');
    const p = {
      id: newId(), type, authorId: u.id, createdAt: now(), status: 'open', usefulBy: [],
      title: str(body.title, { min: 6, max: 110, name: 'Başlık' }),
      body: longStr(body.body ?? '', { min: type === 'not' ? 0 : 10, max: 1500, name: 'Açıklama' }),
      course: str(body.course, { min: 2, max: 40, name: 'Ders' }),
    };
    if (type === 'calisma') p.meet = str(body.meet, { min: 3, max: 80, name: 'Buluşma' });
    // Ekler yalnızca ders notlarında. Önce hepsi doğrulanır, sonra kaydedilir.
    const raw = body.files ?? [];
    if (!Array.isArray(raw)) throw bad('Dosyalar okunamadı.');
    if (raw.length && type !== 'not') throw bad('Dosya yalnızca ders notlarına eklenebilir.');
    if (raw.length > NOTE_FILES_MAX) throw bad(`Bir nota en fazla ${NOTE_FILES_MAX} dosya eklenebilir.`);
    const parsed = raw.map((f, i) => { try { return parseAttachment(f); } catch (e) { throw bad(raw.length > 1 ? `${i + 1}. dosya: ${e.message}` : e.message); } });
    rate(u.id, 'post', 6, DAY);
    if (parsed.length) p.files = parsed.map((f) => { const id = newId(); photos.save(id, f.mime, f.bytes); return { id, name: f.name, mime: f.mime, size: f.bytes.length }; });
    data.posts.push(p);
    store.save();
    return postView(p, u.id, true);
  }

  /** Gönderiyi düzenler: yalnızca yazarı, yalnızca açıkken. Tür değişmez. */
  function updatePost(actor, postId, body) {
    const u = mustUser(actor);
    body = body && typeof body === 'object' ? body : {};
    const p = data.posts.find((x) => x.id === postId);
    if (!p || p.status === 'removed') throw notFound('Gönderi bulunamadı ya da kaldırıldı.');
    if (p.authorId !== u.id) throw forbidden('Yalnızca gönderiyi açan kişi düzenleyebilir.');
    if (p.status !== 'open') throw conflict('Kapatılmış gönderi düzenlenemez.');
    const next = {
      title: str(body.title, { min: 6, max: 110, name: 'Başlık' }),
      body: longStr(body.body ?? '', { min: p.type === 'not' ? 0 : 10, max: 1500, name: 'Açıklama' }),
      course: str(body.course, { min: 2, max: 40, name: 'Ders' }),
    };
    if (p.type === 'calisma') next.meet = str(body.meet, { min: 3, max: 80, name: 'Buluşma' });
    if (Object.keys(next).some((k) => next[k] !== p[k])) {
      rate(u.id, 'edit', 30, DAY);
      Object.assign(p, next, { editedAt: now() });
      store.save();
    }
    return postView(p, u.id, true);
  }

  /** Gönderiyi siler: yalnızca yazarı, yalnızca açıkken (çözülmüş talepler ve onlardan kazanılan puan kalır). */
  function deletePost(actor, postId) {
    const u = mustUser(actor);
    const p = data.posts.find((x) => x.id === postId);
    if (!p || p.status === 'removed') throw notFound('Gönderi bulunamadı ya da kaldırıldı.');
    if (p.authorId !== u.id) throw forbidden('Yalnızca gönderiyi açan kişi silebilir.');
    if (p.status !== 'open') throw conflict('Çözülmüş bir talep silinemez; yardım edenin katkısı kayıtlı kalır.');
    Object.assign(p, { status: 'removed', removedBy: 'author', removedAt: now() });
    store.save();
    return { ok: true };
  }

  /** Yanıtı siler: yalnızca yazarı. Seçilmiş (puan kazandırmış) yanıt silinemez. */
  function deleteResponse(actor, responseId) {
    const u = mustUser(actor);
    const r = data.responses.find((x) => x.id === responseId && !x.removed);
    if (!r) throw notFound('Yanıt bulunamadı.');
    if (r.authorId !== u.id) throw forbidden('Yalnızca kendi yanıtını silebilirsin.');
    const p = data.posts.find((x) => x.id === r.postId);
    if (p?.resolvedResponseId === r.id) throw conflict('Seçilmiş bir yanıt silinemez.');
    Object.assign(r, { removed: true, removedBy: 'author', removedAt: now() });
    store.save();
    return p && p.status !== 'removed' ? postView(p, u.id, true) : { ok: true };
  }

  function respond(actor, postId, text) {
    const u = requireFeature(actor, 'help.respond');
    rate(u.id, 'respond', 20, 3600000);
    const p = data.posts.find((x) => x.id === postId);
    if (!p || p.status === 'removed') throw notFound('Gönderi bulunamadı.');
    if (p.status !== 'open') throw conflict('Bu gönderi kapatıldı.');
    const r = { id: newId(), postId, authorId: u.id, body: longStr(text, { min: 4, max: 1000, name: 'Mesaj' }), createdAt: now() };
    data.responses.push(r);
    notify(p.authorId, 'help', `${nameOf(u.id)}, "${p.title}" gönderine yanıt yazdı.`, `/yardim/${p.id}`, u.id);
    store.save();
    return postView(p, u.id, true);
  }

  function resolve(actor, postId, responseId) {
    const u = mustUser(actor);
    const p = data.posts.find((x) => x.id === postId);
    if (!p) throw notFound('Gönderi bulunamadı.');
    if (p.authorId !== u.id) throw forbidden('Yalnızca gönderiyi açan kişi kapatabilir.');
    if (p.status !== 'open') throw conflict('Bu gönderi zaten kapatıldı.');
    if (!['yardim', 'soru'].includes(p.type)) throw bad('Bu gönderi türü çözüldü olarak kapatılamaz.');
    let helperAward = null;
    if (responseId) {
      const r = data.responses.find((x) => x.id === responseId && x.postId === p.id && !x.removed);
      if (!r) throw notFound('Cevap bulunamadı.');
      if (r.authorId === u.id) throw bad('Kendi cevabını seçemezsin.');
      p.resolvedResponseId = r.id;
      const rule = p.type === 'yardim' ? 'help_resolved' : 'answer_accepted';
      helperAward = award(data, { userId: r.authorId, rule, ref: p.id, pairWith: u.id, now: now(), newId });
      const pts = helperAward?.entry?.points;
      notify(r.authorId, 'help', `${nameOf(u.id)}, "${p.title}" için ${p.type === 'soru' ? 'cevabını kabul etti' : 'sorununu çözenin sen olduğunu söyledi'}.${pts ? ` +${pts} puan.` : ''}`, `/yardim/${p.id}`);
      if (rule === 'help_resolved') completeTask(data, { userId: r.authorId, taskId: 'first_help', now: now(), newId });
    }
    p.status = 'resolved'; p.resolvedAt = now();
    store.save();
    return { post: postView(p, u.id, true), helperAwarded: helperAward?.entry ? { points: helperAward.entry.points, note: helperAward.entry.note } : null };
  }

  function markUseful(actor, postId) {
    const u = requireFeature(actor, 'help.respond');
    const p = data.posts.find((x) => x.id === postId);
    // Kaldırılmış bir not işaretlenip puan kazandıramaz.
    if (!p || p.type !== 'not' || p.status === 'removed') throw notFound('Not bulunamadı.');
    p.usefulBy ||= [];
    if (p.authorId === u.id) throw bad('Kendi notunu işaretleyemezsin.');
    if (p.usefulBy.includes(u.id)) throw conflict('Bu notu zaten işaretledin.');
    p.usefulBy.push(u.id);
    if (p.usefulBy.length >= 3) {
      const r = award(data, { userId: p.authorId, rule: 'note_useful', ref: p.id, now: now(), newId });
      if (r?.entry.points) notify(p.authorId, 'help', `"${p.title}" notun üç öğrencinin işine yaradı. +${r.entry.points} puan.`, `/yardim/${p.id}`);
    }
    store.save();
    return postView(p, u.id, true);
  }

  /* ---------- şikâyet ve moderasyon ---------- */
  function target(type, id) {
    if (type === 'listing') {
      const l = data.listings.find((x) => x.id === id);
      return l && { ownerId: l.ownerId, removed: l.status === 'removed', kind: 'Takas ilanı', title: l.title, text: `${l.desc || ''} Karşılığında: ${l.wants}`.trim(), link: `/takas/${l.id}` };
    }
    if (type === 'post') {
      const p = data.posts.find((x) => x.id === id);
      return p && { ownerId: p.authorId, removed: p.status === 'removed', kind: 'Yardımlaşma gönderisi', title: p.title, text: p.body, link: `/yardim/${p.id}` };
    }
    if (type === 'response') {
      const r = data.responses.find((x) => x.id === id);
      const p = r && data.posts.find((x) => x.id === r.postId);
      return r && { ownerId: r.authorId, removed: !!r.removed, kind: 'Yanıt', title: p ? `"${p.title}" gönderisine yanıt` : 'Yanıt', text: r.body, link: p ? `/yardim/${p.id}` : null };
    }
    if (type === 'event_message') {
      const m = data.eventMessages.find((x) => x.id === id);
      const e = m && data.events.find((x) => x.id === m.eventId);
      return m && { ownerId: m.authorId, removed: !!m.removed, kind: 'Etkinlik mesajı', title: e ? `"${e.title}" etkinliğinin altında` : 'Etkinlik mesajı', text: m.body, link: e ? `/etkinlikler/${e.slug}` : null };
    }
    if (type === 'swap_message') {
      const m = data.swapMessages.find((x) => x.id === id);
      const o = m && data.offers.find((x) => x.id === m.offerId);
      const l = o && data.listings.find((x) => x.id === o.listingId);
      return m && { ownerId: m.authorId, removed: !!m.removed, kind: 'Takas mesajı', title: l ? `"${l.title}" takasında` : 'Takas mesajı', text: m.body, link: null,
        // Mesajı yalnızca takasın iki tarafı görür; şikâyeti de yalnızca onlar edebilir.
        parties: o && l ? [o.fromId, l.ownerId] : [] };
    }
    if (type === 'event') {
      const e = data.events.find((x) => x.id === id && x.proposedBy);
      return e && { ownerId: e.proposedBy, removed: !!e.removed, kind: 'Öğrenci etkinliği', title: e.title, text: `${e.summary} (${e.place})`, link: `/etkinlikler/${e.slug}` };
    }
    return cv.reportTarget(type, id);
  }

  function createReport(actor, body) {
    const u = requireFeature(actor, 'reports.create');
    body = body && typeof body === 'object' ? body : {};
    const type = oneOf(body.targetType, REPORT_TYPES, 'Şikâyet edilen içerik türü');
    const reason = oneOf(body.reason, Object.keys(REPORT_REASONS), 'Şikâyet nedeni');
    const t = target(type, body.targetId);
    if (!t || t.removed) throw notFound('Şikâyet edilecek içerik bulunamadı.');
    if (t.ownerId === u.id) throw bad('Kendi içeriğini şikâyet edemezsin.');
    if (t.parties && !t.parties.includes(u.id)) throw notFound('Şikâyet edilecek içerik bulunamadı.');
    if (data.reports.some((r) => r.targetType === type && r.targetId === body.targetId && r.reporterId === u.id && r.status === 'open')) {
      throw conflict('Bu içeriği zaten şikâyet ettin; moderatörler inceliyor.');
    }
    rate(u.id, 'report', 10, DAY);
    data.reports.push({
      id: newId(), targetType: type, targetId: body.targetId, ownerId: t.ownerId, reporterId: u.id, reason,
      note: longStr(body.note ?? '', { min: 0, max: 300, name: 'Açıklama' }), status: 'open', createdAt: now(),
    });
    store.save();
    return { ok: true };
  }

  /** Bir içerikten kazanılmış ve henüz geri alınmamış puan kayıtları. */
  function pointsEarnedVia(type, id) {
    const reversed = new Set(data.ledger.filter((e) => e.rule === 'reversal').map((e) => e.ref));
    let entries = [];
    if (type === 'listing') {
      const offerIds = new Set(data.offers.filter((o) => o.listingId === id).map((o) => o.id));
      entries = data.ledger.filter((e) => e.rule === 'swap_completed' && offerIds.has(e.ref));
    } else if (type === 'post') {
      entries = data.ledger.filter((e) => e.ref === id && ['note_useful', 'help_resolved', 'answer_accepted'].includes(e.rule));
    } else if (type === 'response') {
      const r = data.responses.find((x) => x.id === id);
      const p = r && data.posts.find((x) => x.id === r.postId);
      if (p && p.resolvedResponseId === r.id) entries = data.ledger.filter((e) => e.ref === p.id && e.userId === r.authorId && ['help_resolved', 'answer_accepted'].includes(e.rule));
    } else if (type === 'event_message') {
      entries = []; // etkinlik mesajı puan kazandırmaz
    } else if (type === 'event') {
      entries = data.ledger.filter((e) => e.rule === 'event_checkin' && e.ref === id);
    } else if (type === 'swap_message') {
      entries = []; // takas mesajı puan kazandırmaz
    } else {
      entries = cv.earnedVia(type, id);
    }
    return entries.filter((e) => e.points > 0 && !reversed.has(e.id));
  }

  /*
   * Kullanıcı düzeyi moderasyon: uyarı ve geçici askı. Moderatör kişiyi kimliğiyle değil, şikâyet edilen içerik
   * üzerinden seçer (arayüze kullanıcı kimliği çıkmaz). Öğrenci 14 gün içinde bir kez itiraz edebilir; itiraza
   * kararı veren moderatör bakamaz.
   */
  const SANCTION_DAYS = [1, 3, 7, 30];
  const APPEAL_DAYS = 14;
  const sanctionView = (x) => ({
    id: x.id, kind: x.kind, reason: x.reason, createdAt: x.createdAt, until: x.until || null, liftedAt: x.liftedAt || null,
    active: x.kind === 'suspension' ? !x.liftedAt && x.until > now() : null,
    appeal: x.appeal ? { text: x.appeal.text, at: x.appeal.at, status: x.appeal.status, note: x.appeal.note || null } : null,
    canAppeal: !x.appeal && now() - x.createdAt < APPEAL_DAYS * DAY && !x.liftedAt,
  });

  function sanction(actor, body) {
    const u = requireFeature(actor, 'mod.review');
    body = body && typeof body === 'object' ? body : {};
    const type = oneOf(body.targetType, REPORT_TYPES, 'İçerik türü');
    const t = target(type, body.targetId);
    if (!t?.ownerId || !userById(t.ownerId)) throw notFound('İçeriğin sahibi bulunamadı.');
    if (t.ownerId === u.id) throw forbidden('Kendine yaptırım uygulayamazsın.');
    if (userById(t.ownerId).roles?.includes('moderator')) throw forbidden('Bir moderatör hakkındaki karar Öğrenci Konseyi\'ne bırakılır.');
    const kind = oneOf(body.kind, ['warning', 'suspension'], 'Karar türü');
    const reason = str(body.reason, { min: 5, max: 300, name: 'Gerekçe' });
    let until = null;
    if (kind === 'suspension') {
      const days = Number(body.days);
      if (!SANCTION_DAYS.includes(days)) throw bad(`Askı süresi ${SANCTION_DAYS.join(', ')} günden biri olmalı.`);
      const cur = activeSuspension(t.ownerId);
      until = Math.max(now(), cur?.until || 0) + days * DAY; // süren askının üstüne eklenir
    }
    const x = { id: newId(), userId: t.ownerId, kind, reason, until, createdAt: now(), by: u.id, targetType: type, targetId: body.targetId };
    data.sanctions.push(x);
    const when = until ? new Date(until).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' }) : '';
    notify(t.ownerId, 'mod', kind === 'warning'
      ? `Moderatör uyarısı: ${reason} Ayrıntı ve itiraz için katkı kartına bak.`
      : `Hesabın ${when} tarihine kadar askıya alındı: ${reason} Bu sürede yeni içerik ve teklif açamazsın. İtiraz için katkı kartına bak.`, '/ben');
    store.save();
    return { ok: true, until };
  }

  function appealSanction(actor, id, body) {
    const u = mustUser(actor);
    const x = data.sanctions.find((y) => y.id === id && y.userId === u.id);
    if (!x) throw notFound('Karar bulunamadı.');
    if (x.appeal) throw conflict('Bu karara zaten itiraz ettin.');
    if (x.liftedAt) throw conflict('Bu karar kaldırıldı.');
    if (now() - x.createdAt >= APPEAL_DAYS * DAY) throw conflict(`İtiraz süresi (${APPEAL_DAYS} gün) doldu.`);
    x.appeal = { text: longStr(body?.text, { min: 10, max: 600, name: 'İtiraz' }), at: now(), status: 'open' };
    for (const m of data.users) if (m.roles?.includes('moderator') && m.id !== x.by) notify(m.id, 'mod', 'Bir moderasyon kararına itiraz edildi.', '/moderasyon', u.id);
    store.save();
    return sanctionView(x);
  }

  function decideAppeal(actor, id, body) {
    const u = requireFeature(actor, 'mod.review');
    body = body && typeof body === 'object' ? body : {};
    const x = data.sanctions.find((y) => y.id === id);
    if (!x || x.appeal?.status !== 'open') throw conflict('Bu itiraz için karar verilmiş.');
    if (x.by === u.id) throw forbidden('Kararı veren moderatör itiraza bakamaz; başka bir moderatör bakmalı.');
    if (x.userId === u.id) throw forbidden('Kendi itirazına karar veremezsin.');
    if (body.action === 'accept') {
      x.appeal.status = 'accepted'; x.liftedAt = now();
      notify(x.userId, 'mod', `İtirazın kabul edildi; ${x.kind === 'suspension' ? 'askı kaldırıldı' : 'uyarı geri alındı'}.`, '/ben');
    } else if (body.action === 'reject') {
      x.appeal.note = str(body.note, { min: 5, max: 300, name: 'Gerekçe' });
      x.appeal.status = 'rejected';
      notify(x.userId, 'mod', `İtirazın reddedildi: ${x.appeal.note}`, '/ben');
    } else throw bad('Geçersiz karar.');
    x.appeal.decidedBy = u.id; x.appeal.decidedAt = now();
    store.save();
    return { ok: true };
  }

  function modQueue(actor) {
    requireFeature(actor, 'mod.review');
    const groups = new Map();
    for (const r of data.reports) {
      if (r.status !== 'open') continue;
      const key = `${r.targetType}:${r.targetId}`;
      if (!groups.has(key)) groups.set(key, { targetType: r.targetType, targetId: r.targetId, reports: [] });
      groups.get(key).reports.push(r);
    }
    const queue = [...groups.values()].map((g) => {
      const t = target(g.targetType, g.targetId) || { kind: 'Silinmiş içerik', title: '', text: '' };
      const reasons = {};
      for (const r of g.reports) reasons[r.reason] = (reasons[r.reason] || 0) + 1;
      return {
        targetType: g.targetType, targetId: g.targetId, kind: t.kind, title: t.title, text: t.text, link: t.link || null,
        owner: t.ownerId ? {
          ...publicPerson(t.ownerId), openReports: openReportsOf(t.ownerId),
          // Son 90 günde aldığı uyarı ve askılar (kaldırılanlar sayılmaz) ve süren askı.
          priorSanctions: data.sanctions.filter((x) => x.userId === t.ownerId && !x.liftedAt && x.createdAt > now() - 90 * DAY).length,
          suspendedUntil: activeSuspension(t.ownerId)?.until || null,
          canSanction: !!userById(t.ownerId) && t.ownerId !== actor && !userById(t.ownerId)?.roles?.includes('moderator'),
        } : null,
        count: g.reports.length, firstAt: Math.min(...g.reports.map((r) => r.createdAt)),
        // Arayüz karar düğmelerini göstermez; sunucu da modResolve içinde aynı kuralı uygular.
        mine: t.ownerId === actor || g.reports.some((r) => r.reporterId === actor),
        reasons: Object.entries(reasons).map(([k, n]) => ({ label: REPORT_REASONS[k], count: n })),
        notes: g.reports.filter((r) => r.note).map((r) => r.note),
        atStake: pointsEarnedVia(g.targetType, g.targetId).map((e) => ({ person: publicPerson(e.userId).name, label: RULES[e.rule].label, points: e.points })),
      };
    }).sort((a, b) => b.count - a.count || a.firstAt - b.firstAt);
    const recent = data.reports.filter((r) => r.status !== 'open').sort((a, b) => b.resolvedAt - a.resolvedAt).slice(0, 8).map((r) => ({
      kind: target(r.targetType, r.targetId)?.kind || 'İçerik', title: target(r.targetType, r.targetId)?.title || '', status: r.status, resolvedAt: r.resolvedAt,
    }));
    const appeals = data.sanctions.filter((x) => x.appeal?.status === 'open').sort((a, b) => a.appeal.at - b.appeal.at).map((x) => ({
      id: x.id, kind: x.kind, reason: x.reason, until: x.until, createdAt: x.createdAt, person: publicPerson(x.userId),
      appeal: x.appeal.text, appealAt: x.appeal.at, mine: x.by === actor || x.userId === actor,
    }));
    return { queue, recent, appeals };
  }

  function modResolve(actor, type, id, action) {
    const u = requireFeature(actor, 'mod.review');
    if (!REPORT_TYPES.includes(type)) throw bad('Geçersiz içerik türü.');
    if (action !== 'remove' && action !== 'dismiss') throw bad('Geçersiz karar.');
    const open = data.reports.filter((r) => r.targetType === type && r.targetId === id && r.status === 'open');
    if (!open.length) throw conflict('Bu içerik için açık şikâyet yok; başka bir moderatör karar vermiş olabilir.');
    const t = target(type, id);
    if (t?.ownerId === u.id) throw forbidden('Kendi içeriğin hakkındaki şikâyete karar veremezsin.');
    if (open.some((r) => r.reporterId === u.id)) throw forbidden('Kendi yaptığın şikâyete karar veremezsin; başka bir moderatör bakmalı.');
    const reversed = [];
    if (action === 'remove' && t && !t.removed) {
      // Önce puanları hesapla (içerik kaldırılınca bağlantılar kaybolmasın), sonra kaldır.
      for (const e of pointsEarnedVia(type, id)) {
        const r = award(data, { userId: e.userId, rule: 'reversal', ref: e.id, points: -e.points, now: now(), newId });
        if (r) { r.entry.note = `Kaldırılan içerikten kazanılmıştı: ${RULES[e.rule].label}`; reversed.push({ person: publicPerson(e.userId).name, points: e.points }); }
      }
      if (type === 'listing') {
        const l = data.listings.find((x) => x.id === id);
        l.status = 'removed'; l.removedBy = 'moderator'; l.removedAt = now();
        for (const o of offersOf(l.id)) if (['pending', 'set_aside', 'accepted'].includes(o.status)) close(o, 'closed', 'moderator', 'listing_removed');
      } else if (type === 'post') {
        data.posts.find((x) => x.id === id).status = 'removed';
      } else if (type === 'response') {
        data.responses.find((x) => x.id === id).removed = true;
      } else if (type === 'event_message') {
        Object.assign(data.eventMessages.find((x) => x.id === id), { removed: true, removedBy: 'moderator', removedAt: now() });
      } else if (type === 'event') {
        Object.assign(data.events.find((x) => x.id === id), { removed: true, removedBy: 'moderator', removedAt: now() });
      } else if (type === 'swap_message') {
        Object.assign(data.swapMessages.find((x) => x.id === id), { removed: true, removedBy: 'moderator', removedAt: now() });
      } else {
        cv.removeTarget(type, id);
      }
    }
    if (action === 'remove' && t && !t.removed && t.ownerId) {
      const lost = reversed.some((x) => x.person === nameOf(t.ownerId));
      notify(t.ownerId, 'mod', `${t.kind} kurallara aykırı bulunduğu için kaldırıldı${t.title ? `: "${t.title}"` : ''}.${lost ? ' Bu içerikten kazanılan puanlar geri alındı.' : ''}`, null);
    }
    for (const r of open) { r.status = action === 'remove' ? 'upheld' : 'dismissed'; r.resolvedBy = u.id; r.resolvedAt = now(); }
    store.save();
    return { resolved: open.length, reversed };
  }

  /**
   * Defter denetimi: kural ihlali kanıtı değil, moderatörün bakması gereken örüntüler.
   *  - Karşılıklı puan: iki öğrenci son 30 günde birbirinin yardımını ya da cevabını sık sık onaylamış.
   *  - Sınıra takılma: bir öğrencinin katkıları son 30 günde birden çok kez sınıra takılmış.
   */
  function modAudit(actor) {
    requireFeature(actor, 'mod.review');
    const t = now(), since = t - 30 * DAY;
    const edges = new Map(); // "veren>alan" -> sayı
    for (const e of data.ledger) {
      if (e.at < since || !e.pairWith || !['help_resolved', 'answer_accepted'].includes(e.rule)) continue;
      const k = `${e.pairWith}>${e.userId}`;
      edges.set(k, (edges.get(k) || 0) + 1);
    }
    const mutual = [], seen = new Set();
    for (const [k, n] of edges) {
      const [a, b] = k.split('>');
      const pair = [a, b].sort().join('|');
      if (seen.has(pair)) continue;
      const back = edges.get(`${b}>${a}`) || 0;
      if (back > 0 && n + back >= 3) { seen.add(pair); mutual.push({ a: publicPerson(a).name, b: publicPerson(b).name, aToB: n, bToA: back }); }
    }
    const cappedBy = new Map();
    for (const e of data.ledger) if (e.at >= since && e.note && e.rule !== 'reversal') cappedBy.set(e.userId, (cappedBy.get(e.userId) || 0) + 1);
    const capped = [...cappedBy].filter(([, n]) => n >= 2).map(([uid, n]) => ({ person: publicPerson(uid).name, count: n }));
    return { windowDays: 30, mutual, capped };
  }

  /* ---------- ana sayfa nabzı ---------- */
  function pulse(actor) {
    const t = now();
    const events = listEvents(actor);
    const live = events.filter((e) => e.startsAt <= t && e.endsAt >= t);
    const anns = listAnnouncements(actor);
    const posts = data.posts.filter((p) => p.status === 'open');
    return {
      now: t,
      events: events.slice(0, 14),
      liveCount: live.length,
      announcements: anns.slice(0, 4),
      openHelp: posts.filter((p) => p.type === 'yardim' || p.type === 'soru').length,
      helpers30d: new Set(data.ledger.filter((e) => (e.rule === 'help_resolved' || e.rule === 'answer_accepted') && e.at > t - 30 * DAY).map((e) => e.userId)).size,
      // Çözülme anı yoksa (eski kayıtlar) açılış anı kullanılır.
      resolved30d: data.posts.filter((p) => p.status === 'resolved' && (p.resolvedAt ?? p.createdAt) > t - 30 * DAY).length,
      posts: listPosts(actor).filter((p) => p.status === 'open').slice(0, 5),
      listings: listListings(actor).slice(0, 8),
      listingCount: data.listings.filter((l) => l.status === 'open').length,
      civar: cv.civarPulse(),
    };
  }

  /* ---------- civar ---------- */
  const cv = createCivar({ data, store, now, newId, requireFeature, mustUser, publicPerson, rate, award: awardAndTask, notify }, civar);

  return {
    requireFeature, me, updateProfile, access, rules, pulse,
    listEvents, getEvent, rsvp, checkin, eventCode, eventMessages, postEventMessage, deleteEventMessage,
    proposeEvent, myEventProposals, modEvents, decideEventProposal, sendReminders,
    notifications, unreadCount, markNotificationsRead,
    userFromIdentity, exportData, deleteAccount,
    authOptions, register, loginWithPassword, adminOverview, adminDecide, adminSetRoles,
    listAnnouncements, schoolAnnouncements, schoolAnnouncement, setFollows, createAnnouncement, updateAnnouncement, removeAnnouncement,
    listListings, getListing, createListing, removeListing, photo, makeOffer, withdrawOffer, declineOffer, acceptOffer, cancelSwap, confirmSwap,
    swapMessages, postSwapMessage,
    listPosts, getPost, createPost, updatePost, deletePost, deleteResponse, respond, resolve, markUseful, updateListing,
    createReport, modQueue, modResolve, modAudit, sanction, appealSanction, decideAppeal,
    ...cv,
    userById,
  };
}

export { ApiError };
