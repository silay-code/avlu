import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from '../server/core/memory-store.js';
import { seed } from '../server/seed.js';
import { createService } from '../server/core/service.js';
import { diskPhotos } from '../server/photos.js';
import { parsePhoto } from '../shared/photo.js';
import { fresh, sha256 } from './helpers.js';

// 1x1 piksellik gerçek bir JPEG başlığı yerine yalnızca imza baytları yeterli: tür baytlardan anlaşılır.
const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64');
const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString('base64');
const base = { title: 'Çizim masası', category: 'Yurt ve ev', condition: 'İyi', wants: 'Kitap', desc: '' };

test('ilan fotoğraflarla açılabilir; fotoğrafsız ilan da olur', () => {
  const { svc } = fresh();
  const l = svc.createListing('u3', { ...base, photos: [jpeg, png] });
  assert.equal(l.photos.length, 2);
  assert.match(l.photos[0], /^data:image\/jpeg;base64,/);
  assert.equal(svc.getListing(null, l.id).photos.length, 2);
  assert.deepEqual(svc.createListing('u3', base).photos, []);
});

test('türü baytlar belirler: fotoğraf diye gönderilen başka dosya reddedilir', () => {
  const { svc, data } = fresh();
  const fake = 'data:image/jpeg;base64,' + Buffer.from('<svg onload=alert(1)>').toString('base64');
  assert.throws(() => svc.createListing('u3', { ...base, photos: [fake] }), { status: 400 });
  assert.throws(() => svc.createListing('u3', { ...base, photos: ['javascript:alert(1)'] }), { status: 400 });
  assert.throws(() => svc.createListing('u3', { ...base, photos: 'x' }), { status: 400 });
  assert.equal(parsePhoto(png).mime, 'image/png');
  // hatalı istekte ilan oluşmaz
  assert.equal(data.listings.filter((l) => l.title === base.title).length, 0);
});

test('en fazla 3 fotoğraf ve fotoğraf başına boyut sınırı', () => {
  const { svc } = fresh();
  assert.throws(() => svc.createListing('u3', { ...base, photos: [jpeg, jpeg, jpeg, jpeg] }), { status: 400 });
  const big = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(800 * 1024)]).toString('base64');
  assert.throws(() => svc.createListing('u3', { ...base, photos: [big] }), /çok büyük/);
});

test('sunucuda fotoğraf diske yazılır; kaldırılan ilanın fotoğrafı yalnızca moderatöre açık', () => {
  const dir = mkdtempSync(join(tmpdir(), 'avlu-photo-'));
  try {
    const store = new MemoryStore(() => seed(Date.now(), sha256));
    const svc = createService(store, { sha256, photos: diskPhotos(dir) });
    const l = svc.createListing('u3', { ...base, photos: [jpeg] });
    const id = l.photos[0].split('/').pop();
    assert.match(l.photos[0], /^\/api\/photos\/[a-z0-9]+$/);
    assert.equal(svc.photo(null, id).mime, 'image/jpeg');
    assert.throws(() => svc.photo(null, '../../etc'), { status: 404 });
    store.data.listings.find((x) => x.id === l.id).status = 'removed';
    assert.throws(() => svc.photo('u4', id), { status: 404 });
    assert.equal(svc.photo('u3', id).mime, 'image/jpeg'); // u3 moderatör
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
