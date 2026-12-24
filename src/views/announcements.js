import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, onSession, refreshSession, can } from '../lib/session.js';
import { dateShort, ago, time } from '../lib/format.js';
import { href, panelHistory } from '../lib/router.js';
import { sectionHead, errorToast, toast, lockPanel, emptyState, sheet, closeSheet, confirmAction } from '../ui/components.js';
import { openLogin } from '../ui/login.js';
import { QUIET_CATEGORIES } from '../../shared/duyuru.js';

/*
 * Duyurular: iki kaynak tek akışta.
 *  - Avlu'da birimlerin yayımladıkları (Öğrenci İşleri, Öğrenci Konseyi...): önemliler üstte sabit.
 *  - Okulun sitesindeki duyurular (PAÜ, sunucu saatte bir okur): kaynak ve okulun sayfasına bağlantıyla.
 * Arama, kaynak ve kategori süzgeci, okunmamış işareti (bu cihazda), paylaşılabilir adres (/duyurular/:id).
 * Personel ilanları öğrenciye dönük olmadığı için "Tümü"nde gizli; sayısı söylenir, tek dokunuşla açılır.
 */
const IMP = { kritik: 'Önemli', onemli: 'Dikkat', bilgi: 'Bilgi' };
const PAGE = 20;
const DAY = 86400000;
const SEEN_KEY = 'avlu-duyuru-okundu';
const lower = (s) => String(s || '').toLocaleLowerCase('tr-TR');

/* Okundu bilgisi yalnızca bu cihazda tutulur: ilk ziyarette son üç günün duyuruları "yeni" sayılır. */
function seenStore() {
  let st;
  try { st = JSON.parse(localStorage.getItem(SEEN_KEY)); } catch { st = null; }
  if (!st || !Number.isFinite(st.since) || !Array.isArray(st.ids)) st = { since: Date.now() - 3 * DAY, ids: [] };
  const ids = new Set(st.ids);
  const save = () => { try { localStorage.setItem(SEEN_KEY, JSON.stringify({ since: st.since, ids: [...ids].slice(-400) })); } catch { /* gizli sekme */ } };
  return {
    unread: (a) => a.publishedAt > st.since && !ids.has(a.id),
    mark(id) { if (!ids.has(id)) { ids.add(id); save(); } },
    all() { st.since = Date.now(); ids.clear(); save(); },
  };
}

