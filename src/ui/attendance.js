import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, refreshSession, can } from '../lib/session.js';
import { time } from '../lib/format.js';
import { toast, link } from './components.js';
import { openMyQr, qrSvg } from './qr.js';
import { openScanner } from './qr-scan.js';
import { codeFromScan } from '../../shared/checkin.js';

/* Etkinlik panelindeki yoklama bölümleri: öğrencinin kutusu ve etkinlik sahibinin kutusu. */

export const STATUS = { approved: 'Onaylandı', pending: 'Organizatör onayı bekliyor', rejected: 'Reddedildi' };
const rules = () => session.rules.rules;

/** Öğrencinin yoklama durumu: onaylandı, onay bekliyor ya da reddedildi (sebebiyle). */
export function statusLine(a) {
  return h('p.att-status', { dataset: { status: a.status } },
    h('span.att-mark', { 'aria-hidden': 'true' }, { approved: '✓', pending: '…', rejected: '×' }[a.status]),
    h('span', h('b', STATUS[a.status]), a.reason ? `: ${a.reason}` : null,
      h('span.att-sub', `${a.method === 'qr' ? 'QR' : 'Giriş'} ${time(a.entryAt)}${a.exitAt ? `, çıkış ${time(a.exitAt)}` : ''}.${
        a.status === 'rejected' ? '' : a.posted ? ` +${a.points} puan işlendi.` : ' Puanın, sonuçlar kesinleşince işlenir.'}`)));
}

