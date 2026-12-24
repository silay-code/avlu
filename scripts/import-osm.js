// OpenStreetMap mekân içe aktarma: Overpass API'den indirilmiş JSON dosyasını Civar mekânlarına dönüştürür.
//
// 1) Kampüs çevresi için Overpass sorgusunu bir kez çalıştır ve sonucu kaydet (ör. overpass-turbo.eu'da "Export > raw data"):
//
//    [out:json][timeout:60];
//    (
//      nwr(around:1500,41.0255,28.9744)[amenity~"^(restaurant|fast_food|cafe|pharmacy|atm|bank|library|post_office)$"];
//      nwr(around:1500,41.0255,28.9744)[shop~"^(bakery|supermarket|convenience|stationery|copyshop|laundry|bicycle)$"];
//    );
//    out center tags meta;
//
// 2) node scripts/import-osm.js osm.json --out=data/places.json
// 3) Sunucuyu AVLU_PLACES=data/places.json ile başlat (yalnızca depoda olmayan mekânlar eklenir).
//
// Veri ODbL lisanslıdır: arayüz bu mekânlarda "OpenStreetMap katkıcıları" atfını gösterir.
// Overpass ortak sunucuları yoğun ve otomatik sorgu için değildir; sorguyu elle, seyrek çalıştır.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAP = [
  [{ amenity: 'restaurant' }, 'yemek', 'lokanta'],
  [{ amenity: 'fast_food' }, 'yemek', 'fastfood'],
  [{ shop: 'bakery' }, 'yemek', 'firin'],
  [{ amenity: 'cafe' }, 'kahve', 'kafe'],
  [{ amenity: 'library' }, 'kahve', 'kutuphane'],
  [{ amenity: 'food_court' }, 'yemek', 'lokanta'],
  [{ amenity: 'pharmacy' }, 'ihtiyac', 'eczane'],
  [{ amenity: 'atm' }, 'ihtiyac', 'atm'],
  [{ amenity: 'bank' }, 'ihtiyac', 'atm'],
  [{ amenity: 'post_office' }, 'ihtiyac', 'kargo'],
  [{ shop: 'supermarket' }, 'ihtiyac', 'market'],
  [{ shop: 'convenience' }, 'ihtiyac', 'market'],
  [{ shop: 'stationery' }, 'ihtiyac', 'kirtasiye'],
  [{ shop: 'copyshop' }, 'ihtiyac', 'kirtasiye'],
  [{ shop: 'laundry' }, 'ihtiyac', 'camasir'],
  [{ shop: 'bicycle' }, 'ihtiyac', 'tamir'],
];

const DAY = { Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6 };
const ORDER = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

/**
 * opening_hours'un yaygın biçimlerini çözer: "24/7", "Mo-Fr 08:00-20:00; Sa 09:00-14:00; Su off".
 * Tatil, ay, hafta numarası gibi karmaşık kurallar çözülmez; o zaman null döner ve metin olduğu gibi gösterilir.
 */
