import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { convertGtfs, parseCsvLine } from '../scripts/import-gtfs.js';
import { indexTransit, plan, departures } from '../shared/transit.js';

const dir = fileURLToPath(new URL('./fixtures/gtfs-mini', import.meta.url));
const opts = { center: [0.505, 0.505], radius: 5000, date: new Date('2026-10-15T12:00:00') };

test('CSV: tırnaklı alanlar ve kaçış', () => {
  assert.deepEqual(parseCsvLine('a,"b, c","d ""e"""'), ['a', 'b, c', 'd "e"']);
});

test('GTFS: çevredeki duraklar, hatlar ve gün türleri', async () => {
  const t = await convertGtfs(dir, opts);
  assert.deepEqual(t.stops.map((s) => s.id).sort(), ['A', 'B', 'C', 'F']);
  assert.equal(t.source.name, 'Deneme Ulaşım, Test');
  const bus = t.routes.find((r) => r.id === 'R1'), ferry = t.routes.find((r) => r.id === 'R2');
  assert.equal(bus.short, '7'); assert.equal(bus.mode, 'bus');
  assert.equal(ferry.short, 'Vapur hattı'); assert.equal(ferry.mode, 'ferry');

  const main = t.patterns.find((p) => p.routeId === 'R1' && p.stops.join() === 'A,B,C');
  assert.deepEqual(main.offsets, [0, 5, 10]);
  // t1 (08:00) + t2 sıklık tanımı 09:00-10:00 her 15 dk; t2'nin kendi durak süreleri farklı
  const wk = main.trips.weekday.map((x) => (typeof x === 'number' ? x : x.start));
  assert.deepEqual(wk, [480, 540, 555, 570, 585]);
  assert.deepEqual(main.trips.weekday[1].offsets, [0, 6, 12]);
  assert.deepEqual(main.trips.saturday, [600]);
  // Süresi geçmiş takvim (OLD) alınmaz; calendar_dates ile eklenen cumartesi seferi kendi güzergâhında
  assert.ok(!t.patterns.some((p) => p.trips.weekday.includes(420)));
  const extra = t.patterns.find((p) => p.stops.join() === 'A,C');
  assert.deepEqual(extra.trips.saturday, [1430]);
  assert.deepEqual(extra.trips.weekday, []);
  // Güzergâh çizgisi çevre dışındaki kısımdan kırpılır
  assert.equal(main.shape.length, 5);
});

test('GTFS: içe aktarılan tarifeyle rota ve kalkışlar', async () => {
  const t = await convertGtfs(dir, opts);
  const ix = indexTransit(t);
  const at = new Date('2026-10-15T07:55:00').getTime();
  const r = plan(ix, { from: { at: [0.5, 0.5], name: 'Kapı' }, to: { at: [0.51, 0.53], name: 'Karşı' }, at });
  assert.ok(r.options.length);
  const legs = r.options[0].legs.filter((l) => l.kind === 'ride');
  assert.deepEqual(legs.map((l) => l.short), ['7', 'Vapur hattı']);
  assert.equal(new Date(r.options[0].arriveAt).toTimeString().slice(0, 5), '08:33'); // vapur 08.32, iskeleden hedefe en az 1 dk
  const dep = departures(ix, 'A', new Date('2026-10-15T08:50:00').getTime());
  assert.deepEqual(dep[0].next.map((n) => n.inMin), [10, 25, 40]);
});

test('OSM: Overpass çıktısından mekânlar ve çalışma saatleri', async () => {
  const { convertOsm, parseOpeningHours } = await import('../scripts/import-osm.js');
  const res = convertOsm({ elements: [
    { type: 'node', id: 1, lat: 41.1, lon: 29.1, tags: { amenity: 'cafe', name: 'Deneme Kahve', opening_hours: 'Mo-Fr 08:00-20:00; Sa 10:00-14:00; Su off', internet_access: 'wlan' } },
    { type: 'way', id: 2, center: { lat: 41.2, lon: 29.2 }, tags: { shop: 'bakery', name: 'Fırın', opening_hours: 'PH off; Mo-Su 07:00-19:00' } },
    { type: 'node', id: 3, lat: 41, lon: 29, tags: { amenity: 'bench' } },
    { type: 'node', id: 4, lat: 41, lon: 29, tags: { amenity: 'restaurant' } },
  ] });
  assert.equal(res.length, 2);
  assert.equal(res[0].id, 'osm-node-1');
  assert.deepEqual(res[0].hours[1], [[480, 1200]]);
  assert.deepEqual(res[0].hours[0], []);
  assert.deepEqual(res[0].features, ['Kablosuz internet']);
  assert.equal(res[1].hours, null, 'çözülemeyen kural tahmin edilmez');
  assert.equal(res[1].hoursText, 'PH off; Mo-Su 07:00-19:00');
  assert.deepEqual(parseOpeningHours('24/7')[3], [[0, 1440]]);
  assert.deepEqual(parseOpeningHours('Fr-Mo 22:00-02:00')[0], [[1320, 120]]);
});

test('OSM: durak adları sadeleşir, numaralar ayıklanır, adsız duraklar komşusuna göre anılır', async () => {
  const { convertOsmTransit } = await import('../scripts/import-osm.js');
  const node = (id, lat, lon, tags) => ({ type: 'node', id, lat, lon, tags: { highway: 'bus_stop', ...tags } });
  const t = convertOsmTransit({ elements: [
    node(1, 37.7400, 29.1000, { name: 'Ulus Minibüs Hattı Durağı' }),
    node(2, 37.7410, 29.1000, { name: 'Polis Evi', ref: '99' }),
    node(3, 37.7411, 29.1001, {}),
    node(4, 37.7500, 29.1500, {}),
    node(5, 37.7402, 29.1002, { name: 'Tiyatro', ref: 'Tiyatro Son Durak' }),
  ] }, { center: [37.74, 29.1], radius: 9000 });
  const by = Object.fromEntries(t.stops.map((s) => [s.id, s]));
  assert.equal(by.osm1.name, 'Ulus');
  assert.equal(by.osm1.minibus, true);
  assert.equal(by.osm2.code, '99');
  assert.equal(by.osm5.code, null);
  assert.equal(by.osm3.name, 'Polis Evi yakını');
  assert.equal(by.osm4.name, 'Adsız durak');
});
