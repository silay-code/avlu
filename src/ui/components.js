import { h, announce, reduced, fill, svg } from '../lib/dom.js';
import { href } from '../lib/router.js';
import { session } from '../lib/session.js';
import { ApiErr, api } from '../lib/api.js';

export const DOMAIN = {
  etkinlik: { name: 'Etkinlikler', short: 'Etkinlik', ink: 'pink', path: '/etkinlikler' },
  duyuru: { name: 'Duyurular', short: 'Duyuru', ink: 'blue', path: '/duyurular' },
  takas: { name: 'Takas', short: 'Takas', ink: 'yellow', path: '/takas' },
  yardim: { name: 'Yardımlaşma', short: 'Yardım', ink: 'green', path: '/yardim' },
  civar: { name: 'Civar', short: 'Civar', ink: 'orange', path: '/civar' },
  avlu: { name: 'Avlu', short: 'Avlu', ink: 'ink', path: '/' },
};

export const link = (path, attrs, ...children) =>
  h('a', { href: href(path), 'data-link': true, 'data-path': path, ...attrs }, ...children);

/* ---------- Yan panel (dialog) ---------- */
let openSheet = null;
export function sheet({ title, ink = 'ink', onClose, wide = false, label }) {
  if (openSheet) openSheet.close('replace');
  const body = h('div.sheet-body');
  const closeBtn = h('button.sheet-close', { type: 'button', 'aria-label': 'Kapat' }, 'Kapat');
  const heading = h('h2.sheet-title', { id: 'sheet-title' }, title || '');
  const dlg = h('dialog.sheet', { 'aria-labelledby': 'sheet-title', dataset: { ink }, class: wide ? 'is-wide' : '' },
    h('div.sheet-panel',
      h('header.sheet-head', label ? h('span.sheet-label', label) : null, closeBtn),
      heading,
      body));
  document.body.append(dlg);
  let closedBy = null;
  const close = (why = 'user') => {
    if (!dlg.open) return;
    closedBy = why;
    dlg.classList.add('is-leaving');
    const done = () => { dlg.close(); dlg.remove(); };
    if (reduced()) done(); else setTimeout(done, 280);
    if (openSheet?.dlg === dlg) openSheet = null;
    if (why !== 'replace') onClose?.();
  };
  closeBtn.addEventListener('click', () => close());
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  dlg.showModal();
  requestAnimationFrame(() => dlg.classList.add('is-in'));
  openSheet = { dlg, close };
  return { dlg, body, heading, close, setTitle: (t) => (heading.textContent = t) };
}
export const closeSheet = () => openSheet?.close('replace');

/* ---------- Bildirim: katkı damgası ---------- */
export const RULE_INK = { event_checkin: 'pink', event_full: 'pink', help_resolved: 'green', answer_accepted: 'green', note_useful: 'green', swap_completed: 'yellow', place_published: 'orange', tip_useful: 'orange', place_fix: 'orange', task: 'ink', reversal: 'ink' };
export function toast(message, { award, tone } = {}) {
  // Açık bir panel varsa bildirim onun içine yazılır; aksi hâlde modal katmanın altında kalırdı.
  const layer = document.querySelector('dialog[open]:not(.is-leaving)') || document.body;
  let host = layer.querySelector(':scope > .toasts');
  if (!host) { host = h('div.toasts'); layer.append(host); }
  const ink = award ? RULE_INK[award.rule] || 'ink' : 'ink';
  const t = h('div.toast', { dataset: { ink, tone: tone || '' }, class: award?.note ? 'has-note' : '' },
    award ? h('span.stamp', { 'aria-hidden': 'true' }, pointsLabel(award.points)) : null,
    h('p', message),
    award?.note ? h('p.toast-note', award.note) : null);
  // En fazla iki bildirim: arka arkaya yapılan işlemlerde bildirimler içeriği örtmesin.
  while (host.children.length >= 2) host.firstElementChild.remove();
  host.append(t);
  announce(message + (award?.note ? ' ' + award.note : ''));
  requestAnimationFrame(() => t.classList.add('is-in'));
  setTimeout(() => { t.classList.remove('is-in'); setTimeout(() => t.remove(), 400); }, award?.note ? 6500 : 4200);
}

export function errorToast(e) {
  const msg = e instanceof ApiErr ? e.message : 'Bağlantı kurulamadı. İnternet bağlantını kontrol edip tekrar dene.';
  toast(msg, { tone: 'error' });
}

/* ---------- Kilit açıklaması ---------- */
/**
 * Bir özelliğin neden kapalı olduğunu ve nasıl açılacağını gösterir.
 * Kararı sunucu verir (session.access); bu bileşen yalnızca açıklar.
 */
