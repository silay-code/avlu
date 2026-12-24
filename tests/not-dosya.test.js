import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from '../server/core/memory-store.js';
import { seed } from '../server/seed.js';
import { createService } from '../server/core/service.js';
import { diskPhotos } from '../server/photos.js';
import { parseAttachment } from '../shared/photo.js';
import { fresh, sha256 } from './helpers.js';

const pdf = { name: 'Lineer Cebir / özet.pdf', data: 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n1 0 obj\n').toString('base64') };
const jpeg = { name: 'tahta.jpg', data: 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64') };
const note = { type: 'not', title: 'Öz değer özet notu', course: 'Lineer Cebir', body: '' };

test('ders notuna PDF ve fotoğraf eklenir; ad temizlenir, uzantı gerçek türden gelir', () => {
  const { svc } = fresh();
  const p = svc.createPost('u1', { ...note, files: [pdf, jpeg] });
  assert.equal(p.files.length, 2);
  assert.equal(p.files[0].name, 'Lineer Cebir özet.pdf');
  assert.equal(p.files[0].mime, 'application/pdf');
  assert.equal(p.files[1].name, 'tahta.jpg');
});

test('PDF ya da fotoğraf olmayan dosya, sayı sınırı ve not dışındaki gönderiler reddedilir', () => {
  const { svc } = fresh();
  const html = { name: 'not.pdf', data: 'data:application/pdf;base64,' + Buffer.from('<html><script>alert(1)</script>').toString('base64') };
  assert.throws(() => svc.createPost('u1', { ...note, files: [html] }), /Yalnızca PDF/);
  assert.throws(() => svc.createPost('u1', { ...note, files: [pdf, pdf, pdf] }), { status: 400 });
  assert.throws(() => svc.createPost('u1', { type: 'soru', title: 'Dosyalı bir soru', course: 'Fizik', body: 'Ayrıntılar burada.', files: [pdf] }), { status: 400 });
  assert.throws(() => parseAttachment({ name: 'x', data: 'data:application/pdf;base64,' + Buffer.alloc(5 * 1024 * 1024 + 100, 65).toString('base64') }), /çok büyük/);
});

test('sunucuda ek diske yazılır ve indirilir; kaldırılan notun eki yalnızca moderatöre açık', () => {
  const dir = mkdtempSync(join(tmpdir(), 'avlu-not-'));
  try {
    const store = new MemoryStore(() => seed(Date.now(), sha256));
    const svc = createService(store, { sha256, photos: diskPhotos(dir) });
    const p = svc.createPost('u1', { ...note, files: [pdf] });
    const id = p.files[0].url.split('/').pop();
    const f = svc.photo(null, id);
    assert.equal(f.mime, 'application/pdf');
    assert.equal(f.name, 'Lineer Cebir özet.pdf');
    svc.createReport('u2', { targetType: 'post', targetId: p.id, reason: 'kopya' });
    svc.modResolve('u3', 'post', p.id, 'remove');
    assert.throws(() => svc.photo('u2', id), { status: 404 });
    assert.equal(svc.photo('u3', id).mime, 'application/pdf');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
