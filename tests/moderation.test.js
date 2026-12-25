import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointsOf } from '../server/core/ledger.js';
import { fresh, codeFor } from './helpers.js';
import { CODE_PERIOD, CODE_ALPHABET } from '../shared/checkin.js';

/* ---------- dönen yoklama kodu ---------- */

test('yoklama kodunu yalnızca düzenleyen kulübün görevlisi görür', () => {
  const { svc } = fresh();
  const c = svc.eventCode('u2', 'e1'); // Elif, Yazılım Kulübü görevlisi
  assert.equal(c.entry.code.length, 6);
  assert.ok([...c.entry.code].every((ch) => CODE_ALPHABET.includes(ch)));
  assert.ok(!/[IO01]/.test(CODE_ALPHABET), 'alfabede karışan karakter var');
  assert.throws(() => svc.eventCode('u1', 'e1'), { status: 403 });
  assert.throws(() => svc.eventCode(null, 'e1'), { status: 401 });
  assert.throws(() => svc.eventCode('u2', 'e5'), { status: 403 }); // başka birimin etkinliği
  assert.ok(!JSON.stringify(svc.getEvent('u2', 'e1')).includes('checkinSecret'));
  assert.equal(svc.getEvent('u2', 'e1').canManage, true);
  assert.equal(svc.getEvent('u1', 'e1').canManage, false);
});

test('kod 30 saniyede bir değişir; önceki kod bir dilim daha geçerli, daha eskisi reddedilir', () => {
  const { svc, data, advance, now } = fresh();
  assert.equal(CODE_PERIOD, 30000);
  const old = svc.eventCode('u2', 'e1').entry.code;
  advance(CODE_PERIOD);
  const cur = svc.eventCode('u2', 'e1').entry.code;
  assert.notEqual(old, cur);
  assert.equal(svc.checkin('u1', 'e1', { code: old }).kind, 'giris', 'bir önceki dilimin kodu kabul edilmeli');
  advance(CODE_PERIOD * 2);
  assert.throws(() => svc.checkin('u4', 'e1', { code: cur }), { status: 400 });
  assert.equal(svc.checkin('u4', 'e1', { code: codeFor(data, 'e1', now()) }).kind, 'giris');
});

test('yoklama süresi dışında görevli de kod alamaz', () => {
  const { svc, advance } = fresh();
  advance(7 * 3600000); // etkinlik bitti, 1 saatlik süre de geçti
  assert.throws(() => svc.eventCode('u2', 'e1'), { status: 409 });
});

/* ---------- şikâyet ---------- */

test('şikâyet: giriş ister, kendi içeriğine ve iki kez yapılamaz', () => {
  const { svc } = fresh();
  assert.throws(() => svc.createReport(null, { targetType: 'listing', targetId: 'l9', reason: 'ucretli' }), { status: 401 });
  assert.throws(() => svc.createReport('u5', { targetType: 'listing', targetId: 'l9', reason: 'ucretli' }), { status: 400 });
  assert.throws(() => svc.createReport('u1', { targetType: 'listing', targetId: 'l9', reason: 'uydurma' }), { status: 400 });
  assert.throws(() => svc.createReport('u1', { targetType: 'listing', targetId: 'yok', reason: 'ucretli' }), { status: 404 });
  svc.createReport('u1', { targetType: 'listing', targetId: 'l9', reason: 'ucretli', note: 'Takas para içermez.' });
  assert.throws(() => svc.createReport('u1', { targetType: 'listing', targetId: 'l9', reason: 'ucretli' }), { status: 409 });
});

test('açık şikâyeti olan öğrenci ilan açamaz; şikâyet reddedilince koşul sağlanır', () => {
  const { svc, data } = fresh();
  // Mert'in içeriğine bir şikâyet: kendi hakkındaki şikâyete karar veremez
  svc.createReport('u1', { targetType: 'listing', targetId: 'l3', reason: 'diger' });
  assert.equal(svc.access('u3')['swap.create'].ok, false);
  assert.equal(svc.access('u3')['swap.create'].checks.find((c) => c.key === 'reports').met, false);
  assert.throws(() => svc.modResolve('u3', 'listing', 'l3', 'dismiss'), { status: 403 });
  // Başka bir moderatör reddeder
  data.users.find((u) => u.id === 'u7').roles = ['moderator'];
  svc.modResolve('u7', 'listing', 'l3', 'dismiss');
  assert.equal(svc.access('u3')['swap.create'].ok, true);
});

/* ---------- moderasyon ---------- */

