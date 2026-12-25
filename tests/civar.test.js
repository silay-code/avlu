import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from './helpers.js';
import { pointsOf } from '../server/core/ledger.js';
import { openState } from '../shared/civar.js';

// Perşembe sabahı: hafta içi tarifesi.
const THU_0810 = new Date('2026-10-15T08:10:00').getTime();
const SAT_0700 = new Date('2026-10-17T07:00:00').getTime();
const SAT_2330 = new Date('2026-10-17T23:30:00').getTime();

const hm = (t) => new Date(t).toTimeString().slice(0, 5);

test('rota: Ana Kapı\'dan Merkez\'e 41K seçeneği, bacak saatleri sıralı', () => {
  const { svc } = fresh(THU_0810);
  const r = svc.planTrip(null, { from: { ref: true }, to: { stopId: 'mer' } });
  assert.ok(r.options.length >= 2);
  for (const o of r.options) {
    assert.ok(o.legs.some((l) => l.kind === 'ride' && l.short === '41K'));
    for (let i = 1; i < o.legs.length; i++) assert.ok(o.legs[i].startAt >= o.legs[i - 1].endAt, 'bacaklar üst üste binmemeli');
    assert.ok(o.departAt >= THU_0810);
    assert.ok(o.minutes < r.walk.minutes);
  }
  // Seçenekler varış saatine göre sıralı
  for (let i = 1; i < r.options.length; i++) assert.ok(r.options[i].arriveAt >= r.options[i - 1].arriveAt);
});

test('rota: yürümek daha hızlıysa araçlı seçenek önerilmez', () => {
  const { svc } = fresh(THU_0810);
  const r = svc.planTrip(null, { from: { placeId: 'yemekhane' }, to: { placeId: 'kutuphane' } });
  assert.equal(r.options.length, 0);
  assert.ok(r.walk.minutes <= 10);
});

test('rota: aktarmalı yolculuk ve vapur', () => {
  const { svc } = fresh(THU_0810);
  const r = svc.planTrip(null, { from: { stopId: 'mer' }, to: { stopId: 'kki' } });
  assert.ok(r.options.length);
  const rides = r.options[0].legs.filter((l) => l.kind === 'ride').map((l) => l.short);
  assert.equal(rides[rides.length - 1], 'V');
  assert.ok(rides.length >= 2);
});

test('rota: sefer bittiyse ertesi sabahın ilk seçeneği', () => {
  const { svc } = fresh(SAT_2330);
  const r = svc.planTrip(null, { from: { ref: true }, to: { stopId: 'mer' } });
  assert.equal(r.options.length, 0);
  assert.ok(r.nextMorning);
  assert.equal(new Date(r.nextMorning.departAt).getDate(), 18);
});

test('rota: konum yalnızca istekte kullanılır, depoya yazılmaz', () => {
  const { svc, data } = fresh(THU_0810);
  const before = JSON.stringify(data);
  svc.planTrip(null, { from: { at: [-0.003, 0.0002], name: 'Konumum' }, to: { stopId: 'mer' } });
  svc.nearby(null, { lat: -0.003, lng: 0.0002 });
  assert.equal(JSON.stringify(data), before);
});

test('rota: geçersiz uç noktalar reddedilir', () => {
  const { svc } = fresh(THU_0810);
  assert.throws(() => svc.planTrip(null, { from: { at: [999, 0] }, to: { stopId: 'mer' } }), /geçersiz/);
  assert.throws(() => svc.planTrip(null, { from: { stopId: 'mer' }, to: { stopId: 'mer' } }), /aynı yer/);
  assert.throws(() => svc.planTrip(null, { from: { placeId: 'yok' }, to: { stopId: 'mer' } }), /bulunamadı/);
});

