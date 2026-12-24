import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from './helpers.js';

const soru = { type: 'soru', title: 'Türev sorusu hakkında', course: 'Matematik', body: 'Zincir kuralında takıldım.' };

test('gönderiyi yalnızca yazarı ve yalnızca açıkken düzenler', () => {
  const { svc } = fresh();
  const p = svc.createPost('u1', soru);
  assert.equal(p.canEdit, true);
  assert.equal(svc.getPost('u2', p.id).canEdit, false);
  assert.throws(() => svc.updatePost('u2', p.id, { ...soru, title: 'Başkasının başlığı' }), { status: 403 });
  const e = svc.updatePost('u1', p.id, { ...soru, title: 'Zincir kuralı sorusu' });
  assert.equal(e.title, 'Zincir kuralı sorusu');
  assert.ok(e.editedAt);
  assert.throws(() => svc.updatePost('u1', p.id, { ...soru, title: 'kısa' }), { status: 400 });
  svc.resolve('u1', p.id, null);
  assert.throws(() => svc.updatePost('u1', p.id, soru), { status: 409 });
});

test('açık gönderi silinir; çözülmüş talep silinemez', () => {
  const { svc } = fresh();
  const p = svc.createPost('u1', soru);
  assert.throws(() => svc.deletePost('u2', p.id), { status: 403 });
  svc.deletePost('u1', p.id);
  assert.throws(() => svc.getPost(null, p.id), { status: 404 });
  assert.ok(!svc.listPosts(null).some((x) => x.id === p.id));
  const q = svc.createPost('u1', { ...soru, title: 'İkinci türev sorusu' });
  const r = svc.respond('u2', q.id, 'Dış fonksiyonun türevini al.').responses[0];
  svc.resolve('u1', q.id, r.id);
  assert.throws(() => svc.deletePost('u1', q.id), { status: 409 });
});

test('yanıtı yazarı siler; seçilmiş yanıt silinemez', () => {
  const { svc } = fresh();
  const p = svc.createPost('u1', soru);
  const a = svc.respond('u2', p.id, 'Birinci cevabım burada.').responses[0];
  const b = svc.respond('u4', p.id, 'İkinci cevap burada.').responses[1];
  assert.equal(a.canDelete, true);
  assert.throws(() => svc.deleteResponse('u1', a.id), { status: 403 });
  const after = svc.deleteResponse('u2', a.id);
  assert.equal(after.responses.length, 1);
  svc.resolve('u1', p.id, b.id);
  assert.throws(() => svc.deleteResponse('u4', b.id), { status: 409 });
});

test('ilan açıkken düzenlenir, bekleyen teklif sahiplerine bildirilir; ayrılmış ilan düzenlenemez', () => {
  const { svc, data } = fresh();
  const l = data.listings.find((x) => x.id === 'l3');
  const body = { title: 'Masa lambası (LED)', category: l.category, condition: l.condition, wants: l.wants, desc: l.desc };
  assert.throws(() => svc.updateListing('u2', 'l3', body), { status: 403 });
  const v = svc.updateListing('u3', 'l3', body);
  assert.equal(v.title, 'Masa lambası (LED)');
  assert.ok(v.editedAt);
  assert.match(svc.notifications('u4').items[0].text, /güncellendi/);
  svc.acceptOffer('u3', 'o1');
  assert.equal(svc.getListing('u3', 'l3').canEdit, false);
  assert.throws(() => svc.updateListing('u3', 'l3', { ...body, wants: 'Para' }), { status: 409 });
});
