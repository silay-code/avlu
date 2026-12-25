/*
 * Şehirdeki konser ve sahne etkinlikleri (belediyenin sayfalarından) Avlu etkinliğiyle aynı takvimde ve afiş ipinde
 * gösterilir; bu yüzden aynı alanları taşır. `city: true` olanın katılımı, yoklaması, puanı ve konuşması yoktur.
 */
const H = 3600000;
const SHAPES = { Konser: ['sun', 'wave', 'orbit', 'stripes', 'drop'], Tiyatro: ['arch', 'checker'], Festival: ['ball', 'grid'] };
const INKS = { Konser: ['pink', 'yellow', 'blue', 'green'], Tiyatro: ['blue', 'yellow'], Festival: ['green', 'pink'] };
const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const TR = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
const slugOf = (s) => s.toLocaleLowerCase('tr-TR').replace(/[çğıöşüâîû]/g, (c) => TR[c]).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
// Afişteki büyük kelime: kurum kısaltması ve sayı atlanır ("DBB Bilim Show" → "BİLİM", "90' Nowadays" → "NOWADAYS").
const wordOf = (t) => t.split(/\s+/).find((w) => w.length > 2 && w !== 'DBB' && !/^\d/.test(w)) || t.split(/\s+/)[0];

function toEvent(x) {
  const n = hash(x.title);
  const pick = (table) => { const l = table[x.type] || table.Festival; return l[n % l.length]; };
  // Adres tarihi de içerir: aynı oyunun iki gösterimi ayrı etkinliktir.
  const slug = `sehir-${slugOf(x.title)}-${new Date(x.startsAt + 3 * H).toISOString().slice(0, 16).replace(/\D/g, '')}`;
  return {
    id: slug, slug, city: true, title: x.title, category: x.type, place: x.place, org: x.org, age: x.age || null,
    startsAt: x.startsAt, endsAt: x.startsAt + 2 * H, // bitiş saati yayımlanmıyor; arayüz göstermez
    url: x.url, ticket: x.ticket, art: { ink: pick(INKS), shape: pick(SHAPES), word: wordOf(x.title) },
  };
}

/** Kaynak başına kayıtlardan yaklaşan etkinlikler. Bitiş bilinmediği için başlangıçtan 2 saat sonra düşer. */
export function cityUpcoming({ sources, failed = [] }, now) {
  const items = Object.values(sources).flatMap((s) => s.items).map(toEvent)
    .filter((x) => x.endsAt > now)
    .sort((a, b) => a.startsAt - b.startsAt || a.title.localeCompare(b.title, 'tr'));
  return { available: true, items, failed };
}
