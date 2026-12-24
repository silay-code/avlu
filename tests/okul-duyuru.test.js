import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseList, parseDetail, parseTrDate, htmlToBlocks, createPauDuyuru } from '../server/providers/pau-duyuru.js';
import { classifyAnnouncement } from '../shared/duyuru.js';
import { staticSchool } from '../server/core/school-static.js';
import { MemoryStore } from '../server/core/memory-store.js';
import { seed } from '../server/seed.js';
import { createService } from '../server/core/service.js';
import { sha256 } from './helpers.js';

// Okulun sitesindeki yapının kısaltılmış örneği (www.pau.edu.tr/pau/tr/duyurular, Aralık 2026).
const LIST = `<div class="row all-list-announce">
  <div class="col-lg-4"><a class="d-flex flex-column h-100 item" href="/pau/tr/duyuru/yemek-bursu-ilani">
    <h6>2026-2027 Eğitim Öğretim Yılı Yemek Bursu İlanı</h6>
    <div class="subInfo"><span class="publishDate">02 Aralık 2026</span></div></a></div>
  <div class="col-lg-4"><a class="d-flex flex-column h-100 item" href="/pau/tr/duyuru/4b-personel-alim-ilani-12">
    <h6>18.08. 2026 TARİHLİ 4/B SÖZLEŞMELİ PERSONEL ALIM İLANI YEDEK...</h6>
    <div class="subInfo"><span class="publishDate">11 Aralık 2026</span></div></a></div>
  <div class="col-lg-4"><a class="d-flex flex-column h-100 item" href="/pau/tr/duyuru/yemek-bursu-ilani">
    <h6>Tekrar</h6><span class="publishDate">01 Aralık 2026</span></a></div>
</div>`;
const DETAIL = `<html><body><article class="col-md-8"><header>
  <h3>2026-2027 Eğitim Öğretim Yılı Yemek Bursu İlanı</h3>
  <p><em>Güncellenme Tarihi: 05 Aralık 2026, 09:10</em></p>
  <p><em><time pubdate="pubdate">Eklenme Tarihi: 02 Aralık 2026, 14:15</time></em></p></header>
  <div class="announceHtml"><p>Başvurular <strong>&Ccedil;arşamba</strong> g&uuml;n&uuml; başlar.</p>
  <h4>Belgeler</h4><ul><li><p>Öğrenci belgesi</p></li><li>Gelir beyanı</li></ul>
  <p><a href="/sks/dosya/burs.pdf">Başvuru formu</a> · <a href="javascript:alert(1)">tıkla</a> <a href="mailto:sks@pau.edu.tr">e-posta</a></p>
  <script>kotu()</script><img src="x.png"></div></article></body></html>`;

test('liste ayrıştırılır: başlık, tarih, adres; tekrarlar atlanır, kısaltılmış başlık işaretlenir', () => {
  const l = parseList(LIST);
  assert.equal(l.length, 2);
  assert.equal(l[0].slug, 'yemek-bursu-ilani');
  assert.equal(l[0].url, 'https://www.pau.edu.tr/pau/tr/duyuru/yemek-bursu-ilani');
  assert.equal(new Date(l[0].date).toISOString(), '2026-12-02T09:00:00.000Z'); // gün ortası, Türkiye saati
  assert.equal(l[1].truncated, true);
  assert.match(l[1].title, /YEDEK…$/);
  assert.equal(parseTrDate('14 Aralık 2026, 16:31'), Date.UTC(2026, 11, 14, 13, 31));
  assert.equal(parseTrDate('yok'), null);
});

test('detay güvenli bloklara çevrilir: betik, javascript: bağlantısı ve biçim atılır', () => {
  const d = parseDetail(DETAIL);
  assert.equal(d.title, '2026-2027 Eğitim Öğretim Yılı Yemek Bursu İlanı');
  assert.equal(d.addedAt, Date.UTC(2026, 11, 2, 11, 15));
  assert.equal(d.updatedAt, Date.UTC(2026, 11, 5, 6, 10));
  assert.deepEqual(d.blocks, [
    { t: 'p', text: 'Başvurular Çarşamba günü başlar.' },
    { t: 'h', text: 'Belgeler' },
    { t: 'li', text: 'Öğrenci belgesi' },
    { t: 'li', text: 'Gelir beyanı' },
    { t: 'p', text: 'Başvuru formu · tıkla e-posta' },
  ]);
  assert.deepEqual(d.links.map((x) => [x.url, x.file]), [['https://www.pau.edu.tr/sks/dosya/burs.pdf', 'pdf'], ['mailto:sks@pau.edu.tr', null]]);
  assert.equal(d.images, 1);
  assert.equal(JSON.stringify(d).includes('kotu'), false);
  assert.equal(parseDetail('<html>bakım çalışması</html>'), null);
  assert.equal(htmlToBlocks('<p>a</p>'.repeat(5), { maxChars: 2 }).blocks.at(-1).text, '(Metnin devamı okulun sayfasında.)');
});

