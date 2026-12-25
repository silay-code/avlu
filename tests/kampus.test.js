import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, PRESETS, QUERIES } from '../scripts/kampus-kur.js';
import { snapTransitShapes } from '../scripts/import-osm.js';
import { indexTransit } from '../shared/transit.js';
import { loadCivar } from '../server/civar-config.js';
import { createDenizliProvider, decodePolyline } from '../server/providers/denizli.js';
import { createService } from '../server/core/service.js';
import { MemoryStore } from '../server/core/memory-store.js';
import { seed } from '../server/seed.js';
import { sha256 } from './helpers.js';

/*
 * Gerçek kampüs kurulumu. Ağa çıkılmaz: OpenStreetMap çıktısının biçiminde küçük, uydurma bir örnek
 * (test verisi; gerçek mekân değildir) ve belediye servisinin belgelenen yanıt biçiminde sahte yanıtlar.
 */
const P = PRESETS.denizli;
const [la, lo] = P.center;
const off = (dn, de) => [la + dn / 111320, lo + de / (111320 * Math.cos((la * Math.PI) / 180))];
const node = (id, [lat, lon], tags) => ({ type: 'node', id, lat, lon, tags });
const square = [off(-400, -400), off(-400, 400), off(400, 400), off(400, -400), off(-400, -400)].map(([lat, lon]) => ({ lat, lon }));

const raw = {
  campus: { elements: [
    { type: 'way', id: 11, tags: { amenity: 'university', name: 'Pamukkale Üniversitesi' }, bounds: { minlat: square[0].lat, minlon: square[0].lon, maxlat: square[2].lat, maxlon: square[2].lon }, geometry: square },
    { type: 'way', id: 12, tags: { amenity: 'university', name: 'Başka Okul' }, bounds: { minlat: la, minlon: lo, maxlat: la + 0.01, maxlon: lo + 0.01 }, geometry: square },
  ] },
  places: { elements: [
    node(1, off(100, 100), { amenity: 'restaurant', name: 'Test Kampüs Lokantası', opening_hours: 'Mo-Fr 11:00-15:00' }),
    node(2, off(900, 0), { amenity: 'cafe', name: 'Test Kahve' }),
    node(3, off(9000, 0), { amenity: 'cafe', name: 'Çok Uzak Kahve' }),
  ] },
  transit: { elements: [
    node(101, off(-450, 0), { highway: 'bus_stop', name: 'Test Kampüs Kapısı', ref: '208' }),
    node(102, off(-1500, 0), { highway: 'bus_stop', name: 'Test Orta' }),
    node(103, off(-4000, 0), { highway: 'bus_stop', name: 'Test Şehir Merkezi' }),
    node(104, off(-6000, 1500), { highway: 'bus_stop', name: 'Hatsız Uzak Durak' }),
    { type: 'relation', id: 900, tags: { type: 'route', route: 'bus', ref: '30', name: 'Kampüs – Merkez', to: 'Test Şehir Merkezi' },
      members: [{ type: 'node', ref: 101, role: 'platform' }, { type: 'node', ref: 102, role: 'platform' }, { type: 'node', ref: 103, role: 'platform' }] },
  ] },
};

test('kurulum: kampüs alanı, mekânlar, duraklar ve hatlar OSM çıktısından', () => {
  const out = build(P, raw);
  assert.equal(out.campus.osm, 'way/11');
  assert.ok(out.campus.outline.length >= 4);
  assert.deepEqual(out.places.map((p) => p.name).sort(), ['Test Kahve', 'Test Kampüs Lokantası']);
  assert.equal(out.places.find((p) => p.name === 'Test Kampüs Lokantası').cat, 'kampus', 'kampüs sınırı içindeki lokanta Kampüs kategorisine');
  assert.equal(out.transit.routes[0].short, '30');
  assert.equal(out.transit.patterns[0].stops.length, 3);
  assert.equal(out.transit.stops.find((s) => s.name === 'Test Kampüs Kapısı').code, '208');
  assert.ok(!out.transit.stops.some((s) => s.name === 'Hatsız Uzak Durak'), 'hat kaydı olmayan uzak duraklar alınmaz');
  assert.equal(out.transit.source.hasTimes, false);
  assert.match(QUERIES.transit(P), /route~/);
});

