import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointsOf } from '../server/core/ledger.js';
import { fresh } from './helpers.js';

/*
 * Takasın her geçişi. Örnek veride:
 *   l3 Masa lambası (sahibi u3 Mert): o1 (u4 Zeynep) ve o2 (u8 Selin) bekleyen teklifler
 *   l7 Voleybol topu (sahibi u5 Can): o3 (u2 Elif) bekleyen teklif
 */
const offer = (data, id) => data.offers.find((o) => o.id === id);

test('teklif veren teklifini geri çekebilir ve yeniden teklif verebilir; başkası geri çekemez', () => {
  const { svc, data } = fresh();
  assert.throws(() => svc.withdrawOffer('u4', 'o3'), { status: 403 });
  const v = svc.withdrawOffer('u2', 'o3');
  assert.equal(offer(data, 'o3').status, 'withdrawn');
  assert.equal(v.offerBlock, null);
  assert.throws(() => svc.withdrawOffer('u2', 'o3'), { status: 409 });
  const again = svc.makeOffer('u2', 'l7', 'Raket yerine bir top pompası da verebilirim.');
  assert.equal(again.myOffer.status, 'pending');
});

test('ilan sahibi teklifi reddedebilir; reddedilen kişi aynı ilana yeniden teklif veremez', () => {
  const { svc, data } = fresh();
  assert.throws(() => svc.declineOffer('u8', 'o2'), { status: 403 });
  svc.declineOffer('u3', 'o2');
  assert.equal(offer(data, 'o2').status, 'declined');
  assert.match(svc.getListing('u8', 'l3').offerBlock, /reddetti/);
  assert.throws(() => svc.withdrawOffer('u8', 'o2'), { status: 409 });
});

test('kabul edilince ilan ayrılır, diğer teklifler bekletilir ve yeni teklif alınmaz', () => {
  const { svc, data } = fresh();
  assert.throws(() => svc.acceptOffer('u4', 'o1'), { status: 403 });
  const v = svc.acceptOffer('u3', 'o1');
  assert.equal(v.status, 'reserved');
  assert.equal(offer(data, 'o1').status, 'accepted');
  assert.equal(offer(data, 'o2').status, 'set_aside');
  assert.throws(() => svc.acceptOffer('u3', 'o2'), { status: 409 });
  assert.throws(() => svc.makeOffer('u2', 'l3', 'Ben de teklif vermek istiyorum.'), { status: 409 });
  // Ayrılan ilan panoda "ayrıldı" olarak kalır
  assert.equal(svc.listListings(null).find((l) => l.id === 'l3').status, 'reserved');
});

test('iletişim bilgisi yalnızca kabul edilen takasın iki tarafına açılır', () => {
  const { svc } = fresh();
  assert.equal(svc.getListing('u4', 'l3').myOffer.contact, undefined);
  svc.declineOffer('u3', 'o2');
  svc.acceptOffer('u3', 'o1');
  assert.ok(svc.getListing('u4', 'l3').myOffer.contact.email, 'kabul edilen tarafta iletişim yok');
  assert.ok(svc.getListing('u3', 'l3').offers.find((o) => o.id === 'o1').contact.email);
  assert.equal(svc.getListing('u8', 'l3').myOffer.contact, undefined, 'reddedilen kişiye e-posta açıldı');
  assert.equal(svc.getListing('u2', 'l3').myOffer, null);
  assert.ok(!JSON.stringify(svc.getListing(null, 'l3')).includes('@'), 'ziyaretçiye e-posta açıldı');
});

test('teklif veren takası iptal edince ilan yeniden açılır, bekletilen teklifler geri döner', () => {
  const { svc, data } = fresh();
  svc.acceptOffer('u3', 'o1');
  assert.throws(() => svc.cancelSwap('u2', 'o1'), { status: 403 });
  svc.cancelSwap('u4', 'o1');
  assert.equal(offer(data, 'o1').status, 'cancelled');
  assert.equal(offer(data, 'o1').closedBy, 'offerer');
  assert.equal(offer(data, 'o2').status, 'pending');
  assert.equal(data.listings.find((l) => l.id === 'l3').status, 'open');
  assert.equal(svc.getListing('u4', 'l3').offerBlock, null, 'kendi iptal eden yeniden teklif verebilmeli');
  assert.equal(svc.getListing('u4', 'l3').myOffer.contact, undefined, 'iptalden sonra iletişim açık kaldı');
  assert.ok(svc.getListing('u3', 'l3').offers.find((o) => o.id === 'o2').canAccept);
  assert.equal(svc.getListing('u4', 'l3').offers, undefined, 'teklif veren, sahibin teklif listesini görmemeli');
});

