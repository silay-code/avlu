import { createHash, randomBytes, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { parseYear } from '../shared/sinif.js';

/*
 * Okul hesabıyla giriş: OpenID Connect (yetkilendirme kodu + PKCE).
 * Microsoft Entra ID, Google Workspace, Keycloak gibi OIDC sağlayıcılarıyla çalışır. Bağımlılık yok:
 * keşif belgesi, kod değişimi ve id_token imza doğrulaması (RS256/PS256/ES256, JWKS) node:crypto ile.
 *
 * Güvenlik:
 *  - state: istek sahteciliğini önler. Kısa ömürlü HttpOnly çerezdeki değerle eşleşmeli ve tek kullanımlık.
 *  - nonce: id_token'ın bu girişe ait olduğunu kanıtlar.
 *  - PKCE (S256): kod ele geçirilse de belirteçle değiştirilemez.
 *  - id_token: imza (sağlayıcının JWKS anahtarı), iss, aud, azp, exp, iat ve nonce denetlenir.
 *
 * Ayarlar (ortam değişkenleri, bkz. fromEnv):
 *   AVLU_OIDC_ISSUER         ör. https://login.microsoftonline.com/<kiracı>/v2.0
 *   AVLU_OIDC_CLIENT_ID, AVLU_OIDC_CLIENT_SECRET
 *   AVLU_OIDC_REDIRECT       varsayılan: <AVLU_ORIGIN>/api/auth/oidc/callback
 *   AVLU_OIDC_LABEL          giriş düğmesinin yazısı (varsayılan "Okul hesabınla gir")
 *   AVLU_OIDC_STUDENT_CLAIM  öğrenci olduğunu gösteren alan (ör. "groups" ya da "roles")
 *   AVLU_OIDC_STUDENT_VALUE  o alanda aranacak değer (ör. öğrenci grubunun kimliği); verilmezse alanın varlığı yeter
 *   AVLU_OIDC_NUMBER_CLAIM   öğrenci numarasının alanı (ör. "employeeId", "preferred_username")
 *   AVLU_OIDC_DEPT_CLAIM     bölüm alanı (ör. "department")
 *   AVLU_OIDC_YEAR_CLAIM     sınıf alanı (ör. "extension_sinif"; 3, "3. sınıf", "Hazırlık", "Yüksek lisans" anlaşılır)
 *   Bölüm ve sınıf her girişte okuldan güncellenir; okuldan geliyorsa öğrenci profilde değiştiremez.
 */
const STATE_TTL = 10 * 60000;
const CLOCK_SKEW = 120; // sn
const b64url = (buf) => Buffer.from(buf).toString('base64url');
const ALGS = {
  RS256: { hash: 'sha256' },
  RS384: { hash: 'sha384' },
  RS512: { hash: 'sha512' },
  PS256: { hash: 'sha256', pss: true },
  ES256: { hash: 'sha256', ec: true },
  ES384: { hash: 'sha384', ec: true },
};

export class OidcError extends Error {}

export function oidcFromEnv(env = process.env) {
  if (!env.AVLU_OIDC_ISSUER || !env.AVLU_OIDC_CLIENT_ID) return null;
  const origin = env.AVLU_ORIGIN || `http://localhost:${env.PORT || 8787}`;
  return {
    issuer: env.AVLU_OIDC_ISSUER.replace(/\/+$/, ''),
    clientId: env.AVLU_OIDC_CLIENT_ID,
    clientSecret: env.AVLU_OIDC_CLIENT_SECRET || null,
    redirectUri: env.AVLU_OIDC_REDIRECT || `${origin}/api/auth/oidc/callback`,
    label: env.AVLU_OIDC_LABEL || 'Okul hesabınla gir',
    studentClaim: env.AVLU_OIDC_STUDENT_CLAIM || null,
    studentValue: env.AVLU_OIDC_STUDENT_VALUE || null,
    numberClaim: env.AVLU_OIDC_NUMBER_CLAIM || null,
    deptClaim: env.AVLU_OIDC_DEPT_CLAIM || null,
    yearClaim: env.AVLU_OIDC_YEAR_CLAIM || null,
  };
}

export function createOidc(cfg, { fetch: fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const pending = new Map(); // state -> { nonce, verifier, until }
  let discovery = null, discoveredAt = 0;
  let jwks = null, jwksAt = 0;

  async function getJson(url, init) {
    let res;
    try { res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout?.(10000) }); }
    catch { throw new OidcError('Kimlik sağlayıcıya ulaşılamadı.'); }
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw new OidcError(`Kimlik sağlayıcı beklenmeyen yanıt verdi (${res.status}${body?.error ? `: ${body.error}` : ''}).`);
    return body;
  }

  async function discover() {
    if (discovery && now() - discoveredAt < 3600000) return discovery;
    const d = await getJson(`${cfg.issuer}/.well-known/openid-configuration`);
    if (d.issuer?.replace(/\/+$/, '') !== cfg.issuer) throw new OidcError('Kimlik sağlayıcının keşif belgesindeki issuer ayarla eşleşmiyor.');
    for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) if (!d[k]) throw new OidcError(`Keşif belgesinde ${k} yok.`);
    discovery = d; discoveredAt = now();
    return d;
  }

  async function keyFor(kid, force = false) {
    const d = await discover();
    if (!jwks || force || now() - jwksAt > 3600000) { jwks = (await getJson(d.jwks_uri)).keys || []; jwksAt = now(); }
    const k = jwks.find((x) => (kid ? x.kid === kid : true) && (!x.use || x.use === 'sig'));
    if (!k && !force) return keyFor(kid, true); // sağlayıcı anahtarı yenilemiş olabilir
    if (!k) throw new OidcError('id_token imza anahtarı bulunamadı.');
    return createPublicKey({ key: k, format: 'jwk' });
  }

  /** Giriş başlangıcı: sağlayıcının adresi ve çereze yazılacak state. */
  async function start() {
    const d = await discover();
    for (const [k, v] of pending) if (v.until < now()) pending.delete(k);
    const state = b64url(randomBytes(24)), nonce = b64url(randomBytes(24)), verifier = b64url(randomBytes(32));
    pending.set(state, { nonce, verifier, until: now() + STATE_TTL });
    const u = new URL(d.authorization_endpoint);
    u.search = new URLSearchParams({
      response_type: 'code', client_id: cfg.clientId, redirect_uri: cfg.redirectUri, scope: 'openid profile email',
      state, nonce, code_challenge: b64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
    }).toString();
    return { url: u.toString(), state };
  }

  async function verifyIdToken(token, nonce) {
    const parts = String(token).split('.');
    if (parts.length !== 3) throw new OidcError('id_token biçimi geçersiz.');
    let header, claims;
    try { header = JSON.parse(Buffer.from(parts[0], 'base64url')); claims = JSON.parse(Buffer.from(parts[1], 'base64url')); }
    catch { throw new OidcError('id_token okunamadı.'); }
    const alg = ALGS[header.alg];
    if (!alg) throw new OidcError(`Desteklenmeyen imza algoritması: ${header.alg}.`);
    const key = await keyFor(header.kid);
    const data = Buffer.from(`${parts[0]}.${parts[1]}`);
    const sig = Buffer.from(parts[2], 'base64url');
    const opts = alg.ec ? { key, dsaEncoding: 'ieee-p1363' } : alg.pss ? { key, padding: 6 /* RSA_PKCS1_PSS_PADDING */, saltLength: 32 } : key;
    if (!cryptoVerify(alg.hash, data, opts, sig)) throw new OidcError('id_token imzası doğrulanamadı.');
    const t = Math.floor(now() / 1000);
    if (String(claims.iss).replace(/\/+$/, '') !== cfg.issuer) throw new OidcError('id_token başka bir sağlayıcıdan.');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(cfg.clientId)) throw new OidcError('id_token bu uygulama için verilmemiş.');
    if (aud.length > 1 && claims.azp !== cfg.clientId) throw new OidcError('id_token yetkili tarafı (azp) geçersiz.');
    if (!(claims.exp > t - CLOCK_SKEW)) throw new OidcError('id_token süresi dolmuş.');
    if (claims.iat && claims.iat > t + CLOCK_SKEW) throw new OidcError('id_token gelecekte verilmiş görünüyor.');
    if (claims.nonce !== nonce) throw new OidcError('id_token bu girişe ait değil (nonce).');
    if (!claims.sub) throw new OidcError('id_token kullanıcı kimliği (sub) içermiyor.');
    return claims;
  }

  /** Dönüş: sağlayıcının yönlendirdiği adresteki kod ve state, çerezdeki state. Doğrulanmış kişi bilgisini döner. */
  async function callback({ code, state, error, error_description: desc }, cookieState) {
    if (error) throw new OidcError(desc || `Giriş iptal edildi (${error}).`);
    if (!state || !cookieState || state !== cookieState) throw new OidcError('Giriş isteği doğrulanamadı. Yeniden dene.');
    const p = pending.get(state);
    pending.delete(state); // tek kullanımlık
    if (!p || p.until < now()) throw new OidcError('Giriş isteğinin süresi doldu. Yeniden dene.');
    if (!code) throw new OidcError('Kimlik sağlayıcı kod göndermedi.');
    const d = await discover();
    const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri, client_id: cfg.clientId, code_verifier: p.verifier });
    if (cfg.clientSecret) form.set('client_secret', cfg.clientSecret);
    const tok = await getJson(d.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form.toString() });
    if (!tok.id_token) throw new OidcError('Kimlik sağlayıcı id_token göndermedi.');
    return person(await verifyIdToken(tok.id_token, p.nonce));
  }

  /** Belirteçteki alanlardan Avlu'nun ihtiyaç duyduğu en az bilgi (KVKK: yalnızca gereken alanlar). */
  function person(c) {
    const pick = (k) => (k && c[k] != null ? c[k] : null);
    const name = String(c.name || '').trim().split(/\s+/);
    const firstName = String(c.given_name || (name.length > 1 ? name.slice(0, -1).join(' ') : name[0]) || 'Öğrenci').slice(0, 40);
    const lastName = String(c.family_name || (name.length > 1 ? name[name.length - 1] : '') || '').slice(0, 40);
    let student = true;
    if (cfg.studentClaim) {
      const v = c[cfg.studentClaim];
      const vals = Array.isArray(v) ? v.map(String) : v == null ? [] : [String(v)];
      student = cfg.studentValue ? vals.includes(cfg.studentValue) : vals.length > 0;
    }
    const num = pick(cfg.numberClaim);
    const dept = pick(cfg.deptClaim);
    const year = parseYear(pick(cfg.yearClaim));
    return {
      subject: `${cfg.issuer}|${c.sub}`,
      firstName, lastName,
      email: typeof c.email === 'string' ? c.email.slice(0, 120) : null,
      studentNo: num != null ? String(num).replace(/@.*$/, '').slice(0, 30) : null,
      dept: typeof dept === 'string' && dept.trim() ? dept.trim().slice(0, 80) : null,
      year,
      student,
    };
  }

  return { start, callback, label: cfg.label, verifyIdToken, person };
}
