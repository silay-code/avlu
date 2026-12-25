import { createServer } from 'node:http';
import { constants as osConstants } from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqliteStore } from './db/sqlite-store.js';
import { seed, SEED_VERSION } from './seed.js';
import { newSecret } from '../shared/checkin.js';
import { createService } from './core/service.js';
import { loadCivar } from './civar-config.js';
import { createPauDuyuru } from './providers/pau-duyuru.js';
import { createSehirEtkinlik } from './providers/sehir-etkinlik.js';
import { match } from './core/routes.js';
import { ApiError } from './core/errors.js';
import { createAuth } from './auth.js';
import { createOidc, oidcFromEnv, OidcError } from './oidc.js';
import { diskPhotos } from './photos.js';
import { PHOTO_MAX, PHOTO_MAX_BYTES, NOTE_FILES_MAX, PDF_MAX_BYTES } from '../shared/photo.js';

/*
 * Avlu API sunucusu. Bağımlılık yok: yalnızca Node 20+ standart modülleri.
 *
 * Bayraklar (Windows, macOS ve Linux'ta aynı çalışır):
 *   --prod                     -> dist/ klasörünü sunar, çerezler Secure olur, demo giriş kapanır
 *   --demo                     -> üretim modunda da demo girişini açar (yalnızca sunum için)
 *
 * Ortam değişkenleri (isteğe bağlı):
 *   PORT=8787
 *   NODE_ENV=production        -> --prod ile aynı
 *   AVLU_DEMO_LOGIN=1|0        -> demo girişini açar ya da kapatır
 *   AVLU_DB=./data/avlu.db     -> SQLite veritabanı dosyası (server/db/)
 *   AVLU_DATA=./data/avlu.json -> eski JSON veri dosyası: veritabanı boşsa veriler bir kez buradan aktarılır
 *   AVLU_ORIGIN=https://avlu.okul.edu.tr -> izin verilen kaynak (CSRF kontrolü)
 *   AVLU_OIDC_ISSUER, AVLU_OIDC_CLIENT_ID, AVLU_OIDC_CLIENT_SECRET... -> okul hesabıyla giriş (server/oidc.js)
 *   Civar (harita ve ulaşım): civar.config.json (npm run kampus -- denizli yazar) ya da AVLU_CAMPUS, AVLU_MAP_TILES,
 *   AVLU_MAP_ATTRIBUTION, AVLU_TRANSIT, AVLU_PLACES
 *   AVLU_OKUL_DUYURU=pau|kopya|kapali -> okulun sitesindeki duyurular: pau (varsayılan) saatte bir okur,
 *     kopya yalnızca projeyle gelen anlık kopyayı gösterir (ağa çıkmaz), kapali bölümü gizler
 *   AVLU_SEHIR_ETKINLIK=acik|kopya|kapali -> Denizli'deki konser ve sahne etkinlikleri: acik (varsayılan) 6 saatte bir okur
 *   AVLU_PROXY=1 -> sunucu bir ters vekilin (nginx vb.) arkasında: ağ adresi X-Forwarded-For'un son değerinden okunur
 *   AVLU_ORTAK_AG=10.0.0.0/8,193.140.1.5 -> kampüs Wi-Fi gibi ortak ağlar: "aynı ağdan çok yoklama" işareti konmaz
 *   (ayrıntılar server/civar-config.js ve docs/MIMARI.md)
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const prod = args.has('--prod') || process.env.NODE_ENV === 'production';
const demoEnabled = args.has('--demo') || (process.env.AVLU_DEMO_LOGIN ? process.env.AVLU_DEMO_LOGIN === '1' : !prod);
const PORT = Number(process.env.PORT || 8787);
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const dbFile = process.env.AVLU_DB || join(root, 'data', 'avlu.db');
const legacyJson = process.env.AVLU_DATA || join(root, 'data', 'avlu.json');

const store = new SqliteStore(dbFile, () => seed(Date.now(), sha256), { importJson: legacyJson });
if (store.importedFrom) console.log(`Veriler ${store.importedFrom} dosyasından veritabanına aktarıldı (dosya yedek olarak duruyor).`);
console.log(`Veritabanı: ${dbFile}`);
// Kapanırken bekleyen yazımı tamamla (Ctrl+C, --watch ile yeniden başlatma, servis durdurma).
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'].filter((x) => x in osConstants.signals)) {
  process.on(sig, () => { store.close(); process.exit(0); });
}
process.on('exit', () => store.close());

// Örnek verideki tarihler ilk çalıştırma anına göre hesaplanır. Demo verisi 4 saatten eskiyse
// etkinlikler geçmişte kalır ve yoklama kodları çalışmaz; bu yüzden demo modunda yeniden oluşturulur.
// Gerçek veride (demo hesap içermeyen) hiçbir şey değişmez.
const DEMO_TTL = 4 * 3600000; // yoklamalı örnek etkinlik 5 saat sürer; ondan kısa olmalı
const isDemoData = store.data.users?.some((u) => u.demo);
const staleDemo = Date.now() - (store.data.seededAt || 0) > DEMO_TTL;
const oldDemo = (store.data.seedVersion || 1) < SEED_VERSION;
if (demoEnabled && isDemoData && (staleDemo || oldDemo)) {
  store.replace(seed(Date.now(), sha256));
  console.log(oldDemo ? 'Demo verileri eski bir sürümdendi; yeniden oluşturuldu.' : 'Demo verileri eskimişti; tarihler bugüne göre yeniden oluşturuldu.');
}
// Eski veri dosyalarında yoklama anahtarı olmayan etkinliklere anahtar ekle; kod asla boş bir anahtardan üretilmesin.
let migrated = false;
for (const e of store.data.events || []) if (!e.checkinSecret) { e.checkinSecret = newSecret(); delete e.checkinHash; migrated = true; }
store.data.reports ||= [];
if (migrated) store.flush();

// Civar: gerçek kampüs ayarlıysa örnek (hayali) mekânlar ve onlara bağlı katkılar depodan çıkarılır;
// hayali kampüsün mekânları gerçek haritanın üstünde görünmesin.
const civar = loadCivar();
if (civar.config.dataKind !== 'sample') {
  let removed = 0;
  for (const k of ['places', 'placeSuggestions', 'placeTips', 'placePrices', 'placeFixes']) {
    const before = store.data[k]?.length || 0;
    if (store.data[k]) store.data[k] = store.data[k].filter((x) => !x.sample);
    removed += before - (store.data[k]?.length || 0);
  }
  if (removed) { store.flush(); console.log(`Civar: gerçek kampüs ayarlı; ${removed} örnek kayıt kaldırıldı.`); }
  console.log(`Civar: ${civar.config.reference.name}${civar.config.city ? ', ' + civar.config.city : ''} (${civar.transit.stops.length} durak, ${civar.transit.routes.length} hat).`);
}

// Civar: içe aktarılmış mekânlar (OpenStreetMap). Her açılışta dosyayla eşitlenir: dosyada olmayan içe aktarılmış
// mekânlar çıkarılır (ör. başka bir kampüse geçildiyse), olanlar güncellenir. Moderatörün kapattığı mekân kapalı kalır,
// öğrencilerin önerdiği mekânlara dokunulmaz.
store.data.places ||= [];
if (civar.placesFile) {
  const incoming = JSON.parse(await readFile(civar.placesFile, 'utf8'));
  const byId = new Map(incoming.map((p) => [p.id, p]));
  const before = store.data.places.length;
  store.data.places = store.data.places.filter((p) => p.source !== 'osm' || byId.has(p.id));
  let added = 0;
  for (const p of incoming) {
    const old = store.data.places.find((x) => x.id === p.id);
    if (old) Object.assign(old, { ...p, status: old.status, updates: old.updates || [] });
    else { store.data.places.push(p); added += 1; }
  }
  const dropped = before - (store.data.places.length - added);
  store.flush();
  console.log(`Civar: ${incoming.length} mekân yüklendi (${added} yeni${dropped ? `, ${dropped} eski mekân çıkarıldı` : ''}).`);
}

// Belediyenin CBS servisi: ilk ziyaretçi beklemesin diye açılışta arka planda alınır (hata olursa ilk istekte yeniden denenir).
civar.cbs?.warm();

// Okulun sitesindeki duyurular: son kopya data/ altında; o da yoksa projeyle gelen anlık kopya gösterilir.
const okulMode = process.env.AVLU_OKUL_DUYURU || 'pau';
const school = okulMode === 'kapali' ? null : createPauDuyuru({
  cacheFile: join(dirname(dbFile), 'pau-duyuru.json'),
  fallbackFile: join(root, 'kampusler', 'denizli', 'pau-duyuru.json'),
  offline: okulMode === 'kopya',
  log: (m) => console.log(m),
});
school?.refresh();
// Şehirdeki konser ve sahne etkinlikleri (belediyenin sayfaları).
const sehirMode = process.env.AVLU_SEHIR_ETKINLIK || 'acik';
const city = sehirMode === 'kapali' ? null : createSehirEtkinlik({
  cacheFile: join(dirname(dbFile), 'sehir-etkinlik.json'),
  fallbackFile: join(root, 'kampusler', 'denizli', 'sehir-etkinlik.json'),
  offline: sehirMode === 'kopya',
  log: (m) => console.log(m),
});
city?.refresh();
const svc = createService(store, { sha256, civar, photos: diskPhotos(join(dirname(dbFile), 'photos')), school, city });
const auth = createAuth(store, { secure: prod, demoEnabled });
const allowedOrigin = process.env.AVLU_ORIGIN || null;
// Okul hesabıyla giriş: AVLU_OIDC_* tanımlıysa açılır (bkz. server/oidc.js ve docs/MIMARI.md bölüm 4).
const oidcCfg = oidcFromEnv();
const oidc = oidcCfg ? createOidc(oidcCfg) : null;
if (oidc) console.log(`Okul hesabıyla giriş açık: ${oidcCfg.issuer}`);
const OIDC_COOKIE = 'avlu_oidc';
const oidcCookie = (value, maxAge) => [`${OIDC_COOKIE}=${value}`, 'Path=/api/auth/oidc', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`, ...(prod ? ['Secure'] : [])].join('; ');
const readCookie = (req, name) => {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
};

/*
 * Yoklamanın şüpheli durum işaretleri için istek bilgisi. İstek gövdesinden değil, bağlantıdan ve HttpOnly
 * çerezden alınır. Çerez ilk yoklamada verilir; kimlik kanıtı değildir (silinebilir), yalnızca bir işarettir.
 */
