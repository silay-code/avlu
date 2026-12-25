import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { decodeEntities } from './pau-duyuru.js';
import { trTitle } from './denizli-cbs.js';

/*
 * Şehirdeki konser ve sahne etkinlikleri: Denizli Büyükşehir Belediyesi'nin herkese açık iki sayfası.
 *  - Kongre ve Kültür Merkezi etkinlik tablosu (kongrekultur.denizli.bel.tr)
 *  - yeniDEN FEST programı (yenidenfest.com; festival bitince kendiliğinden boşalır)
 *
 * Yalnızca olgular alınır (ad, tür, yer, saat); afiş ve metin kopyalanmaz, her satır kaynağına bağlanır.
 * Bilet siteleri kullanılmaz: Biletinial'ın koşulları içeriğin izinsiz yayımlanmasını yasaklıyor, Bubilet ve Passo
 * otomatik erişimi engelliyor.
 *
 * Sayfalar en fazla 6 saatte bir okunur. Bir kaynak yanıt vermezse onun son bilinen kayıtları kalır.
 */
const text = (s) => decodeEntities(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const TR = 3 * 3600000; // Türkiye saati, UTC+3

const VENUE = {
  name: 'Kongre ve Kültür Merkezi', url: 'https://kongrekultur.denizli.bel.tr/',
  /** Tablo satırı: ad, tür, yer, "GG-AA-YYYY SS:DD", bilet bağlantısı. */
  parse(html) {
    const body = /<tbody\b[^>]*areatblProgram[^>]*>([\s\S]*?)<\/tbody>/.exec(html)?.[1];
    if (body == null) return null;
    const out = [];
    for (const [, row] of body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
      const td = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
      const d = /(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2})/.exec(text(td[3]));
      const raw = text(td[0]);
      if (!d || !raw) continue;
      const href = /href="(https:\/\/[^"]+)"/.exec(td[4] || '')?.[1];
      out.push({
        ...cleanTitle(raw), type: text(td[1]) || 'Diğer', place: text(td[2]),
        startsAt: Date.UTC(+d[3], d[2] - 1, +d[1], +d[4], +d[5]) - TR,
        url: href ? decodeEntities(href) : VENUE.url, ticket: !!href,
      });
    }
    return out;
  },
};

const FEST = {
  name: 'yeniDEN FEST', url: 'https://yenidenfest.com/',
  /** Programın metin hâli: <section data-gun="2026-12-24"> içinde "20:00 Tekil-A" satırları. */
  parse(html) {
    const days = [...html.matchAll(/<section\b[^>]*data-gun="(\d{4})-(\d{2})-(\d{2})"[^>]*>([\s\S]*?)<\/section>/g)];
    if (!days.length) return null;
    const out = [];
    for (const [, y, mo, d, body] of days) {
      for (const [, li] of body.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)) {
        const m = /^(\d{1,2}):(\d{2})\s+(.+)$/.exec(text(li));
        // Adı olmayan günlük DJ seansları listeyi doldurmasın.
        if (!m || /^DJ Performans$/i.test(m[3])) continue;
        const night = +m[1] < 5 ? 1 : 0; // 00:30, programda bir önceki günün gecesi
        out.push({
          title: m[3], org: FEST.name, age: null, type: /açılış|kortej|bilim show/i.test(m[3]) ? 'Festival' : 'Konser',
          place: 'Çamlık Bulvarı', startsAt: Date.UTC(+y, mo - 1, +d + night, +m[1], +m[2]) - TR, url: FEST.url, ticket: false,
        });
      }
    }
    return out;
  },
};
export const SOURCES = [VENUE, FEST];

/** 'T.C. … ŞEHİR TİYATROSU "KUAFÖRDE BİR GÜN "(10+) YAŞ ÜZERİ' → { title: 'Kuaförde Bir Gün', org: 'Denizli Şehir Tiyatrosu', age: 10 } */
export function cleanTitle(raw) {
  const age = /\((\d{1,2})\s*\+\)/.exec(raw)?.[1];
  const city = /ŞEHİR TİYATROSU/.test(raw);
  const quoted = /["“]\s*([^"”]+?)\s*["”]/.exec(raw)?.[1];
  const base = city && quoted ? quoted : raw.replace(/\(\d{1,2}\s*\+\)\s*(YAŞ(\s+VE)?(\s+ÜZERİ)?)?/i, '').trim();
  return { title: trTitle(base), org: city ? 'Denizli Şehir Tiyatrosu' : VENUE.name, age: age ? Number(age) : null };
}

export function createSehirEtkinlik({
  fetch: fetchImpl = globalThis.fetch, now = () => Date.now(), cacheFile = null, fallbackFile = null, offline = false,
  refreshMs = 6 * 3600000, failWaitMs = 30 * 60000, log = () => {},
  userAgent = 'Avlu/1.0 (ogrenci kampus uygulamasi; etkinlikler kaynak gosterilerek listelenir)',
} = {}) {
  let bySource = {};   // ad -> { fetchedAt, items }
  let triedAt = 0, failed = [];
  let diskRead = null, inflight = null;

  async function readDisk() {
    for (const f of [cacheFile, fallbackFile]) {
      if (!f) continue;
      try {
        const s = JSON.parse(await readFile(f, 'utf8'));
        if (s?.sources && Object.keys(s.sources).length) { bySource = s.sources; return; }
      } catch { /* kopya yok ya da bozuk */ }
    }
  }
  const ready = () => (diskRead ||= readDisk());
  const oldest = () => Math.min(...SOURCES.map((s) => bySource[s.name]?.fetchedAt || 0));

  function refresh({ force = false } = {}) {
    if (inflight) return inflight;
    inflight = (async () => {
      await ready();
      const t = now();
      if (offline || (!force && (t - oldest() < refreshMs || t - triedAt < failWaitMs))) return;
      triedAt = t;
      failed = [];
      await Promise.all(SOURCES.map(async (s) => {
        try {
          const res = await fetchImpl(s.url, { signal: AbortSignal.timeout(25000), headers: { 'user-agent': userAgent, accept: 'text/html' } });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const items = s.parse(await res.text());
          if (!items) throw new Error('program bulunamadı (sayfanın yapısı değişmiş olabilir)');
          bySource[s.name] = { fetchedAt: now(), items };
        } catch (e) {
          failed.push(s.name);
          log(`Şehir etkinlikleri alınamadı (${s.name}): ${e?.cause?.code || e.message}`);
        }
      }));
      if (failed.length < SOURCES.length && cacheFile) {
        try {
          await mkdir(dirname(cacheFile), { recursive: true });
          await writeFile(`${cacheFile}.tmp`, JSON.stringify({ sources: bySource }));
          await rename(`${cacheFile}.tmp`, cacheFile);
        } catch (e) { log(`Şehir etkinlikleri kaydedilemedi: ${e.message}`); }
      }
    })().finally(() => { inflight = null; });
    return inflight;
  }

  return {
    refresh,
    /** Son bilinen kayıtlar; eskiyse arka planda yenilenir. Hiç kayıt yoksa ilk alım beklenir. */
    async list() {
      await ready();
      const p = refresh();
      if (!Object.keys(bySource).length) await p;
      return { sources: bySource, failed };
    },
  };
}
