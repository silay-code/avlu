import './styles/fonts.css';
import './styles/main.css';
import './styles/views.css';
import './styles/civar.css';
import { h, $, clear } from './lib/dom.js';
import { currentPath, onRoute, matchRoute, href, navigate } from './lib/router.js';
import { session, loadSession, onSession, logout } from './lib/session.js';
import { PREVIEW } from './lib/api.js';
import { DOMAIN, link, closeSheet, errorToast, toast } from './ui/components.js';
import { openLogin } from './ui/login.js';
import { posterFontsReady } from './ui/poster.js';
import { notificationBell } from './ui/notifications.js';

const views = {
  home: () => import('./views/home.js'),
  events: () => import('./views/events.js'),
  announcements: () => import('./views/announcements.js'),
  swap: () => import('./views/swap.js'),
  help: () => import('./views/help.js'),
  civar: () => import('./views/civar.js'),
  attendance: () => import('./views/attendance.js'),
  me: () => import('./views/me.js'),
  mod: () => import('./views/mod.js'),
  admin: () => import('./views/admin.js'),
  kvkk: () => import('./views/kvkk.js'),
};

const table = [
  { path: '/', view: 'home', title: 'Avlu' },
  { path: '/etkinlikler', view: 'events', title: 'Etkinlikler' },
  { path: '/etkinlikler/:id', view: 'events', title: 'Etkinlikler' },
  { path: '/yoklama/:id', view: 'attendance', title: 'Yoklama sonuçları' },
  { path: '/duyurular', view: 'announcements', title: 'Duyurular' },
  { path: '/duyurular/:id', view: 'announcements', title: 'Duyurular' },
  { path: '/takas', view: 'swap', title: 'Takas' },
  { path: '/takas/:id', view: 'swap', title: 'Takas' },
  { path: '/yardim', view: 'help', title: 'Yardımlaşma' },
  { path: '/yardim/:id', view: 'help', title: 'Yardımlaşma' },
  { path: '/civar', view: 'civar', title: 'Civar' },
  { path: '/civar/:sub', view: 'civar', title: 'Civar' },
  { path: '/civar/:sub/:id', view: 'civar', title: 'Civar' },
  { path: '/ben', view: 'me', title: 'Katkı kartım' },
  { path: '/moderasyon', view: 'mod', title: 'Moderasyon' },
  { path: '/yonetim', view: 'admin', title: 'Yönetim' },
  { path: '/kvkk', view: 'kvkk', title: 'Aydınlatma metni' },
];

/* ---------- Kabuk ---------- */
const sections = ['etkinlik', 'duyuru', 'takas', 'yardim', 'civar'];
const navLink = (key, short = false) => {
  const d = DOMAIN[key];
  return link(d.path, { dataset: { ink: d.ink, section: d.path }, 'aria-label': short && d.short !== d.name ? d.name : null }, h('span.ink-dot', { 'aria-hidden': 'true' }), short ? d.short : d.name);
};

const account = h('div.account');
const bell = notificationBell();
const topbar = h('header.topbar',
  h('div.wrap.topbar-inner',
    link('/', { class: 'wordmark', 'aria-label': 'Avlu ana sayfa' }, 'avlu', h('i', { 'aria-hidden': 'true' })),
    h('nav.nav', { 'aria-label': 'Bölümler' }, sections.map((k) => navLink(k))),
    account));
const tabbar = h('nav.tabbar', { 'aria-label': 'Bölümler' },
  link('/', { dataset: { ink: 'ink', section: '/' } }, h('span.ink-dot', { 'aria-hidden': 'true' }), 'Avlu'),
  sections.map((k) => navLink(k, true)));
const view = h('main', { id: 'view', tabindex: '-1' });
const footer = h('footer.footer', h('div.wrap.footer-inner',
  h('p', 'Avlu, öğrencilerin kampüs yaşamına birlikte katıldığı ortak alan.'),
  h('p', 'Bir sorun mu var? Öğrenci Konseyi ile iletişime geç. ', link('/kvkk', {}, 'Kişisel veriler (aydınlatma metni)'))));

const app = $('#app');
if (PREVIEW) app.append(h('p.preview-note', 'Önizleme: sunucu bağlı değil. Örnek veriler ve kurallar tarayıcıda çalışıyor, sayfa yenilenince sıfırlanır.'));
app.append(topbar, view, footer, tabbar);

$('.skip').addEventListener('click', (e) => { e.preventDefault(); view.focus(); });
// Telefonda üst çubuk aşağı kaydırınca gizlenir (içeriğe yer açılır), yukarı kaydırınca geri gelir.
// Gezinme alttaki sekme çubuğunda olduğu için kaybolan bir şey olmaz. Klavye odağı çubuktaysa gizlenmez.
const phone = matchMedia('(max-width: 860px)');
let lastY = scrollY;
addEventListener('scroll', () => {
  const y = scrollY, dy = y - lastY;
  topbar.classList.toggle('is-scrolled', y > 8);
  if (!phone.matches || y < 64 || topbar.contains(document.activeElement)) topbar.classList.remove('is-hidden');
  else if (dy > 6) topbar.classList.add('is-hidden');
  else if (dy < -6) topbar.classList.remove('is-hidden');
  if (Math.abs(dy) > 6 || y < 64) lastY = y;
}, { passive: true });
topbar.addEventListener('focusin', () => topbar.classList.remove('is-hidden'));

