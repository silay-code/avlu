import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, onSession, refreshSession, can } from '../lib/session.js';
import { ago } from '../lib/format.js';
import { sectionHead, chipGroup, errorToast, toast, lockPanel, sheet, emptyState, lockIcon, progress, closeSheet, confirmAction, reportBox } from '../ui/components.js';
import { itemArt } from '../ui/item-art.js';
import { openLogin } from '../ui/login.js';
import { panelHistory } from '../lib/router.js';
import { shrinkPhoto } from '../lib/photo.js';
import { PHOTO_MAX } from '../../shared/photo.js';

/*
 * Takas: ilan panosu herkese açık; teklif vermek ve ilan açmak katkıyla açılır.
 *
 * Bir ilanda kimin hangi düğmeyi göreceğine arayüz karar vermez: sunucu her teklif için
 * canAccept, canDecline, canWithdraw, canCancel, canConfirm bayraklarını gönderir ve aynı koşulları
 * işlem sırasında yeniden kontrol eder. Geri alınamayan işlemler (reddetme, iptal, ilanı kaldırma)
 * iki adımlıdır ve ne olacağını önceden söyler.
 */
const ICON_FOR = { Kitap: 'book', 'Ders materyali': 'calc', Elektronik: 'cable', 'Yurt ve ev': 'lamp', Spor: 'ball', 'Diğer': 'box' };

/** Teklif durumunun, onu gören kişiye göre yazımı. */
function statusText(o, viewer) {
  switch (o.status) {
    case 'pending': return 'Yanıt bekliyor';
    case 'set_aside': return 'Bekletiliyor';
    case 'accepted': return 'Kabul edildi';
    case 'done': return 'Takas tamamlandı';
    case 'withdrawn': return viewer === 'offerer' ? 'Geri çektin' : 'Geri çekildi';
    case 'declined': return viewer === 'owner' ? 'Reddettin' : 'Reddedildi';
    case 'cancelled': {
      const mine = (viewer === 'owner' && o.closedBy === 'owner') || (viewer === 'offerer' && o.closedBy === 'offerer');
      return mine ? 'Takası iptal ettin' : 'Karşı taraf takası iptal etti';
    }
    case 'closed':
      if (o.closedReason === 'other_done') return 'İlan başka bir takasla tamamlandı';
      return o.closedBy === 'moderator' ? 'İlan moderatör tarafından kaldırıldı' : 'İlan kaldırıldı';
    default: return o.status;
  }
}
const LIVE = ['pending', 'set_aside', 'accepted'];