export function lockPanel(featureId, { compact = false, onLogin } = {}) {
  const a = session.access[featureId];
  if (!a || a.ok) return null;
  const f = session.rules?.features?.[featureId];
  if (a.suspended) {
    const until = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(a.suspendedUntil);
    return h('div.lock', { dataset: { kind: 'suspended' } },
      h('p.lock-title', lockIcon(), f?.label || 'Bu özellik'),
      h('p.lock-why', `Hesabın ${until} tarihine kadar moderatör kararıyla askıda. Bu sürede yeni içerik ve teklif açamazsın; süren takaslarını tamamlayabilir, kendi içeriğini silebilirsin.`),
      link('/ben', { class: 'text-link' }, 'Kararı ve itiraz yolunu gör'));
  }
  if (a.needsLogin) {
    return h('div.lock', { dataset: { kind: 'login' } },
      h('p.lock-title', lockIcon(), f?.label || 'Bu özellik'),
      h('p.lock-why', 'Bu işlem öğrenci hesabıyla yapılıyor. Giriş yaptığında hemen açılır.'),
      h('button.btn.btn-ink', { type: 'button', onClick: () => onLogin?.() }, 'Öğrenci hesabınla gir'));
  }
  return h('div.lock', { dataset: { kind: 'earned' }, class: compact ? 'is-compact' : '' },
    h('p.lock-title', lockIcon(), f?.label || 'Bu özellik'),
    !compact && a.reason ? h('p.lock-why', a.reason) : null,
    h('ul.lock-checks', a.checks.map((c) => h('li', { class: c.met ? 'is-met' : '' },
      h('span.check-mark', { 'aria-hidden': 'true' }, c.met ? '✓' : ''),
      h('span.check-label', c.label, h('span.sr-only', c.met ? ' (tamam)' : ' (eksik)')),
      c.key === 'points' && !c.met ? progress(c.current, c.needed) : null,
      c.key === 'age' && !c.met ? h('span.check-sub', `Hesabın ${c.current} günlük`) : null,
    ))),
    compact ? null : h('p.lock-how', 'Puanı etkinliklere katılarak ve Yardımlaşma\'da başkalarına destek olarak kazanırsın. ',
      link('/ben', { class: 'text-link' }, 'Katkı kuralları'), '.'));
}

export function progress(current, needed) {
  const pct = Math.min(100, Math.round((current / needed) * 100));
  return h('span.progress', { role: 'img', 'aria-label': `${current} / ${needed} puan` },
    h('span.progress-bar', h('span.progress-fill', { style: { width: pct + '%' } })),
    h('span.progress-text', `${current} / ${needed}`));
}

export const lockIcon = () => h('span.lock-icon', { 'aria-hidden': 'true' });

/* ---------- Etkinliği haritada göster ---------- */
export const mapIcon = () => svg('<svg class="map-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 4 3 6.5v13L9 17l6 2.5 6-2.5v-13L15 4 9 6.5" fill="none"/><path d="M9 4v13M15 4v15.5" fill="none"/></svg>');
/**
 * Civar haritasında etkinliğin yerine giden bağlantı. Sunucu yeri bir binayla ya da mekânla eşleştiremediyse
 * (ev.loc yoksa) hiç gösterilmez. compact: takvim satırları için yalnızca simge.
 */
export function mapButton(ev, { compact = false, className = '' } = {}) {
  if (!ev?.loc) return null;
  return link(`/civar/etkinlik/${ev.slug}`, {
    class: ['btn', 'btn-quiet', 'ev-map-btn', compact ? 'is-compact' : '', className].filter(Boolean).join(' '),
    'aria-label': `${ev.title}: haritada göster (${ev.loc.name})`,
    title: compact ? `Haritada göster: ${ev.loc.name}` : null,
  }, mapIcon(), compact ? null : h('span', 'Haritada göster'));
}

/* ---------- Bölüm başlığı ---------- */
export function sectionHead({ domain, title, lead, aside }) {
  const d = DOMAIN[domain];
  return h('header.section-head', { dataset: { ink: d.ink } },
    h('div.section-head-text',
      h('p.section-kicker', h('span.ink-dot', { 'aria-hidden': 'true' }), d.name),
      h('h1.section-title', title),
      lead ? h('p.section-lead', lead) : null),
    aside || null);
}

export function emptyState(text, action) {
  return h('div.empty', h('p', text), action || null);
}

