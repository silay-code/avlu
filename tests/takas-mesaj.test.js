import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from './helpers.js';

// Örnek veri: Mert'in (u3) masa lambasına (l3) Zeynep'in (u4) teklifi o1.
const accepted = () => {
  const ctx = fresh();
  ctx.svc.acceptOffer('u3', 'o1');
  return ctx;
};

test('mesajlaşma yalnızca kabul edilmiş takasta ve yalnızca iki tarafa açık', () => {
  const { svc } = fresh();
  assert.throws(() => svc.swapMessages('u3', 'o1'), { status: 409 }); // henüz kabul edilmedi
  svc.acceptOffer('u3', 'o1');
  assert.equal(svc.getListing('u3', 'l3').offers.find((o) => o.id === 'o1').canMessage, true);
  assert.throws(() => svc.swapMessages('u2', 'o1'), { status: 404 }); // üçüncü kişi
  assert.throws(() => svc.swapMessages(null, 'o1'), { status: 401 });
  const r = svc.postSwapMessage('u4', 'o1', 'Yarın 12.30 kütüphane girişinde olur mu?');
  assert.equal(r.messages.length, 1);
  assert.equal(r.messages[0].isMine, true);
  const seen = svc.swapMessages('u3', 'o1');
  assert.equal(seen.messages[0].isMine, false);
  assert.equal(seen.messages[0].author.name, 'Zeynep A.');
  assert.equal(svc.getListing('u3', 'l3').offers.find((o) => o.id === 'o1').messageCount, 1);
});

test('art arda mesajlar karşı tarafa tek okunmamış bildirim üretir', () => {
  const { svc } = accepted();
  const count = () => svc.notifications('u3').items.filter((n) => n.text.startsWith('Takas mesajı')).length;
  svc.postSwapMessage('u4', 'o1', 'Merhaba!');
  svc.postSwapMessage('u4', 'o1', 'Yarın uygun musun?');
  assert.equal(count(), 1);
  svc.markNotificationsRead('u3');
  svc.postSwapMessage('u4', 'o1', 'Bir de cuma olabilir.');
  assert.equal(count(), 2);
});

test('takas kapanınca konuşma salt okunur', () => {
  const { svc } = accepted();
  svc.postSwapMessage('u3', 'o1', 'Yarın görüşürüz.');
  svc.confirmSwap('u3', 'o1'); svc.confirmSwap('u4', 'o1');
  assert.equal(svc.swapMessages('u4', 'o1').open, false);
  assert.equal(svc.swapMessages('u4', 'o1').messages.length, 1);
  assert.throws(() => svc.postSwapMessage('u4', 'o1', 'Teşekkürler!'), { status: 409 });
});

test('boş ya da çok uzun mesaj reddedilir', () => {
  const { svc } = accepted();
  assert.throws(() => svc.postSwapMessage('u4', 'o1', '   '), { status: 400 });
  assert.throws(() => svc.postSwapMessage('u4', 'o1', 'x'.repeat(501)), { status: 400 });
});

test('mesajı yalnızca karşı taraf şikâyet edebilir; moderatör kaldırınca iz kalır', () => {
  const { svc, data } = accepted();
  const m = svc.postSwapMessage('u4', 'o1', 'Uygunsuz bir mesaj').messages[0];
  assert.throws(() => svc.createReport('u2', { targetType: 'swap_message', targetId: m.id, reason: 'saygisiz' }), { status: 404 });
  svc.createReport('u3', { targetType: 'swap_message', targetId: m.id, reason: 'saygisiz' });
  // Şikâyeti yapan moderatör kendi şikâyetine karar veremez; başka bir moderatör bakar.
  assert.throws(() => svc.modResolve('u3', 'swap_message', m.id, 'remove'), { status: 403 });
  data.users.find((u) => u.id === 'u7').roles = ['moderator'];
  svc.modResolve('u7', 'swap_message', m.id, 'remove');
  const after = svc.swapMessages('u3', 'o1').messages[0];
  assert.equal(after.removed, true);
  assert.equal(after.body, undefined);
});
