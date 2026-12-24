import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDenizliCbs, normalize, cbsToTransit, trTitle } from '../server/providers/denizli-cbs.js';
import { withCbs } from '../scripts/kampus-kur.js';
import { indexTransit, planByLines } from '../shared/transit.js';
import { distance } from '../shared/geo.js';
import { sampleCivar } from '../server/core/civar.js';
import { createService } from '../server/core/service.js';
import { MemoryStore } from '../server/core/memory-store.js';
import { seed } from '../server/seed.js';
import { sha256 } from './helpers.js';

/*
 * Belediyenin CBS (ArcGIS) servisi. Ağa çıkılmaz: ArcGIS 10.31'in yanıt biçiminde sahte bir sunucu.
 * Aşağıdaki duraklar, hatlar ve dolum noktaları TEST VERİSİDİR; gerçek değildir.
 */
const LA = 37.75, LO = 29.10;
const off = (dn, de) => [LA + dn / 110540, LO + de / (111320 * Math.cos((37.78 * Math.PI) / 180))];
const pt = ([la, lo]) => ({ x: lo, y: la });

const STOPS = [
  { OBJECTID: 4015, Adi: 'TEST KAPI ', Ulasimid: '208', g: off(0, 0) },
  { OBJECTID: 4016, Adi: 'TEST  ORTA', Ulasimid: '209', g: off(0, 500) },
  { OBJECTID: 4017, Adi: 'TEST UZAK', Ulasimid: '210', g: off(400, 250) },        // güzergâha 400 m: hat geçmiyor
  { OBJECTID: 4018, Adi: 'İKİZ A', Ulasimid: '300', g: off(-15, 1000) },          // aynı numaralı iki durak
  { OBJECTID: 4019, Adi: 'İKİZ B', Ulasimid: '300', g: off(15, 1000) },
  { OBJECTID: 4020, Adi: 'BOZUK', Ulasimid: '301', g: [0, 0] },                   // Denizli dışında: alınmaz
  ...Array.from({ length: 900 }, (_, i) => ({ OBJECTID: 5000 + i, Adi: `DOLGU ${i}`, Ulasimid: String(9000 + i), g: off(3000 + i * 3, 3000) })),
];
const LINES = [
  { OBJECTID: 1, hatno: '110', adi: 'Test Kampüs-Merkez', hatyon: 1, paths: [[off(10, -100), off(10, 1100)]] },
  { OBJECTID: 2, hatno: '110', adi: 'Test Kampüs-Merkez', hatyon: 2, paths: [[off(-10, 1100), off(-10, -100)]] },
  { OBJECTID: 3, hatno: '20', adi: 'Test Kısa', hatyon: 1, paths: [[off(0, 400), off(0, 600)]] },
];
const TOPUPS = [
  { OBJECTID: 6, adi: 'Test Kiosk', aciklama: 'Test Kiosk', adres: null, bayituru: 'Kiosk', g: off(5, 5) },
  { OBJECTID: 7, adi: 'Test Bayi', aciklama: 'Kapının yanında', adres: 'Test Cad. 1', bayituru: 'Dış bayi', g: off(5, 505) },
];

function fakeArcgis({ fail = () => false } = {}) {
  const calls = [];
  const layers = {
    0: STOPS.map((s) => ({ attributes: { OBJECTID: s.OBJECTID, Adi: s.Adi, Ulasimid: s.Ulasimid }, geometry: pt(s.g) })),
    1: TOPUPS.map((k) => ({ attributes: { OBJECTID: k.OBJECTID, adi: k.adi, aciklama: k.aciklama, adres: k.adres, bayituru: k.bayituru }, geometry: pt(k.g) })),
    2: LINES.map((l) => ({ attributes: { OBJECTID: l.OBJECTID, hatno: l.hatno, adi: l.adi, hatyon: l.hatyon }, geometry: { paths: l.paths.map((p) => p.map(([la, lo]) => [lo, la])) } })),
  };
  const fetch = async (url, init) => {
    const q = Object.fromEntries(new URLSearchParams(init.body));
    calls.push({ url, method: init.method, q });
    if (fail(calls.length)) throw new TypeError('fetch failed');
    const layer = Number(/\/(\d)\/query$/.exec(url)[1]);
    const feats = layers[layer];
    const body = q.returnIdsOnly === 'true'
      ? { objectIdFieldName: 'OBJECTID', objectIds: feats.map((f) => f.attributes.OBJECTID) }
      : (() => {
        const ids = new Set(q.objectIds.split(',').map(Number));
        if (ids.size > 1000) return { error: { code: 400, message: 'too many' } };
        return { features: feats.filter((f) => ids.has(f.attributes.OBJECTID)) };
      })();
    return { ok: true, status: 200, json: async () => body };
  };
  return { fetch, calls };
}

