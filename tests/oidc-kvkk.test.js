import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { createOidc, OidcError } from '../server/oidc.js';
import { fresh } from './helpers.js';

const ISS = 'https://kimlik.okul.test';
const CFG = { issuer: ISS, clientId: 'avlu', clientSecret: 's3cret', redirectUri: 'https://avlu.okul.test/api/auth/oidc/callback', label: 'Okul hesabınla gir', studentClaim: 'groups', studentValue: 'ogrenci', numberClaim: 'preferred_username', deptClaim: 'department', yearClaim: 'sinif' };

/** Sahte kimlik sağlayıcı: keşif belgesi, JWKS ve PKCE denetleyen belirteç uç noktası. */
function fakeIdp({ claims = {}, key: signKey, kid = 'k1' } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' };
  const codes = new Map(); // code -> { challenge, nonce }
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = (payload, k = signKey || privateKey) => {
    const head = b64({ alg: 'RS256', kid, typ: 'JWT' });
    const body = b64(payload);
    return `${head}.${body}.${sign('sha256', Buffer.from(`${head}.${body}`), k).toString('base64url')}`;
  };
  const idp = {
    privateKey,
    authorize(url, extra = {}) { // kullanıcının sağlayıcıda giriş yaptığını taklit eder
      const q = new URL(url).searchParams;
      const code = `kod-${codes.size + 1}`;
      codes.set(code, { challenge: q.get('code_challenge'), nonce: q.get('nonce'), ...extra });
      return { code, state: q.get('state') };
    },
    async fetch(url, init = {}) {
      const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
      if (url === `${ISS}/.well-known/openid-configuration`) return json(200, { issuer: ISS, authorization_endpoint: `${ISS}/auth`, token_endpoint: `${ISS}/token`, jwks_uri: `${ISS}/jwks` });
      if (url === `${ISS}/jwks`) return json(200, { keys: [jwk] });
      if (url === `${ISS}/token`) {
        const f = new URLSearchParams(init.body);
        const c = codes.get(f.get('code'));
        if (!c || f.get('client_secret') !== 's3cret') return json(400, { error: 'invalid_grant' });
        if (createHash('sha256').update(f.get('code_verifier')).digest('base64url') !== c.challenge) return json(400, { error: 'invalid_grant' });
        codes.delete(f.get('code'));
        const now = Math.floor(Date.now() / 1000);
        return json(200, { id_token: jwt({ iss: ISS, aud: 'avlu', sub: 'abc-123', iat: now, exp: now + 300, nonce: c.nonce,
          given_name: 'Ayla', family_name: 'Tekin', email: 'ayla@ogr.okul.test', preferred_username: '2025999@ogr.okul.test', groups: ['ogrenci'], department: 'Fizik', sinif: '3. Sınıf', ...claims, ...(c.claims || {}) }) });
      }
      return json(404, {});
    },
  };
  return idp;
}

async function login(idp, extra) {
  const o = createOidc(CFG, { fetch: idp.fetch });
  const { url, state } = await o.start();
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, `${ISS}/auth`);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  const back = idp.authorize(url, extra);
  return { o, back, state };
}

test('OIDC: kod, PKCE ve imzalı id_token ile giriş; yalnızca gereken alanlar', async () => {
  const idp = fakeIdp();
  const { o, back, state } = await login(idp);
  const p = await o.callback(back, state);
  assert.deepEqual(p, { subject: `${ISS}|abc-123`, firstName: 'Ayla', lastName: 'Tekin', email: 'ayla@ogr.okul.test', studentNo: '2025999', dept: 'Fizik', year: 3, student: true });
  // state tek kullanımlık: aynı dönüş ikinci kez kabul edilmez
  await assert.rejects(o.callback(back, state), OidcError);
});

test('OIDC: çerezdeki state eşleşmezse giriş reddedilir (giriş sahteciliği)', async () => {
  const { o, back } = await login(fakeIdp());
  await assert.rejects(o.callback(back, 'baska-state'), /doğrulanamadı/);
  await assert.rejects(o.callback(back, null), /doğrulanamadı/);
});