function setup(extraConfig = {}, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'avlu-'));
  const out = build(P, raw);
  writeFileSync(join(dir, 'transit.json'), JSON.stringify(out.transit));
  writeFileSync(join(dir, 'civar.json'), JSON.stringify({
    city: 'Denizli', campus: { name: P.name, at: out.campus.at, outline: out.campus.outline },
    tiles: { url: 'https://tile.example/{z}/{x}/{y}.png', attribution: '© Test' }, transit: join(dir, 'transit.json'), ...extraConfig,
  }));
  return loadCivar({ AVLU_CIVAR_CONFIG: join(dir, 'civar.json'), ...env });
}
const serviceWith = (civar, t = Date.now()) => createService(new MemoryStore(() => seed(t, sha256)), { sha256, civar, now: () => t });

test('yapılandırma dosyası: gerçek kampüs, sınır ve saatsiz hat rotası', () => {
  const civar = setup();
  assert.equal(civar.config.dataKind, 'real');
  assert.equal(civar.config.city, 'Denizli');
  assert.ok(civar.config.outline.length >= 4);
  assert.equal(civar.provider, null, 'anahtar yoksa belediye bağlantısı kurulmaz');
  const svc = serviceWith(civar);
  const r = svc.planTrip(null, { from: { ref: true }, to: { at: off(-4050, 0), name: 'Merkez' } });
  assert.equal(r.source.hasTimes, false);
  assert.equal(r.options[0].legs[1].short, '30');
  assert.ok(r.options[0].estimated);
});

test('yapılandırma: anahtar dosyada değil ortam değişkeninde', () => {
  const civar = setup({ transitApi: { provider: 'denizli', keyEnv: 'AVLU_DENIZLI_API_KEY' } }, { AVLU_DENIZLI_API_KEY: 'test-anahtar' });
  assert.equal(civar.provider.id, 'denizli');
  assert.equal(civar.config.realtime, 'denizli');
});

/* ---------- belediye servisi (sahte yanıtlarla) ---------- */
function encode(points, precision = 7) {
  const f = 10 ** precision; let out = '', pl = 0, pn = 0;
  const enc = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [a, b] of points) { const la2 = Math.round(a * f), lo2 = Math.round(b * f); out += enc(la2 - pl) + enc(lo2 - pn); pl = la2; pn = lo2; }
  return out;
}

function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts });
    const u = new URL(url);
    const r = routes[u.pathname];
    const { status = 200, body, headers = {} } = typeof r === 'function' ? r(u) : r;
    return { status, ok: status < 400, headers: { get: (k) => headers[k] }, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}

const T0 = Date.parse('2026-10-15T08:00:00+03:00');
const planBody = {
  isSuccess: true, error: null, value: {
    itineraries: [{
      startTime: '2026-10-15T05:02:00Z', endTime: '2026-10-15T05:27:00Z', duration: 1500, transfers: 0,
      legs: [
        { mode: 'WALK', startTime: '2026-10-15T05:02:00Z', endTime: '2026-10-15T05:06:00Z', duration: 240, distance: 300, from: { name: 'Başlangıç', lat: 37.74, lon: 29.1 }, to: { name: 'Test Durak', stopId: 'denizli_208', lat: 37.736, lon: 29.1 }, polyline: encode([[37.74, 29.1], [37.736, 29.1]]) },
        { mode: 'BUS', startTime: '2026-10-15T05:08:00Z', endTime: '2026-10-15T05:25:00Z', duration: 1020, routeShortName: '30', headsign: 'Merkez', routeColor: 'E30A17', from: { name: 'Test Durak', stopId: 'denizli_208', lat: 37.736, lon: 29.1 }, to: { name: 'Test Merkez', stopId: 'denizli_15', lat: 37.78, lon: 29.09 }, intermediateStops: [{ name: 'Ara Durak', lat: 37.75, lon: 29.095 }], polyline: encode([[37.736, 29.1], [37.75, 29.095], [37.78, 29.09]]) },
        { mode: 'WALK', startTime: '2026-10-15T05:25:00Z', endTime: '2026-10-15T05:27:00Z', duration: 120, distance: 150, from: { name: 'Test Merkez', lat: 37.78, lon: 29.09 }, to: { name: 'Varış', lat: 37.781, lon: 29.091 }, polyline: '' },
      ],
    }],
    direct: [{ startTime: '2026-10-15T05:00:00Z', endTime: '2026-10-15T06:00:00Z', duration: 3600, transfers: 0, legs: [{ mode: 'WALK', distance: 5200, duration: 3600 }] }],
  },
};

