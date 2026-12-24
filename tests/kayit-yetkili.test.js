import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../server/core/memory-store.js';
import { seed } from '../server/seed.js';
import { createService } from '../server/core/service.js';
import { passwords } from '../server/passwords.js';
import { sha256 } from './helpers.js';

function fresh(opts = {}) {
  const t = Date.now();
  const store = new MemoryStore(() => seed(t, sha256));
  const svc = createService(store, { sha256, passwords, now: () => t, selfRegister: true, ...opts });
  return { svc, data: store.data };
}
const form = (o = {}) => ({
  firstName: 'Ali', lastName: 'Vural', email: 'ali.vural@ogrenci.ornek.edu.tr', studentNo: '2026777',
  dept: 'Fizik', year: 1, password: 'kampus2026', kvkk: true, ...o,
});
const ADMIN = 'u9';

test('kayıt: hesap açılır, şifre özet olarak saklanır, kimlik onaya kadar doğrulanmamıştır', () => {
  const { svc, data } = fresh();
  const id = svc.register(form());
  const u = data.users.find((x) => x.id === id);
  assert.equal(u.verified, false);
  assert.equal(u.approval, 'pending');
  assert.match(u.passwordHash, /^scrypt\$/);
  assert.ok(!JSON.stringify(u).includes('kampus2026'), 'şifrenin kendisi saklanmamalı');

  const me = svc.me(id);
  assert.equal(me.approval, 'pending');
  assert.equal(me.points, 0);
  assert.equal(me.level.name, 'Yeni gelen');
  // giriş isteyen özellikler açık, doğrulama isteyenler kilitli
  const acc = svc.access(id);
  assert.equal(acc['events.rsvp'].ok, true);
  assert.equal(acc['swap.offer'].ok, false);
  assert.ok(acc['swap.offer'].checks.some((c) => c.key === 'verified' && !c.met));
  svc.rsvp(id, 'e2');
  // dışa aktarılan veride şifre özeti yok
  assert.equal(svc.exportData(id).profile.passwordHash, undefined);
  // yetkiliye bildirim gitti
  assert.ok(data.notifications.some((n) => n.userId === ADMIN && n.text.includes('Ali V.')));
});

test('kayıt: okul e-postası, tekil e-posta ve numara, güçlü şifre ve onay kutusu zorunlu', () => {
  const { svc } = fresh({ emailDomains: ['ogrenci.ornek.edu.tr'] });
  assert.throws(() => svc.register(form({ email: 'ali@gmail.com' })), { status: 400, message: /okul e-postasıyla/ });
  assert.throws(() => svc.register(form({ email: 'ali@ornek.edu.tr' })), { status: 400 }, 'yalnızca ayarlı alan adı');
  assert.throws(() => svc.register(form({ password: 'kisa1' })), { status: 400 });
  assert.throws(() => svc.register(form({ password: 'sadeceharf' })), { status: 400 });
  assert.throws(() => svc.register(form({ password: 'x2026777x' })), { status: 400, message: /öğrenci numaranı/ });
  assert.throws(() => svc.register(form({ studentNo: '12ab5' })), { status: 400 });
  assert.throws(() => svc.register(form({ kvkk: false })), { status: 400 });
  svc.register(form({ email: 'ALI.Vural@Ogrenci.Ornek.edu.tr' }));
  assert.throws(() => svc.register(form({ studentNo: '2026778' })), { status: 409 }, 'aynı e-posta (büyük/küçük harf farkı önemsiz)');
  assert.throws(() => svc.register(form({ email: 'baska@ogrenci.ornek.edu.tr' })), { status: 409 }, 'aynı öğrenci numarası');
  assert.throws(() => svc.register(form({ email: 'x@ogrenci.ornek.edu.tr', studentNo: '2025001' })), { status: 409 }, 'demo öğrencinin numarası');
});

test('şifreyle giriş: doğru şifre, yanlış şifre, deneme sınırı', () => {
  const { svc } = fresh();
  const id = svc.register(form());
  assert.equal(svc.loginWithPassword({ email: ' Ali.Vural@ogrenci.ornek.edu.tr ', password: 'kampus2026' }), id);
  assert.throws(() => svc.loginWithPassword({ email: 'ali.vural@ogrenci.ornek.edu.tr', password: 'yanlis123' }), { status: 401 });
  assert.throws(() => svc.loginWithPassword({ email: 'yok@ogrenci.ornek.edu.tr', password: 'kampus2026' }), { status: 401, message: 'E-posta ya da şifre hatalı.' });
  // demo hesapların şifresi yok: şifreyle girilemez
  assert.throws(() => svc.loginWithPassword({ email: '2025001@ogrenci.ornek.edu.tr', password: 'herhangi1' }), { status: 401 });
  for (let i = 0; i < 8; i++) { try { svc.loginWithPassword({ email: 'ali.vural@ogrenci.ornek.edu.tr', password: 'yanlis123' }); } catch { /* sayılır */ } }
  assert.throws(() => svc.loginWithPassword({ email: 'ali.vural@ogrenci.ornek.edu.tr', password: 'kampus2026' }), { status: 429 });
});

