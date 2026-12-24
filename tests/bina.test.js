import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindFromTags, levelsFromTags, inPolygon, centroid, mergeCampus, searchCampus, fold } from '../shared/kampus.js';
import { convertCampus } from '../scripts/import-kampus.js';
import { createService } from '../server/core/service.js';
import { MemoryStore } from '../server/core/memory-store.js';
import { seed } from '../server/seed.js';
import { sampleCivar } from '../server/core/civar.js';
import { sha256 } from './helpers.js';

/*
 * Kampüs binaları: OSM'den bina çıkarma, okul bilgisiyle birleştirme, bina ve bölüm araması.
 * Test verisi uydurmadır (gerçek bina değildir); ağa çıkılmaz.
 */
const sq = (la, lo, d = 0.0004) => [[la, lo], [la, lo + d], [la + d, lo + d], [la + d, lo]];
const outline = sq(37.7, 29.1, 0.01);

test('tür ve kat tahmini OSM etiketlerinden', () => {
  assert.equal(kindFromTags({ building: 'university', name: 'PAÜ Mühendislik Fakültesi' }), 'fakulte');
  assert.equal(kindFromTags({ building: 'university', name: 'İktisadi ve İdari Bilimler Fakültesi' }), 'fakulte');
  assert.equal(kindFromTags({ building: 'university', name: 'Pamukkale Üniversitesi Rektörlüğü' }), 'idari');
  assert.equal(kindFromTags({ building: 'hospital' }), 'saglik');
  assert.equal(kindFromTags({ building: 'university', name: 'Merkezi Yemekhanesi' }), 'yemek');
  assert.equal(kindFromTags({ building: 'yes' }), 'diger');
  assert.deepEqual(levelsFromTags({ building: 'hospital', 'building:levels': '12' }), { levels: 12, estimated: false });
  assert.equal(levelsFromTags({ building: 'yes' }).estimated, true);
});

test('çokgen yardımcıları', () => {
  const p = sq(10, 20, 2);
  assert.ok(inPolygon([11, 21], p));
  assert.ok(!inPolygon([13, 21], p));
  assert.deepEqual(centroid(p), [11, 21]);
});

test('OSM ham verisinden bina, yol ve alan çıkarılır; adlı nokta adsız binaya ad verir', () => {
  const nodes = [];
  let nid = 1;
  const way = (id, pts, tags) => {
    const refs = pts.map(([lat, lon]) => { nodes.push({ type: 'node', id: nid, lat, lon }); return nid++; });
    return { type: 'way', id, nodes: [...refs, refs[0]], tags };
  };
  const json = { elements: [
    way(1, sq(37.701, 29.101), { building: 'university', name: 'Test Fakültesi' }),
    way(2, sq(37.703, 29.103), { building: 'yes' }),
    way(3, sq(37.75, 29.2), { building: 'yes' }), // kampüs dışında
    way(4, [[37.702, 29.1], [37.702, 29.11]], { highway: 'service' }),
    way(5, sq(37.705, 29.105, 0.001), { leisure: 'park' }),
  ] };
  json.elements.push(...nodes, { type: 'node', id: 999, lat: 37.7032, lon: 29.1032, tags: { amenity: 'university', name: 'Test Laboratuvarı' } });
  const out = convertCampus(json, outline);
  assert.equal(out.buildings.length, 2);
  const named = out.buildings.find((b) => b.id === 'osm-w-2');
  assert.equal(named.name, 'Test Laboratuvarı');
  assert.equal(named.kind, 'arastirma');
  assert.equal(out.paths.length, 1);
  assert.equal(out.areas[0].kind, 'green');
  assert.equal(out.buildings[0].poly.length, 4, 'kapanış noktası tekrar edilmez');
});