test('polyline: 7 basamak hassasiyetle çözülür', () => {
  const pts = [[37.739787, 29.101539], [37.7765, 29.0864]];
  const back = decodePolyline(encode(pts));
  assert.ok(back.every((p, i) => Math.abs(p[0] - pts[i][0]) < 1e-6 && Math.abs(p[1] - pts[i][1]) < 1e-6));
});

test('belediye servisi: rota yanıtı Civar biçimine, anahtar başlıkta, önbellek', async () => {
  const fetch = fakeFetch({ '/api/plan': { body: planBody } });
  const p = createDenizliProvider({ key: 'gizli', fetch, now: () => T0 });
  const r = await p.plan({ from: { at: [37.74, 29.1] }, to: { at: [37.781, 29.091] }, at: T0 });
  assert.equal(fetch.calls[0].opts.headers['x-api-key'], 'gizli');
  assert.ok(!fetch.calls[0].url.includes('gizli'), 'anahtar adres çubuğunda değil');
  const o = r.options[0];
  assert.equal(o.minutes, 25);
  assert.deepEqual(o.legs.map((l) => l.kind), ['walk', 'ride', 'walk']);
  assert.equal(o.legs[1].short, '30');
  assert.equal(o.legs[1].color, 'E30A17');
  assert.equal(o.legs[1].stops, 2);
  assert.equal(o.legs[1].path.length, 3);
  assert.equal(r.walk.minutes, 60);
  await p.plan({ from: { at: [37.74, 29.1] }, to: { at: [37.781, 29.091] }, at: T0 + 20000 });
  assert.equal(fetch.calls.length, 1, 'aynı dakikadaki aynı rota önbellekten');
  await assert.rejects(p.plan({ from: { at: [41, 29] }, to: { at: [37.78, 29.09] }, at: T0 }), /Denizli/);
});

test('belediye servisi: canlı kalkışlar hat hat, sıralı', async () => {
  const fetch = fakeFetch({ '/api/bus-data': { body: { isSuccess: true, value: { stationName: 'Test', stationId: '208', latitude: '37.7', longitude: '29.1', busList: [
    { hatno: '30', hatadi: 'Kampüs - Merkez', sure: '7', kalanduraksayisi: '3' },
    { hatno: '30', hatadi: 'Kampüs - Merkez', sure: '2', kalanduraksayisi: '1' },
    { hatno: '12', hatadi: 'Kampüs - Otogar', sure: '4' },
    { hatno: '9', sure: 'bilinmiyor' },
  ] } } } });
  const p = createDenizliProvider({ key: 'k', fetch, now: () => T0 });
  const d = await p.live('208');
  assert.deepEqual(d.map((x) => x.short), ['30', '12']);
  assert.deepEqual(d[0].next.map((n) => n.inMin), [2, 7]);
  assert.ok(d[0].live);
  assert.equal(await p.live('denizli_208; DROP'), null, 'geçersiz durak numarası sorgulanmaz');
});

