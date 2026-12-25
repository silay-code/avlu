import { shortDay, dayNum, monthShort, time } from '../lib/format.js';

/*
 * Riso baskı afişleri. Her afiş iki mürekkep katmanından oluşur:
 *   A katmanı: etkinliğin mürekkep rengi (şekiller, raster noktalar)
 *   B katmanı: siyah mürekkep (tipografi)
 * WebGL'de katmanlar ayrı kanallarda tutulur (R = A, G = B); şerit hızlandıkça katmanlar
 * gerçek bir riso baskıdaki gibi kayar. WebGL olmayan durumda aynı katmanlar 2B tuvalde birleştirilir.
 */

export const INKS = {
  pink: [255, 79, 163],
  blue: [58, 91, 224],
  yellow: [255, 207, 31],
  green: [0, 163, 108],
};
export const PAPER = [244, 244, 240];
export const BLACK = [24, 26, 32];

export const POSTER_ASPECT = 1 / 1.414;

/**
 * Afişler tuvale bir kez çizilir; yazı tipi o an yüklenmemişse yedek yazı tipiyle kalırlar.
 * Bu yüzden ilk afiş çizilmeden önce afiş yazı tipinin yüklenmesi beklenir (en fazla 2,5 sn).
 */
export function posterFontsReady() {
  if (!document.fonts?.load) return Promise.resolve();
  const loads = ['850 expanded 40px "Anybody"', '700 40px "Anybody"', '500 40px "Anybody"'].map((f) => document.fonts.load(f, 'AĞİŞ09'));
  return Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, 2500))]).catch(() => {});
}

const up = (s) => s.toLocaleUpperCase('tr-TR');