function renderAccount() {
  if (!session.ready) return;
  clear(account);
  if (session.me) {
    const m = session.me;
    if (m.admin) account.append(link('/yonetim', { class: 'mod-link', dataset: { section: '/yonetim' } }, 'Yönetim'));
    if (m.moderator) account.append(link('/moderasyon', { class: 'mod-link', dataset: { section: '/moderasyon' } }, 'Moderasyon'));
    bell.set(m.unreadNotifications || 0);
    account.append(bell.el);
    account.append(link('/ben', { class: 'me-chip', 'aria-label': `Katkı kartım: ${m.points} puan, ${m.level.name}` },
      h('span.me-name', m.firstName),
      h('span.pts', String(m.points), h('small', 'puan'))));
  } else {
    account.append(h('button.btn.btn-ink', { type: 'button', onClick: () => openLogin() }, 'Giriş yap'));
  }
}
onSession(renderAccount);

/* ---------- Yönlendirme ---------- */
let active = null; // { name, instance }
/*
 * Gezinmeler sırayla işlenir: bir sayfa kurulurken (veri beklerken) başka bir adrese geçilirse
 * yeni adres, önceki kurulum bitince işlenir; aradaki adresler atlanır. Böylece iki görünüm aynı anda
 * kurulup üst üste binmez ve aynı bölümde kalınıyorsa sayfa baştan kurulmak yerine güncellenir.
 */
let routeSeq = 0;
let routeChain = Promise.resolve();
function route(path) {
  const seq = ++routeSeq;
  routeChain = routeChain
    .then(() => (seq === routeSeq ? renderRoute(path) : null))
    .catch((e) => { console.error(e); errorToast(e); });
  return routeChain;
}

async function renderRoute(path) {
  const m = matchRoute(table, path);
  document.querySelectorAll('[data-section]').forEach((a) => {
    const s = a.dataset.section;
    const on = s === '/' ? path === '/' : path.startsWith(s);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (!m) {
    active?.instance?.destroy?.();
    active = null;
    clear(view).append(h('div.wrap', h('div.not-found',
      h('h1.section-title', 'Bu sayfa avluda yok.'),
      h('p.section-lead', 'Bağlantı eski olabilir. Ana sayfadan devam edebilirsin.'),
      link('/', { class: 'btn btn-ink' }, 'Ana sayfaya dön'))));
    document.title = 'Sayfa bulunamadı | Avlu';
    return;
  }
  document.title = m.view === 'home' ? 'Avlu' : `${m.title} | Avlu`;
  if (active?.name === m.view && active.instance?.update) {
    active.instance.update(m.params);
    return;
  }
  closeSheet();
  active?.instance?.destroy?.();
  active = null;
  let mod;
  try { mod = await views[m.view](); }
  catch {
    // Yeni sürüm yayımlandıysa eski parça dosyası artık sunucuda olmayabilir.
    clear(view).append(h('div.wrap', h('div.not-found',
      h('h1.section-title', 'Sayfa yüklenemedi.'),
      h('p.section-lead', 'Bağlantı kopmuş ya da uygulama güncellenmiş olabilir.'),
      h('button.btn.btn-ink', { type: 'button', onClick: () => location.reload() }, 'Sayfayı yenile'))));
    return;
  }
  clear(view);
  view.classList.remove('view-enter');
  void view.offsetWidth;
  view.classList.add('view-enter');
  const instance = await mod.mount(view, m.params, { navigate, openLogin });
  active = { name: m.view, instance };
  if (!m.params.id || m.view === 'attendance') scrollTo({ top: 0, behavior: 'instant' });
}

onRoute(route);

/* ---------- Çevrimdışı ---------- */
// Üretim derlemesinde service worker: uygulama çevrimdışı da açılır, son görülen liste ve harita verisi görünür.
if (import.meta.env.PROD && !PREVIEW && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => { /* desteklenmiyorsa uygulama yine çalışır */ }));
}
const offlineNote = h('p.offline-note', { role: 'status', hidden: true });
document.body.append(offlineNote);
const showOffline = (text) => { offlineNote.textContent = text; offlineNote.hidden = false; };
addEventListener('offline', () => showOffline('Çevrimdışısın. Son kaydedilen hâli görüyorsun; yazma işlemleri bağlantı gelince yapılabilir.'));
addEventListener('online', () => { offlineNote.hidden = true; });
addEventListener('avlu:offline-data', () => showOffline('Bağlantı yok: bu sayfada son kaydedilen hâli görüyorsun.'));
if (!navigator.onLine) showOffline('Çevrimdışısın. Son kaydedilen hâli görüyorsun.');

(async () => {
  try {
    await Promise.all([loadSession(), posterFontsReady()]);
  } catch (e) {
    errorToast(e);
  }
  renderAccount();
  // Okul hesabıyla giriş başarısız dönerse sunucu /?giris=hata adresine yönlendirir.
  if (new URLSearchParams(location.search).get('giris') === 'hata') {
    history.replaceState(null, '', location.pathname);
    toast('Okul hesabıyla giriş tamamlanamadı. Yeniden dene; sorun sürerse Öğrenci Konseyi\'ne bildir.', { tone: 'error' });
  }
  route(currentPath());
})();

export { logout, href };