export function parseOpeningHours(s) {
  if (!s) return null;
  s = s.trim();
  if (s === '24/7') return Array.from({ length: 7 }, () => [[0, 1440]]);
  const week = Array.from({ length: 7 }, () => []);
  for (const rule of s.split(';').map((x) => x.trim()).filter(Boolean)) {
    const m = rule.match(/^((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?(?:,(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)*)\s+(off|closed|\d\d:\d\d-\d\d:\d\d(?:,\d\d:\d\d-\d\d:\d\d)*)$/);
    if (!m) return null;
    const days = [];
    for (const part of m[1].split(',')) {
      const [a, b] = part.split('-');
      if (!b) days.push(a);
      else { let i = ORDER.indexOf(a); const j = ORDER.indexOf(b); for (;;) { days.push(ORDER[i]); if (i === j) break; i = (i + 1) % 7; } }
    }
    const spans = m[2] === 'off' || m[2] === 'closed' ? [] : m[2].split(',').map((x) => { const [a, b] = x.split('-'); return [toMin(a), toMin(b) === 0 ? 1440 : toMin(b)]; });
    for (const d of days) week[DAY[d]] = spans;
  }
  return week;
}

export function convertOsm(json) {
  const out = [];
  for (const el of json.elements || []) {
    const t = el.tags || {};
    if (!t.name) continue;
    const hit = MAP.find(([cond]) => Object.entries(cond).every(([k, v]) => t[k] === v));
    if (!hit) continue;
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null) continue;
    const hours = parseOpeningHours(t.opening_hours);
    out.push({
      id: `osm-${el.type}-${el.id}`, name: t.name, cat: hit[1], kind: hit[2],
      at: [Number(lat.toFixed(6)), Number(lon.toFixed(6))],
      address: [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' No: ') || 'Adres bilgisi yok',
      hours, hoursText: hours ? null : t.opening_hours || null,
      desc: '', features: [t.diet_vegetarian === 'yes' && 'Vejetaryen seçenek', t.internet_access === 'wlan' && 'Kablosuz internet'].filter(Boolean),
      status: 'active', source: 'osm', checkedAt: el.timestamp ? Date.parse(el.timestamp) : null, createdAt: Date.now(), updates: [],
    });
  }
  return out;
}

/* ---------- kampüs alanı ---------- */
/**
 * Overpass'ın `out geom` çıktısından üniversite alanını seçer: adı eşleşen en büyük alan.
 * Dönüş: { name, at: [enlem, boylam], outline: [[enlem, boylam], ...] | null, osm: 'way/123' } ya da null
 */
export function pickCampus(json, { name } = {}) {
  const re = name ? new RegExp(name, 'i') : null;
  const cands = [];
  for (const el of json.elements || []) {
    const t = el.tags || {};
    if (t.amenity !== 'university' && !re?.test(t.name || '')) continue;
    if (re && !re.test(`${t.name || ''} ${t['name:tr'] || ''} ${t.operator || ''}`)) continue;
    let outline = null;
    if (el.type === 'way' && el.geometry?.length > 3) outline = el.geometry.map((g) => [g.lat, g.lon]);
    if (el.type === 'relation') {
      const outer = (el.members || []).filter((m) => m.role === 'outer' && m.geometry?.length > 3).sort((a, b) => b.geometry.length - a.geometry.length)[0];
      if (outer) outline = outer.geometry.map((g) => [g.lat, g.lon]);
    }
    const b = el.bounds;
    const at = b ? [(b.minlat + b.maxlat) / 2, (b.minlon + b.maxlon) / 2] : el.lat != null ? [el.lat, el.lon] : el.center ? [el.center.lat, el.center.lon] : null;
    if (!at) continue;
    const area = b ? (b.maxlat - b.minlat) * (b.maxlon - b.minlon) : 0;
    cands.push({ name: t.name || 'Kampüs', at: at.map((v) => Number(v.toFixed(6))), outline: outline && simplify(outline, 1.2e-5), area, osm: `${el.type}/${el.id}` });
  }
  cands.sort((a, b) => b.area - a.area);
  return cands[0] || null;
}

// Douglas-Peucker: kampüs sınırı yüzlerce noktadan oluşabilir; çizim için yeterli olanı tut.
function simplify(pts, eps) {
  if (pts.length < 4) return pts;
  const d = (p, a, b) => { const [x, y] = p, [x1, y1] = a, [x2, y2] = b; const dx = x2 - x1, dy = y2 - y1; const L = dx * dx + dy * dy || 1e-12; const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / L)); return Math.hypot(x - x1 - t * dx, y - y1 - t * dy); };
  let max = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) { const v = d(pts[i], pts[0], pts[pts.length - 1]); if (v > max) { max = v; idx = i; } }
  if (max <= eps) return [pts[0], pts[pts.length - 1]];
  return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)];
}

/* ---------- duraklar ve hatlar ---------- */
const MODE = { bus: 'bus', trolleybus: 'bus', minibus: 'minibus', share_taxi: 'minibus', tram: 'tram', light_rail: 'tram', subway: 'metro', train: 'rail', ferry: 'ferry' };
const INKS = ['blue', 'green', 'pink', 'orange', 'ink', 'yellow'];
const dist = (a, b) => { const R = 6371008.8, r = Math.PI / 180; const s = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(s)); };

/**
 * OpenStreetMap'teki duraklardan ve hat ilişkilerinden (type=route) Civar tarife biçimi.
 * OSM sefer saati içermez: güzergâhlar ve duraklar gelir, sefer listesi boş kalır (`hasTimes: false`).
 * Durak sırası hat ilişkisinin üyelerinden gelir; güzergâh çizgisi duraklar arası düz çizgidir (yaklaşık).
 */
