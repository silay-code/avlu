import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeTile } from '../src/map/mvt.js';
import { paintTile, extractLabels, widthAt, roadClass, themeColors } from '../src/map/vector-style.js';
import { createGeocoder } from '../src/map/geocode.js';
import { createRouter, fmtDistance, fmtMinutes } from '../src/map/route.js';
import { basemapOf } from '../server/civar-config.js';
import { project } from '../shared/geo.js';

/* ---------- küçük bir MVT kodlayıcı: testte bilinen içerikli karo üretmek için ---------- */
const varint = (n) => { const out = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; out.push(b); } while (n); return out; };
const zz = (n) => (n << 1) ^ (n >> 31);
const key = (f, w) => varint((f << 3) | w);
const bytes = (f, arr) => [...key(f, 2), ...varint(arr.length), ...arr];
const str = (f, s) => bytes(f, [...new TextEncoder().encode(s)]);
const packed = (f, nums) => bytes(f, nums.flatMap(varint));
function geom(type, parts) {
  const out = []; let x = 0, y = 0;
  for (const pts of parts) {
    out.push((1 & 7) | (1 << 3), zz(pts[0][0] - x), zz(pts[0][1] - y)); [x, y] = pts[0];
    const rest = type === 3 ? pts.slice(1, -1) : pts.slice(1);
    if (rest.length) { out.push((2 & 7) | (rest.length << 3)); for (const p of rest) { out.push(zz(p[0] - x), zz(p[1] - y)); [x, y] = p; } }
    if (type === 3) out.push(7 | (1 << 3));
  }
  return out;
}
function layer(name, feats) {
  const keys = [], vals = [];
  const idx = (arr, v) => { let i = arr.indexOf(v); if (i < 0) { arr.push(v); i = arr.length - 1; } return i; };
  const fbytes = feats.map((f) => {
    const tags = Object.entries(f.props).flatMap(([k, v]) => [idx(keys, k), idx(vals, v)]);
    return bytes(2, [...packed(2, tags), ...key(3, 0), ...varint(f.type), ...packed(4, geom(f.type, f.parts))]);
  });
  const vbytes = vals.map((v) => bytes(4, typeof v === 'string' ? str(1, v) : [...key(4, 0), ...varint(v)]));
  return bytes(3, [...key(15, 0), ...varint(2), ...str(1, name), ...fbytes.flat(), ...keys.flatMap((k) => str(3, k)), ...vbytes.flat(), ...key(5, 0), ...varint(4096)]);
}
const TILE = new Uint8Array([
  ...layer('place', [{ type: 1, props: { class: 'suburb', name: 'Kınıklı', rank: 3 }, parts: [[[2048, 2048]]] }]),
  ...layer('transportation', [
    { type: 2, props: { class: 'primary' }, parts: [[[0, 1000], [4096, 1000]]] },
    { type: 2, props: { class: 'path', subclass: 'footway' }, parts: [[[100, 100], [300, 300]]] },
    { type: 2, props: { class: 'minor', brunnel: 'bridge' }, parts: [[[0, 3000], [1000, 3000]]] },
  ]),
  ...layer('transportation_name', [{ type: 2, props: { class: 'primary', name: 'Çamlık Bulvarı' }, parts: [[[0, 1000], [4096, 1000]]] }]),
  ...layer('building', [{ type: 3, props: { render_height: 12 }, parts: [[[3000, 3000], [3200, 3000], [3200, 3200], [3000, 3200], [3000, 3000]]] }]),
  ...layer('water', [{ type: 3, props: { class: 'lake' }, parts: [[[100, 3500], [600, 3500], [600, 4000], [100, 4000], [100, 3500]]] }]),
  ...layer('poi', [{ type: 1, props: { class: 'college', subclass: 'university', name: 'Pamukkale Üniversitesi', rank: 1 }, parts: [[[3100, 3100]]] }]),
]);

test('MVT: katmanlar, özellikler ve geometri çözülür', () => {
  const t = decodeTile(TILE);
  assert.deepEqual(Object.keys(t).sort(), ['building', 'place', 'poi', 'transportation', 'transportation_name', 'water']);
  assert.equal(t.place.extent, 4096);
  assert.deepEqual(t.place.features[0].props, { class: 'suburb', name: 'Kınıklı', rank: 3 });
  assert.deepEqual(t.place.features[0].geom, [[2048, 2048]]);
  assert.deepEqual(t.transportation.features[0].geom, [[0, 1000, 4096, 1000]]);
  // Alan halkası kapatılır (ilk nokta sona eklenir)
  const ring = t.building.features[0].geom[0];
  assert.deepEqual(ring.slice(0, 2), ring.slice(-2));
  assert.equal(ring.length, 10);
});