test('kategori başlıktan çıkarılır; metne yalnızca belirgin işaretlerle bakılır', () => {
  assert.equal(classifyAnnouncement('2026 Yılı 1416 Bursları Başvuruları Başladı'), 'Burs');
  assert.equal(classifyAnnouncement('Erasmus+ Öğrenci Staj Hareketliliği Nihai Sonuçları'), 'Uluslararası');
  assert.equal(classifyAnnouncement('18.08.2026 TARİHLİ 4/B SÖZLEŞMELİ PERSONEL ALIM İLANI'), 'Personel ilanı');
  assert.equal(classifyAnnouncement('Bahar Yarıyılı Yatay Geçiş Başvuru ve Kayıt İşlemleri'), 'Akademik takvim');
  assert.equal(classifyAnnouncement('İŞKUR Gençlik Programı Başlıyor!'), 'Kariyer ve staj');
  assert.equal(classifyAnnouncement('Spor Merkezi’nde Yeni Dönem Kursları'), 'Kurs ve sertifika');
  assert.equal(classifyAnnouncement('Mezunlar Kürsüde', 'uluslararası konuklar katıldı'), 'Genel');
  assert.equal(classifyAnnouncement('Bilgilendirme', 'Erasmus başvuruları açıldı'), 'Uluslararası');
});

function fakeSite() {
  const calls = [];
  let down = false;
  const fetch = async (url) => {
    calls.push(url);
    if (down) throw new TypeError('fetch failed');
    const body = url.endsWith('/duyurular') ? LIST : url.includes('yemek-bursu') ? DETAIL : '<html></html>';
    return { ok: true, status: 200, text: async () => body };
  };
  return { fetch, calls, setDown: (v) => (down = v) };
}

test('okul bağlantısı: önbellek, saatte bir yenileme, site düşünce son kopya; yalnızca listedeki adresler istenir', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'avlu-okul-'));
  const site = fakeSite();
  let t = Date.UTC(2026, 11, 17, 9);
  const p = createPauDuyuru({ fetch: site.fetch, now: () => t, cacheFile: join(dir, 'okul.json'), gapMs: 0, prefetch: 5 });
  await p.refresh();
  const items = await p.list();
  assert.equal(items.length, 2);
  assert.equal(items[0].category, 'Burs');
  assert.ok(items[0].detail, 'yeni duyurunun metni alınır');
  const saved = JSON.parse(await readFile(join(dir, 'okul.json'), 'utf8'));
  assert.equal(saved.items.length, 2);

  const n = site.calls.length;
  await p.refresh();
  assert.equal(site.calls.length, n, 'bir saat dolmadan siteye gidilmez');
  assert.equal(await p.detail('baska-bir-adres'), null);
  assert.equal(site.calls.length, n, 'listede olmayan adres için istek atılmaz');

  t += 61 * 60000;
  site.setDown(true);
  await p.refresh();
  assert.match(p.status().error, /ulaşılamadı/);
  assert.equal((await p.list()).length, 2, 'site düşünce son kopya kalır');

  // Yeni açılış: internet yok, diskteki kopya okunur.
  const p2 = createPauDuyuru({ fetch: site.fetch, now: () => t, cacheFile: join(dir, 'okul.json'), gapMs: 0 });
  assert.equal((await p2.list()).length, 2);
});

test('servis: okul duyuruları kaynak ve özetle döner; bağlı değilse bölüm kapalı', async () => {
  const snap = { fetchedAt: Date.UTC(2026, 11, 16), items: [
    { slug: 'yemek-bursu-ilani', title: 'Yemek Bursu İlanı', category: 'Burs', date: Date.UTC(2026, 11, 2, 9), url: 'https://www.pau.edu.tr/pau/tr/duyuru/yemek-bursu-ilani',
      detail: { addedAt: Date.UTC(2026, 11, 2, 11), updatedAt: Date.UTC(2026, 11, 5), blocks: [{ t: 'p', text: 'Başvurular çarşamba başlar.' }], links: [{ text: 'Form', url: 'https://www.pau.edu.tr/a.pdf', file: 'pdf' }], images: 0 } },
    { slug: 'personel', title: '4/B Personel Alım İlanı', category: 'Personel ilanı', date: Date.UTC(2026, 11, 1, 9), url: 'https://www.pau.edu.tr/pau/tr/duyuru/personel' },
  ] };
  const store = new MemoryStore(() => seed(Date.now(), sha256));
  const svc = createService(store, { sha256, school: staticSchool(snap) });
  svc.setFollows('u1', ['Burs']);
  const r = await svc.schoolAnnouncements('u1');
  assert.equal(r.available, true);
  assert.equal(r.source.short, 'PAÜ');
  assert.equal(r.source.snapshot, true);
  assert.equal(r.items[0].id, 'okul-yemek-bursu-ilani');
  assert.equal(r.items[0].followed, true);
  assert.equal(r.items[0].excerpt, 'Başvurular çarşamba başlar.');
  assert.equal(r.items[0].files, 1);
  assert.equal(r.items[1].excerpt, null);
  const d = await svc.schoolAnnouncement(null, 'yemek-bursu-ilani');
  assert.deepEqual(d.blocks, [{ t: 'p', text: 'Başvurular çarşamba başlar.' }]);
  assert.equal(d.followed, false);
  await assert.rejects(svc.schoolAnnouncement(null, 'yok'), { status: 404 });

  const plain = createService(new MemoryStore(() => seed(Date.now(), sha256)), { sha256 });
  assert.deepEqual(await plain.schoolAnnouncements(null), { available: false, items: [] });
});