test('yetkili onaylar: kimlik doğrulanır, öğrenciye bildirim gider', () => {
  const { svc, data } = fresh();
  const id = svc.register(form());
  const view = svc.adminOverview(ADMIN);
  assert.ok(view.pending.some((u) => u.id === id && u.email === 'ali.vural@ogrenci.ornek.edu.tr'));
  assert.ok(view.pending.some((u) => u.id === 'u10'), 'örnek veride bekleyen kayıt var');
  assert.ok(view.users.every((u) => !('passwordHash' in u)));
  svc.adminDecide(ADMIN, id, { decision: 'approve' });
  assert.equal(svc.me(id).verified, true);
  assert.equal(svc.me(id).approval, 'approved');
  assert.ok(svc.access(id)['swap.offer'].checks.find((c) => c.key === 'verified').met);
  assert.ok(data.notifications.some((n) => n.userId === id && n.text.startsWith('Kaydın onaylandı')));
  assert.throws(() => svc.adminDecide(ADMIN, id, { decision: 'approve' }), { status: 409 });
});

test('yetkili reddeder: gerekçe zorunlu, oturumlar kapanır, giriş reddedilir ve gerekçe söylenir', () => {
  const { svc, data } = fresh();
  const id = svc.register(form());
  data.sessions.push({ tokenHash: 'x', userId: id, createdAt: 0, expiresAt: Date.now() + 1e9 });
  assert.throws(() => svc.adminDecide(ADMIN, id, { decision: 'reject' }), { status: 400 });
  svc.adminDecide(ADMIN, id, { decision: 'reject', note: 'Öğrenci numarası bulunamadı.' });
  assert.equal(data.sessions.filter((s) => s.userId === id).length, 0);
  assert.throws(() => svc.loginWithPassword({ email: 'ali.vural@ogrenci.ornek.edu.tr', password: 'kampus2026' }), { status: 403, message: /Öğrenci numarası bulunamadı/ });
});

test('yetkili olmayan yönetim işlemi yapamaz; yetkili kendine karar veremez, kendi yetkisini kaldıramaz', () => {
  const { svc } = fresh();
  for (const who of [null, 'u1', 'u3']) {
    assert.throws(() => svc.adminOverview(who), { status: who ? 403 : 401 });
    assert.throws(() => svc.adminDecide(who, 'u10', { decision: 'approve' }), { status: who ? 403 : 401 });
    assert.throws(() => svc.adminSetRoles(who, 'u1', { roles: ['moderator'] }), { status: who ? 403 : 401 });
  }
  assert.throws(() => svc.adminDecide(ADMIN, ADMIN, { decision: 'reject', note: 'kendimi reddediyorum' }), { status: 403 });
  assert.throws(() => svc.adminSetRoles(ADMIN, ADMIN, { roles: [] }), { status: 403 });
});

test('görev verme: moderatör, duyuru yayıncısı, kulüp görevlisi; onaysız hesaba görev verilmez', () => {
  const { svc, data } = fresh();
  assert.throws(() => svc.adminSetRoles(ADMIN, 'u10', { roles: ['moderator'] }), { status: 409 });
  assert.throws(() => svc.adminSetRoles(ADMIN, 'u4', { roles: ['duyuru_yayinci'] }), { status: 400 }, 'birim adı gerekli');
  assert.throws(() => svc.adminSetRoles(ADMIN, 'u4', { roles: ['admin'] }), { status: 400 });
  svc.adminSetRoles(ADMIN, 'u4', { roles: ['moderator', 'duyuru_yayinci'], publishesAs: 'Kütüphane', organizes: ['Satranç Kulübü'] });
  assert.equal(svc.access('u4')['mod.review'].ok, true);
  assert.equal(svc.me('u4').publishesAs, 'Kütüphane');
  assert.ok(svc.getEvent('u4', 'e4').canManage, 'Satranç Kulübü görevlisi turnuvanın yoklama kodunu görür');
  assert.ok(data.notifications.some((n) => n.userId === 'u4' && n.text.includes('Moderatör')));
  svc.adminSetRoles(ADMIN, 'u4', { roles: [], organizes: [] });
  assert.equal(svc.access('u4')['mod.review'].ok, false);
  assert.equal(data.users.find((u) => u.id === 'u4').publishesAs, undefined);
});

test('kendi kaydı varsayılan olarak kapalı: kayıt reddedilir, şifreyle giriş yalnızca şifreli hesap varsa sunulur', () => {
  const { svc } = fresh({ selfRegister: false });
  assert.deepEqual([svc.authOptions().register, svc.authOptions().login], [false, false], 'örnek veride şifreli hesap yok');
  assert.throws(() => svc.register(form()), (e) => e.status === 403);

  // Kayıt açıkken açılmış bir hesap, kayıt kapatıldıktan sonra da şifresiyle girebilir.
  const open = fresh();
  const id = open.svc.register(form());
  const closed = createService(new MemoryStore(() => open.data), { sha256, passwords });
  assert.deepEqual([closed.authOptions().register, closed.authOptions().login], [false, true]);
  assert.equal(closed.loginWithPassword({ email: form().email, password: form().password }), id);
});