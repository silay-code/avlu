import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { FILE_TYPES } from '../shared/photo.js';

/*
 * İlan fotoğraflarını diskte tutar (veri dosyasının yanındaki photos/ klasörü). JSON veri dosyasına yalnızca
 * fotoğrafın kimliği yazılır, böylece veritabanı küçük kalır. Fotoğraf /api/photos/:id üzerinden sunulur;
 * kaldırılan ilanların fotoğrafları yalnızca moderatöre açıktır (bkz. service.photo).
 */
export function diskPhotos(dir) {
  const file = (id, mime) => join(dir, `${id}.${FILE_TYPES[mime]}`);
  const find = (id) => {
    if (!/^[a-z0-9]+$/.test(id)) return null; // yol dışına çıkılamasın
    for (const mime of Object.keys(FILE_TYPES)) if (existsSync(file(id, mime))) return mime;
    return null;
  };
  return {
    save(id, mime, bytes) { mkdirSync(dir, { recursive: true }); writeFileSync(file(id, mime), bytes); },
    url: (id) => `/api/photos/${id}`,
    has: (id) => !!find(id),
    read(id) { const mime = find(id); return mime ? { mime, bytes: readFileSync(file(id, mime)) } : null; },
  };
}
