/*
 * Avlu service worker: uygulamanın çevrimdışı da açılması için.
 *
 *  - Sayfa (gezinme istekleri): önce ağ; ağ yoksa son kaydedilen index.html. Uygulama kendisi yönlendirir.
 *  - /assets/*: içerik özetli adlar (değişmez), önce önbellek.
 *  - Herkese açık okuma uç noktaları (etkinlikler, duyurular, ilanlar, gönderiler, Civar haritası ve mekânlar):
 *    önce ağ, ağ yoksa son yanıt. Böylece metroda ya da zayıf bağlantıda son görülen hâli görünür.
 *    Bu yanıtlar oturumla kişiselleşebildiği için çıkışta ve girişte silinir (uygulama 'clear-api' mesajı gönderir).
 *  - Diğer API istekleri (oturum, bildirimler, yazma işlemleri, dosyalar) hiç önbelleğe alınmaz.
 *  - Harita karoları (OpenStreetMap) kullanım koşulları gereği önbelleğe alınmaz.
 */
const VERSION = 'avlu-v2';
const SHELL = `${VERSION}-shell`;
const API = `${VERSION}-api`;
// İlan ayrıntısı (/api/listings/:id) takasın taraflarına iletişim bilgisi içerebildiği için önbelleğe alınmaz.
// Açılış için gerekenler (kurallar, erişim, oturum, ana sayfa) da: çevrimdışı açılışta uygulama bunlarsız çizilemez.
const API_CACHEABLE = /^\/api\/(rules|access|session|pulse|events(\/[^/]+)?|announcements|listings|posts(\/[^/]+)?|civar\/(map|places|kampus|routes))$/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icons/avlu-192.png'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', (e) => {
  if (e.data === 'clear-api') e.waitUntil(caches.delete(API));
});

async function networkFirst(req, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(fallbackUrl || req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(fallbackUrl || req);
    if (hit) {
      // Uygulama, yanıtın ağdan değil önbellekten geldiğini bu başlıktan anlar.
      const headers = new Headers(hit.headers);
      headers.set('x-avlu-offline', '1');
      return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
    }
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // harita karoları, rota servisi: dokunulmaz
  if (req.mode === 'navigate') { e.respondWith(networkFirst(req, SHELL, '/')); return; }
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) { e.respondWith(cacheFirst(req)); return; }
  if (API_CACHEABLE.test(url.pathname)) e.respondWith(networkFirst(req, API));
});
