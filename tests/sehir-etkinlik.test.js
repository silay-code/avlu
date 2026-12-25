import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSehirEtkinlik } from '../server/providers/sehir-etkinlik.js';
import { cityUpcoming } from '../shared/sehir.js';
import { match } from '../server/core/routes.js';
import { MemoryStore } from '../server/core/memory-store.js';
import { createService } from '../server/core/service.js';
import { seed } from '../server/seed.js';
import { sha256 } from './helpers.js';

// Sayfaların kısaltılmış yapısı (Aralık 2026).
const KKM = `<table><tbody id="ContentPlaceHolder1_areatblProgram" class="icerik"><tr>
<td style="color:#bde0fe">T.C.DENİZLİ BÜYÜKŞEHİR BELEDİYESİ ŞEHİR TİYATROSU"KUAFÖRDE BİR GÜN "(10+) YAŞ ÜZERİ </td><td>Tiyatro</td><td>Fatma Yıldız Salonu</td><td>25-12-2026 20:00</td>
<td><a href="https://ebilet.denizli.bel.tr" target="_blank">DBB E-Bilet</a></td></tr>
<tr><td>GÖRKEM AĞAR ANADOLU'DAN DÜNYAYA </td><td>Konser</td><td>Mehmet Gazi Salonu</td><td>03-01-2027 20:00</td><td><a href="javascript:x()">x</a></td></tr>
<tr><td>TARİHSİZ</td><td>Konser</td><td>-</td><td>yakında</td><td></td></tr></tbody></table>`;
const FEST = `<section data-gun="2026-12-31"><h3>31 Aralık</h3><ul><li>12:00 DJ Performans</li><li>18:00 Yılbaşı Korteji</li><li>22:00 Dedublüman</li><li>00:30 Gece Grubu</li></ul></section>`;
const NOW = Date.UTC(2026, 11, 24, 9);
const site = (over = {}) => async (url) => {
  const html = String(url).includes('kongrekultur') ? over.kkm ?? KKM : over.fest ?? FEST;
  if (html === 'HATA') throw new Error('ağ');
  return { ok: true, status: 200, text: async () => html };
};
const byTitle = (items) => Object.fromEntries(items.map((x) => [x.title, x]));

test('şehir etkinlikleri: iki kaynak ayrıştırılır, saat Türkiye saatidir, sıralı gelir', async () => {
  const r = cityUpcoming(await createSehirEtkinlik({ fetch: site(), now: () => NOW }).list(), NOW);
  const x = byTitle(r.items);
  assert.equal(r.items.length, 5);
  assert.deepEqual([x['Kuaförde Bir Gün'].category, x['Kuaförde Bir Gün'].org, x['Kuaförde Bir Gün'].age], ['Tiyatro', 'Denizli Şehir Tiyatrosu', 10]);
  assert.equal(x['Kuaförde Bir Gün'].startsAt, Date.UTC(2026, 11, 25, 17));
  assert.equal(x['Dedublüman'].category, 'Konser');
  assert.equal(x['Yılbaşı Korteji'].category, 'Festival');
  assert.equal(x['Gece Grubu'].startsAt, Date.UTC(2026, 11, 31, 21, 30)); // 1 Ocak 00.30
  assert.deepEqual(r.items.map((i) => i.startsAt), r.items.map((i) => i.startsAt).sort((a, b) => a - b));
  assert.ok(r.items.every((i) => i.url.startsWith('https://')));
  // Afiş ve adres için gerekenler: her birinin kendi adresi, rengi ve şekli var.
  assert.equal(new Set(r.items.map((i) => i.slug)).size, 5);
  assert.equal(x['Kuaförde Bir Gün'].slug, 'sehir-kuaforde-bir-gun-202612252000');
  assert.ok(r.items.every((i) => i.city && i.art.ink && i.art.shape && i.art.word));
});

test('şehir etkinlikleri: bir kaynak bozulunca ötekiler ve son bilinen kayıt kalır', async () => {
  const cacheFile = join(await mkdtemp(join(tmpdir(), 'avlu-sehir-')), 'c.json');
  await createSehirEtkinlik({ fetch: site(), now: () => NOW, cacheFile }).list();
  const p = createSehirEtkinlik({ fetch: site({ kkm: '<html></html>', fest: 'HATA' }), now: () => NOW, cacheFile });
  await p.refresh({ force: true });
  const d = await p.list();
  assert.equal(d.failed.length, 2);
  assert.equal(cityUpcoming(d, NOW).items.length, 5);
});

test('şehir etkinlikleri: 6 saat dolmadan siteye yeniden gidilmez, geçenler listeden düşer', async () => {
  let n = 0, t = NOW;
  const p = createSehirEtkinlik({ fetch: (u) => { n++; return site()(u); }, now: () => t });
  await p.list(); await p.list(); await p.refresh();
  assert.equal(n, 2);
  t += 7 * 3600000; await p.refresh();
  assert.equal(n, 4);
  assert.deepEqual(cityUpcoming(await p.list(), Date.UTC(2027, 0, 2)).items.map((x) => x.category), ['Konser']);
});

test('şehir etkinlikleri: adres etkinlik ayrıntısıyla karışmaz; kaynak bağlı değilse bölüm kapalı', async () => {
  assert.equal(match('GET', '/api/events/sehir').route.path, '/api/events/sehir');
  const svc = createService(new MemoryStore(() => seed(NOW, sha256)), { sha256, now: () => NOW });
  assert.deepEqual(await svc.cityEvents(), { available: false, items: [] });
});