test('bilgi dosyası geometrinin üstüne yazılır; eksik kimlikler bildirilir', () => {
  const geo = { buildings: [{ id: 'a', name: 'OSM Adı', kind: 'diger', levels: 2, estimated: true, poly: sq(37.7, 29.1) }] };
  const c = mergeCampus(geo, { buildings: { a: { name: 'Mühendislik Fakültesi', kind: 'fakulte', levels: 5, units: ['Bilgisayar Mühendisliği', '', 42] }, yok: { name: 'X' } } });
  const b = c.buildings[0];
  assert.equal(b.name, 'Mühendislik Fakültesi');
  assert.equal(b.kind, 'fakulte');
  assert.equal(b.levels, 5);
  assert.equal(b.levelsEstimated, false);
  assert.deepEqual(b.units, ['Bilgisayar Mühendisliği']);
  assert.equal(b.source, 'info');
  assert.deepEqual(c.missing, ['yok']);
  assert.equal(c.unitsVerified, false);
});

test('bilgi dosyası: gerçek cephe türü ve duvar rengi (3B); geçersiz değer yok sayılır', () => {
  const geo = { buildings: ['a', 'b', 'c'].map((id, i) => ({ id, kind: 'diger', levels: 2, poly: sq(37.7 + i / 100, 29.1) })) };
  const c = mergeCampus(geo, { buildings: { a: { cephe: 'tugla', renk: '#A65B42' }, b: { cephe: 'mermer', renk: 'kırmızı' } } });
  assert.deepEqual(c.buildings.map((b) => [b.facade, b.wallColor]), [['tugla', '#a65b42'], [null, null], [null, null]]);
});

test('arama Türkçe harf farkını gözetmez ve bölümü bulur', () => {
  assert.equal(fold('MÜHENDİSLİK Işık'), 'muhendislik isik');
  const geo = { buildings: [
    { id: 'm', name: 'M', poly: sq(37.7, 29.1) }, { id: 'y', name: 'Y', poly: sq(37.71, 29.1) },
  ] };
  const c = mergeCampus(geo, { buildings: {
    m: { name: 'Mühendislik Fakültesi', kind: 'fakulte', units: ['Bilgisayar Mühendisliği'] },
    y: { name: 'Merkezi Yemekhane', kind: 'yemek', services: ['Öğle yemeği'] },
  } });
  const r = searchCampus(c.buildings, 'bilgisayar muhendisligi');
  assert.equal(r.length, 1);
  assert.equal(r[0].building.id, 'm');
  assert.equal(r[0].field, 'unit');
  assert.equal(searchCampus(c.buildings, 'yemek')[0].field, 'name');
  assert.equal(searchCampus(c.buildings, 'öğle')[0].field, 'service');
  assert.deepEqual(searchCampus(c.buildings, '  '), []);
});

test('örnek kampüste /api/civar/kampus binaları ve içlerindeki mekânları döner', () => {
  const store = new MemoryStore(() => seed(Date.now(), sha256));
  const svc = createService(store, { sha256, civar: sampleCivar() });
  assert.equal(svc.mapData().config.campus3d, true);
  const c = svc.campusData();
  assert.equal(c.buildings.length, 10);
  const yem = c.buildings.find((b) => b.id === 'ornek-yemekhane');
  assert.equal(yem.kind, 'yemek');
  assert.ok(yem.places.some((p) => p.id === 'yemekhane'), 'Merkez Yemekhane mekânı yemekhane binasının içinde');
  assert.ok(searchCampus(c.buildings, 'işletme').some((r) => r.building.id === 'ornek-iibf'));
});

test('kampüs noktaları: geçersiz tür ve konum atlanır, alanlar kısaltılır', () => {
  const geo = { buildings: [] };
  const c = mergeCampus(geo, { noktalar: [
    { id: 'k1', tur: 'kapi', name: 'Ana kapı', at: [37.7, 29.1], kaynak: 'osm', osm: 'node/1' },
    { id: 'k2', tur: 'uydurma', name: 'X', at: [37.7, 29.1] },
    { id: 'k3', tur: 'guvenlik', name: 'Güvenlik', at: [999, 29.1] },
    { id: 'k4', tur: 'acil', name: 'Acil', at: [37.7, 29.1], desc: 'x'.repeat(1000) },
  ] });
  assert.deepEqual(c.points.map((p) => p.id), ['k1', 'k4']);
  assert.equal(c.points[0].source, 'osm');
  assert.equal(c.points[1].source, 'info');
  assert.equal(c.points[1].desc.length, 400);
  assert.deepEqual(mergeCampus(geo, {}).points, []);
});
