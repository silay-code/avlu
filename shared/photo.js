/*
 * İlan fotoğrafları. İstemci fotoğrafı tarayıcıda küçültüp data URL olarak gönderir; sunucu (ve tarayıcı
 * önizlemesi) burada çözer ve doğrular. Dosya uzantısına ya da istemcinin yazdığı türe güvenilmez:
 * türü dosyanın ilk baytları belirler. Node 20+ ve tarayıcıda aynı çalışır (atob ikisinde de var).
 */
export const PHOTO_MAX = 3;            // ilan başına en fazla fotoğraf
export const PHOTO_MAX_BYTES = 700 * 1024; // küçültülmüş tek fotoğrafın üst sınırı
export const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
/* Ders notu ekleri: PDF ya da (tarayıcıda küçültülmüş) fotoğraf. Diskte aynı klasörde durur. */
export const FILE_TYPES = { ...PHOTO_TYPES, 'application/pdf': 'pdf' };
export const NOTE_FILES_MAX = 2;
export const PDF_MAX_BYTES = 5 * 1024 * 1024;

/** İlk baytlara bakarak gerçek türü bulur; tanınmazsa null. */
export function sniff(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Ders notu eki: { name, data: "data:...;base64,..." } -> { name, mime, bytes }.
 * Tür ilk baytlardan belirlenir (PDF "%PDF-" ile başlar); istemcinin yazdığı türe ve dosya adına güvenilmez.
 */
export function parseAttachment(file) {
  if (!file || typeof file !== 'object' || typeof file.data !== 'string') throw new Error('Dosya okunamadı.');
  const m = /^data:[a-z]+\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/]+={0,2})$/.exec(file.data);
  if (!m) throw new Error('Dosya okunamadı.');
  if (m[1].length * 0.75 > PDF_MAX_BYTES + 3) throw new Error('Dosya çok büyük (en fazla 5 MB).');
  let bin;
  try { bin = atob(m[1]); } catch { throw new Error('Dosya okunamadı.'); }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const isPdf = bytes.length > 5 && String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-';
  const mime = isPdf ? 'application/pdf' : sniff(bytes);
  if (!mime) throw new Error('Yalnızca PDF ya da fotoğraf (JPEG, PNG, WebP) eklenebilir.');
  if (!isPdf && bytes.length > PHOTO_MAX_BYTES) throw new Error('Fotoğraf çok büyük.');
  // Ad yalnızca gösterim ve indirme içindir: yol karakterleri atılır, uzantı gerçek türe göre konur.
  const base = String(file.name || 'not').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 70) || 'not';
  return { name: `${base}.${FILE_TYPES[mime]}`, mime, bytes };
}

/** "data:image/jpeg;base64,..." -> { mime, bytes }. Geçersizse Türkçe bir hata iletisiyle Error fırlatır. */
export function parsePhoto(dataUrl) {
  if (typeof dataUrl !== 'string') throw new Error('Fotoğraf okunamadı.');
  const m = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!m) throw new Error('Fotoğraf okunamadı.');
  if (m[2].length * 0.75 > PHOTO_MAX_BYTES + 3) throw new Error('Fotoğraf çok büyük.');
  let bin;
  try { bin = atob(m[2]); } catch { throw new Error('Fotoğraf okunamadı.'); }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const mime = sniff(bytes);
  if (!mime) throw new Error('Yalnızca JPEG, PNG ya da WebP fotoğraf yüklenebilir.');
  return { mime, bytes };
}

/** Kalıcılığı olmayan fotoğraf deposu (testler ve tarayıcı önizlemesi): fotoğraf data URL olarak döner. */
export function memoryPhotos() {
  const map = new Map();
  return {
    save(id, mime, bytes) {
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      map.set(id, `data:${mime};base64,${btoa(bin)}`);
    },
    url: (id) => map.get(id) || null,
    has: (id) => map.has(id),
  };
}