test('ilan sahibi takası iptal ederse karşı taraf aynı ilana yeniden teklif veremez', () => {
  const { svc } = fresh();
  svc.makeOffer('u2', 'l1', 'Organik kimya kitabımı verebilirim.');
  const o = svc.getListing('u4', 'l1').offers.find((x) => x.from.name.startsWith('Elif'));
  svc.acceptOffer('u4', o.id);
  svc.cancelSwap('u4', o.id);
  assert.throws(() => svc.makeOffer('u2', 'l1', 'Bir kez daha deneyeyim.'), { status: 409 });
});

test('iki taraf onaylayınca takas tamamlanır; tek onay yetmez, tamamlanan takas iptal edilemez', () => {
  const { svc, data } = fresh();
  svc.acceptOffer('u3', 'o1');
  const before4 = pointsOf(data, 'u4'), before3 = pointsOf(data, 'u3');
  svc.confirmSwap('u4', 'o1');
  svc.confirmSwap('u4', 'o1');
  assert.equal(offer(data, 'o1').status, 'accepted', 'aynı kişinin iki onayı takası tamamladı');
  const r = svc.confirmSwap('u3', 'o1');
  assert.equal(r.offer.status, 'done');
  assert.equal(r.award.points, 10);
  assert.equal(pointsOf(data, 'u4'), before4 + 10);
  assert.equal(pointsOf(data, 'u3'), before3 + 10);
  assert.equal(offer(data, 'o2').status, 'closed');
  assert.ok(!svc.listListings(null).some((l) => l.id === 'l3'), 'tamamlanan ilan panoda kaldı');
  assert.throws(() => svc.cancelSwap('u3', 'o1'), { status: 409 });
  assert.throws(() => svc.removeListing('u3', 'l3'), { status: 409 });
});

test('ilan sahibi ilanı kaldırabilir; açık teklifler kapanır ve ilan artık açılmaz', () => {
  const { svc, data } = fresh();
  svc.acceptOffer('u3', 'o1');
  assert.throws(() => svc.removeListing('u4', 'l3'), { status: 403 });
  svc.removeListing('u3', 'l3');
  assert.equal(offer(data, 'o1').status, 'closed');
  assert.equal(offer(data, 'o2').status, 'closed');
  assert.throws(() => svc.getListing('u4', 'l3'), { status: 404 });
  assert.throws(() => svc.confirmSwap('u4', 'o1'), { status: 409 });
  assert.throws(() => svc.cancelSwap('u4', 'o1'), { status: 409 });
  assert.ok(!svc.listListings(null).some((l) => l.id === 'l3'));
});

test('aynı anda en fazla 3 etkin ilan; ayrılmış ilanlar da sayılır', () => {
  const { svc } = fresh();
  // u3'ün l3 ilanı zaten var; iki tane daha açınca sınır dolar
  const mk = (t) => svc.createListing('u3', { title: t, category: 'Kitap', condition: 'İyi', wants: 'Her şeye açığım' });
  mk('Mikroekonomi kitabı');
  mk('İstatistik kitabı');
  svc.acceptOffer('u3', 'o1'); // l3 ayrıldı ama hâlâ etkin
  assert.throws(() => mk('Dördüncü ilan'), { status: 409 });
});

test('arayüzün gösterdiği izinler sunucunun kararıyla aynı', () => {
  const { svc } = fresh();
  const owner = svc.getListing('u3', 'l3');
  const o1 = owner.offers.find((o) => o.id === 'o1');
  assert.ok(o1.canAccept && o1.canDecline && !o1.canWithdraw && !o1.canCancel);
  assert.ok(owner.canRemove);
  const mine = svc.getListing('u4', 'l3').myOffer;
  assert.ok(mine.canWithdraw && !mine.canAccept && !mine.canDecline);
  svc.acceptOffer('u3', 'o1');
  const after = svc.getListing('u4', 'l3').myOffer;
  assert.ok(after.canCancel && after.canConfirm && !after.canWithdraw);
  const setAside = svc.getListing('u8', 'l3').myOffer;
  assert.equal(setAside.status, 'set_aside');
  assert.ok(setAside.canWithdraw);
});