function shapeLayer(ctx, w, h, art, seed) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  const rnd = mulberry(seed);
  const cx = w * 0.5, cy = h * 0.42;
  switch (art.shape) {
    case 'sun': {
      halftoneCircle(ctx, cx, cy, w * 0.36, w / 70);
      ctx.beginPath(); ctx.arc(cx, cy, w * 0.2, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'grid': {
      const n = 6, s = w / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < 7; j++) {
        if (rnd() < 0.45) continue;
        ctx.globalAlpha = rnd() < 0.5 ? 1 : 0.55;
        ctx.fillRect(i * s + s * 0.08, j * s + s * 0.08, s * 0.84, s * 0.84);
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'stripes': {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.5);
      for (let i = -12; i < 12; i++) ctx.fillRect(i * w * 0.075, -h, w * 0.035, h * 2);
      ctx.restore();
      ctx.globalCompositeOperation = 'destination-in';
      ctx.beginPath(); ctx.arc(cx, cy, w * 0.38, 0, Math.PI * 2); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      break;
    }
    case 'checker': {
      const s = w / 8;
      for (let i = 0; i < 8; i++) for (let j = 0; j < 6; j++) if ((i + j) % 2 === 0) ctx.fillRect(i * s, h * 0.12 + j * s, s, s);
      break;
    }
    case 'orbit': {
      ctx.lineWidth = w * 0.012;
      for (let k = 0; k < 3; k++) {
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(k * Math.PI / 3);
        ctx.beginPath(); ctx.ellipse(0, 0, w * 0.4, w * 0.14, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
      halftoneCircle(ctx, cx, cy, w * 0.12, w / 90);
      break;
    }
    case 'wave': {
      ctx.lineWidth = w * 0.022;
      for (let k = 0; k < 9; k++) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 6) {
          const y = h * 0.16 + k * h * 0.06 + Math.sin(x / w * Math.PI * 3 + k * 0.6) * h * 0.025;
          x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
      break;
    }
    case 'ball': {
      halftoneCircle(ctx, cx, cy, w * 0.42, w / 60);
      ctx.beginPath(); ctx.arc(cx, cy, w * 0.26, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#000';
      for (let k = 0; k < 5; k++) {
        const a = k / 5 * Math.PI * 2 - Math.PI / 2;
        poly(ctx, cx + Math.cos(a) * w * 0.15, cy + Math.sin(a) * w * 0.15, w * 0.06, 5, a);
      }
      poly(ctx, cx, cy, w * 0.07, 5, -Math.PI / 2);
      break;
    }
    case 'arch': {
      for (let k = 0; k < 4; k++) {
        const r = w * (0.44 - k * 0.1);
        ctx.fillStyle = k % 2 ? '#000' : '#fff';
        ctx.beginPath(); ctx.arc(cx, h * 0.62, r, Math.PI, 0); ctx.lineTo(cx + r, h * 0.62); ctx.lineTo(cx - r, h * 0.62); ctx.fill();
      }
      break;
    }
    case 'drop': {
      ctx.beginPath();
      ctx.moveTo(cx, cy - w * 0.36);
      ctx.bezierCurveTo(cx + w * 0.34, cy + w * 0.02, cx + w * 0.3, cy + w * 0.34, cx, cy + w * 0.34);
      ctx.bezierCurveTo(cx - w * 0.3, cy + w * 0.34, cx - w * 0.34, cy + w * 0.02, cx, cy - w * 0.36);
      ctx.fill();
      break;
    }
    default: halftoneCircle(ctx, cx, cy, w * 0.4, w / 60);
  }
  // Alt bant: raster geçiş
  for (let y = h * 0.72; y < h; y += w / 55) {
    const t = (y - h * 0.72) / (h * 0.28);
    for (let x = (Math.floor(y) % 2) * (w / 110); x < w; x += w / 55) {
      ctx.beginPath(); ctx.arc(x, y, (w / 110) * (1 - t) * 0.95, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
    }
  }
}

function textLayer(ctx, w, h, ev) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff';
  const m = w * 0.07;
  // Büyük kelime: genişliğe sığacak kadar geniş ve kalın
  const word = up(ev.art?.word || ev.title.split(' ')[0]);
  let size = w * 0.34;
  ctx.textBaseline = 'alphabetic';
  // Anybody değişken genişlikli: "expanded" %125 genişliğe karşılık gelir.
  const setFont = (s, wdth = 125, wght = 850) => {
    const st = wdth >= 125 ? 'expanded' : wdth <= 75 ? 'condensed' : 'normal';
    ctx.font = `${wght} ${st} ${s}px "Anybody", "Arial Black", sans-serif`;
  };
  setFont(size);
  while (ctx.measureText(word).width > w - m * 2 && size > 20) { size -= 2; setFont(size); }
  ctx.fillText(word, m, h * 0.62);

  // Tarih bloğu
  setFont(w * 0.1, 100, 800);
  ctx.fillText(String(dayNum(ev.startsAt)), m, m + w * 0.08);
  setFont(w * 0.045, 100, 700);
  ctx.fillText(up(`${shortDay(ev.startsAt)} ${monthShort(ev.startsAt)}`), m, m + w * 0.14);
  ctx.textAlign = 'right';
  setFont(w * 0.06, 100, 750);
  ctx.fillText(time(ev.startsAt), w - m, m + w * 0.08);
  ctx.textAlign = 'left';

  // Başlık ve yer
  setFont(w * 0.052, 100, 700);
  wrap(ctx, ev.title, m, h * 0.745, w - m * 2, w * 0.062, 3);
  setFont(w * 0.036, 100, 500);
  ctx.fillText(ev.place.length > 42 ? ev.place.slice(0, 40) + '…' : ev.place, m, h - m - w * 0.05);
  ctx.fillText(ev.org, m, h - m);
}

function wrap(ctx, text, x, y, maxW, lh, maxLines) {
  const words = text.split(' ');
  let line = '', n = 0;
  for (const wd of words) {
    const test = line ? line + ' ' + wd : wd;
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, y + n * lh); n++; line = wd;
      if (n >= maxLines - 1) { line = words.slice(words.indexOf(wd)).join(' '); break; }
    } else line = test;
  }
  if (line) {
    while (ctx.measureText(line).width > maxW && line.length > 3) line = line.slice(0, -2);
    ctx.fillText(line, x, y + n * lh);
  }
}

function halftoneCircle(ctx, cx, cy, r, step) {
  for (let y = cy - r; y < cy + r; y += step) for (let x = cx - r; x < cx + r; x += step) {
    const d = Math.hypot(x - cx, y - cy) / r;
    if (d > 1) continue;
    ctx.beginPath(); ctx.arc(x, y, step * 0.5 * (1 - d * 0.85), 0, Math.PI * 2); ctx.fill();
  }
}
function poly(ctx, x, y, r, n, a0) {
  ctx.beginPath();
  for (let i = 0; i < n; i++) { const a = a0 + i / n * Math.PI * 2; i ? ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r) : ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
  ctx.fill();
}
function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const seedOf = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);

/**
 * @returns {{ packed: HTMLCanvasElement, w: number, h: number }}
 *   packed: R = mürekkep A, G = siyah mürekkep
 */
export function posterLayers(ev, w = 600) {
  const h = Math.round(w / POSTER_ASPECT);
  const a = document.createElement('canvas'); a.width = w; a.height = h;
  const b = document.createElement('canvas'); b.width = w; b.height = h;
  // Pikseller hemen geri okunacağı için tuval bellekte tutulur (ekran kartından okumak yavaş).
  const read = { willReadFrequently: true };
  shapeLayer(a.getContext('2d', read), w, h, ev.art || {}, seedOf(ev.id));
  textLayer(b.getContext('2d', read), w, h, ev);
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const octx = out.getContext('2d', read);
  const da = a.getContext('2d').getImageData(0, 0, w, h).data;
  const db = b.getContext('2d').getImageData(0, 0, w, h).data;
  const img = octx.createImageData(w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = da[i]; d[i + 1] = db[i]; d[i + 2] = 0; d[i + 3] = 255; }
  octx.putImageData(img, 0, 0);
  return { packed: out, w, h };
}

/** WebGL olmadan: katmanları kağıt üzerinde birleştirir (hafif kaydırmalı). */
export function posterComposite(ev, w = 420) {
  const { packed, h } = posterLayers(ev, w);
  const src = packed.getContext('2d').getImageData(0, 0, w, h).data;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const ink = INKS[ev.art?.ink] || INKS.pink;
  const off = 2; // mürekkep kayması (piksel)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const ax = Math.min(w - 1, x + off), j = (y * w + ax) * 4;
    const A = src[j] / 255, B = src[i + 1] / 255;
    for (let k = 0; k < 3; k++) {
      const p = PAPER[k] / 255;
      const ca = 1 - A * (1 - ink[k] / 255);
      const cb = 1 - B * 0.92 * (1 - BLACK[k] / 255);
      d[i + k] = p * ca * cb * 255;
    }
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
