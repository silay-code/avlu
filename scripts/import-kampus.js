// Kampüs binaları: OpenStreetMap ham verisinden 3B kampüs görünümü için bina tabanlarını, kampüs içi yolları ve
// yeşil alanları çıkarır. Bina adlarını, türlerini ve bölümleri okul bilgisi dosyası tamamlar (kampus-bilgi.json).
//
// 1) Kampüs alanının ham verisini bir kez indir. İki biçim de olur:
//    - OSM ana API (küçük alanlar için):
//        https://api.openstreetmap.org/api/0.6/map.json?bbox=<batı>,<güney>,<doğu>,<kuzey>
//    - Overpass ("out geom" ile):
//        [out:json][timeout:90];
//        ( way(<güney>,<batı>,<kuzey>,<doğu>)[building]; way(...)[highway]; way(...)[leisure];
//          way(...)[landuse]; way(...)[natural]; way(...)[amenity=parking]; nwr(...)[name]; );
//        out geom tags;
// 2) node scripts/import-kampus.js ham.json --out=kampusler/denizli/kampus-binalar.json
//    Kampüs sınırı civar.config.json'daki campus.outline'dan okunur (--config=başka.json).
// 3) civar.config.json'a ekle:  "kampus": { "binalar": "kampusler/denizli/kampus-binalar.json", "bilgi": "kampusler/denizli/kampus-bilgi.json" }
//
// Veri ODbL lisanslıdır; arayüz "OpenStreetMap katkıcıları" atfını gösterir. Ortak sunucuları döngüde sorgulama.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kindFromTags, levelsFromTags, inPolygon, centroid } from '../shared/kampus.js';
import { distance } from '../shared/geo.js';

const r6 = (v) => Math.round(v * 1e6) / 1e6;
// Yol ve alanlarda 5 basamak (~1 m) yeter; dosya küçülür.
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const AREA = {
  green: (t) => ['park', 'garden', 'common'].includes(t.leisure) || ['grass', 'forest', 'meadow', 'recreation_ground', 'village_green', 'allotments'].includes(t.landuse) || ['wood', 'scrub', 'grassland'].includes(t.natural),
  pitch: (t) => ['pitch', 'track', 'stadium'].includes(t.leisure),
  water: (t) => t.natural === 'water' || t.leisure === 'swimming_pool',
  parking: (t) => t.amenity === 'parking',
};
// Yolun genişliği (metre): çizimde zemin dokusuna bu kalınlıkta basılır.
const ROAD = { primary: 14, secondary: 12, tertiary: 9, residential: 7, unclassified: 6, service: 5, living_street: 5, pedestrian: 5, footway: 2.4, path: 2, steps: 2.4, cycleway: 2.4, track: 3 };

/** Ham OSM JSON'undan (API ya da Overpass) yolları [[enlem, boylam]] dizisi olarak çözen bir okuyucu. */
function reader(json) {
  const nodes = new Map();
  for (const e of json.elements || []) if (e.type === 'node') nodes.set(e.id, e);
  const ways = new Map();
  const coords = (w) => (w.geometry ? w.geometry.filter(Boolean).map((g) => [g.lat, g.lon]) : (w.nodes || []).map((id) => nodes.get(id)).filter(Boolean).map((n) => [n.lat, n.lon]));
  for (const e of json.elements || []) if (e.type === 'way') ways.set(e.id, e);
  return { nodes, ways, coords };
}

/**
 * Dönüştürme. outline: kampüs sınırı [[enlem, boylam]]; margin: sınırın çevresinde bağlam için çizilecek şerit (m).
 * Binalar: ağırlık merkezi sınırın içinde olanlar. Yollar ve alanlar: sınırın margin kadar çevresine değenler.
 */