const DEVICE_COOKIE = 'avlu_cihaz';
const trustProxy = process.env.AVLU_PROXY === '1';
const sharedNets = new BlockList();
for (const item of (process.env.AVLU_ORTAK_AG || '').split(',').map((x) => x.trim()).filter(Boolean)) {
  const [ip, bits] = item.split('/');
  const type = isIP(ip) === 6 ? 'ipv6' : 'ipv4';
  try { if (bits) sharedNets.addSubnet(ip, Number(bits), type); else sharedNets.addAddress(ip, type); }
  catch { console.error(`AVLU_ORTAK_AG: "${item}" geçerli bir adres değil, atlandı.`); }
}
const plainIp = (ip) => String(ip || '').trim().replace(/^::ffff:/i, '');
function networkOf(req) {
  const direct = plainIp(req.socket.remoteAddress);
  // Geliştirmede istek Vite'ın yerel vekilinden gelir; asıl adresi o ekler (vite.config.js, xfwd).
  const viaProxy = trustProxy || (!prod && /^(127\.|::1$)/.test(direct));
  const ip = (viaProxy && plainIp((req.headers['x-forwarded-for'] || '').split(',').pop())) || direct;
  const v = isIP(ip);
  return v && !sharedNets.check(ip, v === 6 ? 'ipv6' : 'ipv4') ? ip : null;
}
function attendanceContext(req) {
  let device = readCookie(req, DEVICE_COOKIE);
  let cookie = null;
  if (!/^[\w-]{32}$/.test(device || '')) {
    device = randomBytes(24).toString('base64url');
    cookie = [`${DEVICE_COOKIE}=${device}`, 'Path=/api/events', 'HttpOnly', 'SameSite=Lax', `Max-Age=${180 * 86400}`, ...(prod ? ['Secure'] : [])].join('; ');
  }
  return { ctx: { device, net: networkOf(req) }, cookie };
}
const redirect = (res, location, cookies = []) => { res.writeHead(302, { location, 'cache-control': 'no-store', ...(cookies.length ? { 'set-cookie': cookies } : {}) }); res.end(); };

