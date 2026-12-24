// Civar'ı gerçek bir kampüse kurar: kampüs sınırını, çevredeki mekânları ve otobüs duraklarıyla hatları
// OpenStreetMap'ten (Overpass API) bir kez indirir, dönüştürür ve civar.config.json yazar.
//
//   npm run kampus -- denizli                 Pamukkale Üniversitesi Kınıklı Kampüsü, Denizli
//   npm run kampus -- liste                   hazır kampüsleri listeler
//   npm run kampus -- ozel --center=37.74,29.10 --name="Kampüs adı" --city=Şehir [--match=Üniversite]
//   npm run kampus -- ornek                   örnek (hayali) kampüse döner: civar.config.json silinir
//
// Ek seçenekler: --radius=3000 (mekânlar, m)  --transit-radius=9000 (duraklar ve hatlar, m)
//                --overpass=https://overpass-api.de/api/interpreter   --from-dir=klasör (indirmeden, kayıtlı ham dosyalardan)
//                --duz (hat çizgilerini OSRM ile yollara oturtma; duraktan durağa düz kalsın)
//                --osm-hatlar (Denizli: belediyenin CBS hatları yerine yalnızca OpenStreetMap'teki hatlar)
//
// İndirilen veri OpenStreetMap katkıcılarına aittir (ODbL); arayüz atfı gösterir. Overpass ortak sunucusu
// seyrek ve elle yapılan sorgular içindir: bu komutu kurulumda bir kez çalıştır, döngüye koyma.
import { writeFileSync, mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertOsm, pickCampus, convertOsmTransit, snapTransitShapes } from './import-osm.js';
import { distance } from '../shared/geo.js';
import { createDenizliCbs, cbsToTransit } from '../server/providers/denizli-cbs.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/*
 * Hazır kampüsler. Merkez koordinatı kampüsün yaklaşık ortasıdır; komut OpenStreetMap'teki üniversite
 * alanını bulursa merkezi ve sınırı oradan alır. Ana giriş farklıysa civar.config.json içinde campus.at
 * elle düzeltilebilir.
 */
export const PRESETS = {
  denizli: {
    id: 'denizli', city: 'Denizli', name: 'Kınıklı Kampüsü', university: 'Pamukkale Üniversitesi',
    // Kaynak: Wikipedia "Pamukkale University" sayfasındaki koordinat (37.739787, 29.101539).
    center: [37.739787, 29.101539], match: 'Pamukkale', radius: 3000, transitRadius: 9000,
    note: 'Kampüs sınırı ve mekânlar OpenStreetMap katkıcılarından (ODbL).',
    transitNote: 'Duraklar ve hatlar OpenStreetMap\'ten; OSM\'de kayıtlı hat az ve sefer saati yok. Belediyenin ulaşım servisi anahtarla bağlanınca saatler, aktarmalı rota ve canlı otobüs bilgisi gelir.',
  },
};

export const QUERIES = {
  campus: ({ center: [la, lo], match }) => `[out:json][timeout:60];
nwr(around:2500,${la},${lo})[amenity=university]${match ? `["name"~"${match}",i]` : ''};
out geom;`,
  places: ({ center: [la, lo], radius }) => `[out:json][timeout:90];
(
  nwr(around:${radius},${la},${lo})[amenity~"^(restaurant|fast_food|cafe|food_court|pharmacy|atm|bank|library|post_office)$"][name];
  nwr(around:${radius},${la},${lo})[shop~"^(bakery|supermarket|convenience|stationery|copyshop|laundry|bicycle)$"][name];
);
out center tags meta;`,
  transit: ({ center: [la, lo], transitRadius }) => `[out:json][timeout:120];
(
  node(around:${transitRadius},${la},${lo})[highway=bus_stop];
  rel(around:${transitRadius},${la},${lo})[type=route][route~"^(bus|minibus|share_taxi|trolleybus|tram|light_rail)$"];
)->.a;
.a out body;
node(r.a);
out body;`,
};

async function overpass(url, query) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Avlu-kampus-kur/1.0 (ogrenci projesi; kurulumda tek seferlik sorgu)' },
    body: 'data=' + encodeURIComponent(query),
  });
  if (res.status === 429 || res.status === 504) throw new Error(`Overpass sunucusu meşgul (HTTP ${res.status}). Birkaç dakika sonra tekrar dene ya da --overpass= ile başka bir sunucu ver.`);
  if (!res.ok) throw new Error(`Overpass isteği başarısız: HTTP ${res.status}`);
  return res.json();
}

export const CBS_TRANSIT_NOTE = 'Hatlar ve duraklar Denizli Büyükşehir Belediyesi CBS servisinden (adres.denizli.bel.tr). Bir durağın hangi hatta olduğu güzergâh çizgisine uzaklıktan çıkarıldı; resmî durak listesi değildir. Sefer saati yok; belediyenin ulaşım servisi anahtarla bağlanınca saatler, aktarmalı rota ve canlı otobüs bilgisi gelir.';

