import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, can } from '../lib/session.js';
import { dayLabel, time, ago } from '../lib/format.js';
import { sheet, toast, lockPanel, link } from '../ui/components.js';
import { posterComposite } from '../ui/poster.js';
import { placePicker } from '../ui/place-picker.js';
import { RADIUS_DEFAULT, SMALL_MAX } from '../../shared/checkin.js';
import { openLogin } from '../ui/login.js';

/*
 * Öğrenci etkinliği önerisi. Özellik katkıyla açılır (events.propose); kararı sunucu verir.
 * Öneri moderatör onayından sonra takvime girer. Afiş, formdaki seçimlerden canlı olarak çizilir.
 */
const INKS = [['pink', 'Pembe'], ['blue', 'Mavi'], ['yellow', 'Sarı'], ['green', 'Yeşil']];
const SHAPES = [['grid', 'Izgara'], ['sun', 'Güneş'], ['stripes', 'Çizgiler'], ['checker', 'Dama'], ['orbit', 'Yörünge'], ['wave', 'Dalga'], ['ball', 'Top'], ['arch', 'Kemer'], ['drop', 'Damla']];
const STATUS = { pending: 'Moderatör kontrolünde', published: 'Yayımlandı', rejected: 'Yayımlanmadı' };

const pad = (n) => String(n).padStart(2, '0');
const dateValue = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** Yerel tarih ve saatten zaman damgası; bitiş saati başlangıçtan küçükse ertesi güne geçer. */
function toTimes(date, from, to) {
  if (!date || !from || !to) return null;
  const [y, m, d] = date.split('-').map(Number);
  const at = (hhmm) => { const [hh, mm] = hhmm.split(':').map(Number); return new Date(y, m - 1, d, hh, mm).getTime(); };
  const startsAt = at(from);
  let endsAt = at(to);
  if (endsAt <= startsAt) endsAt += 86400000;
  return { startsAt, endsAt };
}

/** Etkinlik öner düğmesine basınca: koşullar sağlanmıyorsa nedenini, sağlanıyorsa formu açar. */
export function proposeOrExplain({ onDone } = {}) {
  const a = session.access['events.propose'];
  if (a?.needsLogin) return openLogin({ reason: 'Etkinlik önermek için giriş yap.', then: () => proposeOrExplain({ onDone }) });
  if (!can('events.propose')) {
    const s = sheet({ title: 'Etkinlik öner', ink: 'pink', label: 'Kilitli özellik' });
    s.body.append(lockPanel('events.propose'), myProposals());
    return s;
  }
  return openPropose({ onDone });
}

