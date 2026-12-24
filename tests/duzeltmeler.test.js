import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from './helpers.js';
import { match } from '../server/core/routes.js';
import { openState, openLabel } from '../shared/civar.js';

/* İnceleme sırasında bulunan hataların düzeltmeleri için testler. */

test('hatalı form gönderimi günlük ilan hakkını harcamaz', () => {
  const { svc } = fresh();
  // Başlık eksik: 5 kez hatalı gönderim (eskiden günlük 5 hakkın hepsini tüketiyordu).
  for (let i = 0; i < 6; i++) assert.throws(() => svc.createListing('u3', { category: 'Kitap', condition: 'İyi', wants: 'Kitap' }), { status: 400 });
  const l = svc.createListing('u3', { title: 'Çizim masası', category: 'Yurt ve ev', condition: 'İyi', wants: 'Kitap', desc: '' });
  assert.equal(l.isMine, true);
});

test('hatalı gönderi ve teklif denemeleri hız sınırını tüketmez', () => {
  const { svc } = fresh();
  for (let i = 0; i < 8; i++) assert.throws(() => svc.createPost('u1', { type: 'soru', title: 'kısa', course: 'Fizik', body: 'Açıklama yeterince uzun.' }), { status: 400 });
  const p = svc.createPost('u1', { type: 'soru', title: 'Türev sorusu hakkında', course: 'Matematik', body: 'Zincir kuralında takıldım.' });
  assert.equal(p.isMine, true);
  for (let i = 0; i < 12; i++) assert.throws(() => svc.makeOffer('u2', 'l1', 'yo'), { status: 400 });
});

test('giriş yapmamış ziyaretçi geçersiz türde gönderi açmaya çalışınca 401 alır', () => {
  const { svc } = fresh();
  assert.throws(() => svc.createPost(null, { type: 'yok' }), { status: 401 });
});

test('kaldırılmış not işaretlenip puan kazandıramaz', () => {
  const { svc, data } = fresh();
  data.posts.find((p) => p.id === 'p7').status = 'removed';
  assert.throws(() => svc.markUseful('u3', 'p7'), { status: 404 });
});

test('çözülen talep 30 günlük sayaçta çözüldüğü güne göre sayılır', () => {
  const { svc, data, now } = fresh();
  const p = svc.createPost('u1', { type: 'soru', title: 'Eski bir soru başlığı', course: 'Fizik', body: 'Ayrıntılar burada yazıyor.' });
  data.posts.find((x) => x.id === p.id).createdAt = now() - 60 * 86400000; // iki ay önce açılmış
  const before = svc.pulse(null).resolved30d;
  svc.resolve('u1', p.id, null);
  assert.equal(svc.pulse(null).resolved30d, before + 1);
});

test('bozuk yüzde kodlamalı adres sunucu hatası değil, eşleşmeyen rota', () => {
  assert.equal(match('GET', '/api/listings/%E0%A4%A'), null);
  assert.equal(match('GET', '/api/listings/l1').params.id, 'l1');
});

test('haftada tek gün açık yer bugün kapandıysa bir sonraki açılış gelecek hafta gösterilir', () => {
  const hours = [[], [], [], [[540, 600]], [], [], []]; // yalnızca çarşamba 09.00-10.00
  const st = openState(hours, new Date('2026-10-14T12:00:00').getTime()); // çarşamba 12.00
  assert.equal(st.open, false);
  assert.deepEqual(st.opensAt, { day: 3, min: 540, inDays: 7 });
  assert.match(openLabel(st), /Çarşamba 09:00/);
});

test('mekân araması Türkçe büyük/küçük harf ve şapka farkını önemsemez', () => {
  const { svc } = fresh();
  const any = svc.listPlaces(null)[0];
  const q = any.name.toLocaleUpperCase('tr-TR').replace(/[ÇĞİÖŞÜ]/g, (c) => ({ Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U' })[c]);
  assert.ok(svc.listPlaces(null, { q }).some((p) => p.id === any.id), `"${q}" ile "${any.name}" bulunmalı`);
});
