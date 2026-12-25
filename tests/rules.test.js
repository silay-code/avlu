import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointsOf } from '../server/core/ledger.js';
import { fresh, codeFor } from './helpers.js';

test('giriş yapmamış ziyaretçi içerikleri görür ama işlem yapamaz', () => {
  const { svc } = fresh();
  assert.ok(svc.listEvents(null).length > 5);
  assert.ok(svc.listAnnouncements(null).length > 5);
  assert.throws(() => svc.rsvp(null, 'e2'), { status: 401 });
  assert.throws(() => svc.createPost(null, { type: 'soru' }), { status: 401 });
});

test('yeni hesap takas teklifi veremez; neden ve koşullar döner', () => {
  const { svc } = fresh();
  try { svc.makeOffer('u1', 'l1', 'Merhaba, takas yapalım mı?'); assert.fail('beklenmedik'); }
  catch (e) {
    assert.equal(e.status, 403);
    assert.equal(e.extra.feature, 'swap.offer');
    assert.ok(e.extra.checks.some((c) => c.key === 'points' && !c.met));
  }
});

test('ilan açmak puan, hesap yaşı ve doğrulama ister', () => {
  const { svc } = fresh();
  assert.throws(() => svc.createListing('u2', {}), { status: 403 });
  const l = svc.createListing('u3', { title: 'Çizim masası', category: 'Yurt ve ev', condition: 'İyi', wants: 'Kitap', desc: '' });
  assert.equal(l.isMine, true);
});

test('yoklama kodu bir kez kabul edilir ve tek başına puan yazmaz', () => {
  const { svc, data, now } = fresh();
  const before = pointsOf(data, 'u1');
  assert.throws(() => svc.checkin('u1', 'e1', { code: 'YANLIS' }), { status: 400 });
  // küçük harf ve boşlukla yazılsa da kabul edilir
  const code = codeFor(data, 'e1', now());
  const r = svc.checkin('u1', 'e1', { code: ` ${code.slice(0, 3).toLowerCase()} ${code.slice(3)} ` });
  assert.equal(r.event.mine.checkedIn, true);
  assert.throws(() => svc.checkin('u1', 'e1', { code }), { status: 409 });
  assert.equal(pointsOf(data, 'u1'), before);
});

test('etkinlik saati dışında yoklama yapılamaz', () => {
  const { svc, data, now } = fresh();
  assert.throws(() => svc.checkin('u2', 'e5', { code: codeFor(data, 'e5', now()) }), { status: 409 });
});

test('katılacağını bildirmek puan kazandırmaz', () => {
  const { svc, data } = fresh();
  const before = pointsOf(data, 'u1');
  svc.rsvp('u1', 'e2', true);
  assert.equal(pointsOf(data, 'u1'), before);
});

test('yardım puanı yalnızca talep sahibi seçince ve kendine verilemez', () => {
  const { svc, data } = fresh();
  const p = svc.createPost('u1', { type: 'yardim', title: 'Çizim ödevinde ölçek sorunu', body: 'Çıktıda ölçek bozuluyor, yardım lazım.', course: 'Teknik Çizim' });
  svc.respond('u2', p.id, 'Yazdırma ayarlarında ölçeği 1:1 seç.');
  const resp = svc.getPost('u1', p.id).responses[0];
  assert.throws(() => svc.resolve('u2', p.id, resp.id), { status: 403 });
  const before = pointsOf(data, 'u2');
  const r = svc.resolve('u1', p.id, resp.id);
  assert.equal(r.helperAwarded.points, 30);
  assert.equal(pointsOf(data, 'u2'), before + 30);
});