export async function mount(root, params = {}) {
  const el = h('div.ann-view');
  root.append(el);
  const seen = seenStore();
  const hist = panelHistory('/duyurular');
  let local = [];
  let school = { available: false, items: [] };
  let loaded = false;
  let openId = null;
  const f = { q: '', src: '', cat: '', followed: false, quiet: false, limit: PAGE };

  // Duyuru yayımlama yalnızca yayıncı rolündeki hesaplara (okul birimleri, Öğrenci Konseyi) görünür.
  const publishSlot = h('div.publish-slot');
  const renderPublish = () => fill(publishSlot, can('announcements.publish')
    ? h('button.btn.btn-c', { type: 'button', dataset: { ink: 'blue' }, onClick: () => openEditor() }, 'Duyuru yayımla') : null);
  renderPublish();

  const search = h('input.input.ann-search-input', {
    type: 'search', id: 'ann-q', placeholder: 'Duyurularda ara: burs, yatay geçiş, Erasmus…', autocomplete: 'off', enterkeyhint: 'search',
    onInput: (e) => { f.q = e.target.value; f.limit = PAGE; renderList(); },
  });
  const srcTabs = h('div.seg.ann-src-tabs', { role: 'group', 'aria-label': 'Kaynak' });
  const catBar = h('div.chips.ann-cats', { role: 'radiogroup', 'aria-label': 'Kategori' });
  const followToggle = h('button.chip.ann-follow-chip', { type: 'button', 'aria-pressed': 'false', hidden: true,
    onClick: () => { f.followed = !f.followed; f.limit = PAGE; renderFilters(); renderList(); } }, 'Takip ettiklerim');
  const pinned = h('div.ann-pinned');
  const listHead = h('div.ann-list-head');
  const list = h('div.ann-feed', { 'aria-live': 'polite', 'aria-busy': 'true' }, h('p.fine', 'Duyurular yükleniyor…'));
  const more = h('div.ann-more');
  const followBox = h('div.follow-box');
  const sourceBox = h('div.ann-sources');

  el.append(
    h('div.wrap', sectionHead({ domain: 'duyuru', title: 'Duyurular', lead: 'Okulun sitesindeki ve kampüs birimlerinin duyuruları tek yerde. Ara, süz, takip ettiğin kategorileri işaretle.', aside: publishSlot })),
    h('div.wrap.ann-layout',
      h('div.ann-main',
        h('div.ann-toolbar',
          h('label.ann-search', { for: 'ann-q' }, h('span.sr-only', 'Duyurularda ara'), searchIcon(), search),
          h('div.ann-toolbar-row', srcTabs, followToggle),
          h('div.ann-cats-wrap', catBar)),
        pinned,
        h('section.ann-feed-wrap', { 'aria-labelledby': 'ann-feed-h' }, listHead, list, more)),
      h('aside.ann-aside', { 'aria-label': 'Takip ve kaynaklar' }, followBox, sourceBox)),
  );

  /* ---------- veri ---------- */
  const fromLocal = (a) => ({ ...a, kind: 'avlu', excerpt: a.body.length > 220 ? a.body.slice(0, 220).replace(/\s+\S*$/, '') + '…' : a.body });
  const fromSchool = (a) => ({ ...a, kind: 'okul', importance: 'bilgi', source: school.source?.short || 'Okul' });
  const allItems = () => [...local.map(fromLocal), ...(school.items || []).map(fromSchool)];

  async function load() {
    const [l, s] = await Promise.allSettled([api.get('/api/announcements'), api.get('/api/announcements/okul')]);
    if (l.status === 'fulfilled') local = l.value; else errorToast(l.reason);
    if (s.status === 'fulfilled') school = s.value; // okulun sitesi yoksa bölüm sessizce kapanır
    loaded = true;
    list.setAttribute('aria-busy', 'false');
    renderFilters(); renderPinned(); renderList(); renderFollow(); renderSources();
  }

  /* ---------- süzgeç ---------- */
  function base() {
    const follows = session.me?.follows || [];
    return allItems().filter((a) => (!f.src || a.kind === f.src) && (!f.followed || follows.includes(a.category)));
  }
  function matches(a) {
    if (!f.q.trim()) return true;
    const hay = lower(`${a.title} ${a.excerpt || ''} ${a.source} ${a.category}`);
    return lower(f.q).split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
  }

  function renderFilters() {
    const items = allItems();
    const counts = { '': items.length, avlu: local.length, okul: school.items?.length || 0 };
    const tabs = [['', 'Tümü'], ['avlu', 'Birimler'], ...(school.available ? [['okul', school.source?.short ? `${school.source.short} sitesi` : 'Okulun sitesi']] : [])];
    fill(srcTabs, tabs.map(([v, label]) => h('button.seg-btn', {
      type: 'button', 'aria-pressed': String(f.src === v),
      onClick: () => { if (f.src === v) return; f.src = v; f.cat = ''; f.limit = PAGE; renderFilters(); renderList(); },
    }, label, h('span.seg-count', String(counts[v])))));
    followToggle.hidden = !session.me?.follows?.length;
    followToggle.setAttribute('aria-pressed', String(f.followed));

    // Yalnızca bu kaynakta geçen kategoriler, katalogdaki sırayla.
    const by = {};
    for (const a of base()) by[a.category] = (by[a.category] || 0) + 1;
    const cats = session.rules.catalog.ANN_CATEGORIES.filter((c) => by[c]);
    if (f.cat && !by[f.cat]) f.cat = '';
    const opts = [['', 'Tümü'], ...cats.map((c) => [c, c])];
    const pick = (v) => { f.cat = v; f.limit = PAGE; renderFilters(); renderList(); };
    fill(catBar, opts.map(([v, label], i) => h('button.chip', {
      type: 'button', role: 'radio', 'aria-checked': String(f.cat === v), tabindex: f.cat === v ? '0' : '-1',
      onClick: () => pick(v),
      onKeydown: (e) => {
        const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
        if (n == null) return;
        e.preventDefault();
        pick(opts[(n + opts.length) % opts.length][0]);
        catBar.querySelector('[aria-checked="true"]')?.focus();
      },
    }, label, v ? h('span.chip-count', String(by[v])) : null)));
  }

  /* ---------- sabit pano: Avlu'da yayımlanan, süresi dolmamış önemli duyurular ---------- */
  function renderPinned() {
    const t = Date.now();
    const keys = local.filter((a) => a.importance !== 'bilgi' && !a.expired && (!a.until || a.until >= t)).map(fromLocal);
    fill(pinned, keys.length ? h('section.pin-board', { dataset: { ink: 'blue' }, 'aria-labelledby': 'pin-h' },
      h('div.pin-head-row', h('h2.pin-title', { id: 'pin-h' }, 'Şu an önemli'), h('span.pin-count', `${keys.length} duyuru`)),
      h('ol.pin-list', keys.map((a) => h('li.ann-pin', { class: a.importance === 'kritik' ? 'is-critical' : '' },
        h('button.pin-btn', { type: 'button', onClick: () => open(a) },
          h('span.pin-meta', h('b', IMP[a.importance]), h('span', a.category), h('span', a.source)),
          h('span.pin-head', a.title),
          h('span.pin-body', a.excerpt),
          a.until ? h('span.pin-until', `${dateShort(a.until)} tarihine kadar`) : null))))) : null);
  }

  /* ---------- akış ---------- */
  function renderList() {
    if (!loaded) return;
    let items = base().filter((a) => (!f.cat || a.category === f.cat) && matches(a));
    // Personel ilanları: kategori seçilmeden ya da aranmadan gizli.
    const quiet = !f.cat && !f.q.trim() && !f.quiet ? items.filter((a) => QUIET_CATEGORIES.includes(a.category)) : [];
    if (quiet.length) items = items.filter((a) => !QUIET_CATEGORIES.includes(a.category));
    items.sort((a, b) => b.publishedAt - a.publishedAt);
    const unread = items.filter((a) => seen.unread(a)).length;

    fill(listHead,
      h('h2.block-title', { id: 'ann-feed-h' }, f.q.trim() ? 'Arama sonuçları' : 'Tüm duyurular'),
      h('p.ann-count',
        h('span', `${items.length} duyuru`),
        unread ? h('span.ann-unread-n', `${unread} okunmamış`) : null,
        unread ? h('button.linkish', { type: 'button', onClick: () => { seen.all(); renderList(); } }, 'Tümünü okundu say') : null));

    const shown = items.slice(0, f.limit);
    const t = Date.now();
    const groups = [['Bugün', (a) => t - a.publishedAt < DAY && new Date(a.publishedAt).toDateString() === new Date(t).toDateString()],
      ['Bu hafta', (a) => t - a.publishedAt < 7 * DAY], ['Bu ay', (a) => t - a.publishedAt < 31 * DAY], ['Daha eski', () => true]];
    const buckets = groups.map(([label]) => ({ label, items: [] }));
    for (const a of shown) buckets[groups.findIndex(([, fn]) => fn(a))].items.push(a);

    fill(list, ...buckets.filter((b) => b.items.length).map((b) => h('section.ann-group',
      h('h3.ann-group-h', b.label),
      h('ol.ann-cards', b.items.map((a) => card(a))))));
    if (!items.length) {
      list.append(emptyState(f.q.trim() ? `"${f.q.trim()}" için duyuru bulunamadı.` : 'Bu süzgeçlerle eşleşen duyuru yok.',
        h('button.btn.btn-quiet', { type: 'button', onClick: resetFilters }, 'Süzgeçleri temizle')));
    }
    fill(more,
      items.length > f.limit ? h('button.btn.btn-quiet.ann-more-btn', { type: 'button', onClick: () => { f.limit += PAGE; renderList(); } }, `Daha fazla göster (${items.length - f.limit})`) : null,
      quiet.length ? h('p.ann-quiet', `${quiet.length} personel ilanı gizlendi.`, ' ',
        h('button.linkish', { type: 'button', onClick: () => { f.quiet = true; renderList(); } }, 'Göster')) : null,
      // Telefonda yan sütun (kaynaklar) gizli; kaynak bilgisi listenin altında.
      school.available ? h('p.ann-credit', `PAÜ sitesi etiketli duyurular pau.edu.tr'den alınır${school.source?.fetchedAt ? ` (son alım ${dateShort(school.source.fetchedAt)} ${time(school.source.fetchedAt)})` : ''}; bağlayıcı olan okulun sayfasıdır.`) : null);
  }

  function resetFilters() {
    Object.assign(f, { q: '', src: '', cat: '', followed: false, limit: PAGE });
    search.value = '';
    renderFilters(); renderList();
  }

  function card(a) {
    const follows = session.me?.follows || [];
    const isNew = seen.unread(a);
    return h('li.ann-card', { dataset: { imp: a.importance, kind: a.kind }, class: isNew ? 'is-unread' : '' },
      h('a.ann-card-link', { href: href(`/duyurular/${a.id}`), onClick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); open(a); } },
        h('span.ann-card-meta',
          srcBadge(a),
          h('span.ann-cat', a.category),
          a.importance !== 'bilgi' ? h('b.badge', IMP[a.importance]) : null,
          h('time.ann-ago', { datetime: new Date(a.publishedAt).toISOString() }, ago(a.publishedAt))),
        h('span.ann-card-title', isNew ? h('span.ann-dot', { 'aria-label': 'Okunmamış' }) : null, a.title),
        a.excerpt ? h('span.ann-card-text', a.excerpt) : null,
        (a.files || follows.includes(a.category) || a.updatedAt || a.editedAt) ? h('span.ann-card-foot',
          a.files ? h('span.ann-files', clipIcon(), `${a.files} dosya`) : null,
          follows.includes(a.category) ? h('span.followed', 'Takip ettiğin kategori') : null,
          a.updatedAt || a.editedAt ? h('span', `güncellendi ${ago(a.updatedAt || a.editedAt)}`) : null) : null));
  }

  const srcBadge = (a) => h('span.ann-src', { dataset: { kind: a.kind }, title: a.kind === 'okul' ? `${school.source?.name || 'Okulun'} sitesinden` : 'Avlu\'da yayımlandı' },
    a.kind === 'okul' ? 'PAÜ sitesi' : a.source);

  /* ---------- duyuru paneli ---------- */
  function open(a, { fromUrl = false } = {}) {
    openId = a.id;
    seen.mark(a.id);
    const s = sheet({ title: a.title, ink: 'blue', label: a.kind === 'okul' ? `${school.source?.name || 'Okul'} · duyuru` : a.source,
      onClose: () => { openId = null; hist.closedByUser(); renderList(); } });
    s.dlg.classList.add('ann-sheet');
    hist.opened(`/duyurular/${a.id}`, { fromUrl });
    const meta = h('p.ann-sheet-meta',
      srcBadge(a), h('span.ann-cat', a.category),
      a.importance !== 'bilgi' ? h('b.badge', IMP[a.importance]) : null,
      h('span', `${dateShort(a.publishedAt)}${a.kind === 'okul' && a.publishedAt % 3600000 ? `, ${time(a.publishedAt)}` : ''}`));
    const body = h('div.ann-sheet-body');
    const actions = h('div.ann-sheet-actions');
    s.body.append(meta, body, actions);

    const shareBtn = h('button.btn.btn-quiet', { type: 'button', onClick: () => share(a) }, 'Paylaş');
    if (a.kind === 'avlu') {
      fill(body, h('p.ann-sheet-text', a.body));
      body.append(h('p.ann-sheet-fine',
        a.until ? `${a.expired ? 'Geçerliliği doldu' : 'Geçerli'}: ${dateShort(a.until)}. ` : '',
        `Kaynak: ${a.source}, Avlu'da yayımlandı.`, a.editedAt ? ` Güncellendi ${ago(a.editedAt)}.` : ''));
      fill(actions, shareBtn, a.canManage ? h('div.owner-tools',
        h('button.btn.btn-quiet', { type: 'button', onClick: () => openEditor(a) }, 'Düzenle'),
        confirmAction({ label: 'Kaldır', question: 'Duyuru listeden kalkar. Bu geri alınamaz.', confirmLabel: 'Evet, kaldır',
          onConfirm: async () => { try { await api.post(`/api/announcements/${a.id}/remove`); closeSheet(); openId = null; hist.closedByUser(); toast('Duyuru kaldırıldı.'); load(); } catch (e) { errorToast(e); } } })) : null);
      return;
    }
    fill(body, h('p.fine', 'Duyuru metni okulun sitesinden alınıyor…'));
    const original = h('a.btn.btn-c', { href: a.url, target: '_blank', rel: 'noopener noreferrer', dataset: { ink: 'blue' } }, 'Okulun sayfasında aç', h('span.ext', { 'aria-hidden': 'true' }, ' ↗'));
    fill(actions, original, shareBtn);
    api.get(`/api/announcements/okul/${encodeURIComponent(a.slug)}`).then((d) => {
      if (openId !== a.id) return;
      if (d.title && d.title !== a.title) s.setTitle(d.title);
      const blocks = d.blocks || [];
      fill(body,
        blocks.length ? renderBlocks(blocks)
          : h('p.ann-sheet-note', d.blocks ? (d.images ? 'Bu duyuru okulun sitesinde afiş ya da görsel olarak yayımlanmış. Görmek için okulun sayfasını aç.' : 'Bu duyurunun metni yok; ayrıntılar okulun sayfasında.')
            : 'Duyurunun metni şu an alınamadı. Okulun sayfasından okuyabilirsin.'),
        blocks.length && d.images ? h('p.fine', `Duyuruda ${d.images} görsel var; okulun sayfasında görebilirsin.`) : null,
        d.links?.length ? h('div.ann-links',
          h('h3.label', 'Bağlantılar ve dosyalar'),
          h('ul', d.links.map((l) => h('li', h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', class: l.file ? 'ann-file' : 'text-link' },
            l.file ? h('span.ann-file-type', l.file.toUpperCase()) : null, h('span', l.text)))))) : null,
        h('p.ann-sheet-fine', `Kaynak: ${d.source?.name || 'okulun sitesi'}. Metin okulun sayfasından aktarıldı, biçimi sadeleştirildi; bağlayıcı olan okulun sayfasıdır.`,
          d.updatedAt ? ` Okulun sayfasında güncellendi: ${dateShort(d.updatedAt)}.` : ''));
    }).catch((e) => { if (openId === a.id) fill(body, h('p.ann-sheet-note', e.message || 'Duyuru alınamadı. Okulun sayfasından okuyabilirsin.')); });
  }

  // Okulun metni bloklar hâlinde gelir (sunucu HTML'i temizler); burada yalnızca metin olarak yazılır.
  function renderBlocks(blocks) {
    const out = [];
    let ul = null;
    for (const b of blocks) {
      if (b.t === 'li') { if (!ul) { ul = h('ul.ann-ul'); out.push(ul); } ul.append(h('li', b.text)); continue; }
      ul = null;
      out.push(b.t === 'h' ? h('h3.ann-sub', b.text) : h('p', b.text));
    }
    return h('div.ann-prose', out);
  }

  async function share(a) {
    const url = new URL(href(`/duyurular/${a.id}`), location.href).href;
    try {
      if (navigator.share) { await navigator.share({ title: a.title, url }); return; }
      await navigator.clipboard.writeText(url);
      toast('Bağlantı kopyalandı.');
    } catch (e) { if (e?.name !== 'AbortError') toast('Bağlantı kopyalanamadı: ' + url); }
  }

  /* ---------- yan sütun: takip ve kaynaklar ---------- */
  function renderFollow() {
    if (!session.me) {
      fill(followBox, h('h2.aside-title', 'Takip et'),
        h('p.fine', 'Takip ettiğin kategoride Avlu\'da yeni duyuru çıkınca bildirim alırsın.'),
        lockPanel('announcements.follow', { compact: true, onLogin: () => openLogin({ reason: 'Duyuru kategorilerini takip etmek için giriş yap.' }) }));
      return;
    }
    const cats = session.rules.catalog.ANN_CATEGORIES;
    const sel = new Set(session.me.follows);
    const form = h('fieldset.follow-set',
      h('legend.aside-title', 'Takip ettiğin kategoriler'),
      h('p.fine', 'Bu kategorilerde Avlu\'da yeni duyuru çıkınca bildirim alırsın; listede de işaretli görünür.'),
      h('div.follow-grid', cats.map((c) => h('label.follow-pill', h('input', { type: 'checkbox', checked: sel.has(c), onChange: (e) => (e.target.checked ? sel.add(c) : sel.delete(c)) }), h('span', c)))),
      h('button.btn.btn-ink', {
        type: 'button',
        onClick: async (e) => {
          // await'ten sonra e.currentTarget null olur; düğme önceden alınır.
          const btn = e.currentTarget;
          btn.disabled = true;
          try {
            const r = await api.put('/api/me/follows', { categories: [...sel] });
            await refreshSession();
            toast('Takip listen güncellendi.', { award: r.award || undefined });
          } catch (err) { errorToast(err); }
          btn.disabled = false;
        },
      }, 'Kaydet'));
    // Telefonda takip ayarları açılır kutuda durur; listeyi aşağı itmez.
    fill(followBox, h('details.follow-details', { open: matchMedia('(min-width: 961px)').matches },
      h('summary', h('span', 'Takip ayarları'), h('span.follow-n', session.me.follows.length ? `${session.me.follows.length} kategori` : 'kapalı')), form));
  }

  function renderSources() {
    const st = school.source;
    fill(sourceBox, h('h2.aside-title', 'Kaynaklar'),
      h('ul.src-list',
        h('li', h('span.ann-src', { dataset: { kind: 'avlu' } }, 'Kampüs birimleri'),
          h('span.fine', 'Öğrenci İşleri, Öğrenci Konseyi gibi birimler Avlu\'da yayımlar.')),
        school.available ? h('li', h('span.ann-src', { dataset: { kind: 'okul' } }, 'PAÜ sitesi'),
          h('span.fine', 'Okulun sitesindeki duyurular ',
            h('a.text-link', { href: st.url, target: '_blank', rel: 'noopener noreferrer' }, 'pau.edu.tr'),
            st.snapshot ? ' adresinden alınmış bir kopyadan gösteriliyor' : ' adresinden saatte bir alınıyor',
            st.fetchedAt ? ` (son alım ${dateShort(st.fetchedAt)} ${time(st.fetchedAt)}).` : '.'),
          st.error ? h('span.src-warn', `Son denemede siteye ulaşılamadı; son kopya gösteriliyor.`) : null) : null));
  }

  /* Duyuru yayımlama ve düzenleme formu (yayıncı rolü). */
  function openEditor(a = null) {
    const s = sheet({ title: a ? 'Duyuruyu düzenle' : 'Duyuru yayımla', ink: 'blue', label: session.me?.publishesAs || 'Duyurular' });
    const cats = session.rules.catalog.ANN_CATEGORIES.filter((c) => !QUIET_CATEGORIES.includes(c));
    const pad = (n) => String(n).padStart(2, '0');
    const dateVal = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    const title = h('input.input', { id: 'an-title', required: true, minlength: '6', maxlength: '120', value: a?.title || '' });
    const body = h('textarea.textarea', { id: 'an-body', required: true, minlength: '20', maxlength: '2000', rows: '6' });
    body.value = a?.body || '';
    const cat = h('select.select', { id: 'an-cat' }, cats.map((c) => h('option', { value: c, selected: c === a?.category }, c)));
    const imp = h('select.select', { id: 'an-imp' }, Object.entries(IMP).map(([v, l]) => h('option', { value: v, selected: v === (a?.importance || 'bilgi') }, l)));
    const until = h('input.input', { id: 'an-until', type: 'date', min: dateVal(Date.now() + 86400000), value: a?.until ? dateVal(a.until) : '' });
    const err = h('p.form-error', { role: 'alert' });
    const send = h('button.btn.btn-ink', { type: 'submit' }, a ? 'Kaydet' : 'Yayımla');
    s.body.append(h('form.form', {
      onSubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        if (send.disabled) return;
        send.disabled = true;
        // Geçerlilik seçilen günün sonuna kadar.
        const untilAt = until.value ? (() => { const [y, m, d] = until.value.split('-').map(Number); return new Date(y, m - 1, d, 23, 59).getTime(); })() : null;
        const payload = { title: title.value, body: body.value, category: cat.value, importance: imp.value, until: untilAt };
        try {
          if (a) await api.put(`/api/announcements/${a.id}`, payload); else await api.post('/api/announcements', payload);
          s.close('replace');
          openId = null; hist.reset();
          toast(a ? 'Duyuru güncellendi.' : 'Duyuru yayımlandı. Bu kategoriyi takip edenlere bildirim gitti.');
          load();
        } catch (ex) { err.textContent = ex.message; send.disabled = false; }
      },
    },
      h('div.field', h('label', { for: 'an-title' }, 'Başlık'), title),
      h('div.form-row',
        h('div.field', h('label', { for: 'an-cat' }, 'Kategori'), cat),
        h('div.field', h('label', { for: 'an-imp' }, 'Önem derecesi'), h('p.hint', '"Önemli" ve "Dikkat" süresi dolana kadar üstte sabit durur.'), imp)),
      h('div.field', h('label', { for: 'an-body' }, 'Metin'), body),
      h('div.field', h('label', { for: 'an-until' }, 'Geçerlilik (isteğe bağlı)'), h('p.hint', 'Bu tarihten sonra duyuru sabit panodan iner ve bir hafta sonra listeden kalkar.'), until),
      h('p.fine', `Duyuru "${session.me?.publishesAs || 'Avlu'}" adıyla yayımlanır.`),
      err, send));
    title.focus();
  }

  /* ---------- adres: /duyurular/:id ---------- */
  function maybeOpen(p) {
    if (!p.id) { if (openId) { openId = null; hist.reset(); closeSheet(); } return; }
    if (openId === p.id) return;
    const a = allItems().find((x) => x.id === p.id);
    if (a) { open(a, { fromUrl: true }); return; }
    if (p.id.startsWith('okul-')) {
      // Listede yoksa (eski bağlantı): sunucu yalnızca son duyurular arasında arar.
      api.get(`/api/announcements/okul/${encodeURIComponent(p.id.slice(5))}`).then((d) => open(fromSchool(d), { fromUrl: true })).catch((e) => errorToast(e));
    } else toast('Bu duyuru kaldırılmış ya da süresi dolmuş.');
  }

  await load();
  maybeOpen(params);
  const off = onSession(() => { renderPublish(); renderFilters(); renderList(); renderFollow(); });
  return { update(p) { params = p; maybeOpen(p); }, destroy: off };
}

const searchIcon = () => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'ann-search-ico');
  s.innerHTML = '<circle cx="11" cy="11" r="6.5" fill="none"/><path d="m16 16 4.5 4.5" fill="none"/>';
  return s;
};
const clipIcon = () => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'ann-clip');
  s.innerHTML = '<path d="M20 11.5 12.2 19.3a5 5 0 0 1-7.1-7.1l8-8a3.3 3.3 0 0 1 4.7 4.7l-8 8a1.7 1.7 0 0 1-2.4-2.4L14.8 7" fill="none"/>';
  return s;
};
