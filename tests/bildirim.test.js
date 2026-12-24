import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from './helpers.js';

const texts = (svc, uid) => svc.notifications(uid).items.map((n) => n.text);

test('teklif akışı iki tarafa da bildirim üretir; kişi kendi işlemi için bildirim almaz', () => {
  const { svc, data } = fresh();
  const l = data.listings.find((x) => x.ownerId === 'u3' && x.status === 'open');
  const mine = data.offers.find((o) => o.listingId === l.id && o.status === 'pending');
  const before = svc.unreadCount(mine.fromId).unread;
  svc.acceptOffer('u3', mine.id);
  assert.equal(svc.unreadCount(mine.fromId).unread, before + 1);
  assert.match(texts(svc, mine.fromId)[0], /kabul edildi/);
  assert.equal(svc.unreadCount('u3').unread, 2); // kendi işlemi bildirim üretmez (2: örnek verideki teklifler)
  svc.confirmSwap(mine.fromId, mine.id);
  assert.match(texts(svc, 'u3')[0], /onayladı/);
  svc.confirmSwap('u3', mine.id);
  assert.match(texts(svc, mine.fromId)[0], /tamamlandı/);
});

test('yeni teklif ilan sahibine bildirilir; bildirimde e-posta ya da tam soyad geçmez', () => {
  const { svc, data } = fresh();
  const l = svc.createListing('u3', { title: 'Çizim masası', category: 'Yurt ve ev', condition: 'İyi', wants: 'Kitap', desc: '' });
  svc.makeOffer('u2', l.id, 'Karşılığında kitap verebilirim.');
  const n = svc.notifications('u3').items[0];
  assert.equal(n.text, 'Elif K., "Çizim masası" ilanına teklif verdi.');
  assert.equal(n.link, `/takas/${l.id}`);
  assert.ok(!JSON.stringify(svc.notifications('u3')).includes(data.users.find((u) => u.id === 'u2').email));
});

test('yanıt ve seçilme bildirimi; okundu işareti', () => {
  const { svc } = fresh();
  const p = svc.createPost('u1', { type: 'soru', title: 'Türev sorusu hakkında', course: 'Matematik', body: 'Zincir kuralında takıldım.' });
  const r = svc.respond('u2', p.id, 'Dış fonksiyonun türevini al, içi aynen bırak.').responses[0];
  assert.match(texts(svc, 'u1')[0], /yanıt yazdı/);
  svc.resolve('u1', p.id, r.id);
  assert.match(texts(svc, 'u2')[0], /cevabını kabul etti/);
  assert.ok(svc.me('u2').unreadNotifications >= 1);
  assert.equal(svc.markNotificationsRead('u2').unread, 0);
  assert.equal(svc.notifications('u2').items.every((n) => n.read), true);
});

test('etkinlik mesajına yanıt ve düzenleyene soru bildirilir', () => {
  const { svc } = fresh();
  const m = svc.postEventMessage('u1', 'e1', { body: 'Otopark var mı?', kind: 'soru' }).messages.at(-1);
  assert.match(texts(svc, 'u2')[0], /yeni bir soru/); // Elif, Yazılım Kulübü görevlisi
  svc.postEventMessage('u2', 'e1', { body: 'Evet, arka tarafta.', replyTo: m.id });
  assert.match(texts(svc, 'u1')[0], /yanıt verdi/);
});

test('moderatör içeriği kaldırınca sahibi bilgilenir, şikâyet edenin adı geçmez', () => {
  const { svc } = fresh();
  const p = svc.createPost('u1', { type: 'soru', title: 'Ödevimi yapacak biri', course: 'Fizik', body: 'Ücretini veririm, acil.' });
  svc.createReport('u2', { targetType: 'post', targetId: p.id, reason: 'ucretli' });
  svc.modResolve('u3', 'post', p.id, 'remove');
  const t = texts(svc, 'u1')[0];
  assert.match(t, /kaldırıldı/);
  assert.ok(!t.includes('Elif'));
});

test('kişi başına en fazla 100 bildirim tutulur; giriş yoksa okunmamış 0', () => {
  const { svc, data } = fresh();
  const l = svc.createListing('u3', { title: 'Çizim masası', category: 'Yurt ve ev', condition: 'İyi', wants: 'Kitap', desc: '' });
  for (let i = 0; i < 120; i++) data.notifications.push({ id: `x${i}`, userId: 'u3', kind: 'swap', text: String(i), link: null, at: i, read: false });
  svc.makeOffer('u2', l.id, 'Karşılığında kitap verebilirim.');
  assert.equal(data.notifications.filter((n) => n.userId === 'u3').length, 100);
  assert.equal(svc.unreadCount(null).unread, 0);
  assert.throws(() => svc.notifications(null), { status: 401 });
});

test('etkinlik hatırlatması: başlamadan 1 saat içinde, katılacaklara bir kez', () => {
  const { svc, data, now, advance } = fresh();
  const e = data.events.find((x) => x.slug === 'cv-atolyesi');
  svc.rsvp('u1', e.id);
  advance(e.startsAt - now() - 2 * 3600000); // 2 saat kala
  assert.equal(svc.sendReminders(), 0);
  advance(70 * 60000); // 50 dakika kala
  const before = svc.unreadCount('u1').unread;
  assert.ok(svc.sendReminders() >= 1);
  assert.equal(svc.unreadCount('u1').unread, before + 1);
  assert.match(svc.notifications('u1').items[0].text, /50 dakika sonra başlıyor/);
  assert.equal(svc.sendReminders(), 0); // bir kez
});
