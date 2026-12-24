import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

/*
 * Denizli Büyükşehir Belediyesi CBS (ArcGIS) otobüs servisleri: duraklar, hat güzergâhları, kart dolum noktaları.
 *
 *   https://adres.denizli.bel.tr/arcgis/rest/services/Otobus/otbushatsorgu/MapServer
 *     0 durak         nokta   Adi (durak adı), Ulasimid (belediyenin durak numarası), Durak_durum
 *     1 DOLUMNOKTASI  nokta   adi, aciklama, adres, bayituru
 *     2 hatyon        çizgi   hatno, adi (hat adı), hatyon (1 ya da 2: yön)
 *     3 hat           tablo   eski hat numaraları (1-43) ve boş bir "hareketsaat" alanı: KULLANILMAZ
 *
 * 15 Ekim 2026'da doğrulandı: anahtar istemiyor, JSON veriyor, outSR=4326 ile WGS84 koordinat döndürüyor.
 * Sefer saati, canlı otobüs ve varış süresi BU SERVİSTE YOK.
 *
 * Servisin kısıtları ve buradaki karşılıkları:
 *  - Sayfalama yok (ArcGIS 10.31, "Pagination is not supported"), bir sorgu en fazla 1000 kayıt: önce
 *    returnIdsOnly ile kimlikler alınır, sonra objectIds ile 400'lük parçalar istenir.
 *  - Sunucunun adı zaman zaman çözülemiyor (DNS): her istek birkaç kez denenir.
 *  - Veri seyrek değişir: 24 saat önbellekte tutulur, data/ altına (git'e girmez) bir kopyası yazılır.
 *    Servis yanıt vermezse son kopya "eski" işaretiyle gösterilir; hiç kopya yoksa hata döner.
 *  - Durak ile hat arasında bağ yok (durak katmanındaki hatyonid ve Durakkodu alanları boş). Hangi hattın
 *    hangi duraktan geçtiği burada güzergâh çizgisinin durağa uzaklığından ÇIKARILIR ve her yanıtta
 *    "tahmini" diye işaretlenir; resmî durak listesi değildir.
 */
export const CBS_BASE = 'https://adres.denizli.bel.tr/arcgis/rest/services/Otobus/otbushatsorgu/MapServer';
export const CBS_ATTRIBUTION = 'Kaynak: Denizli Büyükşehir Belediyesi CBS servisi (adres.denizli.bel.tr).';
export const NEAR_LINE_M = 25; // güzergâh çizgisi duraktan en fazla bu kadar uzaktan geçiyorsa "yakından geçiyor"
const TTL = 24 * 3600000;
const RETRY_AFTER_FAIL = 5 * 60000; // başarısız denemeden sonra yeniden denemeden önce bekle
const CHUNK = 400;
// Denizli il sınırının kabaca çevresi: koordinatı bunun dışına düşen kayıt bozuk sayılır.
const inDenizli = ([la, lo]) => la > 37.2 && la < 38.6 && lo > 28.4 && lo < 30.1;

export class CbsError extends Error {}

const clean = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
const r6 = (v) => Math.round(v * 1e6) / 1e6;
const lineOrder = (a, b) => (parseInt(a.no, 10) || 0) - (parseInt(b.no, 10) || 0) || a.no.localeCompare(b.no, 'tr');

/** ArcGIS yanıtlarını uygulamanın biçimine çevirir. Ağdan bağımsız; testlerde doğrudan kullanılır. */
export function normalize({ stops: rawStops, lines: rawLines, topups: rawTopups }, fetchedAt) {
  const codeCount = new Map();
  for (const f of rawStops) { const c = clean(f.attributes.Ulasimid); if (c) codeCount.set(c, (codeCount.get(c) || 0) + 1); }
  const stops = [];
  for (const f of rawStops) {
    const g = f.geometry;
    if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y)) continue;
    const at = [r6(g.y), r6(g.x)];
    if (!inDenizli(at)) continue;
    const code = clean(f.attributes.Ulasimid) || null;
    // Kimlik: durak numarası tekse o, değilse ArcGIS nesne numarası.
    const id = code && codeCount.get(code) === 1 && /^[\w-]{1,20}$/.test(code) ? code : `o${f.attributes.OBJECTID}`;
    stops.push({ id, code, name: clean(f.attributes.Adi) || 'Adsız durak', at });
  }

  const byNo = new Map();
  for (const f of rawLines) {
    const no = clean(f.attributes.hatno);
    const paths = (f.geometry?.paths || []).map((p) => p.map(([x, y]) => [r6(y), r6(x)])).filter((p) => p.length > 1);
    if (!no || !paths.length) continue;
    if (!byNo.has(no)) byNo.set(no, { no, name: clean(f.attributes.adi), dirs: [] });
    const line = byNo.get(no);
    line.name ||= clean(f.attributes.adi);
    const dir = Number(f.attributes.hatyon) || line.dirs.length + 1;
    const same = line.dirs.find((d) => d.dir === dir);
    if (same) same.paths.push(...paths); else line.dirs.push({ dir, paths });
  }
  const lines = [...byNo.values()].sort(lineOrder);
  for (const l of lines) l.dirs.sort((a, b) => a.dir - b.dir);

  const topups = [];
  for (const f of rawTopups) {
    const g = f.geometry;
    if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y)) continue;
    const at = [r6(g.y), r6(g.x)];
    if (!inDenizli(at)) continue;
    const name = clean(f.attributes.adi) || 'Dolum noktası';
    const note = clean(f.attributes.aciklama);
    topups.push({ id: `k${f.attributes.OBJECTID}`, name, type: clean(f.attributes.bayituru) || null, address: clean(f.attributes.adres) || null, note: note && note !== name ? note : null, at });
  }
  return indexData({ fetchedAt, stops, lines, topups });
}