test('yazı adayları dünya koordinatına doğru çevrilir', () => {
  const z = 14, x = 9516, y = 6334;
  const labels = extractLabels(decodeTile(TILE), z, x, y);
  const place = labels.find((l) => l.kind === 'place');
  assert.equal(place.name, 'Kınıklı');
  // Karonun ortası: Web Mercator'da (x+0.5, y+0.5) karosunun merkezi
  const W = 2 * Math.PI * 6378137, n = 2 ** z;
  assert.ok(Math.abs(place.x - (((x + 0.5) / n) * W - W / 2)) < 1e-6);
  assert.ok(Math.abs(place.y - (W / 2 - ((y + 0.5) / n) * W)) < 1e-6);
  // Kampüs bu karonun içinde: dönüştürülen nokta project() ile aynı uzayda
  const campus = project([37.73916, 29.101268]);
  assert.ok(Math.abs(campus.x - place.x) < W / n && Math.abs(campus.y - place.y) < W / n);
  const road = labels.find((l) => l.kind === 'road');
  assert.equal(road.cls, 'primary');
  assert.equal(road.name, 'Çamlık Bulvarı');
  assert.ok(road.line instanceof Float64Array && road.line.length === 4);
  assert.ok(labels.some((l) => l.kind === 'poi' && l.cls === 'college'));
});

/** Çizim çağrılarını kaydeden sahte 2B bağlam. */
function mockCtx() {
  const log = { fills: 0, strokes: 0, widths: [], styles: [] };
  const g = {
    log, globalAlpha: 1, lineCap: 'butt', lineJoin: 'miter',
    set fillStyle(v) { log.styles.push(v); }, get fillStyle() { return ''; },
    set strokeStyle(v) { log.styles.push(v); }, get strokeStyle() { return ''; },
    set lineWidth(v) { log.widths.push(v); }, get lineWidth() { return 1; },
    setTransform() {}, fillRect() { log.fills++; }, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    fill() { log.fills++; }, stroke() { log.strokes++; }, setLineDash() {}, save() {}, restore() {}, translate() {},
  };
  return g;
}
const C = themeColors({ dark: false, paper: '#eceeea', water: '#c9d6f2' });

test('karo çizimi: yakınlığa göre ayrıntı ve aşırı yakınlaştırmada görünmeyen öğe atlanır', () => {
  const t = decodeTile(TILE);
  const far = mockCtx(); paintTile(far, t, { z: 11, size: 256, colors: C });
  const near = mockCtx(); paintTile(near, t, { z: 17, size: 256, colors: C });
  assert.ok(near.log.strokes > far.log.strokes, 'yakında daha çok çizgi (sokak, patika, kenar)');
  assert.ok(near.log.styles.includes(C.building) && !far.log.styles.includes(C.building), 'binalar yalnızca yakında');
  // 2^3 = 8 parçalık aşırı yakınlaştırmada sol üst parça: binadan ve göletten uzak
  const sub = mockCtx(); paintTile(sub, t, { z: 17, size: 256, colors: C, sub: { k: 3, sx: 0, sy: 0 } });
  assert.ok(!sub.log.styles.includes(C.building), 'görünmeyen bina çizilmez');
  assert.ok(!sub.log.styles.includes(C.water), 'görünmeyen gölet çizilmez');
});

test('yol kalınlıkları yakınlıkla büyür, hiyerarşi korunur', () => {
  for (const cls of ['primary', 'tertiary', 'minor']) {
    let prev = 0;
    for (let z = 12; z <= 19; z += 0.5) { const w = widthAt(cls, z); assert.ok(w > prev, `${cls} ${z}`); prev = w; }
  }
  for (const z of [13, 15, 17]) assert.ok(widthAt('primary', z) > widthAt('tertiary', z) && widthAt('tertiary', z) > widthAt('minor', z));
  assert.equal(roadClass({ class: 'path', subclass: 'pedestrian' }), 'pedestrian');
  assert.equal(roadClass({ class: 'transit' }), 'rail');
  assert.equal(roadClass({ class: 'ferry' }), null);
});

test('altlık ayarı: vektör, raster ve yedek', () => {
  const v = basemapOf('https://tiles.openfreemap.org/planet', '© OSM', { type: 'vector', maxZoom: 20, fallback: { url: 'https://t/{z}/{x}/{y}.png', attribution: '© OSM' } });
  assert.equal(v.kind, 'vector');
  assert.equal(v.fallback.url, 'https://t/{z}/{x}/{y}.png');
  assert.equal(basemapOf('https://a/{z}/{x}/{y}.pbf', '©').kind, 'vector');
  assert.equal(basemapOf('https://a/{z}/{x}/{y}.png', '©').kind, 'xyz');
  assert.equal(basemapOf(null).kind, 'none');
  // Atıfı olmayan yedek kullanılmaz
  assert.equal(basemapOf('https://a/{z}/{x}/{y}.pbf', '©', { fallback: { url: 'x' } }).fallback, null);
});