test('tarife: durak kalkışları yakından uzağa; hafta sonu ring 08.30\'da başlar', () => {
  const { svc } = fresh(SAT_0700);
  const s = svc.stopInfo(null, 'akr');
  const ring = s.departures.find((d) => d.short === 'R');
  assert.equal(hm(ring.next[0].at), '08:30');
  const { svc: svc2 } = fresh(THU_0810);
  const ak = svc2.stopInfo(null, 'ak');
  for (const d of ak.departures) for (let i = 1; i < d.next.length; i++) assert.ok(d.next[i].at > d.next[i - 1].at);
  assert.ok(ak.departures[0].next[0].inMin <= 10);
});

test('çalışma saatleri: gece yarısını geçen aralık', () => {
  const corba = [[], [[1080, 240]], [[1080, 240]], [[1080, 240]], [[1080, 240]], [[1080, 240]], [[1080, 240]]];
  assert.equal(openState(corba, new Date('2026-10-15T02:00:00').getTime()).open, true);  // perşembe 02.00, çarşambadan taşan
  assert.equal(openState(corba, new Date('2026-10-15T12:00:00').getTime()).open, false);
  assert.equal(openState(corba, new Date('2026-10-15T19:00:00').getTime()).open, true);
  assert.equal(openState(null).known, false);
});

test('not: giriş gerekir, yer başına bir not, bağlantı ve telefon kabul edilmez', () => {
  const { svc } = fresh(THU_0810);
  assert.throws(() => svc.addTip(null, { targetType: 'place', targetId: 'firin', text: 'Sabahları çok güzel.' }), (e) => e.status === 401);
  const t = svc.addTip('u1', { targetType: 'place', targetId: 'firin', text: 'Sabahları poğaça sıcak.', recommend: true, tags: ['uygun', 'bilinmeyen'] });
  assert.deepEqual(t.tags.map((x) => x.key), ['uygun']);
  assert.throws(() => svc.addTip('u1', { targetType: 'place', targetId: 'firin', text: 'İkinci bir not daha.' }), /zaten bir notun/);
  assert.throws(() => svc.addTip('u1', { targetType: 'place', targetId: 'manti', text: 'Bilgi için www.ornek.com' }), /bağlantı/);
  assert.throws(() => svc.addTip('u1', { targetType: 'place', targetId: 'manti', text: 'Ara 0532 123 45 67' }), /telefon/);
  const s = svc.addTip('u1', { targetType: 'stop', targetId: 'ak', text: 'Akşamları durak çok kalabalık.', recommend: true, tags: ['uygun'] });
  assert.equal(s.recommend, null);
  assert.deepEqual(s.tags, []);
});

test('not: üç öğrenci işe yaradı deyince yazana 5 puan; kendi notunu işaretleyemez', () => {
  const { svc, data } = fresh(THU_0810);
  const t = svc.addTip('u1', { targetType: 'place', targetId: 'manti', text: 'Gözleme taze ve hızlı geliyor.', recommend: true });
  assert.throws(() => svc.markTipUseful('u1', t.id), /Kendi notunu/);
  const before = pointsOf(data, 'u1');
  svc.markTipUseful('u2', t.id); svc.markTipUseful('u3', t.id);
  assert.equal(pointsOf(data, 'u1'), before);
  assert.throws(() => svc.markTipUseful('u2', t.id), /zaten/);
  svc.markTipUseful('u4', t.id);
  assert.equal(pointsOf(data, 'u1'), before + 5);
  svc.markTipUseful('u5', t.id); // dördüncü işaret tekrar puan vermez
  assert.equal(pointsOf(data, 'u1'), before + 5);
});