/*
 * Durak ↔ hat çıkarımı. Duraklar metre ızgarasına yerleştirilir; her güzergâh parçası yalnızca çevresindeki
 * hücrelere bakar. Sonuç: her yönde, güzergâh boyunca sıralı "yakından geçilen duraklar".
 */
function indexData(ds) {
  const lat0 = 37.78, kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540;
  const xy = ([la, lo]) => [lo * kx, la * ky];
  const CELL = 100;
  const grid = new Map();
  const key = (cx, cy) => `${cx}:${cy}`;
  const pts = ds.stops.map((s) => xy(s.at));
  pts.forEach(([x, y], i) => { const k = key(Math.floor(x / CELL), Math.floor(y / CELL)); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });

  const stopLines = new Map(); // durak kimliği -> Map(hatNo -> Set(yön))
  for (const line of ds.lines) {
    for (const d of line.dirs) {
      const best = new Map(); // durak sırası -> { t: güzergâh üzerindeki konum (m), dist }
      let along = 0;
      for (const path of d.paths) {
        for (let i = 0; i < path.length - 1; i++) {
          const [ax, ay] = xy(path[i]), [bx, by] = xy(path[i + 1]);
          const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy, L = Math.sqrt(L2);
          const x0 = Math.floor((Math.min(ax, bx) - NEAR_LINE_M) / CELL), x1 = Math.floor((Math.max(ax, bx) + NEAR_LINE_M) / CELL);
          const y0 = Math.floor((Math.min(ay, by) - NEAR_LINE_M) / CELL), y1 = Math.floor((Math.max(ay, by) + NEAR_LINE_M) / CELL);
          for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
            for (const si of grid.get(key(cx, cy)) || []) {
              const [px, py] = pts[si];
              const t = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
              const dist = Math.hypot(px - ax - t * dx, py - ay - t * dy);
              if (dist > NEAR_LINE_M) continue;
              const prev = best.get(si);
              if (!prev || dist < prev.dist) best.set(si, { t: along + t * L, dist });
            }
          }
          along += L;
        }
      }
      d.stops = [...best.entries()].sort((a, b) => a[1].t - b[1].t).map(([si]) => ds.stops[si].id);
      for (const sid of d.stops) {
        if (!stopLines.has(sid)) stopLines.set(sid, new Map());
        const m = stopLines.get(sid);
        if (!m.has(line.no)) m.set(line.no, new Set());
        m.get(line.no).add(d.dir);
      }
    }
  }
  const stopById = new Map(ds.stops.map((s) => [s.id, s]));
  const lineByNo = new Map(ds.lines.map((l) => [l.no, l]));
  const topupById = new Map(ds.topups.map((k) => [k.id, k]));
  return { ...ds, stopLines, stopById, lineByNo, topupById };
}