export async function mount(root, params) {
  const el = h('div.swap-view');
  root.append(el);
  let all = [];
  let category = '';
  let openId = null;
  const hist = panelHistory('/takas');

  const gates = h('div.gates');
  const board = h('ul.flyers');
  const count = h('p.fine', { 'aria-live': 'polite' });
  const createBtn = h('button.btn.btn-c', { type: 'button', dataset: { ink: 'yellow' }, onClick: () => openCreate() });

  el.append(
    h('div.wrap', sectionHead({
      domain: 'takas', title: 'Takas',
      lead: 'Para yok. Kullanmadığın eşyayı başka bir eşya, bir ders anlatımı ya da bir çay karşılığında takasla.',
      aside: createBtn,
    })),
    h('div.wrap', gates),
    h('div.wrap.filters', chipGroup({ label: 'Kategori', options: session.rules.catalog.SWAP_CATEGORIES, onChange: (v) => { category = v; renderBoard(); } }), count),
    h('div.wrap', board));

  function renderGates() {
    const g = (id, title, desc) => {
      const a = session.access[id];
      const open = a?.ok;
      const pts = a?.checks?.find((c) => c.key === 'points');
      return h('li.gate', { class: open ? 'is-open' : 'is-locked' },
        h('p.gate-state', open ? h('span.gate-dot', { 'aria-hidden': 'true' }) : lockIcon(), open ? 'Açık' : a?.needsLogin ? 'Giriş gerekli' : 'Kilitli'),
        h('p.gate-title', title),
        h('p.gate-desc', desc),
        !open && pts && !pts.met ? progress(pts.current, pts.needed) : null,
        !open ? h('button.gate-why', { type: 'button', onClick: () => explain(id) }, a?.needsLogin ? 'Giriş yap' : 'Nasıl açılır?') : null);
    };
    fill(gates, h('ol.gate-row', { 'aria-label': 'Takasta neler yapabilirsin' },
      g('swap.view', 'Göz at', 'İlanları ve karşılığında ne istendiğini herkes görebilir.'),
      g('swap.offer', 'Teklif ver', 'Bir ilana mesajla teklif gönder. Kabul edilirse iletişim bilgileriniz karşılıklı açılır.'),
      g('swap.create', 'İlan aç', 'Kendi eşyanı rafa koy, gelen teklifler arasından seç.')));
    createBtn.textContent = can('swap.create') ? 'İlan aç' : 'İlan açma koşulları';
  }

  function explain(id) {
    if (session.access[id]?.needsLogin) return openLogin({ reason: 'Takas teklifi vermek ve ilan açmak için önce giriş yap.' });
    const s = sheet({ title: session.access[id].label, ink: 'yellow', label: 'Kilitli özellik' });
    s.body.append(lockPanel(id), h('p.fine', 'Bu koşullar sunucuda kontrol edilir; arayüzde gizli bir kısayol yoktur. Koşullar sağlandığında özellik kendiliğinden açılır.'));
  }

  async function load() {
    try { all = await api.get('/api/listings'); } catch (e) { errorToast(e); }
    renderGates(); renderBoard();
  }

  function renderBoard() {
    const items = all.filter((l) => !category || l.category === category);
    count.textContent = `${items.length} ilan`;
    fill(board, ...items.map((l) => {
      const reserved = l.status === 'reserved';
      const myLive = l.myOffer && LIVE.includes(l.myOffer.status);
      return h('li.flyer', { class: reserved ? 'is-reserved' : '' },
        h('button.flyer-btn', { type: 'button', onClick: () => open(l.id), 'aria-label': `${l.title}. Karşılığında: ${l.wants}. ${l.condition}.${reserved ? ' Ayrıldı.' : ''}` },
          h('span.flyer-art', l.photos?.length
            ? h('img.flyer-photo', { src: l.photos[0], alt: '', loading: 'lazy', decoding: 'async' })
            : itemArt(l.art?.icon || ICON_FOR[l.category])),
          h('span.flyer-body',
            h('span.flyer-cat', l.category, h('span.flyer-flags',
              reserved ? h('b.tag.tag-reserved', 'Ayrıldı') : null,
              l.isMine ? h('b.tag.tag-ink', 'Senin ilanın') : myLive ? h('b.tag.tag-ink', 'Teklifin var') : null)),
            h('span.flyer-title', l.title),
            h('span.flyer-cond', `${l.condition}. ${l.owner.name}, ${l.owner.dept}.`),
            l.offerCount ? h('span.flyer-offers', `${l.offerCount} bekleyen teklif`) : null,
            h('span.flyer-wants', h('b', 'Karşılığında'), l.wants))));
    }));
    if (!items.length) board.append(h('li', emptyState('Bu kategoride şu an ilan yok.')));
  }

  /* ---------- İlan paneli ---------- */
  async function open(id, { fromUrl = false } = {}) {
    openId = id;
    const s = sheet({ title: 'İlan', ink: 'yellow', label: 'Takas', onClose: () => { openId = null; hist.closedByUser(); } });
    hist.opened(`/takas/${id}`, { fromUrl });
    let l;
    try { l = await api.get(`/api/listings/${id}`); } catch (e) { errorToast(e); s.close(); return; }
    let busy = false;

    const refresh = async () => {
      try { l = await api.get(`/api/listings/${id}`); render(); }
      catch (e) { errorToast(e); s.close(); }
      load();
    };
    /** Sunucuya bir işlem gönderir; bitince ilanı, puanları ve panoyu tazeler. Çift tıklamaya karşı kilitli. */
    const act = async (fn, msg, opts = {}) => {
      if (busy) return;
      busy = true;
      try {
        const r = await fn();
        toast(msg, { award: r?.award || undefined });
        await refreshSession();
        if (opts.closeAfter) { s.close(); load(); return; }
        await refresh();
      } catch (e) {
        errorToast(e);
        await refresh(); // başka bir işlem durumu değiştirmiş olabilir: güncel hâli göster
      } finally { busy = false; }
    };

    let editing = false;
    const render = () => {
      s.setTitle(l.title);
      if (editing) { fill(s.body, editForm()); return; }
      fill(s.body,
        h('div.listing-head', h('div.listing-art', l.photos?.length ? gallery() : itemArt(l.art?.icon || ICON_FOR[l.category])),
          h('dl.listing-facts',
            h('div', h('dt', 'Karşılığında'), h('dd', l.wants)),
            h('div', h('dt', 'Durumu'), h('dd', l.condition)),
            h('div', h('dt', 'Kategori'), h('dd', l.category)),
            h('div', h('dt', 'İlan sahibi'), h('dd', `${l.owner.name}, ${l.owner.dept} (${l.owner.level})`)),
            h('div', h('dt', 'Eklendi'), h('dd', ago(l.createdAt), l.editedAt ? `, düzenlendi ${ago(l.editedAt)}` : '')))),
        l.status === 'reserved' ? h('p.swap-banner', 'Bu ilan için bir teklif kabul edildi; takasın gerçekleşmesi bekleniyor.') : null,
        l.status === 'done' ? h('p.swap-banner', 'Bu takas tamamlandı.') : null,
        l.desc ? h('p.prose', l.desc) : null,
        l.isMine ? ownerSection() : visitorSection(),
        h('p.fine', 'Teklif kabul edilince ikiniz uygulama içinde mesajlaşabilirsiniz; iletişim bilgileri de yalnızca iki tarafa görünür. Takas iki taraf da onayladığında tamamlanır; ikinize de 10 puan.'),
        !l.isMine && session.me && l.status !== 'done' ? reportBox('listing', l.id) : null);
    };

    /* Fotoğraflar: büyük görünüm ve birden fazlaysa altında küçük resimler */
    const gallery = () => {
      const n = l.photos.length;
      const alt = (i) => n > 1 ? `${l.title}, fotoğraf ${i + 1}/${n}` : l.title;
      const main = h('img.listing-photo', { src: l.photos[0], alt: alt(0), decoding: 'async' });
      if (n === 1) return main;
      const thumbs = l.photos.map((src, i) => h('button.photo-thumb', {
        type: 'button', 'aria-label': `${i + 1}. fotoğrafı göster`, 'aria-pressed': i === 0 ? 'true' : 'false',
        onClick: (e) => {
          main.src = src; main.alt = alt(i);
          for (const b of e.currentTarget.parentElement.children) b.setAttribute('aria-pressed', b === e.currentTarget ? 'true' : 'false');
        },
      }, h('img', { src, alt: '', loading: 'lazy' })));
      return h('div.listing-gallery', main, h('div.photo-thumbs', thumbs));
    };

    /* İlan sahibinin gördüğü */
    const ownerSection = () => {
      const offers = l.offers || [];
      const live = offers.filter((o) => LIVE.includes(o.status)).sort((a, b) => LIVE.indexOf(b.status) - LIVE.indexOf(a.status));
      const past = offers.filter((o) => !LIVE.includes(o.status));
      return h('section.offers',
        h('h3.sub-title', live.length ? `Teklifler (${live.length})` : 'Teklifler'),
        live.length ? h('ol.offer-list', live.map((o) => offerCard(o, 'owner'))) : h('p.empty', l.status === 'done' ? 'Takas tamamlandı.' : past.length ? 'Şu an açık teklif yok. Yeni teklifler burada görünür.' : 'Henüz teklif gelmedi. Gelen teklifler burada görünür.'),
        past.length ? h('details.past-offers', h('summary', `Kapanan teklifler (${past.length})`), h('ol.offer-list', past.map((o) => offerCard(o, 'owner')))) : null,
        l.canEdit ? h('div.owner-tools', h('button.btn.btn-quiet', { type: 'button', onClick: () => { editing = true; render(); s.body.querySelector('input')?.focus(); } }, 'İlanı düzenle'),
          offers.some((o) => o.status === 'pending') ? h('p.fine', 'Düzenlersen bekleyen teklif sahiplerine ilanın güncellendiği bildirilir.') : null) : null,
        l.canRemove ? h('div.danger-zone', confirmAction({
          label: 'İlanı kaldır',
          question: l.status === 'reserved'
            ? 'İlan panodan kaldırılır, kabul ettiğin takas iptal olur ve bekleyen teklifler kapanır. Bu geri alınamaz.'
            : 'İlan panodan kaldırılır ve bekleyen teklifler kapanır. Bu geri alınamaz.',
          confirmLabel: 'Evet, ilanı kaldır',
          onConfirm: () => act(() => api.post(`/api/listings/${l.id}/remove`), 'İlanın kaldırıldı.', { closeAfter: true }),
        })) : null);
    };

    /* İlan sahibi açık ilanı düzenler (fotoğraflar değişmez). */
    const editForm = () => {
      const err = h('p.form-error', { role: 'alert' });
      const send = h('button.btn.btn-ink', { type: 'submit' }, 'Kaydet');
      const sel = (id, name, list, value) => h('select.select', { id, name }, list.map((c) => h('option', { value: c, selected: c === value }, c)));
      const desc = h('textarea.textarea', { id: 'le-desc', name: 'desc', maxlength: '600' });
      desc.value = l.desc || '';
      const f = h('form.form', {
        onSubmit: async (e) => {
          e.preventDefault(); err.textContent = '';
          if (send.disabled) return;
          send.disabled = true;
          try {
            l = await api.put(`/api/listings/${id}`, Object.fromEntries(new FormData(f)));
            editing = false; toast('İlanın güncellendi.'); render(); load();
          } catch (ex) { err.textContent = ex.message; send.disabled = false; }
        },
        onKeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editing = false; render(); } },
      },
        h('div.field', h('label', { for: 'le-title' }, 'Ne veriyorsun?'), h('input.input', { id: 'le-title', name: 'title', required: true, minlength: '3', maxlength: '70', value: l.title })),
        h('div.form-row',
          h('div.field', h('label', { for: 'le-cat' }, 'Kategori'), sel('le-cat', 'category', session.rules.catalog.SWAP_CATEGORIES, l.category)),
          h('div.field', h('label', { for: 'le-cond' }, 'Durumu'), sel('le-cond', 'condition', ['Yeni gibi', 'İyi', 'Kullanılmış'], l.condition))),
        h('div.field', h('label', { for: 'le-wants' }, 'Karşılığında ne istersin?'), h('input.input', { id: 'le-wants', name: 'wants', required: true, minlength: '2', maxlength: '120', value: l.wants })),
        h('div.field', h('label', { for: 'le-desc' }, 'Açıklama'), desc),
        err,
        h('div.confirm-actions', send, h('button.btn.btn-quiet', { type: 'button', onClick: () => { editing = false; render(); } }, 'Vazgeç')));
      return f;
    };

    /* Ziyaretçinin ya da teklif verenin gördüğü */
    const visitorSection = () => {
      const o = l.myOffer;
      if (o && LIVE.includes(o.status)) return h('section.offers', h('h3.sub-title', 'Teklifin'), h('ol.offer-list', offerCard(o, 'offerer')));
      const parts = [];
      if (o) parts.push(h('section.offers', h('h3.sub-title', 'Önceki teklifin'), h('ol.offer-list', offerCard(o, 'offerer'))));
      if (l.status === 'done') return h('div.visitor', parts);
      if (!can('swap.offer')) {
        parts.push(lockPanel('swap.offer', { onLogin: () => openLogin({ reason: 'Teklif vermek için giriş yap.', then: () => open(id) }) }));
      } else if (l.offerBlock) {
        parts.push(h('p.empty', l.offerBlock));
      } else {
        parts.push(offerForm(!!o));
      }
      return h('div.visitor', parts);
    };

    const offerForm = (again) => {
      const ta = h('textarea.textarea', { id: 'offer-msg', maxlength: '300', required: true, minlength: '5', placeholder: 'Ör. Karşılığında organik kimya kitabımı verebilirim. Bu hafta kütüphanedeyim.' });
      const err = h('p.form-error', { role: 'alert' });
      const btn = h('button.btn.btn-ink', { type: 'submit' }, 'Teklif gönder');
      return h('form.form', {
        onSubmit: async (e) => {
          e.preventDefault(); err.textContent = '';
          if (busy) return;
          busy = true; btn.disabled = true;
          try { l = await api.post(`/api/listings/${id}/offers`, { message: ta.value }); toast('Teklifin gönderildi.'); render(); load(); }
          catch (ex) { err.textContent = ex.message; btn.disabled = false; }
          finally { busy = false; }
        },
      }, h('div.field', h('label', { for: 'offer-msg' }, again ? 'Yeni teklif' : 'Teklifin'), h('p.hint', 'Ne önerdiğini ve ne zaman buluşabileceğini yaz.'), ta), err, btn);
    };

    /* Bir teklif kartı: durum, mesaj, iletişim ve o kişiye açık işlemler */
    const offerCard = (o, viewer) => {
      const isOwner = viewer === 'owner';
      const who = isOwner ? `${o.from.name}, ${o.from.dept}` : 'Senin teklifin';
      const accepted = o.status === 'accepted';
      const actions = [];
      if (o.canAccept) actions.push(h('button.btn.btn-ink', { type: 'button', onClick: () => act(() => api.post(`/api/offers/${o.id}/accept`), 'Teklifi kabul ettin. İletişim bilgileri ikinize de açıldı.') }, 'Kabul et'));
      if (o.canDecline) actions.push(confirmAction({
        label: 'Reddet', question: 'Teklif reddedilir ve bu kişi ilana yeniden teklif veremez.', confirmLabel: 'Evet, reddet',
        onConfirm: () => act(() => api.post(`/api/offers/${o.id}/decline`), 'Teklifi reddettin.'),
      }));
      if (o.canWithdraw) actions.push(confirmAction({
        label: 'Teklifi geri çek', question: 'Teklifin geri çekilir. İlan açık olduğu sürece yeniden teklif verebilirsin.', confirmLabel: 'Evet, geri çek',
        onConfirm: () => act(() => api.post(`/api/offers/${o.id}/withdraw`), 'Teklifini geri çektin.'),
      }));
      return h('li.offer', { dataset: { status: o.status } },
        h('p.offer-from', h('span', who), h('span.offer-status', statusText(o, viewer))),
        h('p.offer-msg', o.message),
        o.status === 'set_aside' ? h('p.fine', isOwner
          ? 'Kabul ettiğin takas iptal olursa bu teklif yeniden yanıt bekler.'
          : 'İlan sahibi başka bir teklifi kabul etti. O takas iptal olursa teklifin yeniden yanıt bekler.') : null,
        o.contact ? h('div.contact-box',
          h('p.contact-label', isOwner ? 'Takas yapacağın kişi' : 'İlan sahibi'),
          h('p', h('b', o.contact.name), ' ', h('span.email', o.contact.email)),
          accepted ? h('p.fine', confirmLine(o)) : null) : null,
        o.canMessage || o.messageCount ? swapThread(o) : null,
        accepted && o.canConfirm ? h('div.offer-actions', h('button.btn.btn-c', {
          type: 'button', dataset: { ink: 'yellow' },
          onClick: () => act(async () => {
            const r = await api.post(`/api/offers/${o.id}/confirm`);
            return { award: r.award };
          }, o.confirmedCount === 1 ? 'Takası onayladın. Takas tamamlandı.' : 'Takası onayladın. Karşı tarafın onayı bekleniyor.'),
        }, 'Takas gerçekleşti, onayla')) : null,
        actions.length ? h('div.offer-actions', actions) : null,
        o.canCancel ? h('div.offer-actions.is-quiet', confirmAction({
          label: 'Takası iptal et',
          question: isOwner
            ? 'Takas iptal olur, ilan yeniden teklif almaya açılır ve bekletilen teklifler geri döner. Bu kişi ilana yeniden teklif veremez.'
            : 'Takas iptal olur ve ilan yeniden teklif almaya açılır. İstersen sonra yeniden teklif verebilirsin.',
          confirmLabel: 'Evet, iptal et',
          onConfirm: () => act(() => api.post(`/api/offers/${o.id}/cancel`), 'Takası iptal ettin.'),
        })) : null);
    };

    /* Takas mesajları: yalnızca iki taraf görür; takas kapanınca salt okunur. Yazılan taslak yeniden çizimde kaybolmaz. */
    const drafts = new Map();
    const swapThread = (o) => {
      const box = h('section.swap-thread', { 'aria-label': 'Takas mesajları' }, h('p.fine', 'Mesajlar yükleniyor…'));
      const load = async () => {
        try { paint(await api.get(`/api/offers/${o.id}/messages`)); }
        catch (e) { fill(box, h('p.fine', e.message)); }
      };
      const paint = (r) => {
        const list = r.messages.length
          ? h('ol.swap-msgs', r.messages.map((m) => (m.removed
            ? h('li.swap-msg.is-removed', h('p.fine', 'Bu mesaj kaldırıldı.'))
            : h('li.swap-msg', { class: m.isMine ? 'is-mine' : '' },
              h('p.swap-msg-meta', m.isMine ? 'Sen' : m.author.name, h('span', ago(m.createdAt))),
              h('p.swap-msg-body', m.body),
              !m.isMine ? reportBox('swap_message', m.id, { corner: true }) : null))))
          : h('p.fine', r.open ? 'Henüz mesaj yok. Buluşma yerini ve saatini buradan konuşabilirsiniz.' : 'Bu takasta mesaj yazılmadı.');
        let form = null;
        if (r.open) {
          const ta = h('textarea.textarea', { rows: '2', maxlength: '500', 'aria-label': 'Mesajın', placeholder: 'Ör. Yarın 12.30 kütüphane girişi olur mu?' });
          ta.value = drafts.get(o.id) || '';
          ta.addEventListener('input', () => drafts.set(o.id, ta.value));
          const err = h('p.form-error', { role: 'alert' });
          const send = h('button.btn.btn-ink', { type: 'submit' }, 'Gönder');
          form = h('form.swap-msg-form', {
            onSubmit: async (e) => {
              e.preventDefault(); err.textContent = '';
              if (send.disabled) return;
              send.disabled = true;
              try { const nr = await api.post(`/api/offers/${o.id}/messages`, { body: ta.value }); drafts.delete(o.id); paint(nr); box.querySelector('textarea')?.focus(); }
              catch (ex) { err.textContent = ex.message; send.disabled = false; }
            },
          }, ta, err, h('div.swap-msg-actions', send, h('button.text-link', { type: 'button', onClick: load }, 'Yenile')));
        }
        fill(box, h('h4.swap-thread-title', 'Mesajlar'), list, form,
          r.open ? h('p.fine', 'Mesajları yalnızca ikiniz görürsünüz. Telefon numarası paylaşmak zorunda değilsin; buluşmayı kampüste, kalabalık bir yerde yap.') : null);
        const ol = box.querySelector('.swap-msgs');
        if (ol) ol.scrollTop = ol.scrollHeight;
      };
      load();
      return box;
    };

    const confirmLine = (o) => {
      if (o.confirmedByMe) return 'Takasın gerçekleştiğini onayladın. Karşı tarafın onayı bekleniyor.';
      if (o.confirmedCount === 1) return 'Karşı taraf takasın gerçekleştiğini onayladı. Sen de onaylayınca takas tamamlanır.';
      return 'Buluşup takası yaptıktan sonra ikiniz de onaylayın.';
    };

    render();
  }

  /* ---------- Yeni ilan ---------- */
  function openCreate() {
    if (!can('swap.create')) return explain('swap.create');
    const s = sheet({ title: 'Yeni ilan', ink: 'yellow', label: 'Takas' });
    const err = h('p.form-error', { role: 'alert' });
    const cats = session.rules.catalog.SWAP_CATEGORIES;
    const btn = h('button.btn.btn-ink', { type: 'submit' }, 'İlanı yayınla');

    /* Fotoğraflar tarayıcıda küçültülür (uzun kenar 1280 px, JPEG); konum gibi EXIF bilgileri de böylece silinir. */
    let photos = [];
    let shrinking = 0;
    const photoErr = h('p.form-error', { role: 'alert' });
    const photoList = h('ul.photo-picks');
    const fileInput = h('input.sr-only', {
      id: 'l-photos', type: 'file', accept: 'image/jpeg,image/png,image/webp,image/heic,image/*', multiple: true,
      onChange: async (e) => {
        const files = [...e.currentTarget.files];
        e.currentTarget.value = '';
        photoErr.textContent = '';
        const room = PHOTO_MAX - photos.length;
        if (files.length > room) photoErr.textContent = `En fazla ${PHOTO_MAX} fotoğraf ekleyebilirsin; ilk ${room} tanesi eklendi.`;
        shrinking += 1; renderPhotos();
        for (const file of files.slice(0, Math.max(room, 0))) {
          try { photos.push(await shrinkPhoto(file)); }
          catch (ex) { photoErr.textContent = `${file.name}: ${ex.message}`; }
          renderPhotos();
        }
        shrinking -= 1; renderPhotos();
      },
    });
    const pickBtn = h('label.btn.btn-quiet.photo-pick', { for: 'l-photos' }, 'Fotoğraf seç');
    function renderPhotos() {
      fill(photoList, photos.map((src, i) => h('li.photo-pick-item',
        h('img', { src, alt: `${i + 1}. fotoğraf` }),
        h('button.photo-remove', { type: 'button', 'aria-label': `${i + 1}. fotoğrafı kaldır`, onClick: () => { photos.splice(i, 1); renderPhotos(); } }, '×'))));
      pickBtn.hidden = photos.length >= PHOTO_MAX;
      pickBtn.textContent = shrinking ? 'Hazırlanıyor…' : photos.length ? 'Fotoğraf ekle' : 'Fotoğraf seç';
      btn.disabled = shrinking > 0;
    }
    renderPhotos();

    const f = h('form.form', {
      onSubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        if (shrinking) return;
        btn.disabled = true;
        const body = Object.fromEntries(new FormData(e.currentTarget));
        delete body.photos;
        body.art = { icon: ICON_FOR[body.category] };
        body.photos = photos;
        try { const l = await api.post('/api/listings', body); s.close('replace'); toast('İlanın rafta.'); await load(); open(l.id); }
        catch (ex) { err.textContent = ex.message; btn.disabled = false; }
      },
    },
      h('div.field', h('label', { for: 'l-title' }, 'Ne veriyorsun?'), h('input.input', { id: 'l-title', name: 'title', required: true, minlength: '3', maxlength: '70', placeholder: 'Ör. Fizik 1 ders kitabı' })),
      h('div.form-row',
        h('div.field', h('label', { for: 'l-cat' }, 'Kategori'), h('select.select', { id: 'l-cat', name: 'category' }, cats.map((c) => h('option', { value: c }, c)))),
        h('div.field', h('label', { for: 'l-cond' }, 'Durumu'), h('select.select', { id: 'l-cond', name: 'condition' }, ['Yeni gibi', 'İyi', 'Kullanılmış'].map((c) => h('option', { value: c }, c))))),
      h('div.field', h('label', { for: 'l-wants' }, 'Karşılığında ne istersin?'), h('p.hint', 'Para ve ücretli hizmet istenemez.'), h('input.input', { id: 'l-wants', name: 'wants', required: true, minlength: '2', maxlength: '120', placeholder: 'Ör. Kulaklık, bir ders anlatımı ya da her şeye açığım' })),
      h('div.field', h('label', { for: 'l-desc' }, 'Açıklama'), h('p.hint', 'İsteğe bağlı. Kusurları ve teslim yerini yazmak güven verir.'), h('textarea.textarea', { id: 'l-desc', name: 'desc', maxlength: '600' })),
      h('div.field',
        h('span.label', 'Fotoğraflar'),
        h('p.hint', `İsteğe bağlı, en fazla ${PHOTO_MAX}. Fotoğraf eklemezsen ilan kategorisine göre bir çizimle görünür. Yüzlerin ve kişisel bilgilerin görünmemesine dikkat et.`),
        photoList, fileInput, pickBtn, photoErr),
      h('p.fine', 'Aynı anda en fazla 3 etkin ilanın olabilir.'),
      err,
      btn);
    s.body.append(f);
  }

  await load();
  const off = onSession(() => load());
  const maybeOpen = (p) => {
    if (!p.id) { if (openId) { openId = null; hist.reset(); closeSheet(); } return; }
    if (openId !== p.id) open(p.id, { fromUrl: true });
  };
  maybeOpen(params);
  return { update(p) { params = p; maybeOpen(p); }, destroy: off };
}