test('moderasyon kuyruğunu yalnızca moderatör görür; şikâyetler içerik başına toplanır', () => {
  const { svc } = fresh();
  assert.throws(() => svc.modQueue('u2'), { status: 403 });
  svc.createReport('u1', { targetType: 'listing', targetId: 'l9', reason: 'ucretli' });
  const { queue } = svc.modQueue('u3');
  const item = queue.find((q) => q.targetId === 'l9');
  assert.equal(item.count, 3);
  assert.ok(item.reasons.length >= 2);
  assert.ok(!JSON.stringify(queue).includes('@'), 'kuyrukta e-posta var');
});

test('kaldırılan ilan panodan çıkar, açık teklifleri kapanır, şikâyetler sonuçlanır', () => {
  const { svc, data } = fresh();
  const r = svc.modResolve('u3', 'listing', 'l9', 'remove');
  assert.equal(r.resolved, 2);
  assert.ok(!svc.listListings(null).some((l) => l.id === 'l9'));
  assert.ok(data.reports.filter((x) => x.targetId === 'l9').every((x) => x.status === 'upheld'));
  assert.throws(() => svc.modResolve('u3', 'listing', 'l9', 'remove'), { status: 409 });
});

test('kaldırılan gönderiden kazanılmış puan geri alınır', () => {
  const { svc, data } = fresh();
  const p = svc.createPost('u6', { type: 'yardim', title: 'Uydurma bir yardım talebi', body: 'Arkadaşıma puan kazandırmak için açıldı.', course: 'Genel' });
  svc.respond('u7', p.id, 'Hallettim.');
  svc.resolve('u6', p.id, svc.getPost('u6', p.id).responses[0].id);
  const earned = pointsOf(data, 'u7');
  svc.createReport('u1', { targetType: 'post', targetId: p.id, reason: 'yaniltici' });
  const q = svc.modQueue('u3').queue.find((x) => x.targetId === p.id);
  assert.equal(q.atStake[0].points, 30, 'moderatör kararından önce etkilenecek puanı görmeli');
  const r = svc.modResolve('u3', 'post', p.id, 'remove');
  assert.equal(r.reversed[0].points, 30);
  assert.equal(pointsOf(data, 'u7'), earned - 30);
  assert.throws(() => svc.getPost('u1', p.id), { status: 404 });
  assert.ok(!svc.listPosts(null).some((x) => x.id === p.id));
});

test('kaldırılan seçilmiş yanıtın puanı geri alınır, gönderi yerinde kalır', () => {
  const { svc, data } = fresh();
  const p = svc.createPost('u6', { type: 'soru', title: 'Bir sorum var hocam', body: 'Bu soruyu nasıl çözerim acaba?', course: 'Kalkülüs' });
  svc.respond('u7', p.id, 'Cevap anahtarını şuradan indir: sinav-cevaplari');
  const rid = svc.getPost('u6', p.id).responses[0].id;
  svc.resolve('u6', p.id, rid);
  const before = pointsOf(data, 'u7');
  svc.createReport('u1', { targetType: 'response', targetId: rid, reason: 'kopya' });
  svc.modResolve('u3', 'response', rid, 'remove');
  assert.equal(pointsOf(data, 'u7'), before - 10);
  const view = svc.getPost('u1', p.id);
  assert.equal(view.responses.length, 0);
  assert.equal(view.resolvedWith, null);
});

test('defter denetimi birbirine sık puan veren öğrencileri gösterir', () => {
  const { svc } = fresh();
  assert.throws(() => svc.modAudit('u1'), { status: 403 });
  const { mutual } = svc.modAudit('u3');
  assert.ok(mutual.some((m) => [m.a, m.b].includes('Zeynep A.') && [m.a, m.b].includes('Selin Ö.')));
});

/* ---------- etkinlik konuşması ---------- */

test('etkinlik konuşması: herkes okur, giriş yapan yazar; görevli ve katılacaklar işaretli', () => {
  const { svc } = fresh();
  const pub = svc.eventMessages(null, 'e1');
  assert.equal(pub.open, true);
  assert.ok(pub.messages.length >= 2);
  assert.ok(!JSON.stringify(pub).includes('@'), 'herkese açık görünümde e-posta olmamalı');
  assert.equal(pub.messages.find((m) => m.id === 'm2').byOrganizer, true); // Elif, Yazılım Kulübü görevlisi
  assert.equal(pub.messages.find((m) => m.id === 'm1').byOrganizer, false);
  assert.throws(() => svc.postEventMessage(null, 'e2', { body: 'Merhaba' }), { status: 401 });
  const r = svc.postEventMessage('u1', 'e2', { kind: 'birlikte', body: 'Mimarlıktan giden var mı? Birlikte gidelim.' });
  const mine = r.messages.at(-1);
  assert.equal(mine.kind, 'birlikte');
  assert.equal(mine.isMine, true);
  assert.equal(mine.going, false);
  assert.equal(svc.getEvent(null, 'e2').messageCount, r.messages.length);
  assert.throws(() => svc.postEventMessage('u1', 'e2', { kind: 'reklam', body: 'Merhaba' }), { status: 400 });
  assert.throws(() => svc.postEventMessage('u1', 'e2', { body: 'x' }), { status: 400 });
  assert.throws(() => svc.postEventMessage('u1', 'e2', { body: 'a'.repeat(501) }), { status: 400 });
  assert.throws(() => svc.postEventMessage('u1', 'yok', { body: 'Merhaba' }), { status: 404 });
});

