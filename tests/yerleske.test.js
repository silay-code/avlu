import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homeOf, normDept, fenceRuns } from '../shared/kampus.js';
import { loadCivar } from '../server/civar-config.js';

const civar = loadCivar({});
const campuses = civar.yerleskeler.map((y) => ({ id: y.id, ...y.campus }));

test('bölümden yerleşke ve bina: binalardaki bölüm listesi, sonra yerleşkenin programları', () => {
  const a = homeOf(campuses, 'Bilgisayar Mühendisliği');
  assert.equal(a.yerleske, 'ana');
  assert.equal(a.building.name, 'Mühendislik Fakültesi');
  const m = homeOf(campuses, 'Bilgisayar Programcılığı Programı (İÖ)');
  assert.equal(m.yerleske, 'myo');
  assert.equal(m.building.name, 'Meslek Yüksekokulu Bina 5');
  // Binası henüz bilinmeyen program: yalnızca yerleşke ve okul döner.
  const t = homeOf(campuses, 'Tekstil Teknolojisi');
  assert.equal(t.yerleske, 'myo');
  assert.equal(t.building, null);
  assert.equal(t.school, 'Denizli Teknik Bilimler Meslek Yüksekokulu');
  assert.equal(homeOf(campuses, 'Elektrik-Elektronik Müh.').building.name, 'Mühendislik Fakültesi');
  // Tam eşleşme: MYO'nun "Makine" programı ile "Makine Mühendisliği" karışmaz.
  assert.equal(homeOf(campuses, 'Makine Mühendisliği').yerleske, 'ana');
  assert.equal(homeOf(campuses, 'Makine').yerleske, 'myo');
  assert.equal(homeOf(campuses, 'Mimarlık').school, 'Mimarlık ve Tasarım Fakültesi');
  assert.equal(homeOf(campuses, 'Öğrenci İşleri'), null);
  assert.equal(homeOf(campuses, ''), null);
  assert.equal(normDept('Elektrik-Elektronik Müh.'), 'elektrik elektronik muhendisligi');
});

test('çitli yerleşke: kapıların önünde boşluk, kapısız sınır tek kapalı hat', () => {
  const myo = civar.config.yerleskeler.find((y) => y.id === 'myo');
  assert.equal(myo.cit, true);
  assert.equal(myo.gates.length, 2);
  const runs = fenceRuns(myo.outline, myo.gates);
  assert.equal(runs.length, 2, 'iki kapı, iki çit hattı');
  const kx = 111320 * Math.cos((myo.outline[0][0] * Math.PI) / 180), ky = 110574;
  const dist = (a, b) => Math.hypot((a[1] - b[1]) * kx, (a[0] - b[0]) * ky);
  // Hat uçları kapıya yakın: boşluk kapının önünde.
  for (const g of myo.gates) assert.ok(runs.some((r) => Math.min(dist(r[0], g), dist(r[r.length - 1], g)) < 20));
  const square = [[37, 29], [37.001, 29], [37.001, 29.001], [37, 29.001]];
  const closed = fenceRuns(square, []);
  assert.equal(closed.length, 1);
  assert.equal(closed[0].length, 5, 'dört köşe ve başa dönüş');
  assert.equal(civar.config.yerleskeler.find((y) => y.id === 'ana').cit, false);
});
