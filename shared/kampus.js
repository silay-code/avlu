/*
 * Kampüs binaları: türler, OpenStreetMap etiketinden tür ve kat tahmini, okul bilgisiyle birleştirme ve arama.
 * Sunucu (birleştirme), içe aktarma betiği (tür tahmini) ve arayüz (gösterim, arama) aynı tanımları kullanır.
 *
 * İki kaynak:
 *  - Geometri: OpenStreetMap'ten (scripts/import-kampus.js). Bina tabanı, kat sayısı, OSM'deki ad.
 *  - Bilgi: okulun ya da ekibin elle yazdığı dosya (kampusler/<kampüs>/kampus-bilgi.json). Ad, tür,
 *    bölümler, hizmetler. Bilgi dosyası geometrinin üstüne yazılır; OSM'de adı olmayan binaya ad verebilir.
 */

/** Bina türleri. ink: Avlu'nun riso mürekkeplerinden biri; glyph: haritadaki damganın harfi. */
export const BUILDING_KINDS = {
  fakulte: { label: 'Fakülte ve okul', short: 'Fakülte', ink: 'blue', glyph: 'F' },
  arastirma: { label: 'Araştırma ve laboratuvar', short: 'Araştırma', ink: 'blue', glyph: 'A' },
  idari: { label: 'İdari bina', short: 'İdari', ink: 'ink', glyph: 'İ' },
  yemek: { label: 'Yemekhane ve kafe', short: 'Yemek', ink: 'orange', glyph: 'Y' },
  saglik: { label: 'Hastane ve sağlık', short: 'Sağlık', ink: 'pink', glyph: '+' },
  spor: { label: 'Spor tesisi', short: 'Spor', ink: 'green', glyph: 'S' },
  kultur: { label: 'Kültür ve sahne', short: 'Kültür', ink: 'yellow', glyph: 'K' },
  konaklama: { label: 'Yurt ve konukevi', short: 'Konaklama', ink: 'yellow', glyph: 'Z' },
  ibadet: { label: 'İbadethane', short: 'Cami', ink: 'green', glyph: 'C' },
  teknik: { label: 'Teknik ve hizmet binası', short: 'Teknik', ink: 'ink', glyph: 'T' },
  diger: { label: 'Bina', short: 'Bina', ink: 'ink', glyph: '•' },
};

export const LEVEL_HEIGHT = 3.6; // metre; çizimde kat başına yükseklik

const lower = (s) => String(s || '').toLocaleLowerCase('tr-TR');

/** OSM etiketlerinden bina türü. Bilgi dosyası her zaman bunun önüne geçer. */
export function kindFromTags(t = {}) {
  const n = lower(t.name);
  const b = t.building;
  if (b === 'hospital' || t.amenity === 'hospital' || t.amenity === 'doctors' || /hastane|acil servis|mediko|tıp merkezi/.test(n)) return 'saglik';
  if (b === 'mosque' || t.amenity === 'place_of_worship' || /cami/.test(n)) return 'ibadet';
  if (/yemekhane|kafe|kantin|cafe/.test(n) || ['cafe', 'restaurant', 'fast_food', 'food_court'].includes(t.amenity)) return 'yemek';
  if (/spor|arena|salon|havuz/.test(n) || t.leisure === 'sports_centre' || t.leisure === 'fitness_centre') return 'spor';
  if (/kültür|kongre|tiyatro|sahne/.test(n) || t.amenity === 'theatre' || t.amenity === 'arts_centre') return 'kultur';
  if (/fakülte|yüksekokul|meslek|okulu|anaokulu|enstitü|mühendislik/.test(n)) return 'fakulte';
  if (/laboratuar|laboratuvar|araştırma|teknokent|lab\b/.test(n)) return 'arastirma';
  if (/rektörl|müdürlüğü|idari|güvenlik|daire başkanlığı/.test(n) || t.amenity === 'police' || t.office) return 'idari';
  if (b === 'dormitory' || b === 'hotel' || t.tourism === 'guest_house' || t.tourism === 'hostel' || /yurt|konukevi/.test(n)) return 'konaklama';
  if (/ısınma|soğutma|trafo|santral|depo|atölye/.test(n) || ['service', 'industrial', 'warehouse', 'roof', 'garage'].includes(b)) return 'teknik';
  return 'diger';
}