test('etkinlik konuşması puan kazandırmaz; etkinlik bitince yazılamaz', () => {
  const { svc, data, advance } = fresh();
  const before = pointsOf(data, 'u1');
  svc.postEventMessage('u1', 'e1', { kind: 'soru', body: 'Yanımda arkadaşımı getirebilir miyim?' });
  assert.equal(pointsOf(data, 'u1'), before);
  advance(6 * 3600000); // e1 bitti
  assert.equal(svc.eventMessages(null, 'e1').open, false);
  assert.throws(() => svc.postEventMessage('u1', 'e1', { body: 'Bitti mi?' }), { status: 409 });
  assert.ok(svc.eventMessages(null, 'e1').messages.length >= 3, 'eski mesajlar okunabilir kalır');
});

test('etkinlik mesajını yalnızca sahibi siler; şikâyet edilip moderatörce kaldırılabilir', () => {
  const { svc } = fresh();
  assert.throws(() => svc.deleteEventMessage('u2', 'm1'), { status: 403 });
  const after = svc.deleteEventMessage('u1', 'm1');
  // m1'in yanıtı var: içerik gider, yanıtlar kaybolmasın diye içeriksiz bir iz kalır
  const stub = after.messages.find((m) => m.id === 'm1');
  assert.deepEqual(Object.keys(stub).sort(), ['createdAt', 'id', 'removed', 'replyTo']);
  assert.equal(after.messages.find((m) => m.id === 'm2').replyTo, 'm1');
  assert.throws(() => svc.deleteEventMessage('u1', 'm1'), { status: 404 });

  svc.createReport('u1', { targetType: 'event_message', targetId: 'm3', reason: 'saygisiz' });
  const q = svc.modQueue('u3').queue.find((x) => x.targetId === 'm3');
  assert.equal(q.kind, 'Etkinlik mesajı');
  assert.equal(q.link, '/etkinlikler/yeni-yil-konseri');
  assert.deepEqual(q.atStake, []);
  svc.modResolve('u3', 'event_message', 'm3', 'remove');
  const left = svc.eventMessages(null, 'e2');
  assert.equal(left.messages.find((m) => m.id === 'm3').removed, true);
  assert.ok(!JSON.stringify(left).includes('Konsere tek gitmek'), 'kaldırılan mesajın metni görünmemeli');
  // Yanıtı olmayan bir mesaj kaldırılınca iz de kalmaz
  svc.deleteEventMessage('u8', 'm5');
  assert.ok(!svc.eventMessages(null, 'e3').messages.some((m) => m.id === 'm5'));
});

test('etkinlik mesajına yanıt: tek seviye, aynı etkinlik, kime yanıt verildiği görünür', () => {
  const { svc } = fresh();
  // m4 zaten m3'e yanıt; m4'e verilen yanıt da m3'ün altına girer
  const r = svc.postEventMessage('u1', 'e2', { body: 'Ben de geliyorum, 18.30 uyar.', replyTo: 'm4', kind: 'soru' });
  const mine = r.messages.at(-1);
  assert.equal(mine.replyTo, 'm3');
  assert.equal(mine.replyToName, 'Zeynep A.');
  assert.equal(mine.kind, 'mesaj', 'yanıtın türü olmaz');
  assert.equal(r.count, 3);
  assert.equal(svc.getEvent(null, 'e2').messageCount, 3);
  assert.throws(() => svc.postEventMessage('u1', 'e2', { body: 'Merhaba', replyTo: 'm1' }), { status: 404 }); // başka etkinliğin mesajı
  assert.throws(() => svc.postEventMessage('u1', 'e2', { body: 'Merhaba', replyTo: 'yok' }), { status: 404 });
  svc.deleteEventMessage('u4', 'm4');
  assert.throws(() => svc.postEventMessage('u1', 'e2', { body: 'Merhaba', replyTo: 'm4' }), { status: 404 }); // kaldırılmış mesaj
  assert.equal(svc.eventMessages(null, 'e2').messages.at(-1).replyToName, null, 'kaldırılan mesajın sahibinin adı gösterilmez');
});

test('etkinlik mesajında hız sınırı', () => {
  const { svc } = fresh();
  for (let i = 0; i < 10; i++) svc.postEventMessage('u5', 'e4', { body: `Mesaj ${i}` });
  assert.throws(() => svc.postEventMessage('u5', 'e4', { body: 'Bir tane daha' }), { status: 429 });
});
