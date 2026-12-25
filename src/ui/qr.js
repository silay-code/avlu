import { h, fill, svg } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session } from '../lib/session.js';
import { errorToast } from './components.js';

/* Yoklama QR'ları: çizim ve öğrencinin kişisel kodu. Okutma ui/qr-scan.js içinde. */

/** Metni QR olarak çizer. Koyu temada da beyaz zemin üstüne siyah: okuyucular ters renkleri tanımayabilir. */
export async function qrSvg(text) {
  const { default: qrcode } = await import('qrcode-generator');
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount(), m = 4;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + m} ${y + m}h1v1h-1z`;
  const size = n + 2 * m;
  return svg(`<svg class="qr" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" aria-hidden="true"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path fill="#000" d="${d}"/></svg>`);
}

/** Modal pencere: Esc ile kapanır, açık yan panelin üstünde durur. */
export function modal({ className, label, onClose }, ...children) {
  const closeBtn = h('button.btn.btn-quiet', { type: 'button', onClick: () => dlg.close() }, 'Kapat');
  const dlg = h('dialog.qr-modal', { class: className, 'aria-label': label }, h('div.qr-modal-in', children, closeBtn));
  dlg.addEventListener('close', () => { dlg.remove(); onClose?.(); });
  dlg.addEventListener('cancel', (e) => e.stopPropagation());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

/** Öğrencinin kişisel QR kodu. Sunucudan 30 saniyede bir yenisi alınır. */
export function openMyQr() {
  const code = h('div.qr-box', { role: 'img', 'aria-label': 'Kişisel QR kodun' });
  const left = h('p.code-left', '');
  let state = null, busy = false, retryAt = 0;
  const pull = async () => {
    if (busy || Date.now() < retryAt) return;
    busy = true;
    try {
      const s = await api.get('/api/me/qr');
      fill(code, await qrSvg(s.token));
      state = { ...s, offset: s.now - Date.now() };
      code.dataset.token = s.token;
    } catch (e) {
      // Süresi dolmuş kod ekranda kalmasın; etkinlik sahibi boşuna okutmasın.
      if (!state || state.changesAt <= Date.now() + state.offset) { fill(code); left.textContent = 'Kod yenilenemedi. Yeniden deneniyor.'; state = null; }
      if (!retryAt) errorToast(e);
      retryAt = Date.now() + 5000;
    }
    busy = false;
  };
  const tick = () => {
    if (!state) return pull();
    const ms = state.changesAt - (Date.now() + state.offset);
    if (ms <= 0) { left.textContent = 'Yenileniyor'; return pull(); }
    retryAt = 0;
    left.textContent = `${Math.ceil(ms / 1000)} saniye sonra değişir`;
  };
  const timer = setInterval(tick, 500);
  modal({ className: 'my-qr', label: 'QR kodum', onClose: () => clearInterval(timer) },
    h('h2.sub-title', `${session.me.firstName} ${session.me.lastName}`),
    code, left,
    h('p.fine', 'Etkinlik sahibi bu kodu telefonuyla okutur. Kod sık sık değiştiği için ekran görüntüsü kısa sürede geçersiz olur.'));
  pull();
}