export function chipGroup({ label, options, value, onChange, name }) {
  const group = h('div.chips', { role: 'radiogroup', 'aria-label': label });
  const all = [{ value: '', label: 'Tümü' }, ...options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o))];
  const render = (v) => {
    fill(group, ...all.map((o) => h('button.chip', {
      type: 'button', role: 'radio', 'aria-checked': String(o.value === v), tabindex: o.value === v ? '0' : '-1',
      onClick: () => { render(o.value); onChange(o.value); },
      onKeydown: (e) => {
        const i = all.findIndex((x) => x.value === o.value);
        const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
        if (n == null) return;
        e.preventDefault();
        const next = all[(n + all.length) % all.length];
        render(next.value); onChange(next.value);
        group.querySelector('[aria-checked="true"]')?.focus();
      },
    }, o.label)));
  };
  render(value || '');
  group.dataset.name = name || '';
  return group;
}

/** Puan etiketi: +20, −30 ya da sınıra takıldıysa ✓ */
export const pointsLabel = (p) => (p > 0 ? `+${p}` : p < 0 ? `−${Math.abs(p)}` : '✓');

/* ---------- İki adımlı onay ---------- */
/**
 * Geri alınamayan işlemler için: düğmeye basınca yerinde bir soru açılır ve ne olacağını söyler.
 * Tarayıcının confirm() penceresi kullanılmaz; odak onay düğmesine geçer, Vazgeç ile geri döner.
 */
export function confirmAction({ label, question, confirmLabel, onConfirm }) {
  const wrap = h('div.confirm-wrap');
  const trigger = h('button.btn.btn-quiet', { type: 'button', onClick: () => ask() }, label);
  const ask = () => {
    const yes = h('button.btn.btn-danger', { type: 'button', onClick: async () => { yes.disabled = true; no.disabled = true; await onConfirm(); } }, confirmLabel);
    const no = h('button.btn.btn-quiet', { type: 'button', onClick: () => { fill(wrap, trigger); trigger.focus(); } }, 'Vazgeç');
    fill(wrap, h('div.confirm-box', { role: 'group', 'aria-label': label }, h('p', question), h('div.confirm-actions', yes, no)));
    yes.focus();
  };
  fill(wrap, trigger);
  return wrap;
}

/* ---------- Şikâyet ---------- */
const flagIcon = () => svg('<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 14.5V2"/><path d="M3.5 2.5h8.5l-1.8 3.2 1.8 3.3H3.5"/></svg>');

/**
 * Kurallara aykırı içerik için yerinde açılan şikâyet formu. Şikâyet moderatörlere gider;
 * içerik sahibine kimin şikâyet ettiği gösterilmez.
 * corner: yorum ve not kartlarında yalnızca bayrak simgesi, kartın sağ üst köşesinde (kart `position: relative` olmalı).
 * Form açılınca kartın altında tam genişlikte görünür.
 */
export function reportBox(targetType, targetId, { corner = false } = {}) {
  const wrap = h('div.report-wrap', { class: corner ? 'is-corner' : '' });
  const reasons = session.rules?.catalog?.REPORT_REASONS || {};
  const trigger = h('button.report-btn', { type: 'button', 'aria-label': 'Şikâyet et', title: 'Kurallara aykırı mı? Şikâyet et', onClick: () => openForm() },
    flagIcon(), corner ? null : h('span', 'Şikâyet et'));
  const close = () => { wrap.classList.remove('is-open'); fill(wrap, trigger); trigger.focus(); };
  const openForm = () => {
    wrap.classList.add('is-open');
    const name = `reason-${targetType}-${targetId}`;
    const err = h('p.form-error', { role: 'alert' });
    const note = h('textarea.textarea', { id: `${name}-note`, maxlength: '300', rows: '2', placeholder: 'İsteğe bağlı: neyin yanlış olduğunu kısaca yaz.' });
    const send = h('button.btn.btn-ink', { type: 'submit' }, 'Şikâyeti gönder');
    const form = h('form.report-form', {
      onSubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        const reason = form.querySelector(`input[name="${name}"]:checked`)?.value;
        if (!reason) { err.textContent = 'Bir neden seç.'; return; }
        send.disabled = true;
        try {
          await api.post('/api/reports', { targetType, targetId, reason, note: note.value });
          fill(wrap, h('p.report-done', 'Şikâyetin moderatörlere iletildi. Kimin şikâyet ettiği içerik sahibine gösterilmez.'));
        } catch (ex) { err.textContent = ex.message; send.disabled = false; }
      },
    },
      h('fieldset.report-reasons', h('legend.label', 'Neden şikâyet ediyorsun?'),
        Object.entries(reasons).map(([k, v]) => h('label.check', h('input', { type: 'radio', name, value: k }), h('span', v)))),
      h('div.field', h('label', { for: `${name}-note` }, 'Açıklama'), note),
      err,
      h('div.confirm-actions', send, h('button.btn.btn-quiet', { type: 'button', onClick: close }, 'Vazgeç')));
    fill(wrap, form);
    form.querySelector('input')?.focus();
  };
  fill(wrap, trigger);
  return wrap;
}