test('OIDC: başka anahtarla imzalanmış, başka uygulamaya verilmiş ya da süresi geçmiş belirteç reddedilir', async () => {
  const attacker = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  let r = await login(fakeIdp({ key: attacker }));
  await assert.rejects(r.o.callback(r.back, r.state), /imza/);
  r = await login(fakeIdp({ claims: { aud: 'baska-uygulama' } }));
  await assert.rejects(r.o.callback(r.back, r.state), /bu uygulama için/);
  r = await login(fakeIdp({ claims: { exp: 1000 } }));
  await assert.rejects(r.o.callback(r.back, r.state), /süresi dolmuş/);
  r = await login(fakeIdp({ claims: { iss: 'https://sahte.test' } }));
  await assert.rejects(r.o.callback(r.back, r.state), /başka bir sağlayıcı/);
});

test('OIDC: belirteç başka bir girişin nonce değerini taşıyorsa reddedilir', async () => {
  const { o, back, state } = await login(fakeIdp(), { nonce: 'eski-nonce' });
  await assert.rejects(o.callback(back, state), /nonce/);
});

test('OIDC: sağlayıcı öğrenci demiyorsa hesap doğrulanmamış olur; kullanıcı iptal ederse anlaşılır hata', async () => {
  const idp = fakeIdp({ claims: { groups: ['personel'] } });
  const { o, back, state } = await login(idp);
  assert.equal((await o.callback(back, state)).student, false);
  await assert.rejects(o.callback({ error: 'access_denied', state }, state), /iptal/);
});

test('ilk girişte hesap oluşur, sonraki girişte aynı hesap bulunur; öğrenci değilse kilitli özellikler açılmaz', () => {
  const { svc, data } = fresh();
  const p = { subject: `${ISS}|abc-123`, firstName: 'Ayla', lastName: 'Tekin', email: 'ayla@ogr.okul.test', studentNo: '2025999', dept: 'Fizik', student: true };
  const id = svc.userFromIdentity(p);
  assert.equal(svc.userFromIdentity({ ...p, firstName: 'Ayla Nur' }), id);
  assert.equal(data.users.filter((u) => u.oidcSubject === p.subject).length, 1);
  const me = svc.me(id);
  assert.equal(me.firstName, 'Ayla Nur');
  assert.equal(me.verified, true);
  assert.equal(me.dept, 'Fizik');
  const other = svc.userFromIdentity({ ...p, subject: `${ISS}|xyz`, studentNo: null, lastName: '', student: false });
  assert.equal(svc.me(other).verified, false);
  assert.equal(svc.access(other)['swap.offer'].checks.find((c) => c.key === 'verified').met, false);
});

test('veri dışa aktarma: kişinin kendi verisi, başkalarının kimliği yok', () => {
  const { svc } = fresh();
  const d = svc.exportData('u3');
  assert.equal(d.profile.id, 'u3');
  assert.ok(d.listings.some((l) => l.id === 'l3'));
  assert.ok(d.ledger.length > 0);
  assert.ok(d.ledger.every((e) => !('pairWith' in e)));
  assert.throws(() => svc.exportData(null), { status: 401 });
});