export function openPropose({ onDone } = {}) {
  const s = sheet({ title: 'Etkinlik öner', ink: 'pink', label: 'Öğrenci etkinliği', wide: true });
  const cats = session.rules.catalog.EVENT_CATEGORIES;
  const tomorrow = Date.now() + 86400000;
  const id = (k) => `pr-${k}`;

  const title = h('input.input', { id: id('title'), name: 'title', required: true, minlength: '6', maxlength: '80', placeholder: 'Ör. Kampüs Kitap Değiş Tokuşu' });
  const category = h('select.select', { id: id('cat'), name: 'category' }, cats.map((c) => h('option', { value: c }, c)));
  const org = h('input.input', { id: id('org'), name: 'org', maxlength: '60', placeholder: 'Ör. Okuma Grubu (boş bırakırsan "Öğrenci etkinliği")' });
  const place = h('input.input', { id: id('place'), name: 'place', required: true, minlength: '3', maxlength: '100', placeholder: 'Ör. Kütüphane önü' });
  const date = h('input.input', { id: id('date'), type: 'date', required: true, value: dateValue(tomorrow), min: dateValue(Date.now()), max: dateValue(Date.now() + 90 * 86400000) });
  const from = h('input.input', { id: id('from'), type: 'time', required: true, value: '18:00' });
  const to = h('input.input', { id: id('to'), type: 'time', required: true, value: '20:00' });
  const capacity = h('input.input', { id: id('cap'), type: 'number', min: '2', max: '2000', inputmode: 'numeric', placeholder: 'Sınırsız' });
  // Beklenen kişi sayısı yoklama yöntemini belirler.
  const SIZE_HINT = {
    kucuk: 'Yoklama: öğrenciler kişisel QR kodunu gösterir, sen telefonunla okutursun.',
    buyuk: 'Yoklama: giriş ve çıkış kodunu ekrana yansıtırsın, öğrenciler kendileri okutur.',
  };
  const sizeHint = h('p.hint', { id: id('size-hint') }, 'Yoklamanın nasıl alınacağını belirler.');
  const sizeField = h('fieldset.propose-size', { 'aria-describedby': id('size-hint') }, h('legend.label', 'Beklenen kişi sayısı'),
    Object.entries(session.rules.catalog.EVENT_SIZES).map(([v, l]) => h('label.check', h('input', {
      type: 'radio', name: 'size', value: v, required: true,
      onChange: () => { sizeHint.textContent = SIZE_HINT[v]; capacity.max = v === 'kucuk' ? String(SMALL_MAX) : '2000'; capacity.placeholder = v === 'kucuk' ? String(SMALL_MAX) : 'Sınırsız'; radiusField.hidden = v === 'kucuk' || !picker.value(); },
    }), h('span', l))), sizeHint);
  const radius = h('select.select', { id: id('radius') }, session.rules.catalog.EVENT_RADII.map((m) => h('option', { value: m, selected: m === RADIUS_DEFAULT }, `${m} m`)));
  const radiusField = h('div.field', { hidden: true }, h('label', { for: id('radius') }, 'Etkinlik alanının yarıçapı'),
    h('p.hint', 'Konumunu paylaşan öğrenci bu alanın içindeyse yoklaması otomatik onaylanır.'), radius);
  const sizeOf = () => sizeField.querySelector('input:checked')?.value;
  const picker = placePicker({ onChange: (at) => { radiusField.hidden = !at || sizeOf() === 'kucuk'; } });
  const summary = h('textarea.textarea', { id: id('sum'), required: true, minlength: '20', maxlength: '600', rows: '4', placeholder: 'Ne yapılacak, kimler gelebilir, yanına ne almalı?' });
  const ink = h('select.select', { id: id('ink') }, INKS.map(([v, l]) => h('option', { value: v }, l)));
  const shape = h('select.select', { id: id('shape') }, SHAPES.map(([v, l]) => h('option', { value: v }, l)));
  const word = h('input.input', { id: id('word'), maxlength: '10', placeholder: 'Afişteki kelime' });
  const err = h('p.form-error', { role: 'alert' });
  const send = h('button.btn.btn-ink', { type: 'submit' }, 'Öneriyi gönder');

  // Canlı afiş önizlemesi: öğrenci etkinliğinin takvimde nasıl görüneceğini görür.
  const preview = h('div.propose-preview', { 'aria-hidden': 'true' });
  let raf = 0;
  const paint = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const tm = toTimes(date.value, from.value, to.value) || { startsAt: tomorrow };
      const ev = {
        id: 'onizleme', title: title.value.trim() || 'Etkinliğinin adı', place: place.value.trim() || 'Yer', org: org.value.trim() || 'Öğrenci etkinliği',
        startsAt: tm.startsAt, art: { ink: ink.value, shape: shape.value, word: (word.value.trim() || title.value.trim().split(' ')[0] || 'AVLU').toLocaleUpperCase('tr-TR') },
      };
      const c = posterComposite(ev, 300);
      c.classList.add('propose-poster');
      fill(preview, c);
    });
  };
  for (const el of [title, org, place, date, from, to, ink, shape, word]) el.addEventListener('input', paint);

  const form = h('form.form.propose-form', {
    onSubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (send.disabled) return;
      const tm = toTimes(date.value, from.value, to.value);
      if (!tm) { err.textContent = 'Tarih ve saatleri seç.'; return; }
      send.disabled = true;
      try {
        await api.post('/api/event-proposals', {
          title: title.value, category: category.value, org: org.value, place: place.value, summary: summary.value,
          ...tm, capacity: capacity.value ? Number(capacity.value) : null, size: sizeOf(),
          loc: picker.value() ? { at: picker.value() } : null, radius: Number(radius.value),
          art: { ink: ink.value, shape: shape.value, word: word.value },
        });
        toast('Önerin moderatörlere iletildi. Yayımlanınca takvimde görünür.');
        s.close('replace');
        onDone?.();
      } catch (ex) { err.textContent = ex.message; send.disabled = false; }
    },
  },
    h('div.field', h('label', { for: id('title') }, 'Etkinliğin adı'), title),
    h('div.form-row',
      h('div.field', h('label', { for: id('cat') }, 'Kategori'), category),
      h('div.field', h('label', { for: id('org') }, 'Düzenleyen'), org)),
    h('div.field', h('label', { for: id('place') }, 'Nerede?'), h('p.hint', 'Kampüsteki bir bina ya da yer adı yazarsan etkinlik haritada da görünür. İstersen yeri haritadan da seçebilirsin.'), place, picker.el),
    radiusField,
    h('div.form-row.propose-times',
      h('div.field', h('label', { for: id('date') }, 'Tarih'), date),
      h('div.field', h('label', { for: id('from') }, 'Başlangıç'), from),
      h('div.field', h('label', { for: id('to') }, 'Bitiş'), to)),
    sizeField,
    h('div.field', h('label', { for: id('cap') }, 'Kontenjan'), h('p.hint', 'İsteğe bağlı.'), capacity),
    h('div.field', h('label', { for: id('sum') }, 'Açıklama'), h('p.hint', 'Bağlantı paylaşılamaz. En az 20, en fazla 600 karakter.'), summary),
    h('fieldset.propose-art', h('legend.label', 'Afiş'),
      h('div.form-row',
        h('div.field', h('label', { for: id('ink') }, 'Mürekkep'), ink),
        h('div.field', h('label', { for: id('shape') }, 'Desen'), shape),
        h('div.field', h('label', { for: id('word') }, 'Kelime'), word))),
    h('p.fine', 'Öneriler moderatör kontrolünden sonra takvime girer; en fazla 3 önerin aynı anda bekleyebilir. Yayımlanınca yoklamayı sen alırsın ve sonuçları sen kesinleştirirsin. Kendi etkinliğinden puan alamazsın; kurallara aykırı bulunan etkinlik kaldırılır ve o etkinlikten kazanılan puanlar geri alınır.'),
    err, send);

  fill(s.body, h('div.propose-layout', form, h('aside.propose-side', h('p.label', 'Takvimde böyle görünecek'), preview)), myProposals());
  paint();
  title.focus();
  return s;
}

/** Öğrencinin kendi önerileri ve durumları. */
function myProposals() {
  const box = h('section.propose-mine', { 'aria-label': 'Önerilerim' });
  if (!session.me) return box;
  api.get('/api/event-proposals/mine').then((list) => {
    if (!list.length) return;
    fill(box, h('h3.sub-title', 'Önerilerim'), h('ul.cv-mine-list', list.map((p) => h('li',
      h('b', p.title),
      h('span', { dataset: { status: p.status } }, STATUS[p.status]),
      h('span.fine', `${dayLabel(p.startsAt)} ${time(p.startsAt)} · gönderildi ${ago(p.createdAt)}`),
      p.decisionNote ? h('span.fine', `Neden: ${p.decisionNote}`) : null,
      p.eventSlug ? link(`/etkinlikler/${p.eventSlug}`, { class: 'text-link' }, 'Takvimde aç') : null))));
  }).catch(() => { /* liste yüklenemezse form yine çalışır */ });
  return box;
}
