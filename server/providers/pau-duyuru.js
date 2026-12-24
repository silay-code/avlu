import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { classifyAnnouncement, excerptOf, PAU } from '../../shared/duyuru.js';
export { excerptOf as excerpt, PAU };

/*
 * Okulun sitesindeki duyurular: Pamukkale Üniversitesi (www.pau.edu.tr/pau/tr/duyurular).
 *
 * Sitenin RSS beslemesi yok; liste sayfası okunur. Sayfa bütün arşivi tek seferde verir (~2,7 MB),
 * bu yüzden nazik davranılır:
 *  - Liste en fazla saatte bir alınır (refreshMs); hata olursa 15 dakika beklenir.
 *  - Yalnızca en yeni `keep` duyuru tutulur. Detay sayfaları yalnızca yeni duyurular için, sırayla ve
 *    aralarında `gapMs` beklenerek alınır; öğrenci açtığında henüz alınmamışsa o an bir istek gider.
 *  - Detay yalnızca listede görülen adresler için istenir (başka adres sorgulatılamaz).
 *  - Sonuçlar diskte (cacheFile) saklanır: site yanıt vermezse ya da internet yoksa son kopya gösterilir.
 *  - Her duyuruda kaynak ve okulun sayfasına bağlantı verilir; metin sitedeki hâliyle, kısaltılmadan aktarılır.
 *
 * Güvenlik: okulun HTML'i arayüze HTML olarak gitmez. Metin bloklara (paragraf, ara başlık, madde) ve
 * bağlantılara (yalnızca http, https, mailto) çevrilir; arayüz bunları textContent ile yazar.
 */

const MONTHS = ['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık'];

/** "14 Aralık 2026" ya da "14 Aralık 2026, 16:31" → ms (Türkiye saati, UTC+3). Çözülemezse null. */
export function parseTrDate(s) {
  const m = /(\d{1,2})\s+([^\s\d,]+)\s+(\d{4})(?:\s*,?\s*(\d{1,2})[:.](\d{2}))?/.exec(String(s || '').trim());
  if (!m) return null;
  const mon = MONTHS.indexOf(m[2].toLocaleLowerCase('tr-TR'));
  if (mon < 0) return null;
  const [d, y, hh, mm] = [Number(m[1]), Number(m[3]), Number(m[4] ?? 12), Number(m[5] ?? 0)];
  return Date.UTC(y, mon, d, hh - 3, mm);
}

const ENT = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '',
  Uuml: 'Ü', uuml: 'ü', Ouml: 'Ö', ouml: 'ö', Ccedil: 'Ç', ccedil: 'ç', Iuml: 'Ï', iuml: 'ï',
  Acirc: 'Â', acirc: 'â', Icirc: 'Î', icirc: 'î', Ucirc: 'Û', ucirc: 'û', Eacute: 'É', eacute: 'é',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', laquo: '«', raquo: '»', hellip: '…', ndash: '–', mdash: '—',
  bull: '•', middot: '·', deg: '°', copy: '©', reg: '®', trade: '™', euro: '€', times: '×',
};
export function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENT[e] ?? all;
  });
}
const stripTags = (s) => decodeEntities(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/[\s ]+/g, ' ').trim();

/** Liste sayfası → [{ slug, title, truncated, date, url }] (sayfadaki sırayla; en yeni üstte). */
export function parseList(html, { limit = 60 } = {}) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*\bclass="[^"]*\bitem\b[^"]*"[^>]*\bhref="(\/pau\/tr\/duyuru\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) && out.length < limit) {
    const slug = decodeURIComponent(m[1].slice(PAU.detailPrefix.length));
    if (!slug || seen.has(slug)) continue;
    const title = stripTags(/<h6[^>]*>([\s\S]*?)<\/h6>/.exec(m[2])?.[1]);
    const dateText = stripTags(/class="publishDate"[^>]*>([\s\S]*?)</.exec(m[2])?.[1]);
    if (!title) continue;
    seen.add(slug);
    const truncated = /(\.\.\.|…)$/.test(title);
    out.push({ slug, title: truncated ? title.replace(/\s*(\.\.\.|…)$/, '…') : title, truncated, date: parseTrDate(dateText), url: PAU.site + PAU.detailPrefix + encodeURIComponent(slug) });
  }
  return out;
}

