/*
 * Erişim ve katkı kuralları: tek kaynak.
 *
 * Sunucu bu dosyayı kuralları UYGULAMAK için kullanır (server/core/service.js -> requireFeature).
 * Arayüz yalnızca kuralları AÇIKLAMAK için kullanır; bir özelliğin açık olup olmadığına
 * her zaman sunucunun /api/access yanıtı karar verir.
 */

/** Seviyeler: katkı puanının anlamlı karşılığı. */
export const LEVELS = [
  { id: 1, name: 'Yeni gelen', min: 0, note: 'Kampüsü keşfediyor.' },
  { id: 2, name: 'Katılımcı', min: 40, note: 'Etkinliklere geliyor, sorulara cevap veriyor.' },
  { id: 3, name: 'Destekçi', min: 120, note: 'Düzenli olarak başkalarına yardım ediyor.' },
  { id: 4, name: 'Avlu emektarı', min: 300, note: 'Topluluğun taşıyıcılarından.' },
];

export function levelFor(points) {
  let lv = LEVELS[0];
  for (const l of LEVELS) if (points >= l.min) lv = l;
  return lv;
}

/**
 * Katkı kuralları. Puan yalnızca başka birinin doğruladığı eylemlerden gelir.
 *  - once:   aynı kaynak (etkinlik, gönderi...) için yalnızca bir kez.
 *  - daily:  bu kural için günlük üst sınır (puan).
 *  - pairWindowDays / pairMax: aynı iki kişi arasında belirli sürede en fazla kaç kez.
 */
export const RULES = {
  event_checkin: {
    points: 10, domain: 'etkinlik', label: 'Etkinliğe katıldın',
    how: 'Etkinlikte yoklama verdiğinde ve etkinlik sahibi sonuçları kesinleştirdiğinde.',
    limits: 'Her etkinlik için bir kez. Kendi etkinliğinden puan alamazsın.',
    once: true,
  },
  event_full: {
    points: 5, domain: 'etkinlik', label: 'Tam katılım',
    how: 'Büyük bir etkinlikte hem giriş hem çıkış yoklaması verdiğinde.',
    limits: 'Her etkinlik için bir kez, katılım puanına eklenir.',
    once: true,
  },
  help_resolved: {
    points: 30, domain: 'yardim', label: 'Bir öğrencinin sorununu çözdün',
    how: 'Yardım isteyen kişi talebini "çözüldü" olarak kapatıp seni seçtiğinde.',
    limits: 'Aynı kişiden 30 günde en fazla 2 kez. Kendi talebine puan alamazsın.',
    once: true, pairWindowDays: 30, pairMax: 2, daily: 60,
  },
  answer_accepted: {
    points: 10, domain: 'yardim', label: 'Cevabın kabul edildi',
    how: 'Soruyu soran kişi cevabını kabul ettiğinde.',
    limits: 'Soru başına bir cevap. Aynı kişiden 30 günde en fazla 3 kez.',
    once: true, pairWindowDays: 30, pairMax: 3, daily: 40,
  },
  note_useful: {
    points: 8, domain: 'yardim', label: 'Paylaştığın not işe yaradı',
    how: 'Ders notunu en az 3 farklı öğrenci "işe yaradı" olarak işaretlediğinde.',
    limits: 'Not başına bir kez. Haftada en fazla 4 not puan kazandırır.',
    once: true, weeklyCount: 4,
  },
  swap_completed: {
    points: 10, domain: 'takas', label: 'Takas tamamlandı',
    how: 'İki taraf da takasın gerçekleştiğini onayladığında, ikinize de.',
    limits: 'Aynı kişiyle 30 günde en fazla 1 kez.',
    once: true, pairWindowDays: 30, pairMax: 1, daily: 20,
  },
  // Yerler artık onaysız yayımlanıyor ve puan kazandırmıyor; kural eski kayıtlar ve onay döneminden kalan öneriler için duruyor.
  place_published: {
    points: 10, domain: 'civar', label: 'Önerdiğin mekân yayımlandı',
    how: 'Civar\'a önerdiğin mekânı bir moderatör kontrol edip haritada yayımladığında.',
    limits: 'Mekân başına bir kez. Günde en fazla 20 puan.',
    once: true, daily: 20,
  },
  tip_useful: {
    points: 5, domain: 'civar', label: 'Civar notun işe yaradı',
    how: 'Bir mekân ya da durak hakkındaki notunu en az 3 öğrenci "işe yaradı" olarak işaretlediğinde.',
    limits: 'Not başına bir kez. Haftada en fazla 4 not puan kazandırır.',
    once: true, weeklyCount: 4,
  },
  place_fix: {
    points: 5, domain: 'civar', label: 'Bilgi düzeltmen kabul edildi',
    how: 'Yanlış ya da eskimiş bir mekân bilgisini bildirdiğinde ve moderatör düzeltmeyi kabul ettiğinde.',
    limits: 'Bildirim başına bir kez. Günde en fazla 15 puan.',
    once: true, daily: 15,
  },
  reversal: {
    points: 0, domain: 'avlu', label: 'Katkı geri alındı',
    how: 'Moderatör, puanın kazanıldığı içeriği kurallara aykırı bulup kaldırdığında.',
    limits: 'Yalnızca kaldırılan içerikten kazanılmış puan kadar.',
    once: true,
  },
  task: {
    points: 0, domain: 'avlu', label: 'Görev tamamlandı',
    how: 'Platformun tek seferlik başlangıç görevleri.',
    limits: 'Her görev bir kez. Puanı görev belirler.',
    once: true,
  },
};