const send = (res, status, body, headers = {}) => {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(json);
};

// Fotoğraflı ilan isteği daha büyük olabilir (base64 ~%33 büyütür); diğer istekler küçük kalır.
const BIG_BODY = {
  'POST /api/listings': Math.ceil(PHOTO_MAX * PHOTO_MAX_BYTES * 1.4) + 64 * 1024,
  'POST /api/posts': Math.ceil(NOTE_FILES_MAX * PDF_MAX_BYTES * 1.4) + 64 * 1024, // ders notu ekleri
};

async function readBody(req, limit = 64 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new ApiError(413, 'too_large', 'İstek çok büyük. Fotoğrafları küçültüp yeniden dene.');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ApiError(400, 'invalid_json', 'İstek gövdesi okunamadı.'); }
}

/** Durum değiştiren isteklerde CSRF koruması: özel başlık + kaynak denetimi. */
function checkCsrf(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  if (req.headers['x-avlu'] !== '1') throw new ApiError(403, 'csrf', 'İstek doğrulanamadı.');
  const origin = req.headers.origin;
  if (origin && allowedOrigin && origin !== allowedOrigin) throw new ApiError(403, 'csrf', 'İstek doğrulanamadı.');
}

async function handleApi(req, res, url) {
  checkCsrf(req);
  const actor = auth.actorFrom(req);

  // Kimlik rotaları
  if (url.pathname === '/api/auth/providers' && req.method === 'GET') {
    const list = auth.providers.map((p) => ({ id: p.id, label: p.label, accounts: p.accounts?.() }));
    if (oidc) list.unshift({ id: 'oidc', label: oidc.label, url: '/api/auth/oidc/start' });
    return send(res, 200, list);
  }
  // Okul hesabıyla giriş: tarayıcı sağlayıcıya yönlendirilir, dönüşte oturum açılıp ana sayfaya gelir.
  if (url.pathname === '/api/auth/oidc/start' && req.method === 'GET') {
    if (!oidc) throw new ApiError(404, 'not_found', 'Okul hesabıyla giriş bu ortamda ayarlı değil.');
    try {
      const { url: to, state } = await oidc.start();
      return redirect(res, to, [oidcCookie(state, 600)]);
    } catch (e) {
      console.error('OIDC başlatılamadı:', e.message);
      return redirect(res, '/?giris=hata');
    }
  }
  if (url.pathname === '/api/auth/oidc/callback' && req.method === 'GET') {
    if (!oidc) throw new ApiError(404, 'not_found', 'Okul hesabıyla giriş bu ortamda ayarlı değil.');
    const clear = oidcCookie('', 0);
    try {
      const person = await oidc.callback(Object.fromEntries(url.searchParams), readCookie(req, OIDC_COOKIE));
      const uid = svc.userFromIdentity(person);
      const token = auth.createSession(uid);
      return redirect(res, '/', [clear, auth.cookieFor(token, auth.TTL)]);
    } catch (e) {
      console.error('OIDC girişi tamamlanamadı:', e instanceof OidcError ? e.message : e);
      return redirect(res, '/?giris=hata', [clear]);
    }
  }
  // KVKK: hesap silme. Oturum çerezi de temizlenir.
  if (url.pathname === '/api/me/delete' && req.method === 'POST') {
    svc.deleteAccount(actor, await readBody(req));
    return send(res, 200, { ok: true }, { 'set-cookie': auth.cookieFor('', 0) });
  }
  if (url.pathname === '/api/auth/demo' && req.method === 'POST') {
    const p = auth.providers.find((x) => x.id === 'demo');
    if (!p) throw new ApiError(404, 'not_found', 'Demo girişi bu ortamda kapalı.');
    const uid = p.login(await readBody(req));
    if (!uid) throw new ApiError(400, 'invalid', 'Hesap bulunamadı.');
    const token = auth.createSession(uid);
    return send(res, 200, svc.me(uid), { 'set-cookie': auth.cookieFor(token, auth.TTL) });
  }
  if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
    return send(res, 200, { ok: true }, { 'set-cookie': auth.logout(req) });
  }

  // İlan fotoğrafı: JSON değil, görüntünün kendisi döner.
  const ph = /^\/api\/photos\/([a-z0-9]+)$/.exec(url.pathname);
  if (ph && req.method === 'GET') {
    const f = svc.photo(actor, ph[1]);
    // PDF tarayıcıda açılmaz, indirilir: dosyaya gömülü betik sitenin adresinde çalışamasın.
    const download = f.mime === 'application/pdf';
    const ascii = (f.name || 'not.pdf').normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '') || 'not.pdf';
    res.writeHead(200, {
      'content-type': f.mime, 'content-length': f.bytes.length,
      'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      ...(download ? { 'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name || 'not.pdf')}` } : {}),
    });
    return res.end(f.bytes);
  }

  const m = match(req.method, url.pathname);
  if (!m) throw new ApiError(404, 'not_found', 'Böyle bir uç nokta yok.');
  const body = req.method === 'GET' ? {} : await readBody(req, BIG_BODY[`${req.method} ${m.route.path}`]);
  const query = Object.fromEntries(url.searchParams);
  // Belediye servisi gibi dış kaynaklara giden işleyiciler söz (Promise) döndürür.
  const { ctx, cookie } = m.route.path === '/api/events/:id/checkin' ? attendanceContext(req) : {};
  const out = await m.route.handler(svc, actor, { params: m.params, query, body, ctx });
  send(res, 200, out, cookie ? { 'set-cookie': cookie } : {});
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

async function serveStatic(req, res, url) {
  const dist = join(root, 'dist');
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
  let p = normalize(join(dist, rel));
  // Yalnızca dist/ içi: "dist-preview" gibi aynı önekle başlayan kardeş klasörler de dışarıda kalır.
  if (p !== dist && !p.startsWith(dist + sep)) { res.writeHead(400); return res.end(); }
  try { if ((await stat(p)).isDirectory()) p = join(p, 'index.html'); }
  catch { p = join(dist, 'index.html'); } // tek sayfa uygulaması: bilinmeyen yollar index.html'e
  try {
    const buf = await readFile(p);
    const immutable = p.includes(`${join('dist', 'assets')}`);
    res.writeHead(200, {
      'content-type': TYPES[extname(p)] || 'application/octet-stream',
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
    });
    res.end(buf);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('dist/ bulunamadı. Önce "npm run build" çalıştır.');
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (prod) return await serveStatic(req, res, url);
    res.writeHead(404); res.end();
  } catch (err) {
    if (err instanceof ApiError) return send(res, err.status, { error: err.code, message: err.message, ...err.extra });
    console.error(err);
    send(res, 500, { error: 'server', message: 'Beklenmeyen bir hata oluştu.' });
  }
});

// Dakikada bir: başlamasına 1 saatten az kalan etkinlikler için hatırlatma; biten etkinliklerin yoklama işleri.
setInterval(() => {
  try { svc.sendReminders(); } catch (e) { console.error('Hatırlatma gönderilemedi:', e.message); }
  try { svc.settleAttendance(); } catch (e) { console.error('Yoklama sonuçları işlenemedi:', e.message); }
}, 60000).unref();
svc.settleAttendance(); // sunucu kapalıyken süresi dolanlar

server.listen(PORT, () => {
  console.log(`Avlu API: http://localhost:${PORT}  (${prod ? 'üretim' : 'geliştirme'}, demo giriş ${auth.providers.length ? 'açık' : 'kapalı'})`);
});