export function convertOsmTransit(json, { center, radius, stopRadius = radius }) {
  const nodes = new Map();
  for (const el of json.elements || []) if (el.type === 'node') nodes.set(el.id, el);
  const inside = (n) => dist([n.lat, n.lon], center) <= radius;
  const stopName = (n) => n.tags?.name || n.tags?.['name:tr'] || n.tags?.ref || 'Adsız durak';
  // Durak numarası: belediyenin durak tabelasındaki numara (ör. 1044). "Tiyatro Son Durak" gibi sayı
  // olmayan ref değerleri numara sayılmaz.
  const stopCode = (n) => (/^\d{1,6}(-\d{1,6})?$/.test(n.tags?.ref || '') ? n.tags.ref : null);
  // OSM'deki ham adlar sadeleştirilir: "Ulus Minibüs Hattı Durağı" → "Ulus", "Zeytinköy Durağı" → "Zeytinköy".
  const cleanName = (name) => name.replace(/\s+Minibüs Hattı Durağı$/i, '').replace(/\s+Durağı$/i, '').trim() || name;
  const isMinibus = (n) => /Minibüs Hattı Durağı$/i.test(n.tags?.name || '');
  const isNamed = (n) => n.tags?.name || n.tags?.['name:tr'];

  const stops = new Map();
  const addStop = (n) => {
    const id = `osm${n.id}`;
    if (!stops.has(id)) {
      stops.set(id, {
        id, name: isNamed(n) ? cleanName(stopName(n)) : stopName(n), at: [Number(n.lat.toFixed(6)), Number(n.lon.toFixed(6))],
        code: stopCode(n), ...(isMinibus(n) ? { minibus: true } : {}), ...(isNamed(n) ? {} : { unnamed: true }),
      });
    }
    return id;
  };
  // Hat ilişkisi olmasa da kampüs çevresindeki bütün duraklar haritada görünsün.
  // (Hat kaydı olmayan duraklar için daha dar bir çevre: şehrin bütün durakları haritayı doldurmasın.)
  for (const n of nodes.values()) if ((n.tags?.highway === 'bus_stop' || n.tags?.public_transport === 'platform') && dist([n.lat, n.lon], center) <= stopRadius) addStop(n);

  const routes = new Map();
  const patterns = [];
  for (const el of json.elements || []) {
    if (el.type !== 'relation' || el.tags?.type !== 'route') continue;
    const mode = MODE[el.tags.route];
    if (!mode) continue;
    const members = (el.members || []).filter((m) => m.type === 'node' && nodes.has(m.ref));
    // Önce bekleme yerleri (platform), yoksa durma noktaları (stop) kullanılır; ikisi birden çift durak üretir.
    // Durak sırası: önce bekleme yerleri (platform), yoksa durma noktaları (stop). Bazı kayıtlarda roller eksik
    // yazılmıştır (ör. Denizli 110): rollü üyeler adı olan üyelerin yarısından azsa adı olan bütün düğümler alınır.
    const named = members.filter((m) => { const t = nodes.get(m.ref)?.tags || {}; return t.name || t.ref || t.highway === 'bus_stop'; });
    const platforms = members.filter((m) => /^platform/.test(m.role));
    const stopsRole = members.filter((m) => /^stop/.test(m.role));
    let seq = platforms.length >= 2 && platforms.length * 2 >= named.length ? platforms
      : stopsRole.length >= 2 && stopsRole.length * 2 >= named.length ? stopsRole : named;
    let list = seq.map((m) => nodes.get(m.ref)).filter(inside);
    // Aynı adlı, birbirine çok yakın ardışık durakları birleştir.
    list = list.filter((n, i) => i === 0 || !(stopName(n) === stopName(list[i - 1]) && dist([n.lat, n.lon], [list[i - 1].lat, list[i - 1].lon]) < 80));
    if (list.length < 2) continue;
    const ref = el.tags.ref || el.tags.name || String(el.id);
    const rid = `r-${ref}`;
    if (!routes.has(rid)) {
      routes.set(rid, { id: rid, short: el.tags.ref || (el.tags.name || '').slice(0, 8) || '?', name: el.tags.name || `${el.tags.from || ''} – ${el.tags.to || ''}`.trim(), mode, ink: INKS[routes.size % INKS.length], agency: el.tags.operator || el.tags.network || '' });
    }
    const ids = list.map(addStop);
    const shape = list.map((n) => [Number(n.lat.toFixed(6)), Number(n.lon.toFixed(6))]);
    // Sefer süresi bilinmiyor: durak aralarındaki uzaklıktan kaba bir tahmin (dakikada 300 m); yalnızca sıralama için.
    let acc = 0;
    const offsets = shape.map((p, i) => (i === 0 ? 0 : (acc += dist(shape[i - 1], p)) && Math.max(i, Math.round(acc / 300))));
    patterns.push({ id: `osm-r${el.id}`, routeId: rid, headsign: el.tags.to || stopName(list[list.length - 1]), stops: ids, offsets, shape, trips: { weekday: [], saturday: [], sunday: [] } });
  }
  // Adı olmayan duraklar en yakın adlı durağa göre anılır ("Polis Evi yakını"); uydurma bir ad verilmez.
  const named = [...stops.values()].filter((s) => !s.unnamed);
  for (const s of stops.values()) {
    if (!s.unnamed) continue;
    let best = null, bd = Infinity;
    for (const o of named) { const d = dist(s.at, o.at); if (d < bd) { bd = d; best = o; } }
    s.name = best && bd <= 400 ? `${best.name} yakını` : 'Adsız durak';
  }
  return {
    source: { kind: 'osm', name: 'OpenStreetMap', hasTimes: false, note: 'Duraklar ve hatlar OpenStreetMap katkıcılarından (ODbL). Sefer saatleri yok; belediyenin tarifesi (GTFS) yüklenince saatler ve rota süreleri gelir.', importedAt: Date.now() },
    stops: [...stops.values()],
    routes: [...routes.values()],
    patterns,
  };
}