/** Günlük toplam üst sınır. */
export const DAILY_TOTAL_CAP = 80;
/**
 * Günlük toplam sınırın dışında kalanlar. Etkinlik puanı, etkinliğin yapıldığı gün değil etkinlik sahibi
 * kesinleştirince işlenir; öğrencinin seçmediği bir günde sınıra takılıp kaybolmasın.
 */
export const CAP_EXEMPT = ['task', 'event_checkin', 'event_full'];

/** Tek seferlik başlangıç görevleri. */
export const TASKS = [
  { id: 'profile', label: 'İlgi alanlarını ekle', points: 5 },
  { id: 'follow', label: 'En az iki duyuru kategorisini takip et', points: 5 },
  { id: 'first_event', label: 'İlk etkinliğine katıl', points: 10 },
  { id: 'first_help', label: 'Birine ilk kez yardım et', points: 10 },
];

/**
 * Özellikler ve gereksinimleri.
 *  access: 'public' | 'login' | 'earned' | 'role'
 *  Gereksinimler yalnızca 'earned' için: points, accountAgeDays, verified, noOpenReports
 *  'role': puanla açılmaz; okulun verdiği bir görev ister (ör. moderatör).
 */
export const FEATURES = {
  'events.view': { access: 'public', label: 'Etkinlikleri gör' },
  'events.rsvp': { access: 'login', label: 'Etkinliğe katılacağını bildir' },
  'events.checkin': { access: 'login', label: 'Etkinlikte yoklama ver' },
  'events.discuss': { access: 'login', label: 'Etkinliğin altına mesaj yaz' },
  'events.propose': {
    access: 'earned', label: 'Öğrenci etkinliği öner',
    why: 'Önerilen etkinlikler kampüs takviminde görünür; önce topluluğun güvenini kazanmış olmak gerekiyor.',
    req: { points: 120, verified: true },
  },

  'announcements.view': { access: 'public', label: 'Duyuruları oku' },
  'announcements.follow': { access: 'login', label: 'Kategorileri takip et' },
  'announcements.publish': {
    access: 'role', role: 'duyuru_yayinci', label: 'Duyuru yayımla',
    why: 'Duyuruları okulun resmi birimleri ve Öğrenci Konseyi yayımlar; bu görev puanla açılmaz.',
  },

  'help.view': { access: 'public', label: 'Talepleri ve soruları gör' },
  'help.post': { access: 'login', label: 'Yardım iste, soru sor, not paylaş' },
  'help.respond': { access: 'login', label: 'Yardım teklif et, cevap yaz' },
  'help.studygroup': {
    access: 'earned', label: 'Çalışma grubu kur',
    why: 'Grup kuran kişi diğerlerine buluşma yeri ve saati önerir; bu yüzden biraz katkı geçmişi isteniyor.',
    req: { points: 40, verified: true },
  },

  'civar.view': { access: 'public', label: 'Haritaya, mekânlara ve tarifeye göz at' },
  'civar.tip': { access: 'login', label: 'Mekân ve durak hakkında not yaz' },
  'civar.price': { access: 'login', label: 'Mekânın fiyat seviyesini bildir' },
  'civar.fix': { access: 'login', label: 'Yanlış ya da eskimiş bilgiyi bildir' },
  'civar.suggest': {
    access: 'earned', label: 'Haritaya yer ekle',
    why: 'Eklenen yerler hemen herkesin haritasında görünür. Sahte ve reklam amaçlı kayıtları azaltmak için küçük bir katkı geçmişi isteniyor.',
    req: { points: 40, verified: true, noOpenReports: true },
  },

  'reports.create': { access: 'login', label: 'Kurallara aykırı içeriği şikâyet et' },
  'admin.users': {
    access: 'role', role: 'yetkili', label: 'Kayıtları onayla, görev ver',
    why: 'Hesap onayı ve görevlendirme okulun yetkilendirdiği kişilerdedir (ör. Öğrenci İşleri).',
  },
  'mod.review': {
    access: 'role', role: 'moderator', label: 'Şikâyetleri incele',
    why: 'Şikâyetleri Öğrenci Konseyi\'nin görevlendirdiği moderatörler inceler.',
  },

  'swap.view': { access: 'public', label: 'İlanlara göz at' },
  'swap.offer': {
    access: 'earned', label: 'İlana takas teklifi ver',
    why: 'Takas yüz yüze buluşma gerektiriyor. Teklif verebilmek için doğrulanmış bir öğrenci hesabı ve küçük bir katkı geçmişi isteniyor.',
    req: { points: 40, verified: true },
  },
  'swap.create': {
    access: 'earned', label: 'Takas ilanı aç',
    why: 'İlan açan kişi başkalarının güvenine aday olur. Hesabın en az bir haftalık olması, hakkında açık şikâyet bulunmaması ve topluluğa katkı vermiş olman gerekiyor.',
    req: { points: 120, accountAgeDays: 7, verified: true, noOpenReports: true },
  },
};

