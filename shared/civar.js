/*
 * Civar: mekân kategorileri, öğrenci notu etiketleri ve çalışma saati hesapları.
 * Sunucu doğrulama için, arayüz gösterim için aynı tanımları kullanır.
 */

/** Kategoriler: öğrencinin sorduğu soruya göre ("nerede yerim?", "nerede çalışırım?"). */
export const CATS = {
  yemek: { label: 'Ye', long: 'Yemek', ink: 'pink' },
  kahve: { label: 'Kahve ve çalışma', long: 'Kahve ve çalışma alanları', ink: 'blue' },
  ihtiyac: { label: 'Günlük ihtiyaç', long: 'Market, eczane ve günlük işler', ink: 'green' },
  kampus: { label: 'Kampüs', long: 'Kampüs içindeki önemli noktalar', ink: 'ink' },
};

/** Tür: haritadaki işaretin simgesi. glyph: işaretin içindeki tek harf ya da işaret. */
export const KINDS = {
  lokanta: { label: 'Lokanta', cat: 'yemek', glyph: 'L' },
  fastfood: { label: 'Hızlı yemek', cat: 'yemek', glyph: 'D' },
  firin: { label: 'Fırın', cat: 'yemek', glyph: 'F' },
  yemekhane: { label: 'Yemekhane', cat: 'kampus', glyph: 'Y' },
  kafe: { label: 'Kafe', cat: 'kahve', glyph: 'K' },
  cay: { label: 'Çay bahçesi', cat: 'kahve', glyph: 'Ç' },
  kutuphane: { label: 'Kütüphane', cat: 'kampus', glyph: 'B' },
  market: { label: 'Market', cat: 'ihtiyac', glyph: 'M' },
  eczane: { label: 'Eczane', cat: 'ihtiyac', glyph: '+' },
  kirtasiye: { label: 'Kırtasiye', cat: 'ihtiyac', glyph: 'Ö' },
  atm: { label: 'ATM', cat: 'ihtiyac', glyph: '₺' },
  camasir: { label: 'Çamaşırhane', cat: 'ihtiyac', glyph: 'Ç' },
  kargo: { label: 'Kargo', cat: 'ihtiyac', glyph: 'G' },
  tamir: { label: 'Tamir', cat: 'ihtiyac', glyph: 'T' },
  saglik: { label: 'Sağlık', cat: 'kampus', glyph: '+' },
  idari: { label: 'Ofis', cat: 'kampus', glyph: 'İ' },
  spor: { label: 'Spor', cat: 'kampus', glyph: 'S' },
  diger: { label: 'Diğer', cat: 'ihtiyac', glyph: '•' },
};
// Öneri formunda her kategoride seçilebilecek türler.
export const kindsOf = (cat) => Object.entries(KINDS).filter(([, k]) => k.cat === cat).map(([id, k]) => ({ id, ...k }));

/** Öğrenci notlarında işaretlenebilecek etiketler. Sayıları "öğrencilere göre" diye gösterilir. */
export const TIP_TAGS = {
  uygun: 'Cebe uygun',
  priz: 'Priz var',
  sessiz: 'Sessiz',
  hizli: 'Hızlı servis',
  gec: 'Geç saate kadar açık',
  kalabalik: 'Kalabalık olabiliyor',
};

export const FIX_FIELDS = {
  hours: 'Çalışma saatleri yanlış',
  location: 'Konum yanlış',
  price: 'Fiyat bilgisi eskimiş',
  closed: 'Burası kapandı',
  other: 'Başka bir bilgi yanlış',
};

export const PRICE_LABEL = { 1: 'Cebe uygun', 2: 'Orta', 3: 'Pahalı' };
export const PRICE_MIN_REPORTS = 3;

/** Fiyat bildirimlerinden özet: en az 3 farklı öğrenci bildirmediyse seviye gösterilmez. */
export function priceSummary(reports) {
  const n = reports.length;
  if (!n) return { level: null, n: 0, lastAt: null };
  const sorted = reports.map((r) => r.level).sort((a, b) => a - b);
  const level = n >= PRICE_MIN_REPORTS ? sorted[Math.floor((n - 1) / 2)] : null;
  return { level, n, lastAt: Math.max(...reports.map((r) => r.at)) };
}

/* ---------- Çalışma saatleri ---------- */
// hours: [pazar..cumartesi] her gün [[açılış, kapanış]] dakika. Kapanış açılıştan küçükse gece yarısını geçer.
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
export const dayName = (d) => DAYS[d];
export const hhmm = (m) => (m >= 1440 && m % 1440 === 0 ? '24:00' : `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);

/**
 * Şu an açık mı? Dönüş: { known, open, closesAt?, opensAt?: { day, min } }
 * Saat bilgisi yoksa known:false (öğrenci önerilerinde olabilir).
 */
export function openState(hours, t = Date.now()) {
  if (!Array.isArray(hours) || hours.length !== 7) return { known: false };
  const d = new Date(t);
  const day = d.getDay(), m = d.getHours() * 60 + d.getMinutes();
  for (const [a, b] of hours[day]) {
    if (a === 0 && b === 1440) return { known: true, open: true, closesAt: 1440, allDay: true };
    if (b > a && m >= a && m < b) return { known: true, open: true, closesAt: b };
    if (b <= a && m >= a) return { known: true, open: true, closesAt: b + 1440 };
  }
  // Dünden taşan aralık (ör. 18:00-04:00)
  const y = (day + 6) % 7;
  for (const [a, b] of hours[y]) if (b < a && m < b) return { known: true, open: true, closesAt: b };
  // Bir sonraki açılış. k = 7: haftada tek gün açık bir yer bugün kapandıysa bir sonraki açılışı gelecek haftadır.
  for (let k = 0; k <= 7; k++) {
    const dd = (day + k) % 7;
    const next = hours[dd].map(([a]) => a).filter((a) => k > 0 || a > m).sort((x, y2) => x - y2)[0];
    if (next != null) return { known: true, open: false, opensAt: { day: dd, min: next, inDays: k } };
  }
  return { known: true, open: false };
}

export function openLabel(st) {
  if (!st.known) return 'Saat bilgisi yok';
  if (st.open) {
    if (st.allDay) return '24 saat açık';
    return `Açık · kapanış ${hhmm(st.closesAt % 1440)}`;
  }
  if (!st.opensAt) return 'Kapalı';
  const when = st.opensAt.inDays === 0 ? '' : st.opensAt.inDays === 1 ? 'yarın ' : `${dayName(st.opensAt.day)} `;
  return `Kapalı · açılış ${when}${hhmm(st.opensAt.min)}`;
}

export function hoursText(spans) {
  if (!spans.length) return 'Kapalı';
  if (spans.length === 1 && spans[0][0] === 0 && spans[0][1] === 1440) return '24 saat';
  return spans.map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(', ');
}

/** Basit ad karşılaştırması: tekrar eden önerileri yakalamak için. */
export function normName(s) {
  return s.toLocaleLowerCase('tr-TR').replace(/[^a-zçğıöşü0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}
