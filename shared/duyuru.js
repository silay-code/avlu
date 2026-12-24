/*
 * Duyuru kategorileri ve okulun sitesinden gelen duyuruların otomatik sınıflandırılması.
 * Sunucu (kayıt, doğrulama), okul bağlantısı (sınıflandırma) ve arayüz (süzgeç) aynı listeyi kullanır.
 */

/** Kategoriler. İlk yedisi Avlu'daki birimlerin elle seçtikleri; gerisi okulun duyurularında sık geçen türler. */
export const ANN_CATEGORIES = [
  'Akademik takvim', 'Burs', 'Uluslararası', 'Kariyer ve staj', 'Kurs ve sertifika',
  'Ulaşım', 'Yemekhane', 'Kütüphane', 'Sağlık', 'Personel ilanı', 'Genel',
];

/**
 * Öğrenciye dönük olmayan kategoriler: "Tümü" görünümünde varsayılan olarak gizlenir, sayısı söylenir,
 * tek dokunuşla gösterilir. Kategori seçilince ya da aranınca her zaman görünür.
 */
export const QUIET_CATEGORIES = ['Personel ilanı'];

/** Okulun duyuru sayfası (server/providers/pau-duyuru.js okur). */
export const PAU = {
  name: 'Pamukkale Üniversitesi',
  short: 'PAÜ',
  site: 'https://www.pau.edu.tr',
  list: 'https://www.pau.edu.tr/pau/tr/duyurular',
  detailPrefix: '/pau/tr/duyuru/',
};

const lower = (s) => String(s || '').toLocaleLowerCase('tr-TR');

// Sıra önemli: ilk eşleşen kazanır (ör. "Erasmus staj" Uluslararası, "personel ... ilanı" Personel ilanı).
const RULES = [
  ['Personel ilanı', /personel al[ıi]m|sözleşmeli personel|\b4[\/ ]?b\b|kadro (ilan|sonuç)|öğretim (üyesi|elemanı)( al[ıi]m| iptal)?.{0,12}ilan|akademik personel|araştırma görevlisi al[ıi]m|işçi al[ıi]m/],
  ['Uluslararası', /erasmus|mevlana|farabi|değişim program|uluslararası|yurt ?dışı|exchange|international/],
  ['Burs', /burs/],
  ['Kurs ve sertifika', /kurs|sertifika|eğitim(i|leri|imiz|lerimiz)\b|seminer|bilirkişi|arabulucu|atölye/],
  ['Kariyer ve staj', /staj|kariyer|i̇şkur|işkur|gençlik programı|iş fuarı|istihdam/],
  ['Akademik takvim', /yatay geçiş|dikey geçiş|\bdgs\b|\byks\b|lisans tamamlama|kayıt yenileme|ders kayıt|ders seçim|akademik takvim|sınav|bütünleme|mezuniyet|harç|yarıyıl|ders programı|tek ders|\baf\b|af kanunu|kesin kayıt|kayıt işlem|oryantasyon|hazırlık sınıf/],
  ['Kütüphane', /kütüphane|e-kaynak|veri ?taban/],
  ['Sağlık', /sağlık|hastane|aşı|kan bağışı|mediko/],
  ['Ulaşım', /ulaşım|otobüs|servis saat|ring/],
  ['Yemekhane', /yemekhane|yemek listesi|menü/],
];

/** Başlık ve (varsa) metinden kategori. Önce başlığa bakılır; başlık bir şey söylemiyorsa metne. */
// Metinde geçen genel kelimeler ("uluslararası", "eğitimi", "sınav") yanıltır; metne yalnızca belirgin işaretlerle bakılır.
const BODY_RULES = [
  ['Personel ilanı', /personel al[ıi]m ilan|sözleşmeli personel|kadro ilan/],
  ['Uluslararası', /erasmus|mevlana|farabi/],
  ['Burs', /burs başvuru|burs ilan/],
  ['Akademik takvim', /yatay geçiş|dikey geçiş|kayıt yenileme|ders kayıt|akademik takvim|kesin kayıt/],
  ['Kariyer ve staj', /staj başvuru|işkur|kariyer merkezi/],
];
export function classifyAnnouncement(title, text = '') {
  const t = lower(title);
  for (const [cat, re] of RULES) if (re.test(t)) return cat;
  const b = lower(text).slice(0, 1500);
  if (b) for (const [cat, re] of BODY_RULES) if (re.test(b)) return cat;
  return 'Genel';
}

/** Okul duyurusunun metin bloklarından kısa özet: ilk paragraflardan en fazla `max` karakter. */
export function excerptOf(blocks, max = 220) {
  let out = '';
  for (const b of blocks || []) {
    if (b.t === 'h' && out) break;
    out = out ? `${out} ${b.text}` : b.text;
    if (out.length >= max) break;
  }
  return out.length > max ? out.slice(0, max).replace(/\s+\S*$/, '') + '…' : out;
}
