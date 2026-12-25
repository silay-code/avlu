import { h } from '../lib/dom.js';
import { modal } from './qr.js';

/*
 * QR okutma: telefon ve bilgisayar kamerası. Tarayıcının kendi okuyucusu (BarcodeDetector) varsa o, yoksa jsQR
 * kullanılır. Görüntü cihazdan çıkmaz. Kamera açılamazsa (izin yok, kamera yok ya da sayfa HTTPS değil)
 * fotoğraf çekerek okutulabilir.
 */
async function makeDecoder() {
  if ('BarcodeDetector' in window) {
    try {
      if ((await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
        const det = new window.BarcodeDetector({ formats: ['qr_code'] });
        return async (canvas) => (await det.detect(canvas))[0]?.rawValue || null;
      }
    } catch { /* aşağıdaki yola düş */ }
  }
  const { default: jsQR } = await import('jsqr');
  return async (canvas) => {
    const { width, height } = canvas;
    const img = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height);
    return jsQR(img.data, width, height, { inversionAttempts: 'dontInvert' })?.data || null;
  };
}

const paint = (canvas, src, w, h0, maxSide) => {
  const k = Math.min(1, maxSide / Math.max(w, h0));
  canvas.width = Math.round(w * k); canvas.height = Math.round(h0 * k);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(src, 0, 0, canvas.width, canvas.height);
};

const CAMERA_ERR = {
  NotAllowedError: 'Kamera izni verilmedi. İzni tarayıcı ayarlarından açabilir ya da fotoğraf çekerek okutabilirsin.',
  NotFoundError: 'Bu cihazda kamera bulunamadı. Bir fotoğraf seçerek okutabilirsin.',
  NotReadableError: 'Kamera başka bir uygulamada açık. Onu kapatıp yeniden dene ya da fotoğraf çek.',
};

/**
 * @param {(text: string) => Promise<{ text: string, ok?: boolean, done?: boolean } | null>} onCode
 *   null: bu okuyucunun beklediği türden bir kod değil. done: okuyucu kapanır.
 */
export function openScanner({ title, hint, onCode }) {
  const video = h('video.scan-video', { playsinline: true, muted: true, autoplay: true });
  video.muted = true;
  const status = h('p.scan-status', { role: 'status' }, 'Kamera açılıyor');
  const file = h('input.sr-only', { type: 'file', accept: 'image/*', capture: 'environment', id: 'scan-file', onChange: () => fromFile() });
  let stream = null, open = true, decode = null, busy = false, last = { text: '', at: 0 };
  const canvas = document.createElement('canvas');

  const dlg = modal({ className: 'scanner', label: title, onClose: () => { open = false; stream?.getTracks().forEach((t) => t.stop()); } },
    h('h2.sub-title', title),
    h('p.fine', hint),
    h('div.scan-view', video),
    status,
    file, h('label.btn.btn-quiet', { for: 'scan-file' }, 'Fotoğraf çekerek okut'));

  const say = (text, tone = '') => { status.textContent = text; status.dataset.tone = tone; };

  async function handle(text) {
    // Kamera aynı kodu art arda görür; her kod bir kez işlenir.
    if (text === last.text && Date.now() - last.at < 60000) return;
    last = { text, at: Date.now() };
    let r;
    try { r = await onCode(text); }
    catch (e) {
      r = { text: e.message, ok: false };
      if (!e.status) last.text = ''; // bağlantı hatası: aynı kod yeniden denenebilsin
    }
    if (!open) return;
    if (!r) return say('Bu, beklenen yoklama kodu değil.', 'error');
    say(r.text, r.ok === false ? 'error' : 'ok');
    if (r.done) dlg.close();
  }

  async function loop() {
    if (!open) return;
    if (!busy && video.readyState >= 2 && video.videoWidth) {
      busy = true;
      try { paint(canvas, video, video.videoWidth, video.videoHeight, 800); const t = await decode(canvas); if (t) await handle(t); }
      catch { /* tek kare okunamadı; sonraki denenir */ }
      busy = false;
    }
    setTimeout(loop, 150);
  }

  async function fromFile() {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    say('Fotoğraf okunuyor');
    try {
      const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
      decode ||= await makeDecoder();
      let text = null;
      for (const side of [1200, 700, 2000]) { paint(canvas, bmp, bmp.width, bmp.height, side); text = await decode(canvas); if (text) break; }
      bmp.close();
      if (text) { last.text = ''; await handle(text); } else say('Fotoğrafta QR kodu bulunamadı. Biraz daha yakından ve düz çekmeyi dene.', 'error');
    } catch { say('Fotoğraf açılamadı. Yeniden dene.', 'error'); }
  }

  (async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      dlg.classList.add('no-camera');
      return say('Canlı kamera yalnızca güvenli bağlantıda (https) açılır. Fotoğraf çekerek okutabilirsin.');
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } });
      if (!open) return s.getTracks().forEach((t) => t.stop());
      stream = s;
      video.srcObject = s;
      await video.play().catch(() => {});
      decode ||= await makeDecoder();
      say('Kodu çerçevenin içine getir.');
      loop();
    } catch (e) {
      dlg.classList.add('no-camera');
      say(CAMERA_ERR[e.name] || 'Kamera açılamadı. Fotoğraf çekerek okutabilirsin.', 'error');
    }
  })();
  return dlg;
}