test('hesap silme: onay ister, demo hesap silinmez; açık ilan ve teklifler kapanır, içerik "Silinmiş hesap" olur', () => {
  const { svc, data } = fresh();
  assert.throws(() => svc.deleteAccount('u3', { confirm: 'SİL' }), { status: 403 }); // demo
  const id = svc.userFromIdentity({ subject: `${ISS}|abc`, firstName: 'Ayla', lastName: 'Tekin', email: 'a@x.test', studentNo: '1', student: true });
  data.ledger.push({ id: 'g1', userId: id, rule: 'task', ref: 'x', points: 200, at: Date.now() }); // ilan açabilsin
  data.users.find((u) => u.id === id).createdAt -= 30 * 86400000;
  const l = svc.createListing(id, { title: 'Hesap makinesi', category: 'Elektronik', condition: 'İyi', wants: 'Kitap', desc: '' });
  svc.makeOffer('u2', l.id, 'Kitabımla takas edelim mi?');
  const p = svc.createPost(id, { type: 'soru', title: 'İntegral sorusu var', course: 'Matematik', body: 'Kısmi integralde takıldım.' });
  svc.acceptOffer('u3', 'o2'); // başka bir takas, etkilenmemeli
  assert.throws(() => svc.deleteAccount(id, {}), { status: 400 });
  svc.deleteAccount(id, { confirm: 'SİL' });
  assert.equal(data.users.some((u) => u.id === id), false);
  assert.equal(data.ledger.some((e) => e.userId === id), false);
  assert.equal(data.listings.find((x) => x.id === l.id).status, 'removed');
  assert.match(svc.notifications('u2').items[0].text, /hesabını sildi/);
  assert.equal(svc.getPost(null, p.id).author.name, 'Silinmiş hesap');
  assert.throws(() => svc.me(id), { status: 401 });
  assert.equal(svc.getListing('u3', 'l3').status, 'reserved');
});

test('bölüm ve sınıf okuldan: her girişte güncellenir, profilde değiştirilemez; okuldan gelmeyen alan serbest', () => {
  const { svc } = fresh();
  const p = { subject: `${ISS}|ece`, firstName: 'Ece', lastName: 'Kurt', email: 'ece@ogr.okul.test', studentNo: '2024777', dept: 'Makine Mühendisliği', year: 2, student: true };
  const id = svc.userFromIdentity(p);
  let me = svc.me(id);
  assert.deepEqual([me.dept, me.year, me.deptFromSchool, me.yearFromSchool], ['Makine Mühendisliği', 2, true, true]);
  // Yatay geçiş ve sınıf atlama: sonraki girişte okuldaki değer yazılır.
  svc.userFromIdentity({ ...p, dept: 'Bilgisayar Programcılığı', year: 0 });
  me = svc.me(id);
  assert.deepEqual([me.dept, me.year], ['Bilgisayar Programcılığı', 0]);
  assert.throws(() => svc.updateProfile(id, { dept: 'Fizik' }), { status: 400 });
  assert.throws(() => svc.updateProfile(id, { year: 3 }), { status: 400 });
  svc.updateProfile(id, { dept: 'Bilgisayar Programcılığı', interests: ['Robotik'] }); // aynı değer sorun değil
  // Okul sınıfı göndermediyse son bilinen değer kalır.
  svc.userFromIdentity({ ...p, dept: 'Bilgisayar Programcılığı', year: null });
  assert.equal(svc.me(id).year, 0);
  // Demo hesap (okuldan bilgi yok): bölüm ve sınıf profilden değişir.
  svc.updateProfile('u1', { dept: 'İç Mimarlık', year: 2 });
  assert.deepEqual([svc.me('u1').dept, svc.me('u1').year], ['İç Mimarlık', 2]);
  assert.throws(() => svc.updateProfile('u1', { year: 9 }), { status: 400 });
});

test('okulun sınıf alanı farklı yazımlarla anlaşılır', async () => {
  const { parseYear } = await import('../shared/sinif.js');
  assert.equal(parseYear(3), 3);
  assert.equal(parseYear('3'), 3);
  assert.equal(parseYear('3. Sınıf'), 3);
  assert.equal(parseYear('2. yıl'), 2);
  assert.equal(parseYear('Hazırlık'), 0);
  assert.equal(parseYear('HAZIRLIK SINIFI'), 0);
  assert.equal(parseYear('Yüksek Lisans'), 7);
  assert.equal(parseYear(['4']), 4);
  assert.equal(parseYear('Öğrenci'), null);
  assert.equal(parseYear(12), null);
  assert.equal(parseYear(null), null);
});