export function convertCampus(json, outline, { margin = 80 } = {}) {
  const { nodes, ways, coords } = reader(json);
  const lats = outline.map((p) => p[0]), lons = outline.map((p) => p[1]);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const dLat = margin / 111320, dLon = margin / (111320 * Math.cos((midLat * Math.PI) / 180));
  const box = { s: Math.min(...lats) - dLat, n: Math.max(...lats) + dLat, w: Math.min(...lons) - dLon, e: Math.max(...lons) + dLon };
  const inBox = ([la, lo]) => la >= box.s && la <= box.n && lo >= box.w && lo <= box.e;
  const ring = (pts) => {
    const out = pts.map(([la, lo]) => [r6(la), r6(lo)]);
    if (out.length > 1 && out[0][0] === out.at(-1)[0] && out[0][1] === out.at(-1)[1]) out.pop();
    return out;
  };

  // Çok parçalı binaların (multipolygon) dış halkası da bina sayılır.
  const shapes = [];
  for (const w of ways.values()) if (w.tags?.building) shapes.push({ id: `osm-w-${w.id}`, tags: w.tags, pts: coords(w) });
  for (const r of (json.elements || []).filter((e) => e.type === 'relation' && e.tags?.building)) {
    const outer = (r.members || []).find((m) => m.type === 'way' && m.role === 'outer');
    const w = outer && (ways.get(outer.ref) || (outer.geometry ? { geometry: outer.geometry } : null));
    if (w) shapes.push({ id: `osm-r-${r.id}`, tags: { ...(w.tags || {}), ...r.tags }, pts: coords(w) });
  }

  // Ada sahip noktalar (ör. "Fen Edebiyat Fakültesi" düğümü) içinde durdukları adsız binaya ad verir.
  const named = [...nodes.values()].filter((n) => n.tags?.name && !n.tags.highway && !n.tags.public_transport && !n.tags.shop && !['atm', 'bank', 'pharmacy', 'bicycle_rental'].includes(n.tags.amenity));

  const buildings = [];
  for (const s of shapes) {
    if (s.pts.length < 3) continue;
    const poly = ring(s.pts);
    if (poly.length < 3 || !inPolygon(centroid(poly), outline)) continue;
    const tags = { ...s.tags };
    const inner = named.filter((n) => inPolygon([n.lat, n.lon], poly));
    if (!tags.name && inner.length) Object.assign(tags, { ...inner[0].tags, building: tags.building });
    const kind = kindFromTags(tags);
    const lv = levelsFromTags(tags, kind);
    buildings.push({
      id: s.id, name: tags.name || null, kind, levels: lv.levels, estimated: lv.estimated, poly,
      // Bina içindeki diğer adlı noktalar (ör. "Acil Servis"): bilgi dosyası yazılırken ipucu olsun diye.
      ...(inner.length > (s.tags.name ? 0 : 1) ? { inside: inner.slice(s.tags.name ? 0 : 1).map((n) => n.tags.name) } : {}),
    });
  }

  const paths = [];
  const areas = [];
  for (const w of ways.values()) {
    const t = w.tags || {};
    const pts = coords(w);
    if (pts.length < 2 || !pts.some(inBox)) continue;
    if (t.highway && ROAD[t.highway] && t.tunnel !== 'yes' && t.area !== 'yes') {
      paths.push({ kind: t.highway, width: ROAD[t.highway], name: t.name || null, pts: pts.map(([la, lo]) => [r5(la), r5(lo)]) });
      continue;
    }
    const k = Object.keys(AREA).find((a) => AREA[a](t));
    if (k && pts.length >= 3) areas.push({ kind: k, name: t.name || null, poly: ring(pts).map(([la, lo]) => [r5(la), r5(lo)]) });
  }
  buildings.sort((a, b) => a.id.localeCompare(b.id));
  return { buildings, paths, areas };
}

/* ---------- komut satırı ---------- */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = Object.fromEntries(process.argv.slice(3).map((a) => a.replace(/^--/, '').split('=')).map(([k, ...v]) => [k, v.join('=') || true]));
  const file = process.argv[2];
  if (!file) { console.error('Kullanım: node scripts/import-kampus.js ham-osm.json --out=kampusler/denizli/kampus-binalar.json [--config=civar.config.json]'); process.exit(1); }
  const cfg = JSON.parse(readFileSync(args.config || join(root, 'civar.config.json'), 'utf8'));
  const outline = cfg.campus?.outline;
  if (!Array.isArray(outline) || outline.length < 3) { console.error('civar.config.json içinde campus.outline yok; önce npm run kampus çalıştırılmalı.'); process.exit(1); }
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const out = convertCampus(raw, outline, { margin: Number(args.margin || 80) });
  const span = Math.round(distance([Math.min(...outline.map((p) => p[0])), outline[0][1]], [Math.max(...outline.map((p) => p[0])), outline[0][1]]));
  const dest = args.out || join(root, 'kampusler', 'kampus-binalar.json');
  // Yerinde olmadığı bildirilen binalar (önceki dosyanın "removed" listesi) OSM'de hâlâ kayıtlı olsa da geri gelmez.
  let removed = null;
  if (existsSync(dest)) { try { removed = JSON.parse(readFileSync(dest, 'utf8')).removed || null; } catch { /* bozuk ya da eski dosya */ } }
  if (removed?.ids?.length) {
    const drop = new Set(removed.ids);
    const before = out.buildings.length;
    out.buildings = out.buildings.filter((b) => !drop.has(b.id));
    if (before !== out.buildings.length) console.log(`${before - out.buildings.length} bina "removed" listesinde olduğu için atlandı.`);
  }
  const doc = {
    source: { name: 'OpenStreetMap', license: 'ODbL', attribution: '© OpenStreetMap katkıcıları', fetchedAt: new Date().toISOString().slice(0, 10) },
    ...out,
    ...(removed ? { removed } : {}),
  };
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, JSON.stringify(doc));
  const namedN = out.buildings.filter((b) => b.name).length;
  console.log(`${out.buildings.length} bina (${namedN} adlı), ${out.paths.length} yol, ${out.areas.length} alan → ${dest} (kampüs kuzey-güney ~${span} m)`);
  for (const b of out.buildings.filter((x) => x.name || x.inside)) console.log(`  ${b.id.padEnd(16)} ${b.kind.padEnd(10)} ${b.levels}${b.estimated ? '?' : ' '} ${b.name || '(adsız)'}${b.inside ? '  [içinde: ' + b.inside.join(', ') + ']' : ''}`);
}