/** Kat sayısı: OSM'de yazıyorsa o, yoksa türe göre makul bir tahmin (arayüz "tahmini" diye gösterir). */
export function levelsFromTags(t = {}, kind = kindFromTags(t)) {
  const v = parseFloat(t['building:levels']);
  if (Number.isFinite(v) && v > 0 && v < 60) return { levels: Math.round(v), estimated: false };
  if (t.building === 'roof') return { levels: 1, estimated: true };
  const guess = { saglik: 5, fakulte: 4, arastirma: 3, idari: 4, konaklama: 4, yemek: 2, spor: 3, kultur: 3, ibadet: 2, teknik: 1, diger: 2 }[kind] ?? 2;
  return { levels: t.building === 'university' && kind === 'diger' ? 3 : guess, estimated: true };
}

/** [enlem, boylam] çokgeninin içinde mi? (çift-tek kuralı) */
export function inPolygon([la, lo], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ai, oi] = poly[i], [aj, oj] = poly[j];
    if ((oi > lo) !== (oj > lo) && la < ((aj - ai) * (lo - oi)) / (oj - oi) + ai) inside = !inside;
  }
  return inside;
}

/** Çokgenin ağırlık merkezi (küçük alanlarda düzlem yaklaşımı yeterli). */
export function centroid(poly) {
  let a = 0, x = 0, y = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const f = poly[j][1] * poly[i][0] - poly[i][1] * poly[j][0];
    a += f; x += (poly[j][1] + poly[i][1]) * f; y += (poly[j][0] + poly[i][0]) * f;
  }
  if (Math.abs(a) < 1e-14) {
    const n = poly.length;
    return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
  }
  return [+(y / (3 * a)).toFixed(6), +(x / (3 * a)).toFixed(6)];
}

/** Kampüs noktaları (bina olmayan yerler): giriş kapıları, güvenlik, acil girişi, bahçedeki kafe. */
export const POINT_TYPES = {
  kapi: { label: 'Giriş kapısı', ink: 'orange' },
  guvenlik: { label: 'Güvenlik', ink: 'blue' },
  acil: { label: 'Acil servis girişi', ink: 'pink' },
  kafe: { label: 'Kafe', ink: 'orange' },
};
const isPt = (a) => Array.isArray(a) && a.length === 2 && a.every(Number.isFinite) && Math.abs(a[0]) <= 90 && Math.abs(a[1]) <= 180;

const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const strList = (v, max, n) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);

/**
 * Geometri ve bilgi dosyalarını birleştirir. Bilgi dosyasında geçen ama geometride olmayan kimlikler
 * `missing` listesinde döner (sunucu açılırken uyarı yazar).
 *  geo:  { source, buildings: [{ id, name, kind, levels, estimated, poly }], paths, areas }
 *  info: { note, checkedAt, buildings: { [id]: { name, short, kind, levels, desc, units, services, entrance, cephe, renk } } }
 *
 * cephe ve renk 3B görünüm içindir: binanın gerçek dış görünüşü (fotoğrafa ya da yerinde bakılarak).
 * cephe FACADE_TYPES'tan biri, renk duvarın rengi ("#c9b79a"). Verilmezse cephe bina türüne göre seçilir
 * (temsili). OSM'de cephe bilgisi yok.
 */
export const FACADE_TYPES = {
  krem: 'Krem sıva, tek tek pencereler',
  kremBant: 'Krem sıva, bant pencereler',
  beton: 'Brüt beton ya da gri, bant pencereler',
  tugla: 'Kırmızı tuğla',
  beyaz: 'Beyaz sıva',
  cam: 'Cam giydirme cephe',
};
const hexColor = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : null);