test('CBS: kimlikler önce alınır, kayıtlar 1000 sınırının altında POST ile parça parça istenir', async () => {
  const fake = fakeArcgis();
  const cbs = createDenizliCbs({ fetch: fake.fetch, retries: 1 });
  const { data, stale } = await cbs.get();
  assert.equal(stale, false);
  assert.ok(fake.calls.every((c) => c.method === 'POST' && c.q.f === 'json'));
  const stopCalls = fake.calls.filter((c) => /\/0\/query$/.test(c.url));
  assert.equal(stopCalls[0].q.returnIdsOnly, 'true');
  assert.ok(stopCalls.length >= 4, 'durak katmanı birden çok parçada');
  assert.ok(stopCalls.slice(1).every((c) => c.q.outSR === '4326' && c.q.objectIds.split(',').length <= 400));
  assert.equal(data.stops.length, STOPS.length - 1, 'Denizli dışındaki bozuk kayıt alınmaz');
});

test('CBS: koordinat [enlem, boylam], adlar sadeleşir, aynı numaralı duraklar nesne numarasıyla ayrılır', async () => {
  const { data } = await createDenizliCbs({ fetch: fakeArcgis().fetch, retries: 1 }).get();
  const kapi = data.stopById.get('208');
  assert.equal(kapi.name, 'TEST KAPI');
  assert.equal(data.stopById.get('209').name, 'TEST ORTA');
  assert.ok(Math.abs(kapi.at[0] - LA) < 1e-5 && Math.abs(kapi.at[1] - LO) < 1e-5);
  assert.ok(data.stopById.has('o4018') && data.stopById.has('o4019') && !data.stopById.has('300'));
  assert.equal(data.stopById.get('o4018').code, '300');
  assert.deepEqual(data.lines.map((l) => l.no), ['20', '110'], 'hatlar numaraya göre');
  assert.deepEqual(data.lineByNo.get('110').dirs.map((d) => d.dir), [1, 2]);
  const kiosk = data.topupById.get('k6');
  assert.equal(kiosk.note, null, 'adla aynı açıklama tekrarlanmaz');
  assert.equal(data.topupById.get('k7').note, 'Kapının yanında');
});

test('CBS: durak-hat eşleşmesi güzergâha uzaklıktan; sıra güzergâh yönünde', async () => {
  const { data } = await createDenizliCbs({ fetch: fakeArcgis().fetch, retries: 1 }).get();
  const l = data.lineByNo.get('110');
  assert.deepEqual(l.dirs[0].stops, ['208', '209', 'o4018', 'o4019']);
  assert.deepEqual(l.dirs[1].stops, ['o4018', 'o4019', '209', '208'], 'ters yönde ters sıra');
  assert.ok(!data.stopLines.has('210'), '400 m uzaktan geçen hat durağa bağlanmaz');
  assert.deepEqual([...data.stopLines.get('209').keys()].sort(), ['110', '20']);
});

test('CBS: servis yoksa kayıtlı kopya "eski" diye gösterilir; kopya da yoksa hata', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'avlu-cbs-'));
  const cacheFile = join(dir, 'cbs.json');
  let t = 1_800_000_000_000;
  await createDenizliCbs({ fetch: fakeArcgis().fetch, retries: 1, cacheFile, now: () => t }).get();

  t += 25 * 3600000; // önbellek süresi (24 saat) geçti
  const offline = fakeArcgis({ fail: () => true });
  const cbs = createDenizliCbs({ fetch: offline.fetch, retries: 1, cacheFile, now: () => t });
  const r = await cbs.get();
  assert.equal(r.stale, true);
  assert.equal(r.data.stops.length, STOPS.length - 1);
  await new Promise((res) => setTimeout(res, 20)); // arka plandaki yenileme denemesi bitsin

  const empty = createDenizliCbs({ fetch: offline.fetch, retries: 2, cacheFile: join(dir, 'yok.json') });
  await assert.rejects(empty.get(), /ulaşılamadı/);
});