test('adres araması: istek şehirle sınırlı, sonuçlar sadeleşir, aynı sorgu önbellekten', async () => {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return { ok: true, json: async () => ({ features: [
      { properties: { name: 'Çamlık Çorbacısı', osm_key: 'amenity', osm_value: 'restaurant', street: 'Çamlık Bulvarı', district: 'Kınıklı', city: 'Pamukkale', osm_type: 'N', osm_id: 1 }, geometry: { coordinates: [29.09, 37.748] } },
      { properties: { name: 'Çamlık Çorbacısı', osm_key: 'amenity', osm_value: 'restaurant', street: 'Çamlık Bulvarı', district: 'Kınıklı', city: 'Pamukkale', osm_type: 'W', osm_id: 2 }, geometry: { coordinates: [29.09, 37.748] } },
      { properties: { osm_key: 'highway', osm_value: 'residential' }, geometry: { coordinates: [29.1, 37.7] } },
    ] }) };
  };
  try {
    const g = createGeocoder({ center: [37.739, 29.101] });
    assert.deepEqual(await g.search('ab'), [], 'kısa sorgu gönderilmez');
    const r = await g.search('  Çamlık   çorba ');
    assert.equal(calls.length, 1);
    const u = new URL(calls[0]);
    assert.equal(u.searchParams.get('q'), 'Çamlık çorba');
    assert.equal(u.searchParams.get('bbox').split(',').length, 4);
    assert.equal(r.length, 1, 'aynı ad ve adres bir kez; adsız sonuç atlanır');
    assert.deepEqual(r[0], { id: 'N1', name: 'Çamlık Çorbacısı', kind: 'Lokanta', address: 'Çamlık Bulvarı, Kınıklı, Pamukkale', at: [37.748, 29.09] });
    await g.search('çamlık çorba');
    assert.equal(calls.length, 1, 'önbellekten');
  } finally { globalThis.fetch = orig; }
});

test('yürüme rotası: mesafe ve süre servisten, hata anlaşılır', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('29.000000')) return { ok: true, json: async () => ({ code: 'NoRoute' }) };
    return { ok: true, json: async () => ({ code: 'Ok', routes: [{ distance: 1878.3, duration: 1502.7, geometry: { coordinates: [[29.101, 37.739], [29.09, 37.748]] } }] }) };
  };
  try {
    const r = createRouter();
    const [best] = await r.walk([37.739, 29.101], [37.748, 29.09]);
    assert.deepEqual(best.path, [[37.739, 29.101], [37.748, 29.09]]);
    assert.equal(fmtMinutes(best.duration), '25 dk');
    assert.equal(fmtDistance(best.distance), '1,9 km');
    assert.equal(fmtDistance(420), '420 m');
    await assert.rejects(r.walk([37.739, 29.101], [37.7, 29.0]), /yaya yolu bulunamadı/);
  } finally { globalThis.fetch = orig; }
});

test('altlık: yıkılmış bina çizilmez, bitişiğindeki bina ve başka yerdekiler kalır', async () => {
  const { dropBuildings } = await import('../src/map/vector-style.js');
  const z = 14, la0 = 37.7485, lo0 = 29.0915, n = 2 ** z;
  const wx = (lo) => (lo + 180) / 360 * n, wy = (la) => { const s = Math.sin(la * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n; };
  const x = Math.floor(wx(lo0)), y = Math.floor(wy(la0));
  const box = (la, lo) => [[la, lo], [la, lo + 0.0003], [la + 0.0001, lo + 0.0003], [la + 0.0001, lo]];
  const ring = (p) => [...p, p[0]].flatMap(([la, lo]) => [Math.round((wx(lo) - x) * 4096), Math.round((wy(la) - y) * 4096)]);
  const gone = box(la0, lo0), beside = box(la0 + 0.0001, lo0), far = box(la0 + 0.001, lo0);
  const tile = () => ({ building: { features: [{ type: 3, props: {}, geom: [ring(gone), ring(far)] }, { type: 3, props: {}, geom: [ring(gone)] }, { type: 3, props: {}, geom: [ring(beside)] }] } });
  const out = dropBuildings(tile(), z, x, y, [gone]).building.features;
  assert.deepEqual(out.map((f) => f.geom), [[ring(far)], [ring(beside)]]);
  assert.equal(dropBuildings(tile(), z, x, y, []).building.features.length, 3);
  assert.deepEqual(dropBuildings({}, z, x, y, [gone]), {});
});