/*
 * Belediyenin hatları (CBS) ile OpenStreetMap'teki hatların birleşimi. Belediyede aynı numarası olan OSM hatları
 * çıkarılır (belediyenin güzergâhı ve iki yönü esas); kalanlar (ör. minibüs) korunur. Bir OSM durağı aynı
 * numaralı ya da 20 m yakınındaki belediye durağıyla aynı sayılır, kalan OSM hattında kullanılmıyorsa atılır.
 */
export function withCbs(osm, cbs, { note = CBS_TRANSIT_NOTE } = {}) {
  const nos = new Set(cbs.routes.map((r) => r.short));
  const routes = osm.routes.filter((r) => !nos.has(r.short));
  const keep = new Set(routes.map((r) => r.id));
  const patterns = osm.patterns.filter((p) => keep.has(p.routeId));
  const usedOsm = new Set(patterns.flatMap((p) => p.stops));
  const codes = new Set(cbs.stops.map((s) => s.code).filter(Boolean));
  const dup = (s) => (s.code && codes.has(s.code)) || cbs.stops.some((c) => distance(c.at, s.at) < 20);
  const stops = osm.stops.filter((s) => usedOsm.has(s.id) || !dup(s));
  return {
    source: { kind: 'cbs', name: 'Denizli Büyükşehir Belediyesi CBS', hasTimes: false, note, importedAt: Date.now() },
    stops: [...cbs.stops, ...stops], routes: [...cbs.routes, ...routes], patterns: [...cbs.patterns, ...patterns],
  };
}

/** Ham OSM çıktılarından Civar dosyaları. Ağdan bağımsız; testler bunu doğrudan çağırır. */
export function build(preset, raw) {
  const campus = pickCampus(raw.campus, { name: preset.match });
  const center = campus && distance(campus.at, preset.center) < 3000 ? campus.at : preset.center;
  const places = convertOsm(raw.places).filter((p) => distance(p.at, center) <= preset.radius);
  // Kampüs sınırının içindeki yemek yerleri, kafeler ve kütüphaneler "Kampüs" kategorisine alınır.
  if (campus?.outline) for (const p of places) if (inPolygon(p.at, campus.outline) && ['lokanta', 'fastfood', 'kutuphane', 'kafe'].includes(p.kind)) p.cat = 'kampus';
  const transit = convertOsmTransit(raw.transit, { center, radius: preset.transitRadius, stopRadius: preset.radius });
  if (preset.transitNote) transit.source.note = preset.transitNote;
  return {
    campus: { name: preset.name, university: preset.university, at: center, outline: campus?.outline || null, osm: campus?.osm || null },
    places, transit,
  };
}