test('CBS: ArcGIS hata gövdesi (HTTP 200 + error) başarısız sayılır', async () => {
  const fetch = async () => ({ ok: true, status: 200, json: async () => ({ error: { code: 400, message: 'Pagination is not supported.' } }) });
  await assert.rejects(createDenizliCbs({ fetch, retries: 1 }).get(), /Pagination/);
});

/* ---------- servis ve uç noktalar ---------- */
function serviceWith(cbs) {
  const civar = { ...sampleCivar(), cbs };
  return createService(new MemoryStore(() => seed(Date.now(), sha256)), { sha256, civar });
}

test('uç noktalar: genel bakış, hat güzergâhı, durak kartı; sefer saati ve canlı veri uydurulmaz', async () => {
  const svc = serviceWith(createDenizliCbs({ fetch: fakeArcgis().fetch, retries: 1 }));
  const o = await svc.cbsOverview();
  assert.equal(o.available, true);
  assert.equal(o.source.kind, 'cbs');
  assert.match(o.source.attribution, /adres\.denizli\.bel\.tr/);
  assert.deepEqual(o.stops.find((s) => s[0] === '208'), ['208', '208', 'TEST KAPI', ...o.stops.find((s) => s[0] === '208').slice(3)]);
  assert.equal(o.topups.length, 2);
  assert.ok(o.lines.every((l) => !('paths' in l)), 'genel bakışta güzergâh çizgisi yok (hat seçilince gelir)');

  const line = await svc.cbsLine('110');
  assert.equal(line.dirs.length, 2);
  assert.ok(line.dirs[0].paths[0].length >= 2);
  assert.match(line.inferredNote, /kesin değildir/);

  const stop = await svc.cbsStop(null, '209');
  assert.deepEqual(stop.lines.map((l) => l.no), ['20', '110']);
  assert.equal(stop.live, false);
  assert.deepEqual(stop.departures, [], 'anahtarlı ulaşım servisi yokken kalkış yok');

  await assert.rejects(svc.cbsLine('999'), (e) => e.status === 404);
  await assert.rejects(svc.cbsStop(null, 'yok'), (e) => e.status === 404);
});

test('uç noktalar: servis bağlı değilse "yok", ulaşılamıyorsa 503', async () => {
  assert.deepEqual(await serviceWith(null).cbsOverview(), { available: false });
  const down = serviceWith(createDenizliCbs({ fetch: fakeArcgis({ fail: () => true }).fetch, retries: 1 }));
  await assert.rejects(down.cbsOverview(), (e) => e.status === 503 && /ulaşılamıyor/.test(e.message));
});

test('normalize: güzergâhı olmayan hat ve geometrisi olmayan durak atlanır', () => {
  const d = normalize({
    stops: [{ attributes: { OBJECTID: 1, Adi: 'A', Ulasimid: '1' } }, { attributes: { OBJECTID: 2, Adi: '', Ulasimid: '2' }, geometry: pt(off(0, 0)) }],
    lines: [{ attributes: { hatno: '5', adi: 'Boş', hatyon: 1 }, geometry: { paths: [] } }],
    topups: [],
  }, 0);
  assert.deepEqual(d.stops.map((s) => [s.id, s.name]), [['2', 'Adsız durak']]);
  assert.equal(d.lines.length, 0);
});

test('durak kartı: anahtarlı ulaşım servisi bağlıysa canlı kalkış durak numarasıyla sorulur; hata kartı bozmaz', async () => {
  const asked = [];
  const provider = { id: 'denizli', live: async (no) => { asked.push(no); if (no === '209') throw new Error('Servis yanıt vermiyor.'); return [{ routeId: '110', short: '110', live: true, next: [{ inMin: 4 }] }]; } };
  const civar = { ...sampleCivar(), cbs: createDenizliCbs({ fetch: fakeArcgis().fetch, retries: 1 }), provider };
  const svc = createService(new MemoryStore(() => seed(Date.now(), sha256)), { sha256, civar });
  const ok = await svc.cbsStop(null, '208');
  assert.equal(ok.live, true);
  assert.equal(ok.departures[0].next[0].inMin, 4);
  const failed = await svc.cbsStop(null, '209');
  assert.equal(failed.live, false);
  assert.equal(failed.notice, 'Servis yanıt vermiyor.');
  assert.deepEqual(asked, ['208', '209']);
});

const rawFixture = () => ({
  stops: STOPS.map(({ g, ...a }) => ({ attributes: a, geometry: pt(g) })),
  lines: LINES.map(({ paths, ...a }) => ({ attributes: a, geometry: { paths: paths.map((p) => p.map(([la, lo]) => [lo, la])) } })),
  topups: [],
});