/** Bağlantıyı mutlak yapar; yalnızca http, https ve mailto kabul edilir. */
function absUrl(href) {
  const raw = decodeEntities(href || '').trim();
  if (!raw || raw.startsWith('#')) return null;
  if (/^mailto:/i.test(raw)) return raw;
  try {
    const u = new URL(raw.startsWith('//') ? 'https:' + raw : raw, PAU.site + '/');
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch { return null; }
}
const FILE_RE = /\.(pdf|docx?|xlsx?|pptx?|zip|rar|odt|ods)(?:$|[?#])/i;

/**
 * Okulun duyuru HTML'i → { blocks: [{ t: 'p'|'h'|'li', text }], links: [{ text, url, file }], images }.
 * Biçim (renk, yazı tipi) atılır; tablo satırları "·" ile ayrılmış tek satıra iner.
 */
export function htmlToBlocks(html, { maxChars = 12000 } = {}) {
  let s = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|iframe)[\s\S]*?<\/\1>/gi, '');
  const links = [];
  const seen = new Set();
  s = s.replace(/<a\b[^>]*?\bhref\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi, (all, q, h1, h2, inner) => {
    const url = absUrl(h1 ?? h2);
    const text = stripTags(inner);
    if (url && !seen.has(url)) {
      seen.add(url);
      const file = FILE_RE.exec(url)?.[1]?.toLowerCase() || null;
      links.push({ text: text || (file ? `${file.toUpperCase()} dosyası` : url), url, file });
    }
    return inner;
  });
  const images = (s.match(/<img\b/gi) || []).length;
  s = s
    .replace(/<h[1-6]\b[^>]*>/gi, '\n\u0001h ')
    .replace(/<li\b[^>]*>/gi, '\n\u0001li ')
    .replace(/<\/t[dh]>/gi, ' · ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|table|ul|ol|blockquote|section|article)>/gi, '\n');
  const blocks = [];
  let total = 0;
  let pending = null; // <li><p>…</p></li>: işaret kendi satırında kalır, türü sonraki satıra geçer
  for (const line of stripTagsKeepLines(s).split('\n')) {
    let t = pending || 'p', text = line;
    const mark = /^\u0001(h|li)(?: |$)/.exec(text);
    if (mark) { t = mark[1]; text = text.slice(mark[0].length); }
    text = text.replace(/\u0001(h|li) ?/g, '').replace(/(\s*·\s*)+$/, '').replace(/^(\s*·\s*)+/, '').trim();
    if (!text) { if (mark) pending = t; continue; }
    pending = null;
    const prev = blocks[blocks.length - 1];
    if (prev && prev.t === 'h' && t === 'h' && prev.text === text) continue;
    if (total + text.length > maxChars) { blocks.push({ t: 'p', text: '(Metnin devamı okulun sayfasında.)' }); break; }
    total += text.length;
    blocks.push({ t, text });
  }
  return { blocks, links: links.slice(0, 30), images };
}
function stripTagsKeepLines(s) {
  return decodeEntities(s.replace(/<[^>]*>/g, ''))
    .split('\n').map((l) => l.replace(/[ \t \r\f\v]+/g, ' ').trim()).join('\n');
}

/** Detay sayfası → { title, addedAt, updatedAt, blocks, links, images }. Duyuru alanı bulunamazsa null. */
export function parseDetail(html) {
  const art = /<article\b[^>]*>([\s\S]*?)<\/article>/.exec(html)?.[1];
  if (!art) return null;
  const title = stripTags(/<h3[^>]*>([\s\S]*?)<\/h3>/.exec(art)?.[1]);
  const updatedAt = parseTrDate(stripTags(/Güncellenme Tarihi:([\s\S]*?)<\//.exec(art)?.[1]));
  const addedAt = parseTrDate(stripTags(/Eklenme Tarihi:([\s\S]*?)<\//.exec(art)?.[1]));
  const i = art.search(/<div\b[^>]*class="[^"]*\bannounceHtml\b/);
  const bodyHtml = i >= 0 ? art.slice(art.indexOf('>', i) + 1) : '';
  return { title, addedAt, updatedAt, ...htmlToBlocks(bodyHtml) };
}

export class PauError extends Error {}

/**
 * Önbellekli okul duyuruları. `snapshot()` beklemeden son bilinen listeyi döndürür (gerekirse arka planda
 * yeniler); `detail(slug)` gerekirse sayfayı alır.
 */
export function createPauDuyuru({
  fetch: fetchImpl = globalThis.fetch, now = () => Date.now(), cacheFile = null, fallbackFile = null, offline = false,
  refreshMs = 60 * 60000, failWaitMs = 15 * 60000, gapMs = 1500, keep = 60, prefetch = 12,
  userAgent = 'Avlu/1.0 (ogrenci kampus uygulamasi; duyurular kaynak gosterilerek aktarilir)', log = () => {},
} = {}) {
  let items = [];             // [{ slug, title, truncated, date, url, category, detail? }]
  let fetchedAt = 0, lastError = null, lastFailAt = 0;
  let diskRead = null, inflight = null, fromSnapshot = false;
  let chain = Promise.resolve(); // okulun sitesine aynı anda tek istek
  let lastReqAt = 0;

  async function get(url) {
    const run = chain.then(async () => {
      const wait = lastReqAt + gapMs - now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastReqAt = now();
      const res = await fetchImpl(url, { signal: AbortSignal.timeout?.(25000), headers: { 'user-agent': userAgent, accept: 'text/html' } });
      if (!res.ok) throw new PauError(`HTTP ${res.status}`);
      return res.text();
    });
    chain = run.catch(() => {});
    return run;
  }

  // Önce son kopya; yoksa projeyle gelen anlık kopya (internet olmadan da gerçek duyurular görünsün).
  async function readDisk() {
    for (const f of [cacheFile, fallbackFile]) {
      if (!f) continue;
      try {
        const saved = JSON.parse(await readFile(f, 'utf8'));
        if (Array.isArray(saved?.items) && saved.items.length) { items = saved.items; fetchedAt = Number(saved.fetchedAt) || 0; fromSnapshot = f === fallbackFile; return; }
      } catch { /* kopya yok ya da bozuk */ }
    }
  }
  let writing = Promise.resolve();
  function writeDisk() {
    if (!cacheFile) return writing;
    const snap = JSON.stringify({ source: PAU.list, fetchedAt, items });
    writing = writing.then(async () => {
      try {
        await mkdir(dirname(cacheFile), { recursive: true });
        await writeFile(`${cacheFile}.tmp`, snap);
        await rename(`${cacheFile}.tmp`, cacheFile);
      } catch (e) { log(`Okul duyuruları kaydedilemedi: ${e.message}`); }
    });
    return writing;
  }
  const ready = () => (diskRead ||= readDisk());

  async function fetchDetail(it) {
    const d = parseDetail(await get(it.url));
    if (!d) throw new PauError('Duyuru sayfasında metin bulunamadı.');
    it.detail = { ...d, fetchedAt: now() };
    if (d.title) { it.title = d.title; it.truncated = false; }
    it.category = classifyAnnouncement(it.title, d.blocks.map((b) => b.text).join(' '));
    return it;
  }

  function refresh({ force = false } = {}) {
    if (inflight) return inflight;
    inflight = (async () => {
      await ready();
      const t = now();
      if (offline || (!force && (t - fetchedAt < refreshMs || t - lastFailAt < failWaitMs))) return;
      try {
        const fresh = parseList(await get(PAU.list), { limit: keep });
        if (!fresh.length) throw new PauError('Liste sayfasında duyuru bulunamadı (sayfanın yapısı değişmiş olabilir).');
        const old = new Map(items.map((x) => [x.slug, x]));
        items = fresh.map((x) => {
          const o = old.get(x.slug);
          // Listede tarih değiştiyse (duyuru güncellendi) detay yeniden alınır.
          const keepDetail = o?.detail && o.date === x.date ? o.detail : null;
          const title = keepDetail?.title || x.title;
          return { ...x, title, truncated: keepDetail ? false : x.truncated, category: classifyAnnouncement(title, keepDetail ? keepDetail.blocks.map((b) => b.text).join(' ') : ''), ...(keepDetail ? { detail: keepDetail } : {}) };
        });
        fetchedAt = now(); lastError = null; fromSnapshot = false;
        await writeDisk();
        log(`Okul duyuruları: ${items.length} duyuru (${PAU.short}).`);
        // Yeni duyuruların detayları, sırayla (en yeniler önce).
        for (const it of items.filter((x) => !x.detail).slice(0, prefetch)) {
          try { await fetchDetail(it); } catch (e) { log(`Duyuru alınamadı (${it.slug}): ${e.message}`); break; }
        }
        await writeDisk();
      } catch (e) {
        lastFailAt = now(); lastError = e instanceof PauError ? e.message : `Siteye ulaşılamadı (${e?.cause?.code || e?.name || 'ağ hatası'})`;
        log(`Okul duyuruları yenilenemedi: ${lastError}`);
      }
    })().finally(() => { inflight = null; });
    return inflight;
  }

  return {
    source: PAU,
    /** Beklemeden son bilinen liste; eskiyse arka planda yenileme başlatır. */
    snapshot() {
      refresh().catch(() => {});
      return items;
    },
    async list() { await ready(); refresh().catch(() => {}); return items; },
    status() { return { name: PAU.name, short: PAU.short, url: PAU.list, fetchedAt: fetchedAt || null, error: lastError, snapshot: fromSnapshot || offline, count: items.length }; },
    async detail(slug) {
      await ready();
      const it = items.find((x) => x.slug === slug);
      if (!it) return null;
      if (!it.detail && !offline) {
        try { await fetchDetail(it); writeDisk(); } catch (e) { log(`Duyuru alınamadı (${slug}): ${e.message}`); }
      }
      return it;
    },
    refresh,
    ready,
  };
}
