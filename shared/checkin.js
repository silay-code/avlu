/*
 * Yoklama: kodlar, kişisel QR ve süreler. Sunucu bu dosyayı uygulamak, arayüz yalnızca açıklamak için kullanır.
 *
 * Küçük etkinlik (en fazla 40 kişi): öğrenci kişisel QR kodunu gösterir, etkinlik sahibi okutur.
 *   QR'daki belirteç: AVLU1.<kullanıcı>.<30 saniyelik dilim>.<HMAC>. İmza yalnızca sunucudaki anahtarla üretilir.
 * Büyük etkinlik: etkinlik sahibi giriş ve çıkış kodunu yansıtır, öğrenci okutur ya da yazar.
 *   Kod, etkinliğin gizli anahtarından, türünden (giriş/çıkış) ve zaman diliminden türetilir.
 *
 * Alfabe birbirine karışan karakterleri içermez: I ile 1, O ile 0 yok. Türkçe klavyedeki İ/ı
 * sorunu da böylece ortadan kalkar.
 */
const MIN = 60 * 1000;

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 karakter
export const CODE_LENGTH = 6;
export const CODE_PERIOD = 30 * 1000;
/** Kişisel QR değişirken okutulursa reddedilmesin: önceki dilim yalnızca bu kadar daha geçerli. */
export const QR_GRACE = 5 * 1000;

export const SMALL_MAX = 40;
export const RADIUS_DEFAULT = 150;
export const RADII = [100, 150, 250, 500];
export const OPENS_BEFORE = 30 * MIN;   // yoklama etkinlikten bu kadar önce açılır
export const EXIT_BEFORE_END = 20 * MIN; // çıkış kodu son 20 dakikada açılır
export const CLOSES_AFTER = 15 * MIN;   // bitişte sırada kalanlar için
export const SHORT_STAY = 5 * MIN;
export const NET_WINDOW = 2 * MIN;      // aynı ağ adresinden bu sürede
export const NET_MAX = 10;              // bu sayıya ulaşan yoklamalar işaretlenir
export const REVIEW_MS = 48 * 60 * MIN; // etkinlik sahibinin sonuçları kesinleştirme süresi

export const SIZES = { kucuk: `Küçük (en fazla ${SMALL_MAX} kişi)`, buyuk: `Büyük (${SMALL_MAX} kişiden fazla)` };
export const FLAGS = {
  ayni_cihaz: 'Aynı cihazdan birden fazla hesap',
  ayni_ag: 'Aynı ağdan kısa sürede çok yoklama',
  kisa_sure: 'Giriş ile çıkış arası 5 dakikadan kısa',
  alan_disi: 'Konum etkinlik alanının dışında',
};
export const LOCATIONS = { icinde: 'içinde', disinda: 'dışında', verilmedi: 'verilmedi' };

/** Eski kayıtlarda boyut yoksa kontenjandan çıkarılır. */
export const sizeOf = (e) => e.size || (e.capacity && e.capacity <= SMALL_MAX ? 'kucuk' : 'buyuk');
/** Etkinlik 20 dakikadan kısaysa çıkış kodu başlangıçtan önce açılmaz. */
export const exitOpensAt = (e) => Math.max(e.startsAt, e.endsAt - EXIT_BEFORE_END);
export const entryOpen = (e, t) => t >= e.startsAt - OPENS_BEFORE && t <= e.endsAt;
export const exitOpen = (e, t) => t >= exitOpensAt(e) && t <= e.endsAt + CLOSES_AFTER;
export const checkinWindow = (e, t) => t >= e.startsAt - OPENS_BEFORE && t <= e.endsAt + CLOSES_AFTER;

const slotOf = (t) => Math.floor(t / CODE_PERIOD);
/** Ekrandaki kodun ya da QR'ın değişeceği an. */
export const codeValidUntil = (t) => (slotOf(t) + 1) * CODE_PERIOD;