/**
 * Bir kullanıcının bir özelliğe erişimini hesaplar.
 * Dönüş: { ok, access, reason?, checks: [{key,label,met,current,needed}] }
 * user: null (giriş yok) ya da { points, verified, createdAt, openReports, roles }
 */
export function evaluate(featureId, user, now = Date.now()) {
  const f = FEATURES[featureId];
  if (!f) return { ok: false, access: 'unknown', reason: 'Bilinmeyen özellik', checks: [] };
  if (f.access === 'public') return { ok: true, access: 'public', checks: [] };
  if (!user) return { ok: false, access: f.access, reason: 'Öğrenci hesabınla giriş yapman gerekiyor.', needsLogin: true, checks: [] };
  // Moderatör kararıyla geçici askı: giriş ve katkı isteyen özellikler kapanır (görevle verilenler hariç).
  if (user.suspendedUntil && user.suspendedUntil > now && f.access !== 'role') {
    return { ok: false, access: f.access, reason: 'Hesabın moderatör kararıyla geçici olarak askıda. Askı bitince bu özellik kendiliğinden açılır.', suspended: true, suspendedUntil: user.suspendedUntil, checks: [] };
  }
  if (f.access === 'login') return { ok: true, access: 'login', checks: [] };
  if (f.access === 'role') {
    const ok = !!user.roles?.includes(f.role);
    return { ok, access: 'role', reason: ok ? undefined : f.why, checks: [] };
  }

  const r = f.req || {};
  const checks = [];
  if (r.points != null) checks.push({ key: 'points', label: `${r.points} katkı puanı`, met: user.points >= r.points, current: user.points, needed: r.points });
  if (r.accountAgeDays != null) {
    const age = Math.floor((now - user.createdAt) / 86400000);
    checks.push({ key: 'age', label: `Hesap en az ${r.accountAgeDays} günlük`, met: age >= r.accountAgeDays, current: age, needed: r.accountAgeDays });
  }
  if (r.verified) checks.push({ key: 'verified', label: 'Öğrenci kimliği doğrulanmış', met: !!user.verified });
  if (r.noOpenReports) checks.push({ key: 'reports', label: 'Hakkında açık şikâyet yok', met: !(user.openReports > 0) });
  const ok = checks.every((c) => c.met);
  return { ok, access: 'earned', reason: ok ? undefined : f.why, checks };
}
