// Uygulama simgeleri (PWA): koyu zemin üzerinde üst üste binen üç riso mürekkep noktası.
// Bağımlılık yok: PNG, node:zlib ile yazılır. Çalıştırma: node scripts/make-icons.js (çıktı public/icons/).
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) raw.set(pixel(x + 0.5, y + 0.5), y * (size * 4 + 1) + 1 + x * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const BG = [18, 20, 23];
const INKS = [[255, 79, 163], [111, 139, 255], [255, 212, 0]];
// Nokta merkezleri ve yarıçap: tuvalin oranı olarak (maskable güvenli alanı merkezdeki %80).
const DOTS = [[0.40, 0.42], [0.60, 0.42], [0.50, 0.60]];
const R = 0.17;

function icon(size, { rounded }) {
  const rad = size * 0.22;
  return png(size, (x, y) => {
    // Köşeleri yuvarlatılmış kare (maskable sürümde tam kare: sistem kendi maskesini uygular).
    if (rounded) {
      const cx = Math.min(Math.max(x, rad), size - rad), cy = Math.min(Math.max(y, rad), size - rad);
      const d = Math.hypot(x - cx, y - cy);
      if (d > rad) return [0, 0, 0, 0];
    }
    let c = [...BG];
    for (let i = 0; i < DOTS.length; i++) {
      const d = Math.hypot(x / size - DOTS[i][0], y / size - DOTS[i][1]);
      const a = Math.max(0, Math.min(1, (R - d) * size + 0.5)); // kenar yumuşatma
      // "screen" karışımı: koyu zeminde riso mürekkeplerinin üst üste binmesi
      if (a > 0) c = c.map((v, k) => Math.round(v + (255 - (255 - v) * (255 - INKS[i][k]) / 255 - v) * a));
    }
    return [...c, 255];
  });
}

mkdirSync('public/icons', { recursive: true });
for (const s of [192, 512]) {
  writeFileSync(`public/icons/avlu-${s}.png`, icon(s, { rounded: true }));
  writeFileSync(`public/icons/avlu-maskable-${s}.png`, icon(s, { rounded: false }));
}
writeFileSync('public/icons/apple-touch-icon.png', icon(180, { rounded: false }));
console.log('Simgeler public/icons/ altına yazıldı.');
