import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from './helpers.js';
import { routes } from '../server/core/routes.js';

const ADMIN = 'u9';

test('okul hesabıyla ilk giriş: öğrenci onay beklemeden doğrulanmış olur ve bilgileri okuldan gelir', () => {
  const { svc, data } = fresh();
  const n = data.notifications.length;
  const id = svc.userFromIdentity({ subject: 'https://giris.test|1', firstName: 'Ali', lastName: 'Vural', email: 'ali@ogr.okul.test', studentNo: '2026777', dept: 'Fizik', year: 1, student: true });
  const me = svc.me(id);
  assert.equal(me.verified, true);
  assert.equal(me.approval, undefined);
  assert.deepEqual([me.dept, me.year], ['Fizik', 1]);
  assert.ok(svc.access(id)['swap.offer'].checks.find((c) => c.key === 'verified').met);
  svc.rsvp(id, 'e2');
  assert.equal(data.notifications.length, n, 'yetkiliye onay bildirimi gitmez');
});

test('kayıt, şifreyle giriş ve kayıt onayı yoktur', () => {
  const { svc, data } = fresh();
  for (const k of ['register', 'loginWithPassword', 'adminDecide', 'authOptions']) assert.equal(svc[k], undefined);
  assert.ok(!routes.some((r) => /decision|register/.test(String(r.path ?? r.re ?? r.pattern ?? r[1]))));
  assert.ok(data.users.every((u) => u.verified && !('approval' in u)), 'örnek veride bekleyen hesap yok');
  assert.equal(svc.adminOverview(ADMIN).pending, undefined);
});

test('yetkili olmayan görev veremez; yetkili kendi yetkisini kaldıramaz', () => {
  const { svc } = fresh();
  for (const who of [null, 'u1', 'u3']) {
    assert.throws(() => svc.adminOverview(who), { status: who ? 403 : 401 });
    assert.throws(() => svc.adminSetRoles(who, 'u1', { roles: ['moderator'] }), { status: who ? 403 : 401 });
  }
  assert.throws(() => svc.adminSetRoles(ADMIN, ADMIN, { roles: [] }), { status: 403 });
});

test('görev verme: moderatör, duyuru yayıncısı, kulüp görevlisi', () => {
  const { svc, data } = fresh();
  assert.throws(() => svc.adminSetRoles(ADMIN, 'u4', { roles: ['duyuru_yayinci'] }), { status: 400 }, 'birim adı gerekli');
  assert.throws(() => svc.adminSetRoles(ADMIN, 'u4', { roles: ['admin'] }), { status: 400 });
  svc.adminSetRoles(ADMIN, 'u4', { roles: ['moderator', 'duyuru_yayinci'], publishesAs: 'Kütüphane', organizes: ['Satranç Kulübü'] });
  assert.equal(svc.access('u4')['mod.review'].ok, true);
  assert.equal(svc.me('u4').publishesAs, 'Kütüphane');
  assert.ok(svc.getEvent('u4', 'e4').canManage, 'Satranç Kulübü görevlisi turnuvanın yoklamasını alır');
  assert.ok(data.notifications.some((n) => n.userId === 'u4' && n.text.includes('Moderatör')));
  svc.adminSetRoles(ADMIN, 'u4', { roles: [], organizes: [] });
  assert.equal(svc.access('u4')['mod.review'].ok, false);
  assert.equal(data.users.find((u) => u.id === 'u4').publishesAs, undefined);
});
