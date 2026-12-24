import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';

/*
 * Şifreler: yalnızca scrypt özeti saklanır (tuzlu, yavaş; kaba kuvvetle denemeyi pahalı yapar).
 * Biçim: scrypt$N$r$p$tuz$özet (base64url). Parametreler kayıtta durduğu için ileride artırılabilir;
 * eski özetler yine doğrulanır.
 */
const N = 16384, R = 8, P = 1, KEYLEN = 64;

export const passwords = {
  hash(password) {
    const salt = randomBytes(16);
    const key = scryptSync(password, salt, KEYLEN, { N, r: R, p: P });
    return `scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`;
  },
  verify(password, stored) {
    const parts = typeof stored === 'string' ? stored.split('$') : [];
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, r, p, salt, hash] = parts;
    const expected = Buffer.from(hash, 'base64url');
    const key = scryptSync(password, Buffer.from(salt, 'base64url'), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
    return timingSafeEqual(key, expected);
  },
};