test('belediye servisi: 429 gelince bekler; servis yoksa saatsiz rotaya düşer', async () => {
  let t = T0;
  const fetch = fakeFetch({ '/api/plan': { status: 429, headers: { 'retry-after': '120' }, body: { isSuccess: false } } });
  const p = createDenizliProvider({ key: 'k', fetch, now: () => t });
  await assert.rejects(p.plan({ from: { at: [37.74, 29.1] }, to: { at: [37.78, 29.09] }, at: t }), /kısa süreliğine/);
  await assert.rejects(p.plan({ from: { at: [37.74, 29.1] }, to: { at: [37.79, 29.09] }, at: t }), /kısa süreliğine/);
  assert.equal(fetch.calls.length, 1, 'Retry-After süresince yeni istek gönderilmez');

  const civar = setup();
  civar.provider = p;
  const svc = serviceWith(civar, T0);
  const r = await svc.planTrip(null, { from: { ref: true }, to: { at: off(-4050, 0), name: 'Merkez' } });
  assert.match(r.notice, /OpenStreetMap/);
  assert.equal(r.options[0].legs[1].short, '30');
});

test('belediye servisi bağlıyken: durak kartında canlı kalkış, rota belediyeden', async () => {
  const fetch = fakeFetch({
    '/api/plan': { body: planBody },
    '/api/bus-data': { body: { isSuccess: true, value: { stationName: 'T', stationId: '208', latitude: '0', longitude: '0', busList: [{ hatno: '30', hatadi: 'Merkez', sure: '3' }] } } },
  });
  const civar = setup();
  civar.provider = createDenizliProvider({ key: 'k', fetch, now: () => T0 });
  const svc = serviceWith(civar, T0);
  const stop = civar.transit.stops.find((s) => s.code === '208');
  const info = await svc.stopInfo(null, stop.id);
  assert.ok(info.live);
  assert.equal(info.departures[0].next[0].inMin, 3);
  const r = await svc.planTrip(null, { from: { ref: true }, to: { at: [37.781, 29.091], name: 'Merkez' } });
  assert.equal(r.source.live, true);
  assert.match(r.source.note, /ulasim\.denizli\.bel\.tr/);
  assert.equal(r.options[0].legs[1].short, '30');
});

test('kurulum: rolleri eksik yazılmış hat kaydında adı olan bütün duraklar sırayla alınır', () => {
  const r = structuredClone(raw);
  r.transit.elements.push(node(106, off(-2500, -100), { public_transport: 'stop_position', name: 'Test Ara' }));
  r.transit.elements.push(node(107, off(-3200, -200), { public_transport: 'stop_position', name: 'Test Ara 2' }));
  r.transit.elements.push({ type: 'relation', id: 901, tags: { type: 'route', route: 'bus', ref: '40' },
    members: [{ type: 'node', ref: 101, role: 'stop' }, { type: 'node', ref: 102, role: '' }, { type: 'node', ref: 106, role: '' }, { type: 'node', ref: 107, role: '' }, { type: 'node', ref: 103, role: 'stop' }] });
  const out = build(P, r);
  const p40 = out.transit.patterns.find((p) => p.routeId === 'r-40');
  assert.equal(p40.stops.length, 5);
});

