import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, onSession } from '../lib/session.js';
import { dayLabel, time } from '../lib/format.js';
import { sectionHead, chipGroup, confirmAction, emptyState, errorToast, toast, link } from '../ui/components.js';
import { openLogin } from '../ui/login.js';
import { STATUS } from '../ui/attendance.js';
import { LOCATIONS } from '../../shared/checkin.js';

/* Etkinlik sahibinin yoklama sonuçları: sayılar, katılımcı satırları, onay ve kesinleştirme. */
const METHOD = { qr: 'QR', giris: 'Giriş', giris_cikis: 'Giriş ve çıkış' };

export async function mount(root, params) {
  const el = h('div.wrap.att-view', { dataset: { ink: 'pink' } });
  // Satır kararları ekranda zaten görünür; balon onay düğmelerini örtmesin diye yalnızca ekran okuyucuya söylenir.
  const live = h('p.sr-only', { role: 'status' });
  root.append(el, live);
  let d = null, filter = '', rejecting = null, dead = false;

  const load = async () => {
    if (!session.me) {
      return fill(el, sectionHead({ domain: 'etkinlik', title: 'Yoklama', lead: 'Sonuçları görmek için etkinliğin sahibi olan hesapla giriş yap.' }),
        h('button.btn.btn-ink', { type: 'button', onClick: () => openLogin() }, 'Giriş yap'));
    }
    try {
      const ev = await api.get(`/api/events/${encodeURIComponent(params.id)}`);
      d = await api.get(`/api/events/${ev.id}/attendance`);
      if (!dead) render();
    } catch (e) {
      fill(el, sectionHead({ domain: 'etkinlik', title: 'Yoklama' }), emptyState(e.message, link('/etkinlikler', { class: 'btn btn-quiet' }, 'Etkinliklere dön')));
    }
  };
  const act = async (path, body, message) => {
    try { d = await api.post(`/api/events/${d.event.id}/attendance/${path}`, body); if (message) live.textContent = message; if (path === 'finalize') toast(message); }
    catch (e) { errorToast(e); }
    if (!dead) render();
  };

  const canDecide = () => d.ended && !d.finalizedAt;
  const shown = () => d.rows.filter((r) => !filter || (filter === 'pending' ? r.status === 'pending' : r.flags.length));

  function locText(r) {
    if (!r.loc) return null;
    if (r.exitLoc && r.exitLoc !== r.entryLoc) return `Konum: girişte ${LOCATIONS[r.entryLoc]}, çıkışta ${LOCATIONS[r.exitLoc]}`;
    return `Konum: ${LOCATIONS[r.loc]}`;
  }

  function rejectForm(r) {
    const input = h('input.input', { id: `why-${r.id}`, maxlength: '200', placeholder: 'Ör. Etkinlikte görmedim' });
    const close = () => { rejecting = null; render(); el.querySelector(`#row-${r.id} button`)?.focus(); };
    return h('form.att-reject', {
      onSubmit: (e) => { e.preventDefault(); rejecting = null; act(r.id, { action: 'reject', reason: input.value }, `${r.person.name} reddedildi.`); },
      onKeydown: (e) => { if (e.key === 'Escape') close(); },
    },
      h('div.field', h('label', { for: `why-${r.id}` }, 'Sebep (isteğe bağlı, öğrenci görür)'), input),
      h('div.confirm-actions', h('button.btn.btn-danger', { type: 'submit' }, 'Reddet'), h('button.btn.btn-quiet', { type: 'button', onClick: close }, 'Vazgeç')));
  }

  function rowEl(r) {
    const labels = session.rules.catalog.ATTENDANCE_FLAGS;
    const editable = canDecide() && !r.posted;
    return h('li.att-row', { id: `row-${r.id}`, dataset: { status: r.status } },
      h('div.att-who', h('b', r.person.name), h('span.fine', r.person.dept)),
      h('div.att-facts',
        h('span', `${METHOD[r.method]}: ${time(r.entryAt)}${r.exitAt ? ` – ${time(r.exitAt)}` : ''}`),
        locText(r) ? h('span', locText(r)) : null,
        r.flags.length ? h('span.att-flags', r.flags.map((f) => h('span.tag.att-flag', labels[f] || f))) : null,
        r.reason ? h('span', `Sebep: ${r.reason}`) : null),
      h('div.att-state', h('span', r.status === 'approved' && r.auto && r.method !== 'qr' ? 'Otomatik onaylandı' : r.status === 'pending' ? 'Onay bekliyor' : STATUS[r.status]),
        h('b.att-pts', r.status === 'rejected' ? '0 puan' : `+${r.points} puan`), r.posted && !d.finalizedAt ? h('span.fine', 'Puanı işlendi') : null),
      editable ? (rejecting === r.id ? rejectForm(r) : h('div.att-actions',
        r.status !== 'approved' ? h('button.btn.btn-ink', { type: 'button', 'aria-label': `${r.person.name}: onayla`, onClick: () => act(r.id, { action: 'approve' }) }, 'Onayla') : null,
        r.status !== 'rejected' ? h('button.btn.btn-quiet', { type: 'button', 'aria-label': `${r.person.name}: reddet`, onClick: () => { rejecting = r.id; render(); el.querySelector(`#why-${r.id}`)?.focus(); } }, 'Reddet') : null)) : null);
  }

  function footer() {
    if (d.finalizedAt) return h('p.att-note', h('b', 'Sonuçlar kesinleştirildi. '), `${dayLabel(d.finalizedAt)} ${time(d.finalizedAt)}. Puanlar deftere işlendi, bu ekran artık değiştirilemez.`);
    if (!d.ended) return h('p.att-note', `Etkinlik sürüyor. Onay ve ret, etkinlik bitince (${time(d.event.endsAt)}) açılır.`);
    const { pending } = d.counts;
    const flaggedPending = d.rows.filter((r) => r.status === 'pending' && r.flags.length).length;
    const give = d.rows.filter((r) => r.status === 'approved' && !r.posted);
    return h('section.att-finish', { 'aria-label': 'Sonuçları tamamla' },
      h('p.att-note', d.autoPostedAt
        ? 'Kesinleştirme için 48 saat doldu: otomatik onaylananların puanı işlendi, diğerleri beklemede. Kalanları şimdi de değerlendirip kesinleştirebilirsin.'
        : h('span', h('b', `Son gün: ${dayLabel(d.deadline)} ${time(d.deadline)}. `), 'Etkinlik bittikten sonraki 48 saat içinde kesinleştirmezsen yalnızca otomatik onaylananların puanı işlenir; onay bekleyenler beklemede kalır.')),
      h('div.att-finish-actions',
        pending ? confirmAction({
          label: `Kalanların hepsini onayla (${pending})`, confirmLabel: 'Evet, onayla',
          question: `${pending} yoklama onaylanacak.${flaggedPending ? ` Bunların ${flaggedPending} tanesi şüpheli olarak işaretli.` : ''}`,
          onConfirm: () => act('approve-rest', {}, `${pending} yoklama onaylandı.`),
        }) : null,
        pending ? h('p.fine', `Kesinleştirmek için önce onay bekleyen ${pending} yoklamayı onayla ya da reddet.`)
          : confirmAction({
            label: 'Sonuçları kesinleştir', confirmLabel: 'Evet, kesinleştir',
            question: `${give.length} kişiye toplam ${give.reduce((a, r) => a + r.points, 0)} puan işlenecek ve ekran kilitlenecek. Bu geri alınamaz.${d.checkinOpen ? ' Hâlâ açık olan yoklama da kapanır.' : ''}`,
            onConfirm: () => act('finalize', {}, 'Sonuçlar kesinleştirildi. Puanlar deftere işlendi.'),
          })));
  }

  function render() {
    const c = d.counts;
    const list = shown();
    const stat = (n, label) => h('div', h('dt', label), h('dd', String(n)));
    const chips = chipGroup({
      label: 'Filtre', value: filter, onChange: (v) => { filter = v; render(); el.querySelector('.chip[aria-checked="true"]')?.focus(); },
      options: [{ value: 'pending', label: `Onay bekleyen (${c.pending})` }, { value: 'flagged', label: `Şüpheli (${c.flagged})` }],
    });
    fill(el,
      sectionHead({ domain: 'etkinlik', title: 'Yoklama sonuçları', lead: `${d.event.title}, ${dayLabel(d.event.startsAt)} ${time(d.event.startsAt)}–${time(d.event.endsAt)}`,
        aside: link(`/etkinlikler/${d.event.slug}`, { class: 'btn btn-quiet' }, 'Etkinliği aç') }),
      h('dl.att-stats', stat(c.total, 'Toplam yoklama'), stat(c.auto, 'Otomatik onaylanan'), stat(c.pending, 'Onay bekleyen'), stat(c.flagged, 'Şüpheli'),
        d.size === 'buyuk' ? stat(c.full, 'Tam katılım (giriş ve çıkış)') : null),
      d.rows.length ? chips : null,
      filter === 'flagged' && c.flagged ? h('p.fine', 'İşaretler kural ihlali kanıtı değildir; kararı sen verirsin. Ör. arkadaşının telefonunu ödünç alan biri de işaretlenir.') : null,
      list.length ? h('ol.att-list', { 'aria-label': 'Katılımcılar' }, list.map(rowEl))
        : emptyState(d.rows.length ? 'Bu filtrede yoklama yok.' : 'Bu etkinlikte yoklama alınmadı.'),
      d.rows.length || d.finalizedAt ? footer() : null);
  }

  await load();
  let who = session.me?.id;
  const off = onSession(() => { if (session.me?.id !== who) { who = session.me?.id; load(); } });
  // Etkinlik sürerken yeni yoklamalar görünsün; bir onay kutusu ya da sebep yazılırken ekran yenilenmez.
  const timer = setInterval(() => { if (d?.checkinOpen && !document.hidden && !rejecting && !el.querySelector('.confirm-box')) load(); }, 15000);
  return {
    update(p) { if (p.id !== params.id) { params = p; filter = ''; load(); } },
    destroy() { dead = true; clearInterval(timer); off(); },
  };
}