function inPolygon([y, x], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function parseArgs(argv) {
  const pos = argv.filter((a) => !a.startsWith('--'));
  const opt = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=') || true]; }));
  return { cmd: pos[0], opt };
}

async function main() {
  const { cmd, opt } = parseArgs(process.argv.slice(2));
  const cfgFile = join(root, 'civar.config.json');

  if (!cmd || cmd === 'liste') {
    console.log('Hazır kampüsler:');
    for (const p of Object.values(PRESETS)) console.log(`  ${p.id.padEnd(10)} ${p.university}, ${p.name} (${p.city})`);
    console.log('\nKullanım: npm run kampus -- denizli   |   npm run kampus -- ornek   |   npm run kampus -- ozel --center=enlem,boylam --name="Ad" --city=Şehir');
    return;
  }
  if (cmd === 'ornek') {
    if (existsSync(cfgFile)) { rmSync(cfgFile); console.log('civar.config.json silindi.'); }
    console.log('Sunucuyu yeniden başlatınca örnek (hayali) kampüs açılır.');
    return;
  }

  let preset = PRESETS[cmd];
  if (cmd === 'ozel') {
    const center = String(opt.center || '').split(',').map(Number);
    if (center.length !== 2 || center.some((v) => !Number.isFinite(v))) throw new Error('--center=enlem,boylam gerekli (ör. --center=37.7398,29.1015).');
    preset = { id: String(opt.id || 'ozel'), city: String(opt.city || ''), name: String(opt.name || 'Kampüs'), university: String(opt.university || opt.name || ''), center, match: opt.match ? String(opt.match) : '', radius: 3000, transitRadius: 9000, note: 'Kampüs sınırı, mekânlar, duraklar ve hatlar OpenStreetMap katkıcılarından (ODbL).' };
  }
  if (!preset) throw new Error(`"${cmd}" diye hazır bir kampüs yok. "npm run kampus -- liste" ile bak ya da "ozel" kullan.`);
  preset = { ...preset, radius: Number(opt.radius || preset.radius), transitRadius: Number(opt['transit-radius'] || preset.transitRadius) };

  const dir = join(root, 'kampusler', preset.id);
  const rawDir = opt['from-dir'] ? join(root, String(opt['from-dir'])) : join(dir, 'osm');
  mkdirSync(rawDir, { recursive: true });
  mkdirSync(dir, { recursive: true });
  const url = String(opt.overpass || 'https://overpass-api.de/api/interpreter');

  const raw = {};
  for (const key of ['campus', 'places', 'transit']) {
    const file = join(rawDir, `${key}.json`);
    if (opt['from-dir'] || (existsSync(file) && !opt.yenile)) {
      raw[key] = JSON.parse(readFileSync(file, 'utf8'));
      console.log(`· ${key}: kayıtlı dosyadan (${relative(root, file)})`);
      continue;
    }
    process.stdout.write(`· ${key}: OpenStreetMap'ten indiriliyor… `);
    raw[key] = await overpass(url, QUERIES[key](preset));
    writeFileSync(file, JSON.stringify(raw[key]));
    console.log(`${raw[key].elements?.length || 0} öğe`);
    await new Promise((r) => setTimeout(r, 1500)); // sunucuyu yormamak için sorgular arasında kısa bekleme
  }

  const out = build(preset, raw);
  // Denizli: hatlar belediyenin CBS servisinden (bütün şehir hatları, iki yön, gerçek güzergâh çizgisi).
  if (preset.id === 'denizli' && !opt['osm-hatlar']) {
    process.stdout.write('· hatlar: belediyenin CBS servisinden… ');
    try {
      const { data } = await createDenizliCbs({ cacheFile: join(root, 'data', 'denizli-cbs.json') }).get();
      out.transit = withCbs(out.transit, cbsToTransit(data));
      console.log(`${out.transit.routes.length} hat, ${out.transit.patterns.length} güzergâh, ${out.transit.stops.length} durak`);
    } catch (e) { console.log(`alınamadı (${e.message}); OpenStreetMap hatları kullanılıyor`); }
  }
  if (!opt.duz && out.transit.patterns.some((p) => !p.roadShape)) {
    process.stdout.write('· hatlar: güzergâhlar yollara oturtuluyor (OSRM)… ');
    const warn = [], todo = out.transit.patterns.filter((p) => !p.roadShape).length;
    const n = await snapTransitShapes(out.transit, { log: (m) => warn.push(m) });
    console.log(`${n}/${todo}`);
    for (const m of warn) console.log(m);
  }
  writeFileSync(join(dir, 'places.json'), JSON.stringify(out.places, null, 1));
  writeFileSync(join(dir, 'transit.json'), JSON.stringify(out.transit));
  const config = {
    city: preset.city,
    note: preset.note,
    campus: { name: out.campus.name, university: out.campus.university, at: out.campus.at, outline: out.campus.outline },
    // Vektör altlık (OpenFreeMap, OpenMapTiles şeması): Avlu'nun kendi stiliyle çizilir. Açılamazsa raster OSM karoları.
    tiles: {
      type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenStreetMap katkıcıları · OpenMapTiles · OpenFreeMap', maxZoom: 20,
      fallback: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '© OpenStreetMap katkıcıları', maxZoom: 19 },
    },
    transit: relative(root, join(dir, 'transit.json')).split('\\').join('/'),
    places: relative(root, join(dir, 'places.json')).split('\\').join('/'),
  };
  if (preset.id === 'denizli') {
    config.transitApi = { provider: 'denizli', keyEnv: 'AVLU_DENIZLI_API_KEY' };
    // Belediyenin herkese açık CBS servisi: bütün duraklar, hat güzergâhları, kart dolum noktaları (anahtar istemez).
    config.cbs = { provider: 'denizli' };
  }
  // 3B kampüs ve bina rehberi (scripts/import-kampus.js çıktısı) daha önce kurulduysa korunur.
  const rel = (f) => relative(root, join(dir, f)).split('\\').join('/');
  if (existsSync(join(dir, 'kampus-binalar.json'))) config.kampus = { binalar: rel('kampus-binalar.json'), bilgi: rel('kampus-bilgi.json') };
  writeFileSync(cfgFile, JSON.stringify(config, null, 2));

  console.log(`\n${out.campus.university} ${out.campus.name}${out.campus.osm ? ` (OSM ${out.campus.osm})` : ' (kampüs alanı OSM\'de bulunamadı; merkez hazır koordinattan)'}`);
  console.log(`  ${out.places.length} mekân, ${out.transit.stops.length} durak, ${out.transit.routes.length} hat${out.transit.source.kind === 'cbs' ? ' (belediye CBS)' : ''}`);
  if (!out.transit.routes.length) console.log('  Not: OpenStreetMap\'te bu çevre için hat kaydı yok; duraklar haritada görünür, "hangi hat gider" hesaplanamaz.');
  console.log('\ncivar.config.json yazıldı. Sunucuyu yeniden başlat: npm run dev');
  if (config.transitApi) console.log('Sefer saatleri ve canlı otobüs bilgisi için belediyeden alınan API anahtarını AVLU_DENIZLI_API_KEY olarak ver (bkz. docs/MIMARI.md 8.8).');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error('\nHata: ' + e.message); process.exit(1); });
}