/** HMAC-SHA256 (RFC 2104), hex. sha256: (string | Uint8Array) => hex */
export function hmac(key, msg, sha256) {
  const enc = new TextEncoder();
  const bytes = (hex) => Uint8Array.from(hex.match(/../g), (x) => parseInt(x, 16));
  let k = enc.encode(key);
  if (k.length > 64) k = bytes(sha256(k));
  const pad = (x, tail) => {
    const out = new Uint8Array(64 + tail.length).fill(x, 0, 64);
    k.forEach((b, i) => { out[i] ^= b; });
    out.set(tail, 64);
    return out;
  };
  return sha256(pad(0x5c, bytes(sha256(pad(0x36, enc.encode(msg))))));
}

/** Süresi girdiden bağımsız karşılaştırma. */
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/* ---------- büyük etkinlik: giriş ve çıkış kodu ---------- */
/** t anındaki kod. kind: 'giris' | 'cikis' */
export function codeAt(secret, kind, t, sha256) {
  if (!secret) throw new Error('Etkinliğin yoklama anahtarı yok.');
  const hex = hmac(secret, `${kind}:${slotOf(t)}`, sha256);
  let s = '';
  // 256, 32'ye tam bölündüğü için her karakter eşit olasılıklıdır.
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[parseInt(hex.slice(i * 2, i * 2 + 2), 16) % 32];
  return s;
}

/** Girilen kodu temizler: boşluk ve tireleri atar, büyük harfe çevirir. */
export function normalizeCode(input) {
  return String(input || '').replace(/[\s-]/g, '').toUpperCase();
}

/** Bir önceki dilimin kodu da kabul edilir; kodu elle yazan öğrenci tam değişirken reddedilmesin. */
export function verifyCode(secret, kind, input, t, sha256) {
  const code = normalizeCode(input);
  if (!secret || code.length !== CODE_LENGTH) return false;
  return same(codeAt(secret, kind, t, sha256), code) || same(codeAt(secret, kind, t - CODE_PERIOD, sha256), code);
}

/** Yansıtılan QR etkinliğin adresini taşır; okutulan metinden kodu çıkarır. */
export function codeFromScan(text) {
  const m = /[?&]kod=([A-Za-z0-9]{6})(?:&|#|$)/.exec(String(text || ''));
  if (m) return m[1].toUpperCase();
  const c = normalizeCode(text);
  return c.length === CODE_LENGTH && [...c].every((x) => CODE_ALPHABET.includes(x)) ? c : null;
}

/* ---------- küçük etkinlik: kişisel QR ---------- */
const QR_PREFIX = 'AVLU1';
const qrMac = (secret, userId, slot, sha256) => hmac(secret, `${QR_PREFIX}.${userId}.${slot}`, sha256).slice(0, 32);

export function qrToken(secret, userId, t, sha256) {
  const slot = slotOf(t);
  return `${QR_PREFIX}.${userId}.${slot}.${qrMac(secret, userId, slot, sha256)}`;
}

/** @returns {{ userId: string } | { error: 'gecersiz' | 'suresi_doldu' }} */
export function verifyQrToken(secret, token, t, sha256) {
  const m = /^AVLU1\.([a-z0-9]{1,40})\.(\d{1,12})\.([0-9a-f]{32})$/.exec(typeof token === 'string' ? token.trim() : '');
  if (!m) return { error: 'gecersiz' };
  const [, userId, slotText, mac] = m;
  const slot = Number(slotText), cur = slotOf(t);
  if (!same(qrMac(secret, userId, slotText, sha256), mac)) return { error: 'gecersiz' };
  if (slot === cur || (slot === cur - 1 && t - cur * CODE_PERIOD < QR_GRACE)) return { userId };
  return { error: slot < cur ? 'suresi_doldu' : 'gecersiz' };
}

/** Sunucu ve tarayıcıda çalışan, kriptografik rastgele gizli anahtar. */
export function newSecret() {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
