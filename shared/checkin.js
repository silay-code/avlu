/*
 * Dönen yoklama kodu.
 *
 * Her etkinliğin sunucuda saklanan gizli bir anahtarı vardır. Kod, anahtar ve o anki 5 dakikalık
 * zaman diliminden türetilir; görevlinin ekranında görünür ve kendiliğinden değişir. Bir önceki
 * dilimin kodu da kabul edilir, böylece kodu tam değişirken yazan öğrenci reddedilmez.
 * Kod en fazla 10 dakika geçerli olduğu için bir mesaj grubunda dolaşması işe yaramaz hâle gelir.
 *
 * Alfabe birbirine karışan karakterleri içermez: I ile 1, O ile 0 yok. Türkçe klavyedeki İ/ı
 * sorunu da böylece ortadan kalkar.
 */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 karakter
export const CODE_LENGTH = 6;
export const CODE_PERIOD = 5 * 60 * 1000;

const windowOf = (t) => Math.floor(t / CODE_PERIOD);

/** t anındaki kod. sha256: (string) => hex */
export function codeAt(secret, t, sha256) {
  if (!secret) throw new Error('Etkinliğin yoklama anahtarı yok.');
  const hex = sha256(`avlu-yoklama:${secret}:${windowOf(t)}`);
  let s = '';
  // 256, 32'ye tam bölündüğü için her karakter eşit olasılıklıdır.
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[parseInt(hex.slice(i * 2, i * 2 + 2), 16) % 32];
  return s;
}

/** Görevlinin ekranındaki kodun değişeceği an. */
export function codeValidUntil(t) {
  return (windowOf(t) + 1) * CODE_PERIOD;
}

/** Girilen kodu temizler: boşluk ve tireleri atar, büyük harfe çevirir. */
export function normalizeCode(input) {
  return String(input || '').replace(/[\s-]/g, '').toUpperCase();
}

export function verifyCode(secret, input, t, sha256) {
  const code = normalizeCode(input);
  if (!secret || code.length !== CODE_LENGTH) return false;
  return codeAt(secret, t, sha256) === code || codeAt(secret, t - CODE_PERIOD, sha256) === code;
}

/** Sunucu ve tarayıcıda çalışan, kriptografik rastgele gizli anahtar. */
export function newSecret() {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