/** Kayıtlı kopyada (data/denizli-cbs.json) ham yanıtlar saklanır; çıkarım her açılışta yeniden yapılır. */
export function createDenizliCbs({ fetch: fetchImpl = globalThis.fetch, now = () => Date.now(), cacheFile = null, base = CBS_BASE, userAgent = 'Avlu/1.0 (kampus uygulamasi)', retries = 3, log = () => {} } = {}) {
  let data = null;          // normalize edilmiş veri
  let inflight = null;
  let lastError = null, lastFailAt = 0;
  let diskTried = false;

  async function getJson(params) {
    // POST: 400 nesne numarası IIS'in adres uzunluğu sınırını (~2 KB, 404 döner) aşar; ArcGIS sorguyu form gövdesiyle de kabul eder.
    const url = `${base}/${params.layer}/query`;
    const form = new URLSearchParams({ ...params.q, f: 'json' }).toString();
    let err;
    for (let i = 0; i < retries; i++) {
      try {
        const res = await fetchImpl(url, {
          method: 'POST', body: form, signal: AbortSignal.timeout?.(30000),
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': userAgent, accept: 'application/json' },
        });
        if (!res.ok) throw new CbsError(`HTTP ${res.status}`);
        const body = await res.json();
        if (body?.error) throw new CbsError(`ArcGIS hatası ${body.error.code}: ${body.error.message}`);
        return body;
      } catch (e) {
        err = e;
        if (i < retries - 1) await new Promise((r) => setTimeout(r, 400 * (i + 1)));
      }
    }
    throw err instanceof CbsError ? err : new CbsError(`Servise ulaşılamadı (${err?.cause?.code || err?.message || 'ağ hatası'})`);
  }

  async function layerAll(layer, outFields, extra = {}) {
    const ids = (await getJson({ layer, q: { where: '1=1', returnIdsOnly: 'true' } })).objectIds || [];
    ids.sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < ids.length; i += CHUNK) {
      const body = await getJson({ layer, q: { objectIds: ids.slice(i, i + CHUNK).join(','), outFields, outSR: '4326', returnGeometry: 'true', ...extra } });
      out.push(...(body.features || []));
    }
    return out;
  }

  async function fetchRaw() {
    // Sırayla: belediye sunucusuna aynı anda birden çok istek gönderilmez.
    const stops = await layerAll(0, 'OBJECTID,Adi,Ulasimid');
    const topups = await layerAll(1, 'OBJECTID,adi,aciklama,adres,bayituru');
    // Çizgiler ~2 m hassasiyetle sadeleştirilir (haritada fark edilmez, yanıt küçülür).
    const lines = await layerAll(2, 'OBJECTID,hatno,adi,hatyon', { maxAllowableOffset: '0.00002' });
    if (!stops.length) throw new CbsError('Servis durak döndürmedi.');
    return { stops, topups, lines };
  }

  async function readDisk() {
    diskTried = true;
    if (!cacheFile) return;
    try {
      const saved = JSON.parse(await readFile(cacheFile, 'utf8'));
      if (saved?.raw && Number.isFinite(saved.fetchedAt)) data = normalize(saved.raw, saved.fetchedAt);
    } catch { /* kopya yok ya da bozuk: ağdan alınır */ }
  }

  async function writeDisk(raw, fetchedAt) {
    if (!cacheFile) return;
    try {
      await mkdir(dirname(cacheFile), { recursive: true });
      const tmp = `${cacheFile}.tmp`;
      await writeFile(tmp, JSON.stringify({ fetchedAt, source: base, raw }));
      await rename(tmp, cacheFile);
    } catch (e) { log(`CBS kopyası yazılamadı: ${e.message}`); }
  }

  function refresh() {
    inflight ||= (async () => {
      try {
        const raw = await fetchRaw();
        const t = now();
        data = normalize(raw, t);
        lastError = null;
        await writeDisk(raw, t);
        log(`CBS: ${data.stops.length} durak, ${data.lines.length} hat, ${data.topups.length} dolum noktası alındı.`);
      } catch (e) {
        lastError = e; lastFailAt = now();
        log(`CBS servisi: ${e.message}`);
      } finally { inflight = null; }
    })();
    return inflight;
  }

  return {
    id: 'denizli-cbs',
    attribution: CBS_ATTRIBUTION,
    nearMeters: NEAR_LINE_M,
    /**
     * Güncel veri. Taze kopya varsa hemen döner; eskiyse arka planda yenilenir ve eski kopya "stale" ile döner.
     * Hiç veri yoksa servisin yanıtı beklenir; o da olmazsa CbsError fırlatılır.
     */
    async get() {
      if (!diskTried) await readDisk();
      const age = data ? now() - data.fetchedAt : Infinity;
      const mayRetry = now() - lastFailAt > RETRY_AFTER_FAIL;
      if (data && age < TTL) return { data, stale: false };
      if (data) { if (mayRetry) refresh(); return { data, stale: true, error: lastError?.message || null }; }
      if (inflight || mayRetry) await refresh();
      if (data) return { data, stale: false };
      throw new CbsError(lastError?.message || 'Servise ulaşılamadı.');
    },
    /** Sunucu açılışında önbelleği ısıtmak için. Hata fırlatmaz. */
    warm() { return this.get().catch(() => {}); },
  };
}

/*
 * CBS verisinden rota planlayıcının tarife biçimi (shared/transit.js): her hattın her yönü bir güzergâh.
 * Şekil belediyenin güzergâh çizgisi; duraklar çizgi üzerindeki izdüşümleriyle şekle eklenir (stopIdx),
 * böylece binilen ve inilen durak arası tam yol çizgisiyle çizilir. Durak sırası indexData'daki çıkarımla
 * aynıdır (çizgiye 25 m'den yakın duraklar, güzergâh boyunca). Sefer saati yoktur; süre tahmini güzergâh
 * boyunca uzaklıktan (dakikada 300 m, ~18 km/sa).
 */
