import { randomBytes, createHash } from 'node:crypto';

/*
 * Oturumlar: istemciye yalnızca rastgele bir belirteç verilir (HttpOnly çerez).
 * Sunucuda belirtecin kendisi değil SHA-256 özeti saklanır; veri sızsa bile oturum çalınamaz.
 *
 * Kimlik sağlayıcılar takılabilir. Prototipte yalnızca "demo" sağlayıcı var: örnek öğrenci hesaplarından
 * biriyle giriş yapar ve üretimde varsayılan olarak KAPALIDIR. Okulun gerçek kimlik sistemi (OIDC, SAML
 * ya da CAS) için entegrasyon adımları docs/MIMARI.md içinde.
 */

const COOKIE = 'avlu_sid';
const TTL = 7 * 86400000;
const hash = (t) => createHash('sha256').update(t).digest('hex');

export function createAuth(store, { secure, demoEnabled }) {
  const data = store.data;

  function createSession(userId) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    data.sessions = data.sessions.filter((s) => s.expiresAt > now);
    data.sessions.push({ tokenHash: hash(token), userId, createdAt: now, expiresAt: now + TTL });
    store.save();
    return token;
  }

  function cookieFor(token, maxAgeMs) {
    const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
    if (secure) parts.push('Secure');
    return parts.join('; ');
  }

  function readToken(req) {
    const raw = req.headers.cookie || '';
    for (const part of raw.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === COOKIE) return v.join('=');
    }
    return null;
  }

  /** İstekteki oturumdan kullanıcı kimliği; yoksa null. */
  function actorFrom(req) {
    const t = readToken(req);
    if (!t) return null;
    const s = data.sessions.find((x) => x.tokenHash === hash(t));
    if (!s || s.expiresAt < Date.now()) return null;
    return s.userId;
  }

  function logout(req) {
    const t = readToken(req);
    if (t) { data.sessions = data.sessions.filter((x) => x.tokenHash !== hash(t)); store.save(); }
    return cookieFor('', 0);
  }

  const providers = [];
  if (demoEnabled) {
    providers.push({
      id: 'demo',
      label: 'Demo öğrenci hesabı',
      accounts: () => data.users.filter((u) => u.demo).map((u) => ({ id: u.id, name: `${u.firstName} ${u.lastName}`, dept: u.dept, note: u.demoNote })),
      login: (body) => {
        const u = data.users.find((x) => x.id === body?.userId && x.demo);
        return u ? u.id : null;
      },
    });
  }

  return { createSession, cookieFor, actorFrom, logout, providers, TTL };
}