test('fiyat: en az üç bildirim olmadan seviye gösterilmez; öğrenci bildirimini güncelleyebilir', () => {
  const { svc } = fresh(THU_0810);
  assert.equal(svc.getPlace(null, 'vegan').price.level, null); // iki bildirim var
  svc.reportPrice('u1', 'vegan', 2);
  const p = svc.getPlace('u1', 'vegan');
  assert.equal(p.price.n, 3);
  assert.equal(p.price.level, 2);
  assert.equal(p.myPrice, 2);
  svc.reportPrice('u1', 'vegan', 1);
  assert.equal(svc.getPlace('u1', 'vegan').price.n, 3);
  assert.throws(() => svc.reportPrice('u1', 'vegan', 5), /1, 2 ya da 3/);
  assert.throws(() => svc.reportPrice('u1', 'mediko', 1), /fiyat bildirilmez/);
});

test('yer ekleme: kilit, hizmet alanı ve tekrar kontrolü; onaysız yayımlanır, puan vermez, ekleyen kaldırabilir', () => {
  const { svc, data } = fresh(THU_0810);
  const body = { name: 'Köşe Börekçisi', cat: 'yemek', kind: 'firin', at: [-0.0062, -0.0018], desc: 'Sabahları su böreği satan küçük dükkân.' };
  assert.throws(() => svc.suggest('u1', body), (e) => e.status === 403 && e.extra?.feature === 'civar.suggest');
  assert.throws(() => svc.suggest('u2', { ...body, at: [0.2, 0.2] }), /dışında/);
  assert.throws(() => svc.suggest('u2', { ...body, name: 'Mahalle Fırını', at: [-0.00433, -0.00405] }), /zaten var/);
  const before = pointsOf(data, 'u2');
  const s = svc.suggest('u2', body);
  assert.equal(s.status, 'published');
  assert.ok(svc.listPlaces(null).some((p) => p.id === s.placeId), 'hemen haritada');
  assert.equal(pointsOf(data, 'u2'), before, 'kendi eklediğinden puan alınmaz');
  assert.ok(!svc.modCivar('u3').suggestions.some((x) => x.id === s.id), 'moderatör kuyruğuna düşmez');
  assert.throws(() => svc.suggest('u3', { ...body, name: 'Köşe Börekçisi' }), /zaten var/);
  assert.equal(svc.getPlace('u2', s.placeId).isMine, true);
  assert.equal(svc.getPlace('u3', s.placeId).isMine, false);
  assert.throws(() => svc.deletePlace('u3', s.placeId), { status: 403 });
  svc.deletePlace('u2', s.placeId);
  assert.ok(!svc.listPlaces(null).some((p) => p.id === s.placeId));
  assert.equal(svc.mySuggestions('u2').find((x) => x.id === s.id).status, 'removed');
});

test('moderasyon: öneri yayımlanınca öğrenci önerisi olarak görünür ve önerene puan verilir', () => {
  const { svc, data } = fresh(THU_0810);
  assert.throws(() => svc.modCivar('u2'), (e) => e.status === 403);
  const q = svc.modCivar('u3');
  assert.equal(q.suggestions[0].id, 'sg1');
  const before = pointsOf(data, 'u2');
  const r = svc.decideSuggestion('u3', 'sg1', { action: 'publish' });
  assert.equal(r.awarded, 10);
  assert.equal(pointsOf(data, 'u2'), before + 10);
  const p = svc.getPlace(null, r.placeId);
  assert.equal(p.source, 'ogrenci');
  assert.equal(p.hours, null);
  assert.throws(() => svc.decideSuggestion('u3', 'sg1', { action: 'publish' }), /karar verilmiş/);
});

test('moderasyon: kendi önerisine karar veremez, ret nedeni zorunlu', () => {
  const { svc, data } = fresh(THU_0810);
  data.placeSuggestions[0].suggestedBy = 'u3';
  assert.throws(() => svc.decideSuggestion('u3', 'sg1', { action: 'publish' }), /Kendi önerin/);
  data.placeSuggestions[0].suggestedBy = 'u2';
  assert.throws(() => svc.decideSuggestion('u3', 'sg1', { action: 'reject' }), /Ret nedeni/);
  svc.decideSuggestion('u3', 'sg1', { action: 'reject', note: 'Konum belirsiz, daha net işaretle.' });
  assert.equal(svc.mySuggestions('u2')[0].status, 'rejected');
});