/*
 * OSM hat kaydında güzergâh çizgisi yoksa şekil yalnızca durak noktalarıdır ve harita duraktan durağa
 * düz çizer. Bu adım her hattı, durakları sırayla ara nokta alarak OSRM araç yoluna oturtur ve şekli
 * yol çizgisiyle değiştirir (durak sırası ve süre tahmini değişmez). Ağ gerektirir; kurulumda bir kez
 * çalışır. Servis yanıt vermezse o hat düz kalır.
 */
export async function snapTransitShapes(transit, { url = 'https://routing.openstreetmap.de/routed-car/route/v1/driving', fetchImpl = fetch, log = () => {} } = {}) {
  let done = 0;
  for (const p of transit.patterns) {
    if (p.roadShape || p.shape.length < 2 || p.shape.length > p.stops.length) continue;
    const coords = p.shape.map(([la, lo]) => `${lo},${la}`).join(';');
    try {
      const res = await fetchImpl(`${url}/${coords}?overview=full&geometries=geojson&steps=false`);
      const j = res.ok ? await res.json() : null;
      const line = j?.code === 'Ok' && j.routes?.[0]?.geometry?.coordinates;
      if (!line?.length) throw new Error(res.ok ? (j?.code || 'yanıt boş') : `HTTP ${res.status}`);
      const pts = line.map(([lo, la]) => [Number(la.toFixed(6)), Number(lo.toFixed(6))]);
      // Her durağın çizgideki yeri: OSRM'in yola oturttuğu ara nokta, çizginin bir köşesidir; sırayla ileriye doğru aranır.
      const idx = [];
      let from = 0;
      for (const w of j.waypoints || []) {
        const at = [w.location[1], w.location[0]];
        let best = from, bd = Infinity;
        for (let i = from; i < pts.length; i++) { const d = dist(at, pts[i]); if (d < bd) { bd = d; best = i; } if (d < 1) break; }
        idx.push(best + 1);
        from = best;
      }
      p.shape = [p.shape[0], ...pts, p.shape[p.shape.length - 1]];
      if (idx.length === p.stops.length) { idx[0] = 0; idx[idx.length - 1] = p.shape.length - 1; p.stopIdx = idx; }
      p.roadShape = true;
      done++;
    } catch (e) { log(`  ${p.id}: yola oturtulamadı (${e.message}); düz çizgi kaldı`); }
    await new Promise((r) => setTimeout(r, 300)); // ortak sunucuyu yormamak için
  }
  return done;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
  const outArg = process.argv.find((a) => a.startsWith('--out='));
  if (!file) { console.log('Kullanım: node scripts/import-osm.js <overpass.json> [--out=data/places.json]'); process.exit(1); }
  const places = convertOsm(JSON.parse(readFileSync(file, 'utf8')));
  const out = outArg ? outArg.slice(6) : 'data/places.json';
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(places, null, 1));
  console.log(`${places.length} mekân -> ${out} (saatleri çözülemeyen ${places.filter((p) => !p.hours).length} mekânda metin olarak gösterilecek)`);
}
