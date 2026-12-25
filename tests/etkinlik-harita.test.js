import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from './helpers.js';

/* Etkinliğin yer yazısı haritadaki bir binayla eşleştirilir (örnek kampüs). */
const locOf = (svc, slug) => [...svc.listEvents(null), ...svc.listEvents(null, { past: true })].find((e) => e.slug === slug).loc;

test('yer yazısı kampüs binasıyla eşleşir; salon ve kat bilgisi atılır', () => {
  const { svc } = fresh();
  assert.equal(locOf(svc, 'gece-kodlama').name, 'Mühendislik Fakültesi');
  assert.equal(locOf(svc, 'kuantum-semineri').name, 'Fen-Edebiyat Fakültesi');
  assert.equal(locOf(svc, 'satranc').name, 'Öğrenci Merkezi');
  assert.equal(locOf(svc, 'cv-atolyesi').name, 'Merkez Kütüphane'); // "Kütüphane Seminer Salonu"
  assert.equal(locOf(svc, 'kan-bagisi').name, 'Mediko'); // "Mediko önü"
  const l = locOf(svc, 'gece-kodlama');
  assert.equal(l.at.length, 2);
  assert.ok(l.buildingId);
});

test('eşleşmeyen yer haritaya konmaz; genel bir sözcükle yanlış binaya gidilmez', () => {
  const { svc } = fresh();
  assert.equal(locOf(svc, 'futbol-final'), null); // "Kampüs Stadı": "Kampüs" tek başına aranmaz
  assert.equal(locOf(svc, 'munazara'), null);     // "Hukuk Fakültesi": örnek kampüste yok
});

test('düzenleyen açık konum verdiyse o kullanılır', () => {
  const { svc, data } = fresh();
  const e = data.events.find((x) => x.slug === 'yeni-yil-konseri');
  e.loc = { at: [0.001, 0.002], name: 'Amfi Tiyatro' };
  assert.deepEqual(locOf(svc, 'yeni-yil-konseri'), { at: [0.001, 0.002], name: 'Amfi Tiyatro', exact: true });
});

test('kısa sözcük başka bir adın başına uyduğu için eşleşmez ("Ana kapı" -> "Anaokulu" değil)', async () => {
  const { MemoryStore } = await import('../server/core/memory-store.js');
  const { seed } = await import('../server/seed.js');
  const { createService } = await import('../server/core/service.js');
  const { sampleCivar } = await import('../server/core/civar.js');
  const { sha256 } = await import('./helpers.js');
  const civar = sampleCivar();
  civar.config.reference = { ...civar.config.reference, name: 'Kampüs ortası' }; // giriş değil
  civar.campus.buildings.push({ ...civar.campus.buildings[0], id: 'x-ana', name: 'Anaokulu' });
  const svc = createService(new MemoryStore(() => seed(Date.now(), sha256)), { sha256, civar });
  assert.equal(svc.listEvents(null).find((e) => e.slug === 'camlik-temizligi').loc, null);
});
