import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, onSession, can } from '../lib/session.js';
import { dayLabel, time, sameDay, until } from '../lib/format.js';
import { sectionHead, chipGroup, errorToast, emptyState, closeSheet, mapButton } from '../ui/components.js';
import { createRibbon } from '../gl/ribbon.js';
import { posterComposite } from '../ui/poster.js';
import { openEvent } from './event-sheet.js';
import { panelHistory } from '../lib/router.js';
import { proposeOrExplain } from './event-propose.js';

/*
 * Etkinlikler: üstte afiş ipi (göz atmak için), altında gün gün takvim (taramak ve karşılaştırmak için).
 * İkisi aynı filtreyi paylaşır. Öne çıkan etkinlikler takvimde afişleriyle birlikte büyük satır olarak görünür.
 */
export async function mount(root, params) {
  const el = h('div.events-view');
  root.append(el);
  let all = [];
  let category = '';
  let ribbon = null;
  let openId = null;
  let ribbonKey = '';
  const hist = panelHistory('/etkinlikler');
  // Etkinlik önermek katkıyla açılır; kapalıysa düğme koşulları gösterir.
  const proposeBtn = h('button.btn.btn-c', { type: 'button', dataset: { ink: 'pink' }, onClick: () => proposeOrExplain() });
  const renderProposeBtn = () => { proposeBtn.textContent = can('events.propose') ? 'Etkinlik öner' : 'Etkinlik önerme koşulları'; };
  renderProposeBtn();

  /* Yaklaşan ya da geçmiş etkinlikler. Geçmişte ip (afişler) gösterilmez; takvim yeniden eskiye sıralanır. */
  let past = false;
  const whenTabs = h('div.seg.events-when', { role: 'group', 'aria-label': 'Zaman' });
  const renderWhen = () => fill(whenTabs, ...[[false, 'Yaklaşan'], [true, 'Geçmiş']].map(([v, label]) => h('button.seg-btn', {
    type: 'button', 'aria-pressed': String(past === v),
    onClick: () => { if (past === v) return; past = v; renderWhen(); load(); },
  }, label)));
  renderWhen();

  const ribbonEl = h('div.ribbon.ribbon-page', { role: 'region', 'aria-label': 'Etkinlik afişleri. Takvim listesi aşağıda.' });
  // Afiş ipinin altında: öndeki afişin özeti, ayrıntılar ve haritada göster düğmesi.
  const captionEl = h('div.wrap.ribbon-caption.events-caption', { 'aria-live': 'polite' });
  let ribbonList = [];
  const listEl = h('div.wrap.calendar');
  const countEl = h('p.fine', { 'aria-live': 'polite' });
  // Kampüs kategorileri ve (varsa) şehir etkinliklerinin türleri tek sırada.
  const catBox = h('div');
  let catKey = null;
  const renderCats = () => {
    const opts = [...new Set([...session.rules.catalog.EVENT_CATEGORIES, ...all.filter((e) => e.city).map((e) => e.category)])];
    if (opts.join() === catKey) return;
    catKey = opts.join();
    if (!opts.includes(category)) category = '';
    fill(catBox, chipGroup({ label: 'Kategori', options: opts, value: category, onChange: (v) => { category = v; render(); } }));
  };

  el.append(
    h('div.wrap', sectionHead({
      domain: 'etkinlik', title: 'Etkinlikler',
      lead: 'Kampüste kulüplerin ve bölümlerin düzenledikleri, Denizli\'de konserler ve oyunlar. Kampüs etkinliğinde yoklama verirsen puan kazanırsın.',
      aside: proposeBtn,
    })),
    h('div.wrap.filters', whenTabs, catBox, countEl),
    ribbonEl,
    captionEl,
    listEl,
  );

  const open = (ev, { fromUrl = false } = {}) => {
    openId = ev.id;
    openEvent(ev, {
      onClose: () => { openId = null; hist.closedByUser(); },
      onChange: (next) => { all = all.map((x) => (x.id === next.id ? next : x)); renderList(); },
    });
    hist.opened(`/etkinlikler/${ev.slug}`, { fromUrl });
  };


  let loadNo = 0;
  async function load() {
    const no = ++loadNo, wasPast = past;
    // Şehir etkinlikleri gelmezse kampüs takvimi yine açılır.
    const [own, city] = await Promise.allSettled([api.get('/api/events', past ? { past: 1 } : null), past ? null : api.get('/api/events/sehir')]);
    if (no !== loadNo) return; // bu arada sekme değişti
    if (own.status === 'rejected') errorToast(own.reason);
    all = own.value || [];
    if (wasPast) all.reverse();
    else all = [...all, ...(city.value?.items || [])].sort((a, b) => a.startsAt - b.startsAt);
    ribbonEl.hidden = past; captionEl.hidden = past;
    renderCats();
    render();
  }

  function byDay(list) {
    const groups = [];
    for (const ev of list) {
      const g = groups[groups.length - 1];
      if (g && sameDay(g.t, ev.startsAt)) g.items.push(ev); else groups.push({ t: ev.startsAt, items: [ev] });
    }
    return groups;
  }

  function filtered() { return all.filter((e) => !category || e.category === category); }

  function render() {
    const list = filtered();
    countEl.textContent = `${list.length} etkinlik`;
    // İp yalnızca afişlerin listesi değişince yeniden kurulur. Giriş, katılım ya da puan değişikliği
    // listeyi yeniden çizer ama WebGL sahnesini baştan kurmaz.
    const key = past ? 'gecmis' : list.map((e) => e.id).join(',');
    if (key !== ribbonKey) {
      ribbonKey = key;
      ribbon?.destroy();
      fill(ribbonEl);
      ribbonList = list;
      ribbon = list.length ? createRibbon(ribbonEl, list, { onOpen: open, onChange: renderCaption }) : null;
      if (!list.length) ribbonEl.append(h('div.wrap', emptyState('Bu kategoride yaklaşan etkinlik yok.')));
    }
    renderCaption(ribbon?.index ?? 0);
    renderList();
  }

  function renderCaption(i) {
    // Giriş ya da katılım değişince liste tazelenir; açıklama güncel kayıttan yazılsın.
    const ev = all.find((x) => x.id === ribbonList[i]?.id);
    if (!ev) { fill(captionEl); return; }
    const now = Date.now();
    const live = ev.startsAt <= now && ev.endsAt >= now;
    fill(captionEl, h('div.caption-inner', { dataset: { ink: ev.art?.ink || 'pink' } },
      h('p.caption-when', live ? h('span.live-tag', 'Şu an') : null, `${dayLabel(ev.startsAt)} ${time(ev.startsAt)}`,
        h('span.caption-rel', live ? '' : ev.endsAt < now ? ', sona erdi' : `, ${until(ev.startsAt)}`)),
      h('p.caption-title', ev.title),
      h('p.caption-meta', `${ev.place}. ${ev.org}.`),
      h('div.caption-actions',
        h('button.btn.btn-ink', { type: 'button', onClick: () => open(ev) }, ev.city ? 'Ayrıntılar' : 'Ayrıntılar ve katılım'),
        mapButton(ev))));
  }

  function renderList() {
    const list = filtered();
    const groups = byDay(list);
    const now = Date.now();
    fill(listEl, h('h2.block-title.calendar-title', past ? 'Geçmiş etkinlikler' : 'Takvim'), ...groups.map((g) => h('section.day', { 'aria-label': dayLabel(g.t) },
      h('h3.day-label', dayLabel(g.t)),
      h('ol.day-list', g.items.map((ev) => {
        const live = ev.startsAt <= now && ev.endsAt >= now;
        const row = h('li.ev-row', { dataset: { ink: ev.art?.ink || 'pink' }, class: [ev.featured ? 'is-featured' : '', ev.loc ? 'has-map' : ''].join(' ').trim() },
          h('button.ev-btn', { type: 'button', onClick: () => open(ev), 'aria-label': `${ev.title}, ${time(ev.startsAt)}, ${ev.place}` },
            h('span.ev-time', time(ev.startsAt)),
            h('span.ev-main',
              h('span.ev-title', ev.title),
              h('span.ev-meta', `${ev.place}, ${ev.org}`)),
            h('span.ev-tags',
              live ? h('span.live-tag', 'Şu an') : null,
              ev.featured ? h('span.tag.tag-c', 'Öne çıkan') : null,
              ev.proposed ? h('span.tag', 'Öğrenci önerisi') : null,
              h('span.tag', ev.category),
              ev.mine?.checkedIn ? h('span.tag.tag-ink', 'Katıldın') : ev.mine?.going ? h('span.tag.tag-ink', 'Katılıyorsun') : null,
              ev.city ? h('span.ev-going', 'Şehirde') : h('span.ev-going', ev.capacity ? `${ev.going}/${ev.capacity}` : `${ev.going} kişi`))),
          mapButton(ev, { compact: true }));
        if (ev.featured) {
          const p = posterComposite(ev, 260);
          p.classList.add('ev-poster');
          p.setAttribute('aria-hidden', 'true');
          row.firstChild.prepend(p);
        }
        return row;
      })))));
    if (!groups.length) listEl.append(emptyState(past ? 'Seçtiğin kategoride son 90 günde biten etkinlik yok.' : 'Seçtiğin kategoride yaklaşan etkinlik yok.'));
  }

  await load();
  const off = onSession(() => { renderProposeBtn(); load(); });

  const maybeOpen = (p) => {
    if (!p.id) {
      // Geri tuşuyla /etkinlikler'e dönüldü: açık paneli kapat.
      if (openId) { openId = null; hist.reset(); closeSheet(); }
      return;
    }
    const ev = all.find((e) => e.slug === p.id || e.id === p.id);
    if (ev) { if (openId !== ev.id) open(ev, { fromUrl: true }); return; }
    // Listede yoksa (geçmiş etkinlik, bildirimdeki bağlantı) sunucudan alınır.
    api.get(`/api/events/${encodeURIComponent(p.id)}`)
      .then((x) => { if (params.id === p.id && openId !== x.id) open(x, { fromUrl: true }); })
      .catch((e) => errorToast(e));
  };
  maybeOpen(params);

  return {
    update(p) { params = p; maybeOpen(p); },
    destroy() { ribbon?.destroy(); off(); },
  };
}
