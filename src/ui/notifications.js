import { h, fill, svg, announce } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session } from '../lib/session.js';
import { ago } from '../lib/format.js';
import { sheet, link, errorToast } from './components.js';

/*
 * Bildirimler: üst çubukta okunmamış sayısıyla bir zil. Sayı oturumla gelir (me.unreadNotifications) ve
 * sekme görünürken dakikada bir hafif bir istekle (/api/notifications/unread) tazelenir.
 * Panel açılınca liste gelir ve hepsi okundu sayılır.
 */
const INK = { swap: 'yellow', help: 'green', event: 'pink', civar: 'orange', mod: 'ink', ann: 'blue' };
const KIND = { swap: 'Takas', help: 'Yardımlaşma', event: 'Etkinlik', civar: 'Civar', mod: 'Moderasyon', ann: 'Duyuru' };
const POLL_MS = 60000;

const bellIcon = () => svg('<svg class="bell-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/></svg>');

export function notificationBell() {
  let count = 0;
  const badge = h('span.bell-badge', { 'aria-hidden': 'true', hidden: true });
  const el = h('button.bell', { type: 'button', 'aria-label': 'Bildirimler', onClick: () => open() }, bellIcon(), badge);

  const set = (n) => {
    if (n > count && count >= 0 && el.isConnected) announce(n === 1 ? 'Yeni bir bildirimin var.' : `${n} okunmamış bildirimin var.`);
    count = n;
    badge.hidden = !n;
    badge.textContent = n > 9 ? '9+' : String(n);
    el.setAttribute('aria-label', n ? `Bildirimler: ${n} okunmamış` : 'Bildirimler');
  };

  const poll = async () => {
    if (document.hidden || !session.me) return;
    try { set((await api.get('/api/notifications/unread')).unread); } catch { /* bağlantı yoksa sonraki denemede */ }
  };
  setInterval(poll, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

  async function open() {
    const s = sheet({ title: 'Bildirimler', label: 'Avlu' });
    fill(s.body, h('p.fine', 'Yükleniyor…'));
    let r;
    try { r = await api.get('/api/notifications'); }
    catch (e) { errorToast(e); s.close(); return; }
    fill(s.body,
      r.items.length
        ? h('ol.notif-list', r.items.map((n) => {
          const inner = [
            h('span.notif-meta', h('span.ink-dot', { 'aria-hidden': 'true' }), KIND[n.kind] || 'Avlu', h('span', ago(n.at)), !n.read ? h('b.notif-new', 'Yeni') : null),
            h('span.notif-text', n.text),
          ];
          return h('li.notif', { class: n.read ? '' : 'is-unread', dataset: { ink: INK[n.kind] || 'ink' } },
            n.link ? link(n.link, { class: 'notif-link', onClick: () => s.close('replace') }, inner) : h('div.notif-link', inner));
        }))
        : h('div.empty', h('p', 'Henüz bildirimin yok. İlanına teklif geldiğinde, sorun yanıtlandığında ya da önerin yayımlandığında burada görürsün.')),
      h('p.fine', 'Son 50 bildirim gösterilir. Kendi yaptığın işlemler için bildirim gelmez.'));
    if (r.unread) {
      try { set((await api.post('/api/notifications/read')).unread); } catch { /* sonraki açılışta yeniden denenir */ }
    }
  }

  return { el, set, poll };
}