test('tarife: belediye hatlarının iki yönü, durak sırası ve güzergâh çizgisi', () => {
  const t = cbsToTransit(normalize(rawFixture(), 0));
  // Hat 20 yalnızca bir durağın yanından geçiyor: binip inilecek iki durak olmadığı için tarifeye girmez.
  assert.deepEqual(t.routes.map((r) => [r.id, r.short, r.name]), [['cbs-110', '110', 'Test Kampüs-Merkez']]);
  const there = t.patterns.find((p) => p.id === 'cbs-110-1'), back = t.patterns.find((p) => p.id === 'cbs-110-2');
  const byId = new Map(t.stops.map((s) => [s.id, s]));
  assert.deepEqual(there.stops.slice(0, 2), ['208', '209']);
  assert.deepEqual(back.stops.slice(-2), ['209', '208']);
  assert.equal(there.headsign, byId.get(there.stops.at(-1)).name);
  assert.equal(byId.get('208').name, 'Test Kapı');
  // Her durak şekle izdüşümüyle eklenir: şekildeki nokta güzergâh çizgisi üzerinde, durağa ~25 m'den yakın.
  for (const [k, sid] of there.stops.entries()) assert.ok(distance(there.shape[there.stopIdx[k]], byId.get(sid).at) < 26);
  assert.ok(there.stopIdx.every((v, i) => !i || v >= there.stopIdx[i - 1]));
  assert.ok(there.offsets.at(-1) >= 3); // ~1,1 km, dakikada 300 m
  // Planlayıcı binilen ve inilen durak arasını çizginin kendisiyle çizer.
  const r = planByLines(indexTransit({ ...t, source: {} }), { from: { name: 'A', at: byId.get('208').at }, to: { name: 'B', at: byId.get('209').at } });
  assert.equal(r.options[0]?.legs.find((l) => l.kind === 'ride').routeId, 'cbs-110');
  assert.ok(r.options[0].legs.every((l) => l.kind === 'ride' || l.meters >= 30)); // durağın kendisine yürüme adımı yazılmaz
});

test('tarife: OSM hatlarıyla birleşim, aynı numaralı hat ve aynı durak bir kez', () => {
  const cbs = cbsToTransit(normalize(rawFixture(), 0));
  const osm = {
    stops: [{ id: 'osm1', name: 'Kapı', at: off(0, 0), code: '208' }, { id: 'osm2', name: 'Minibüs', at: off(2000, 0), code: null }, { id: 'osm3', name: 'Yalnız', at: off(2500, 0), code: null }],
    routes: [{ id: 'r-110', short: '110', mode: 'bus' }, { id: 'r-M1', short: 'M1', mode: 'minibus' }],
    patterns: [{ id: 'osm-a', routeId: 'r-110', stops: ['osm1', 'osm2'] }, { id: 'osm-b', routeId: 'r-M1', stops: ['osm1', 'osm2'] }],
  };
  const t = withCbs(osm, cbs);
  assert.equal(t.source.kind, 'cbs');
  assert.deepEqual(t.routes.filter((r) => !r.id.startsWith('cbs-')).map((r) => r.id), ['r-M1']);
  assert.deepEqual(t.patterns.filter((p) => p.id.startsWith('osm')).map((p) => p.id), ['osm-b']);
  // osm1 belediye durağıyla aynı ama minibüs hattı kullandığı için kalır; osm3 hiçbir yerde yok, kalır.
  assert.deepEqual(t.stops.filter((s) => s.id.startsWith('osm')).map((s) => s.id), ['osm1', 'osm2', 'osm3']);
  const lone = withCbs({ ...osm, patterns: [], routes: [] }, cbs);
  assert.deepEqual(lone.stops.filter((s) => s.id.startsWith('osm')).map((s) => s.id), ['osm2', 'osm3']);
});

test('durak adları: büyük harften Türkçe başlık biçimine, kısaltmalar korunur', () => {
  assert.deepEqual(['POLİS EVİ', 'PAÜ HASTANESİ', 'ATATÜRK E.M.L', 'SGK İL MÜDÜRLÜĞÜ', 'ÇINAR VE SU', 'Zaten Düzgün'].map(trTitle),
    ['Polis Evi', 'PAÜ Hastanesi', 'Atatürk E.M.L', 'SGK İl Müdürlüğü', 'Çınar ve Su', 'Zaten Düzgün']);
});