export function mergeCampus(geo, info = {}) {
  const extra = info.buildings || {};
  const missing = Object.keys(extra).filter((id) => !geo.buildings.some((b) => b.id === id));
  const buildings = geo.buildings.map((b) => {
    const x = extra[b.id] || {};
    const kind = BUILDING_KINDS[x.kind] ? x.kind : (BUILDING_KINDS[b.kind] ? b.kind : 'diger');
    const lv = Number.isFinite(x.levels) && x.levels > 0 ? { levels: x.levels, estimated: false } : { levels: b.levels || 2, estimated: b.estimated !== false };
    const name = str(x.name, 120) || str(b.name, 120);
    return {
      id: b.id,
      name,
      short: str(x.short, 40) || null,
      kind,
      levels: lv.levels,
      levelsEstimated: lv.estimated,
      desc: str(x.desc, 600),
      units: strList(x.units, 120, 60),
      services: strList(x.services, 120, 30),
      entrance: Array.isArray(x.entrance) && x.entrance.length === 2 ? x.entrance : null,
      facade: FACADE_TYPES[x.cephe] ? x.cephe : null,
      wallColor: hexColor(x.renk),
      at: centroid(b.poly),
      poly: b.poly,
      // Bilgi dosyasında kaydı varsa "okul bilgisi", yoksa yalnızca OSM'den gelen ad.
      source: extra[b.id] ? 'info' : 'osm',
    };
  });
  return {
    source: geo.source || null,
    note: str(info.note, 600),
    checkedAt: str(info.checkedAt, 40),
    unitsVerified: info.unitsVerified === true,
    buildings,
    // Bilgi dosyasındaki "noktalar": kapı, güvenlik, acil girişi. Bina kimliği verilmişse (bina) o binaya bağlanır.
    points: (Array.isArray(info.noktalar) ? info.noktalar : [])
      .filter((x) => x && POINT_TYPES[x.tur] && isPt(x.at) && str(x.id, 60) && str(x.name, 120))
      .slice(0, 60)
      .map((x) => ({
        id: str(x.id, 60), type: x.tur, name: str(x.name, 120), at: x.at, desc: str(x.desc, 400), hours: str(x.saat, 80),
        building: str(x.bina, 60), source: x.kaynak === 'osm' ? 'osm' : 'info', osm: str(x.osm, 40),
      })),
    // Haritada binası olmayan birimler ve programları (ör. Mimarlık ve Tasarım Fakültesi, MYO programları):
    // bölümünden yerleşkesini bulmak için. { "Birim adı": ["Program", ...] }
    programs: Object.entries(info.programlar && typeof info.programlar === 'object' ? info.programlar : {})
      .map(([unit, list]) => ({ unit: str(unit, 120), items: strList(list, 120, 60) })).filter((x) => x.unit && x.items.length).slice(0, 30),
    // Yıkılmış ama OpenStreetMap'te hâlâ kayıtlı binaların tabanları: harita altlığında çizilmez.
    removed: Array.isArray(geo.removed?.polys) ? geo.removed.polys.filter((p) => Array.isArray(p) && p.length > 2 && p.every(isPt)) : [],
    paths: geo.paths || [],
    areas: geo.areas || [],
    missing,
  };
}