test('düzeltme: kabul edilince mekân kartında güncelleme notu, bildirene 5 puan; kapandı bildirimi mekânı kaldırır', () => {
  const { svc, data } = fresh(THU_0810);
  svc.reportFix('u1', 'pide', { field: 'hours', note: 'Pazar günleri 14.00\'te açılıyor.' });
  assert.throws(() => svc.reportFix('u1', 'pide', { field: 'other', note: 'Bir şey daha var.' }), /zaten/);
  const fx = svc.modCivar('u3').fixes.find((f) => f.placeId === 'pide');
  const before = pointsOf(data, 'u1');
  assert.throws(() => svc.decideFix('u3', fx.id, { action: 'accept' }), /Güncel bilgi/);
  svc.decideFix('u3', fx.id, { action: 'accept', note: 'Pazar 14.00-23.00 açık.' });
  assert.equal(pointsOf(data, 'u1'), before + 5);
  assert.equal(svc.getPlace(null, 'pide').updates[0].text, 'Pazar 14.00-23.00 açık.');

  svc.reportFix('u1', 'kargo', { field: 'closed', note: 'Dükkân boşaltılmış.' });
  const fx2 = svc.modCivar('u3').fixes.find((f) => f.placeId === 'kargo');
  svc.decideFix('u3', fx2.id, { action: 'accept' });
  assert.ok(!svc.listPlaces(null).some((p) => p.id === 'kargo'));
  assert.throws(() => svc.getPlace(null, 'kargo'), /bulunamadı/);
});

test('şikâyet: kaldırılan notun puanı geri alınır ve not görünmez olur', () => {
  const { svc, data } = fresh(THU_0810);
  const t = svc.addTip('u1', { targetType: 'place', targetId: 'manti', text: 'Burası çok iyi, herkes gelsin.', recommend: true });
  for (const u of ['u2', 'u4', 'u5']) svc.markTipUseful(u, t.id);
  const earned = pointsOf(data, 'u1');
  svc.createReport('u7', { targetType: 'tip', targetId: t.id, reason: 'yaniltici' });
  const q = svc.modQueue('u3').queue.find((x) => x.targetType === 'tip');
  assert.equal(q.atStake[0].points, 5);
  svc.modResolve('u3', 'tip', t.id, 'remove');
  assert.equal(pointsOf(data, 'u1'), earned - 5);
  assert.ok(!svc.getPlace(null, 'manti').tipList.some((x) => x.id === t.id));
});

test('liste: kategori ve arama süzgeci, fiyat ve öğrenci özeti', () => {
  const { svc } = fresh(THU_0810);
  const yemek = svc.listPlaces(null, { cat: 'yemek' });
  assert.ok(yemek.every((p) => p.cat === 'yemek'));
  assert.ok(svc.listPlaces(null, { q: 'çorba' }).some((p) => p.id === 'corba'));
  const lok = svc.listPlaces(null).find((p) => p.id === 'carsilokanta');
  assert.equal(lok.price.level, 1);
  assert.ok(lok.tips.tags.some((t) => t.key === 'uygun'));
});

test('rota: aynı saatte varan seçeneklerden 20 dakika yürütmek yerine kısa aktarmalı olan', () => {
  const { svc } = fresh(new Date('2026-10-15T20:24:00').getTime());
  const r = svc.planTrip(null, { from: { ref: true }, to: { stopId: 'yuk' } });
  assert.ok(r.options.length);
  const walks = r.options[0].legs.filter((l) => l.kind === 'walk').map((l) => l.minutes);
  assert.ok(Math.max(...walks) <= 12, `en uzun yürüyüş ${Math.max(...walks)} dk`);
  for (const o of r.options) assert.ok(o.minutes < r.walk.minutes, 'yürümekten uzun seçenek gösterilmez');
});
