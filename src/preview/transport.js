import { MemoryStore } from '../../server/core/memory-store.js';
import { createService } from '../../server/core/service.js';
import { match } from '../../server/core/routes.js';
import { ApiError } from '../../server/core/errors.js';
import { seed } from '../../server/seed.js';
import { sha256 } from '../../shared/sha256.js';
import { ApiErr } from '../lib/api.js';
import { staticSchool } from '../../server/core/school-static.js';
import pauSnapshot from '../../kampusler/denizli/pau-duyuru.json';

/*
 * SUNUCUSUZ ÖNİZLEME. Sunucunun rota tablosunu ve alan mantığını tarayıcıda çalıştırır.
 * Veriler bellekte tutulur ve sayfa yenilenince sıfırlanır. Burada uygulanan kurallar
 * güvenlik sağlamaz; gerçek kullanımda aynı kurallar Node sunucusunda uygulanır.
 */
export function createPreviewTransport() {
  const store = new MemoryStore(() => seed(Date.now(), sha256));
  // Önizlemede şifre yalnızca tuzlu SHA-256 ile tutulur; veriler zaten sayfa yenilenince silinir.
  const passwords = {
    hash: (pw) => { const salt = Math.random().toString(36).slice(2); return `onizleme$${salt}$${sha256(salt + pw)}`; },
    verify: (pw, stored) => { const [, salt, hash] = String(stored).split('$'); return sha256(salt + pw) === hash; },
  };
  // Okulun duyuruları: tarayıcı okulun sitesine istek atamaz; projeyle gelen anlık kopya gösterilir.
  const svc = createService(store, { sha256, passwords, school: staticSchool(pauSnapshot) });
  let actor = null;
  try { actor = sessionStorage.getItem('avlu-preview-user'); } catch {}

  const delay = () => new Promise((r) => setTimeout(r, 120 + Math.random() * 120));

  return async (method, fullPath, body) => {
    await delay();
    const url = new URL(fullPath, 'http://preview.local');
    const clone = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
    try {
      if (url.pathname === '/api/auth/providers') {
        const pw = svc.authOptions();
        return [...(pw.login ? [{ id: 'password', label: 'E-posta ve şifre', domains: pw.domains, register: pw.register }] : []), { id: 'demo', label: 'Demo öğrenci hesabı', accounts: store.data.users.filter((u) => u.demo).map((u) => ({ id: u.id, name: `${u.firstName} ${u.lastName}`, dept: u.dept, note: u.demoNote })) }];
      }
      if (url.pathname === '/api/auth/demo') {
        const u = store.data.users.find((x) => x.id === body?.userId && x.demo);
        if (!u) throw new ApiError(400, 'invalid', 'Hesap bulunamadı.');
        actor = u.id;
        try { sessionStorage.setItem('avlu-preview-user', actor); } catch {}
        return clone(svc.me(actor));
      }
      if (url.pathname === '/api/auth/register' || url.pathname === '/api/auth/login') {
        actor = url.pathname.endsWith('register') ? svc.register(clone(body)) : svc.loginWithPassword(clone(body));
        try { sessionStorage.setItem('avlu-preview-user', actor); } catch {}
        return clone(svc.me(actor));
      }
      if (url.pathname === '/api/auth/logout') {
        actor = null;
        try { sessionStorage.removeItem('avlu-preview-user'); } catch {}
        return { ok: true };
      }
      if (url.pathname === '/api/me/delete') {
        svc.deleteAccount(actor, body);
        actor = null;
        try { sessionStorage.removeItem('avlu-preview-user'); } catch {}
        return { ok: true };
      }
      const m = match(method, url.pathname);
      if (!m) throw new ApiError(404, 'not_found', 'Böyle bir uç nokta yok.');
      const out = await m.route.handler(svc, actor, { params: m.params, query: Object.fromEntries(url.searchParams), body: clone(body) || {} });
      return clone(out);
    } catch (e) {
      if (e instanceof ApiError) throw new ApiErr(e.status, { error: e.code, message: e.message, ...e.extra });
      console.error(e);
      throw new ApiErr(500, { error: 'server', message: 'Beklenmeyen bir hata oluştu.' });
    }
  };
}