/* ---------- arama ---------- */
// Türkçe büyük-küçük harf ve şapka farkı aranan sözcüğü kaçırmasın: "muhendislik" = "Mühendislik".
const FOLD = { ç: 'c', ğ: 'g', ı: 'i', i̇: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
export const fold = (s) => lower(s).replace(/[çğıöşüâîû]|i̇/g, (c) => FOLD[c] || c).replace(/\s+/g, ' ').trim();

/**
 * Binalarda ve bölümlerde arama. Her sonuç hangi alanın eşleştiğini söyler; arayüz
 * "Bilgisayar Mühendisliği → Mühendislik Fakültesi" biçiminde gösterir.
 * Dönen sıra: ad eşleşmesi önce, sonra bölüm, sonra hizmet.
 */
export function searchCampus(buildings, q) {
  const words = fold(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  const hit = (s) => { const f = fold(s); return words.every((w) => f.includes(w)); };
  const out = [];
  for (const b of buildings) {
    const kindLabel = BUILDING_KINDS[b.kind]?.label || '';
    if (b.name && (hit(`${b.name} ${b.short || ''} ${kindLabel}`))) { out.push({ building: b, field: 'name', match: b.name, rank: 0 }); continue; }
    const u = b.units.find(hit);
    if (u) { out.push({ building: b, field: 'unit', match: u, rank: 1 }); continue; }
    const s = b.services.find(hit);
    if (s) out.push({ building: b, field: 'service', match: s, rank: 2 });
  }
  return out.sort((a, b) => a.rank - b.rank || (a.building.name || '').localeCompare(b.building.name || '', 'tr'));
}

/* ---------- öğrencinin yerleşkesi ---------- */
// "Elektrik-Elektronik Müh.", "Bilgisayar Programcılığı Programı (İÖ)" gibi yazımlar aynı bölüme düşsün.
export function normDept(s) {
  return fold(String(s || '').replace(/\(.*?\)/g, ' '))
    .replace(/[-–/]/g, ' ')
    .replace(/\bmuh\.?(?=\s|$)/g, 'muhendisligi')
    .replace(/\b(programi|bolumu|anabilim dali|onlisans|lisans|ikinci ogretim|io)\b/g, ' ')
    .replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Bölümden yerleşke ve bina: önce binalardaki bölüm listeleri, sonra binası haritada olmayan birimlerin
 * programları. Tam eşleşme aranır ("Makine" programı ile "Makine Mühendisliği" karışmasın).
 * campuses: [{ id, buildings, programs }]. Dönen: { yerleske, building, unit, school } ya da null.
 */
export function homeOf(campuses, dept) {
  const d = normDept(dept);
  if (!d) return null;
  for (const c of campuses) for (const b of c.buildings || []) {
    const u = (b.units || []).find((x) => normDept(x) === d);
    if (u) return { yerleske: c.id, building: b, unit: u, school: b.name };
  }
  for (const c of campuses) for (const g of c.programs || []) {
    const u = g.items.find((x) => normDept(x) === d);
    if (u) return { yerleske: c.id, building: null, unit: u, school: g.unit };
    if (normDept(g.unit) === d) return { yerleske: c.id, building: null, unit: g.unit, school: g.unit };
  }
  return null;
}

/**
 * Çitli yerleşkenin sınırı: kapıların önünde boşluk bırakılmış çit hatları ([[enlem, boylam], ...] listeleri).
 * Kapı sınırın üstünde değilse en yakın sınır noktası kullanılır (25 m'den uzaktaysa yok sayılır).
 */
export function fenceRuns(outline, gates = [], { gap = 4.5, step = 1 } = {}) {
  if (!outline || outline.length < 3) return [];
  const first = outline[0], last = outline[outline.length - 1];
  const ring = first[0] === last[0] && first[1] === last[1] ? outline : [...outline, first];
  const kx = 111320 * Math.cos((ring[0][0] * Math.PI) / 180), ky = 110574;
  const M = ([la, lo]) => [lo * kx, la * ky];
  const L = ([x, y]) => [y / ky, x / kx];
  const pts = ring.map(M);
  const near = (p) => {
    let best = null, bd = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
      const q = [a[0] + dx * t, a[1] + dy * t], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < bd) { bd = d; best = q; }
    }
    return bd <= 25 ? best : null;
  };
  const holes = gates.map((g) => near(M(g))).filter(Boolean);
  const open = (p) => holes.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < gap);
  const runs = [];
  let cur = [];
  const push = (p) => { if (open(p)) { if (cur.length > 1) runs.push(cur); cur = []; } else cur.push(p); };
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = i ? 1 : 0; k <= n; k++) push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  if (cur.length > 1) runs.push(cur);
  // Sınır kapalı halka: kapı yoksa ya da ilk hat başlangıçtan geçiyorsa son hatla birleştirilir.
  if (runs.length > 1 && !open(pts[0])) { const head = runs.shift(); runs[runs.length - 1] = runs[runs.length - 1].concat(head.slice(1)); }
  // Doğrusal ara noktalar atılır: yalnızca köşeler ve uçlar kalır.
  const simplify = (r) => r.filter((p, i) => {
    if (i === 0 || i === r.length - 1) return true;
    const [a, b] = [r[i - 1], r[i + 1]];
    return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > 0.05;
  });
  return runs.map((r) => simplify(r).map(L));
}