/** Konum izni yalnızca öğrenci "Konumumu kullan" seçerse istenir; varsayılan konumsuzdur. */
function locationChoice() {
  let fix = null, wanted = false, pending = null;
  const note = h('p.fine', { role: 'status' });
  const ask = () => new Promise((resolve) => {
    if (!navigator.geolocation || !window.isSecureContext) { note.textContent = 'Bu bağlantıda konum alınamıyor. Yoklaman konumsuz alınır.'; return resolve(); }
    note.textContent = 'Konum alınıyor';
    navigator.geolocation.getCurrentPosition(
      (p) => { fix = { at: [p.coords.latitude, p.coords.longitude], accuracy: p.coords.accuracy, t: Date.now() }; note.textContent = 'Konum hazır.'; resolve(); },
      () => { fix = null; note.textContent = 'Konum alınamadı. Sorun değil, yoklaman konumsuz alınır.'; resolve(); },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  });
  const radio = (value, label, on) => h('label.check', h('input', { type: 'radio', name: 'att-loc', value, checked: value === 'yok', onChange: on }), h('span', label));
  const el = h('fieldset.att-loc', h('legend.label', 'Konumunu paylaşmak ister misin?'),
    h('p.hint', 'Konumun yalnızca etkinlik alanında olup olmadığına bakmak için kullanılır ve kaydedilmez; yalnızca "içinde", "dışında" ya da "verilmedi" sonucu tutulur. Alanın içindeysen yoklaman hemen onaylanabilir. Paylaşmazsan etkinlik sahibi onaylar; puanın aynıdır.'),
    radio('yok', 'Konumsuz devam et', () => { wanted = false; fix = null; note.textContent = ''; }),
    radio('var', 'Konumumu kullan', () => { wanted = true; pending = ask(); }),
    note);
  return {
    el,
    /** Gönderim anındaki konum; iki dakikadan eskiyse yeniden alınır. */
    async value() {
      if (!wanted) return null;
      await pending;
      if (fix && Date.now() - fix.t > 120000) await (pending = ask());
      return wanted && fix ? { at: fix.at, accuracy: fix.accuracy } : null;
    },
  };
}

/** Öğrencinin yoklama kutusu. Yapılacak ya da gösterilecek bir şey yoksa null. */
export function studentBox(ev, { onDone }) {
  const a = ev.mine?.attendance, info = ev.attendance;
  if (!session.me || !info || ev.canManage) return null;
  if (!a && ev.mine?.checkedIn) return h('p.checkin-done', h('span.stamp-inline', { 'aria-hidden': 'true' }, '✓'), 'Bu etkinliğe katıldın.');
  const parts = [];
  if (a) parts.push(statusLine(a));
  if (info.size === 'kucuk') {
    if (!a && info.open && can('events.checkin')) {
      parts.push(h('p', 'Yoklamayı etkinlik sahibi alır. Kişisel QR kodunu göster, telefonuyla okutsun.'),
        h('div', h('button.btn.btn-c', { type: 'button', onClick: openMyQr }, 'QR kodumu göster')));
    }
  } else if (can('events.checkin')) {
    const wantsExit = a && !a.exitAt && a.status !== 'rejected' && info.open;
    if ((!a && info.entryOpen) || (wantsExit && info.exitOpen)) parts.push(codeForm(ev, !!a, onDone));
    else if (wantsExit) parts.push(h('p.fine', `Çıkış kodu ${time(info.exitOpensAt)} itibarıyla ekranda görünür. Çıkış yoklaması da verirsen +${rules().event_full.points} puan eklenir.`));
  }
  return parts.length ? h('section.checkin', { 'aria-label': 'Yoklama' }, h('h3.sub-title', 'Yoklama'), parts) : null;
}

function codeForm(ev, exit, onDone) {
  const input = h('input.input', { id: 'checkin-code', name: 'code', required: true, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '8', placeholder: 'Ör. 7KQ2MX', style: { textTransform: 'uppercase' } });
  // Yansıtılan QR telefonun kendi kamerasıyla açıldıysa kod adreste gelir.
  input.value = codeFromScan(location.search) || '';
  const err = h('p.form-error', { role: 'alert' });
  const send = h('button.btn.btn-c', { type: 'submit' }, exit ? 'Çıkış yoklaması ver' : 'Yoklama ver');
  const where = ev.attendance.asksLocation ? locationChoice() : null;
  const submit = async () => {
    err.textContent = '';
    send.disabled = true;
    try {
      const r = await api.post(`/api/events/${ev.id}/checkin`, { code: input.value, location: where ? await where.value() : null });
      if (location.search) history.replaceState(history.state, '', location.pathname);
      const s = r.event.mine.attendance.status;
      toast(`${r.kind === 'cikis' ? 'Çıkış' : 'Giriş'} yoklaman alındı. ${s === 'approved' ? 'Onaylandı.' : 'Organizatör onayı bekliyor.'}`);
      onDone(r.event);
      refreshSession().catch(() => {});
    } catch (ex) { err.textContent = ex.message; send.disabled = false; input.focus(); }
  };
  const scan = () => openScanner({
    title: exit ? 'Çıkış kodunu okut' : 'Giriş kodunu okut', hint: 'Kamerayı etkinlikte yansıtılan koda tut.',
    onCode: async (text) => {
      const c = codeFromScan(text);
      if (!c) return null;
      input.value = c;
      submit();
      return { text: 'Kod okundu.', done: true };
    },
  });
  return h('form.att-form', { onSubmit: (e) => { e.preventDefault(); if (!send.disabled) submit(); } },
    where?.el,
    h('div.field', h('label', { for: 'checkin-code' }, exit ? 'Çıkış kodu' : 'Giriş kodu'),
      h('p.hint', 'Etkinlikte yansıtılan kodu okut ya da yaz. Kod 30 saniyede bir değişir.'),
      h('div.checkin-row', input, h('button.btn.btn-quiet', { type: 'button', onClick: scan }, 'Kodu okut'))),
    err, h('div', send));
}

/* ---------- etkinlik sahibi ---------- */
const resultsLink = (ev, cls = 'btn btn-quiet') => link(`/yoklama/${ev.slug}`, { class: cls }, 'Yoklama sonuçları');

/** Okutma penceresi: her okutmada sonucu yazar, sıradaki öğrenci için açık kalır. */
export function scanAttendees(ev, onCount) {
  return openScanner({
    title: 'Öğrencinin QR kodunu okut', hint: 'Okuyucu açık kalır; sıradaki öğrenciyle devam edebilirsin.',
    onCode: async (text) => {
      if (!text.startsWith('AVLU1.')) return null;
      const r = await api.post(`/api/events/${ev.id}/scan`, { token: text });
      onCount?.(r.count);
      return { text: `✓ ${r.person.name}, ${r.person.dept}. Toplam ${r.count}.`, ok: true };
    },
  });
}

/**
 * Etkinlik sahibinin kutusu. Kutu bir kez kurulur; `stop()` sayacı durdurur.
 * host: yansıtma ekranının ekleneceği açık pencere (modal katmanın altında kalmasın).
 */
export function ownerBox(ev, host) {
  const info = ev.attendance;
  const head = [h('p.organizer-label', `Etkinlik sahibi: ${ev.org}`), h('h3.sub-title', 'Yoklama')];
  const box = h('section.organizer', { 'aria-label': 'Yoklama (etkinlik sahibi)' });
  if (!info.open) {
    fill(box, head, h('p', ev.endsAt < Date.now() ? (info.finalized ? 'Sonuçlar kesinleştirildi.' : 'Etkinlik bitti. Yoklamaları gözden geçirip sonuçları kesinleştir.') : 'Yoklama, etkinlik başlamadan 30 dakika önce açılır.'),
      ev.endsAt < Date.now() ? h('div.offer-actions', resultsLink(ev, 'btn btn-ink')) : null);
    return { el: box, stop() {} };
  }
  if (info.size === 'kucuk') {
    const count = h('p.fine');
    const show = (n) => { count.textContent = `${n} kişinin yoklaması alındı.`; };
    api.get(`/api/events/${ev.id}/attendance`).then((r) => show(r.counts.total)).catch(() => {});
    fill(box, head, h('p', 'Öğrenciler kişisel QR kodunu gösterir, sen telefonunla okutursun.'), count,
      h('div.offer-actions', h('button.btn.btn-ink', { type: 'button', onClick: () => scanAttendees(ev, show) }, 'QR okut'), resultsLink(ev)));
    return { el: box, stop() {} };
  }

  /* Büyük etkinlik: giriş ve çıkış kodu */
  let state = null, kind = info.entryOpen ? 'entry' : 'exit', qrFor = '', pulling = false, retryAt = 0;
  const NAMES = { entry: 'Giriş kodu', exit: 'Çıkış kodu' };
  const views = []; // panel ve yansıtma ekranı aynı kodu gösterir
  const makeView = () => {
    const v = { title: h('p.code-kind'), qr: h('div.qr-box'), code: h('p.code-big'), left: h('p.code-left') };
    views.push(v);
    return v;
  };
  const small = makeView();
  const tabs = h('div.seg', { role: 'group', 'aria-label': 'Hangi kod' });
  const count = h('p.fine');
  const err = h('p.form-error', { role: 'alert' });
  const pull = async () => {
    if (pulling || Date.now() < retryAt) return;
    pulling = true;
    try { const s = await api.get(`/api/events/${ev.id}/code`); state = { ...s, offset: s.now - Date.now() }; err.textContent = ''; retryAt = 0; paint(); }
    catch (e) { err.textContent = e.message; retryAt = Date.now() + 5000; if (e.status === 409) stop(); }
    pulling = false;
  };
  const paint = async () => {
    if (!state) return;
    fill(tabs, ['entry', 'exit'].map((k) => h('button.seg-btn', { type: 'button', 'aria-pressed': String(kind === k), onClick: () => { kind = k; paint(); } }, NAMES[k])));
    count.textContent = `Giriş ${state.entry.count}, çıkış ${state.exit.count} kişi.`;
    const code = state[kind].code;
    for (const v of views) {
      v.title.textContent = NAMES[kind];
      v.code.textContent = code || '······';
      if (!code) v.left.textContent = kind === 'exit' ? `${time(state.exit.opensAt)} itibarıyla açılır` : 'Giriş yoklaması kapandı';
    }
    const url = code ? `${location.origin}/etkinlikler/${ev.slug}?kod=${code}` : '';
    if (url === qrFor && small.qr.firstChild) return;
    qrFor = url;
    for (const v of views) {
      const pic = url ? await qrSvg(url) : null;
      if (qrFor === url) fill(v.qr, pic);
    }
  };
  let gone = 0;
  const tick = () => {
    if (!box.isConnected) { if (++gone > 4) stop(); return; } // panel başka bir panelle değişti
    gone = 0;
    if (!state) return pull();
    const ms = state.changesAt - (Date.now() + state.offset);
    if (ms <= 0) return pull();
    if (state[kind].code) for (const v of views) v.left.textContent = `${Math.ceil(ms / 1000)} saniye sonra değişir`;
  };
  const project = () => {
    const big = makeView();
    qrFor = '-';
    const close = () => {
      ov.remove(); views.splice(views.indexOf(big), 1); host.removeEventListener('keydown', onKey, true);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const ov = h('div.projector', { role: 'dialog', 'aria-label': 'Yoklama kodu, ekrana yansıtılmış' },
      h('p.projector-title', ev.title), big.title,
      h('div.projector-code', big.qr, h('div', big.code, big.left)),
      h('p.projector-hint', 'Avlu\'da bu etkinliği aç, kodu okut ya da yaz'),
      h('button.btn.btn-quiet.projector-close', { type: 'button', onClick: close }, 'Kapat'));
    host.append(ov);
    host.addEventListener('keydown', onKey, true);
    ov.requestFullscreen?.().catch(() => {});
    ov.querySelector('button').focus();
    paint();
  };
  const timer = setInterval(tick, 500);
  const stop = () => clearInterval(timer);
  fill(box, head, tabs, h('div.organizer-code', small.qr, h('div', small.code, small.left)), count, err,
    h('div.offer-actions', h('button.btn.btn-ink', { type: 'button', onClick: project }, 'Ekrana yansıt'), resultsLink(ev)));
  pull();
  return { el: box, stop };
}
