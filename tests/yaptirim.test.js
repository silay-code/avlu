import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from './helpers.js';

const DAY = 86400000;
// Örnek veri: "Ödev ve proje yaptırılır" (l9) ilanı Can'ın (u5), şikâyetli.

test('uyarı: içerik üzerinden verilir, sahibine bildirilir, kartında görünür', () => {
  const { svc } = fresh();
  assert.throws(() => svc.sanction('u2', { targetType: 'listing', targetId: 'l9', kind: 'warning', reason: 'Ücretli hizmet' }), { status: 403 });
  svc.sanction('u3', { targetType: 'listing', targetId: 'l9', kind: 'warning', reason: 'Takasta ücretli hizmet yasak.' });
  const me = svc.me('u5');
  assert.equal(me.sanctions[0].kind, 'warning');
  assert.equal(me.sanctions[0].canAppeal, true);
  assert.equal(me.suspendedUntil, null);
  assert.match(svc.notifications('u5').items[0].text, /Moderatör uyarısı/);
  assert.equal(svc.modQueue('u3').queue.find((q) => q.targetId === 'l9').owner.priorSanctions, 1);
});

test('askı: süre boyunca yeni içerik açılamaz, süren takas ve kendi verisi yönetilebilir; süre bitince açılır', () => {
  const { svc, advance } = fresh();
  assert.throws(() => svc.sanction('u3', { targetType: 'listing', targetId: 'l9', kind: 'suspension', reason: 'Tekrarlayan ihlal', days: 2 }), { status: 400 });
  const r = svc.sanction('u3', { targetType: 'listing', targetId: 'l9', kind: 'suspension', reason: 'Tekrarlayan ihlal', days: 3 });
  assert.ok(r.until);
  assert.throws(() => svc.createPost('u5', { type: 'soru', title: 'Bir sorum var arkadaşlar', course: 'Fizik', body: 'Ayrıntılar burada yazıyor.' }), (e) => e.status === 403 && e.extra.why.includes('askıda'));
  assert.equal(svc.access('u5')['help.post'].suspended, true);
  assert.equal(svc.access('u5')['events.view'].ok, true); // herkese açık olanlar açık
  assert.ok(svc.exportData('u5'));
  advance(3 * DAY + 1000);
  assert.ok(svc.createPost('u5', { type: 'soru', title: 'Bir sorum var arkadaşlar', course: 'Fizik', body: 'Ayrıntılar burada yazıyor.' }));
});

test('moderatöre ve kendine yaptırım uygulanamaz', () => {
  const { svc } = fresh();
  const p = svc.createPost('u3', { type: 'soru', title: 'Moderatörün sorusu burada', course: 'Fizik', body: 'Ayrıntılar burada yazıyor.' });
  assert.throws(() => svc.sanction('u3', { targetType: 'post', targetId: p.id, kind: 'warning', reason: 'Deneme amaçlı' }), { status: 403 });
});

test('itiraz: bir kez, 14 gün içinde; kararı veren moderatör bakamaz, başkası kabul edince askı kalkar', () => {
  const { svc, data, advance } = fresh();
  svc.sanction('u3', { targetType: 'listing', targetId: 'l9', kind: 'suspension', reason: 'Tekrarlayan ihlal', days: 7 });
  const id = svc.me('u5').sanctions[0].id;
  assert.throws(() => svc.appealSanction('u5', id, { text: 'kısa' }), { status: 400 });
  svc.appealSanction('u5', id, { text: 'İlanı yanlışlıkla açtım, kaldırdım bile.' });
  assert.throws(() => svc.appealSanction('u5', id, { text: 'Bir kez daha itiraz ediyorum.' }), { status: 409 });
  assert.equal(svc.modQueue('u3').appeals[0].mine, true);
  assert.throws(() => svc.decideAppeal('u3', id, { action: 'accept' }), { status: 403 });
  data.users.find((u) => u.id === 'u7').roles = ['moderator'];
  assert.throws(() => svc.decideAppeal('u7', id, { action: 'reject' }), { status: 400 }); // gerekçe gerekir
  svc.decideAppeal('u7', id, { action: 'accept' });
  assert.equal(svc.me('u5').suspendedUntil, null);
  assert.equal(svc.access('u5')['help.post'].ok, true);
  assert.match(svc.notifications('u5').items[0].text, /kabul edildi/);
  // süre geçince itiraz edilemez
  svc.sanction('u3', { targetType: 'listing', targetId: 'l9', kind: 'warning', reason: 'İkinci uyarı burada' });
  const w = svc.me('u5').sanctions[0].id;
  advance(15 * DAY);
  assert.throws(() => svc.appealSanction('u5', w, { text: 'Geç kalmış bir itiraz metni.' }), { status: 409 });
});