test('kurulum: hat çizgisi duraklardan geçen araç yoluna oturtulur', async () => {
  const stops = [{ id: 'a', name: 'A', at: [37.7, 29.1] }, { id: 'b', name: 'B', at: [37.71, 29.1] }, { id: 'c', name: 'C', at: [37.71, 29.11] }];
  const transit = { stops, routes: [{ id: 'r', short: '1', name: '1', mode: 'bus', ink: 'blue' }],
    patterns: [{ id: 'p', routeId: 'r', headsign: 'C', stops: ['a', 'b', 'c'], offsets: [0, 2, 4], shape: stops.map((s) => s.at), trips: { weekday: [], saturday: [], sunday: [] } }] };
  // Yol: A'dan doğuya sapıp B'ye, B'den C'ye; ara noktalar köşelerde.
  const line = [[29.1, 37.7], [29.101, 37.705], [29.1, 37.71], [29.105, 37.71], [29.11, 37.71]];
  let asked = '';
  const fetchImpl = async (u) => { asked = u; return { ok: true, json: async () => ({ code: 'Ok', routes: [{ geometry: { coordinates: line } }], waypoints: [{ location: line[0] }, { location: line[2] }, { location: line[4] }] }) }; };
  assert.equal(await snapTransitShapes(transit, { fetchImpl }), 1);
  assert.match(asked, /29\.1,37\.7;29\.1,37\.71;29\.11,37\.71/);
  const p = transit.patterns[0];
  assert.equal(p.shape.length, 7);
  assert.deepEqual(p.stopIdx, [0, 3, 6]);
  assert.deepEqual(indexTransit(transit).shapeIdx.get('p'), [0, 3, 6]);
  // İkinci çalıştırmada zaten oturtulmuş hat yeniden sorulmaz.
  assert.equal(await snapTransitShapes(transit, { fetchImpl: () => assert.fail('sorulmamalı') }), 0);
});

test('yerleşkeler: meslek yüksekokulu ayrı bölüm olarak yüklenir, binaları ana kampüse karışmaz', () => {
  const civar = loadCivar({ AVLU_CBS: '0' });   // projedeki gerçek civar.config.json
  const ys = civar.config.yerleskeler;
  assert.deepEqual(ys.map((y) => y.id), ['ana', 'myo']);
  assert.ok(ys[1].outline.length >= 4, 'MYO sınırı var');
  assert.equal(ys[0].outline, civar.config.outline, 'ana kampüs sınırı aynı kalır');
  const svc = serviceWith(civar);
  const ana = svc.campusData(), myo = svc.campusData('myo');
  assert.equal(ana.yerleske, 'ana');
  assert.equal(myo.yerleske, 'myo');
  assert.equal(myo.buildings.length, 7, 'yerinde olmayan 5 bina (6, 7, 10, 11, 12) kaldırıldı');
  assert.ok(!myo.buildings.some((b) => ['Bina 6', 'Bina 7', 'Bina 10', 'Bina 11', 'Bina 12'].includes(b.short)));
  assert.ok(myo.buildings.every((b) => b.name));
  const by = (n) => myo.buildings.find((b) => b.name.includes(`Bina ${n}`));
  assert.equal(by(3).short, 'PAÜSEM');
  assert.equal(by(4).kind, 'idari');
  assert.match(by(5).services.join(), /DTMYO-E-Z-3/);
  assert.deepEqual(by(9).units, ['Makine']);
  assert.equal(myo.points.find((p) => p.type === 'kafe').name, 'Uçak Kafe');
  assert.equal(civar.config.basemap.hide.length, 5, 'kaldırılan binalar harita altlığında da çizilmez');
  const anaIds = new Set(ana.buildings.map((b) => b.id));
  assert.ok(myo.buildings.every((b) => !anaIds.has(b.id)), 'bina kimlikleri yerleşkeler arasında çakışmaz');
  assert.equal(svc.campusData('bilinmeyen').yerleske, 'ana', 'bilinmeyen kimlik ana kampüse düşer');
  // Ana kampüsün kapıları, güvenlik ve acil girişi (OpenStreetMap'ten) ana kampüs verisiyle gelir.
  const types = ana.points.map((p) => p.type);
  assert.ok(types.filter((t) => t === 'kapi').length >= 3);
  assert.ok(types.includes('guvenlik') && types.includes('acil'));
  const g = ana.points.find((p) => p.type === 'guvenlik');
  assert.ok(ana.buildings.some((b) => b.id === g.building), 'güvenlik noktası binasına bağlı');
  assert.ok(ana.points.every((p) => p.source === 'osm' && p.osm));
  // Etkinlik yeri eşleştirmesi MYO binalarını da bulur.
  assert.equal(svc.locate('PAÜSEM')?.buildingId, by(3).id);
  assert.equal(svc.locate('Meslek Yüksekokulu Bina 5')?.buildingId, by(5).id);
});