const BUS_M_PER_MIN = 300;
const INKS = ['blue', 'green', 'pink', 'orange', 'ink', 'yellow'];
const SMALL = new Set(['ve', 'ile', 'de', 'da']);
// Durak adlarında geçen kısaltmalar. Bunlar ve noktalı, sayılı ya da sesli harfsiz kelimeler (E.M.L, 4A, SGK) büyük kalır.
const ACRONYMS = new Set(['PAÜ', 'TOKİ', 'PTT', 'AVM', 'DSİ', 'MEB', 'KYK', 'TCDD', 'DUAŞ', 'TEDAŞ', 'SGK', 'TSE', 'TRT', 'İŞKUR', 'OSB', 'BLD']);
/** "BAYRAMYERİ MEYDANI" → "Bayramyeri Meydanı", "PAÜ HASTANESİ" → "PAÜ Hastanesi". */
export function trTitle(s) {
  if (!s || s !== s.toLocaleUpperCase('tr-TR')) return s;
  return s.split(' ').map((w, i) => {
    const low = w.toLocaleLowerCase('tr-TR');
    if (i && SMALL.has(low)) return low;
    if (/[.\d]/.test(w) || ACRONYMS.has(w) || !/[AEIİOÖUÜ]/.test(w)) return w;
    return low.charAt(0).toLocaleUpperCase('tr-TR') + low.slice(1);
  }).join(' ');
}

export function cbsToTransit(data) {
  const lat0 = 37.78, kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540;
  const xy = ([la, lo]) => [lo * kx, la * ky];
  const used = new Set();
  const routes = [], patterns = [];
  for (const line of data.lines) {
    const rid = `cbs-${line.no}`;
    let any = false;
    for (const d of line.dirs) {
      if ((d.stops || []).length < 2) continue;
      const path = d.paths.flat();
      const P = path.map(xy);
      // Her durağın çizgideki en yakın noktası: parça sırası, parça içi oran, güzergâh boyunca konum.
      const cum = [0];
      for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
      const proj = d.stops.map((sid) => {
        const [px, py] = xy(data.stopById.get(sid).at);
        let best = { seg: 0, f: 0, dist: Infinity };
        for (let i = 0; i < P.length - 1; i++) {
          const [ax, ay] = P[i], [bx, by] = P[i + 1], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
          const f = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
          const dist = Math.hypot(px - ax - f * dx, py - ay - f * dy);
          if (dist < best.dist) best = { seg: i, f, dist };
        }
        return { sid, ...best, t: cum[best.seg] + best.f * (cum[best.seg + 1] - cum[best.seg] || 0) };
      });
      // Şekil: çizginin köşeleri ve sırasıyla durak izdüşümleri.
      const shape = [], stopIdx = new Array(proj.length);
      const order = proj.map((p, k) => k).sort((a, b) => proj[a].t - proj[b].t);
      let o = 0;
      for (let i = 0; i < path.length; i++) {
        shape.push(path[i]);
        while (o < order.length && proj[order[o]].seg === i) {
          const p = proj[order[o]], a = path[i], b = path[i + 1] || a;
          shape.push([r6(a[0] + (b[0] - a[0]) * p.f), r6(a[1] + (b[1] - a[1]) * p.f)]);
          stopIdx[order[o]] = shape.length - 1;
          o++;
        }
      }
      const stops = order.map((k) => proj[k].sid);
      const idx = order.map((k) => stopIdx[k]);
      let prev = 0;
      const offsets = order.map((k, n) => (prev = n ? Math.max(prev, Math.round((proj[k].t - proj[order[0]].t) / BUS_M_PER_MIN)) : 0));
      for (const sid of stops) used.add(sid);
      patterns.push({
        id: `${rid}-${d.dir}`, routeId: rid, headsign: trTitle(data.stopById.get(stops[stops.length - 1]).name),
        stops, offsets, shape, stopIdx: idx, roadShape: true, trips: { weekday: [], saturday: [], sunday: [] },
      });
      any = true;
    }
    if (any) routes.push({ id: rid, short: line.no, name: trTitle(line.name) || `Hat ${line.no}`, mode: 'bus', ink: INKS[routes.length % INKS.length], agency: 'Denizli Büyükşehir Belediyesi' });
  }
  const stops = data.stops.filter((s) => used.has(s.id)).map((s) => ({ id: s.id, name: trTitle(s.name), at: s.at, code: s.code }));
  return { stops, routes, patterns };
}
