import { PHOTO_MAX_BYTES } from '../../shared/photo.js';

/*
 * Seçilen fotoğrafı tarayıcıda küçültür: uzun kenar en fazla 1280 px, JPEG. Telefon fotoğrafları
 * (3-8 MB) böylece birkaç yüz KB'a iner ve yeniden çizildiği için EXIF (konum, cihaz) bilgisi gönderilmez.
 * createImageBitmap telefonun döndürme bilgisini (EXIF Orientation) uygular; fotoğraf yan durmaz.
 */
const MAX_SIDE = 1280;

async function decode(file) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* aşağıdaki yola düş */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}

export async function shrinkPhoto(file) {
  if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) throw new Error('Bu bir fotoğraf dosyası değil.');
  if (file.size > 30 * 1024 * 1024) throw new Error('Dosya çok büyük (en fazla 30 MB).');
  let src;
  try { src = await decode(file); } catch { throw new Error('Bu fotoğraf açılamadı. JPEG ya da PNG olarak kaydedip yeniden dene.'); }
  const w0 = src.width, h0 = src.height;
  let scale = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  // Sınırın altına inene kadar önce kaliteyi, gerekirse boyutu düşür.
  for (let attempt = 0; attempt < 6; attempt++) {
    canvas.width = Math.max(1, Math.round(w0 * scale));
    canvas.height = Math.max(1, Math.round(h0 * scale));
    ctx.fillStyle = '#fff'; // saydam PNG'ler siyah görünmesin
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    for (const q of [0.82, 0.7, 0.58]) {
      const url = canvas.toDataURL('image/jpeg', q);
      if ((url.length - url.indexOf(',') - 1) * 0.75 <= PHOTO_MAX_BYTES) { src.close?.(); return url; }
    }
    scale *= 0.75;
  }
  src.close?.();
  throw new Error('Fotoğraf yeterince küçültülemedi.');
}
