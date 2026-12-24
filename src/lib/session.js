import { api } from './api.js';

/*
 * Oturum durumu. Arayüz, kullanıcının neye erişebildiğini kendisi hesaplamaz;
 * /api/access yanıtını gösterir. Sunucu her işlemde kuralları yeniden uygular.
 */
const listeners = new Set();
export const session = {
  me: null,
  access: {},
  rules: null,
  ready: false,
};

export function onSession(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => listeners.forEach((fn) => fn(session));

/*
 * Çevrimdışı önbellek (service worker) oturumla kişiselleşmiş yanıtlar tutabilir. Hesap değişince
 * (giriş, çıkış, başka bir hesapla açılış) silinir; paylaşılan cihazda önceki kişinin verisi görünmesin.
 */
function clearApiCache() {
  navigator.serviceWorker?.controller?.postMessage('clear-api');
}
function rememberUser() {
  const id = session.me?.id || '';
  try {
    if (localStorage.getItem('avlu-son-hesap') !== id) { clearApiCache(); localStorage.setItem('avlu-son-hesap', id); }
  } catch { clearApiCache(); }
}

export async function loadSession() {
  const [rules, access] = await Promise.all([api.get('/api/rules'), api.get('/api/access')]);
  session.rules = rules;
  session.access = access;
  session.me = (await api.get('/api/session')).me;
  session.ready = true;
  rememberUser();
  emit();
}

/** Puan veya yetki değişebilecek her işlemden sonra çağrılır. */
export async function refreshSession() {
  const [access, me] = await Promise.all([
    api.get('/api/access'),
    api.get('/api/session'),
  ]);
  session.access = access;
  session.me = me.me;
  rememberUser(); // ör. hesap silindiyse
  emit();
}

export async function loginDemo(userId) {
  session.me = await api.post('/api/auth/demo', { userId });
  session.access = await api.get('/api/access');
  rememberUser();
  emit();
}

/** E-posta ve şifreyle giriş ya da kayıt (kind: 'login' | 'register'). */
export async function loginWith(kind, body) {
  session.me = await api.post(`/api/auth/${kind}`, body);
  session.access = await api.get('/api/access');
  rememberUser();
  emit();
}

export async function logout() {
  await api.post('/api/auth/logout');
  session.me = null;
  rememberUser();
  session.access = await api.get('/api/access');
  emit();
}

export const can = (feature) => !!session.access[feature]?.ok;
