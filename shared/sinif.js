/*
 * Sınıf (öğrenim yılı): 0 hazırlık, 1–6 sınıf, 7 lisansüstü. Kayıt formu, profil, yönetim sayfası ve
 * okul hesabından gelen bilgi aynı listeyi kullanır.
 */
export const YEARS = [[0, 'Hazırlık'], [1, '1. sınıf'], [2, '2. sınıf'], [3, '3. sınıf'], [4, '4. sınıf'], [5, '5. sınıf'], [6, '6. sınıf'], [7, 'Yüksek lisans / doktora']];

export const yearLabel = (y) => (y == null ? null : y === 0 ? 'Hazırlık' : y === 7 ? 'Lisansüstü' : `${y}. sınıf`);

/**
 * Okulun kimlik sisteminden gelen sınıf değeri: 3, "3", "3. Sınıf", "Hazırlık", "Yüksek Lisans" ...
 * Anlaşılamazsa null (profildeki değer korunur).
 */
export function parseYear(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v <= 7 ? v : null;
  const s = String(Array.isArray(v) ? v[0] : v).toLocaleLowerCase('tr-TR').trim();
  if (!s) return null;
  if (/haz[ıi]rl[ıi]k|prep/.test(s)) return 0;
  if (/y[üu]ksek lisans|doktora|lisans[üu]st[üu]|master|phd|graduate/.test(s)) return 7;
  const m = /^(\d)\b/.exec(s) || /\b(\d)\s*\.?\s*(s[ıi]n[ıi]f|y[ıi]l|year)/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 6 ? n : null;
}