test('aynı iki kişi arasında yardım puanı sınırlıdır', () => {
  const { svc, data } = fresh();
  const help = (i) => {
    const p = svc.createPost('u6', { type: 'yardim', title: `İstatistik sorusu numara ${i}`, body: 'Bir konuda yardım istiyorum lütfen.', course: 'İstatistik' });
    svc.respond('u7', p.id, 'Şöyle düşünebilirsin...');
    const rid = svc.getPost('u6', p.id).responses[0].id;
    return svc.resolve('u6', p.id, rid).helperAwarded;
  };
  assert.equal(help(1).points, 30);
  assert.equal(help(2).points, 30);
  const third = help(3);
  assert.equal(third.points, 0);
  assert.ok(third.note);
  assert.ok(pointsOf(data, 'u7') > 0);
});

test('günlük toplam üst sınır aşılamaz', () => {
  const { svc, data } = fresh();
  const helpers = ['u4', 'u5', 'u6', 'u8'];
  let total = 0;
  for (const h of helpers) {
    const p = svc.createPost(h, { type: 'yardim', title: `Kimya ödevi hakkında soru ${h}`, body: 'Bir konuda yardım istiyorum lütfen.', course: 'Kimya' });
    svc.respond('u7', p.id, 'Yardımcı olayım.');
    total += svc.resolve(h, p.id, svc.getPost(h, p.id).responses[0].id).helperAwarded.points;
  }
  assert.ok(total <= 60, `toplam ${total}`);
});

test('not, üç farklı kişi işe yaradı deyince puan kazandırır; kişi kendini işaretleyemez', () => {
  const { svc, data } = fresh();
  const n = svc.createPost('u1', { type: 'not', title: 'Statik özet notları kısa', body: '', course: 'Statik' });
  assert.throws(() => svc.markUseful('u1', n.id), { status: 400 });
  const before = pointsOf(data, 'u1');
  svc.markUseful('u2', n.id); svc.markUseful('u3', n.id);
  assert.equal(pointsOf(data, 'u1'), before);
  svc.markUseful('u4', n.id);
  assert.equal(pointsOf(data, 'u1'), before + 8);
  assert.throws(() => svc.markUseful('u4', n.id), { status: 409 });
});

test('herkese açık görünümde kişisel veri sızmaz', () => {
  const { svc } = fresh();
  const s = JSON.stringify([svc.listListings(null), svc.listPosts(null), svc.listEvents(null)]);
  assert.ok(!s.includes('@ogrenci'), 'e-posta sızdı');
  assert.ok(!s.includes('checkinSecret'), 'yoklama anahtarı sızdı');
  assert.ok(!s.includes('2023114'), 'öğrenci numarası sızdı');
});

test('tek seferlik görevler günlük toplam sınıra takılıp puansız kalmaz', () => {
  const { svc, data, now, advance } = fresh();
  // u7 bugün yardım puanı sınırına kadar puan alsın, sonra etkinliğe katılsın
  for (const h of ['u4', 'u5', 'u6', 'u8']) {
    const p = svc.createPost(h, { type: 'yardim', title: `Fizik sorusu hakkında ${h}`, body: 'Bir konuda yardım istiyorum lütfen.', course: 'Fizik' });
    svc.respond('u7', p.id, 'Yardımcı olayım.');
    svc.resolve(h, p.id, svc.getPost(h, p.id).responses[0].id);
  }
  svc.checkin('u7', 'e1', { code: codeFor(data, 'e1', now()) });
  advance(6 * 3600000);
  svc.approveRestAttendance('u2', 'e1');
  svc.finalizeAttendance('u2', 'e1');
  assert.equal(data.ledger.find((e) => e.userId === 'u7' && e.rule === 'event_checkin').points, 10, 'etkinlik puanı günlük sınıra takılmaz');
  const taskEntries = data.ledger.filter((e) => e.userId === 'u7' && e.rule === 'task');
  assert.ok(taskEntries.length >= 2);
  assert.ok(taskEntries.every((e) => e.points > 0), 'görev puanı sıfırlandı');
});

test('boş ya da geçersiz istek gövdesi sunucu hatasına yol açmaz', () => {
  const { svc } = fresh();
  assert.doesNotThrow(() => svc.updateProfile('u1', null));
});
