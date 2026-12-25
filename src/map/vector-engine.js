import { decodeTile } from './mvt.js';
import { paintTile, extractLabels, dropBuildings, DATA_MAX_ZOOM } from './vector-style.js';

/*
 * Vektör karo motoru: indir → çöz → çiz. Web Worker'da çalışır (vector-worker.js); Worker ya da
 * OffscreenCanvas yoksa aynı kod ana iş parçacığında çalışır (vector-basemap.js).
 *
 * Gelen iletiler:
 *   { type: 'init', url, hide }                    TileJSON adresi ya da {z}/{x}/{y} şablonu; çizilmeyecek binalar
 *   { type: 'theme', colors, ver }                 renkler değişince
 *   { type: 'bake', key, z, x, y, size, px, ver }  bir görüntü karosu iste (z: tam sayı yakınlık)
 *   { type: 'cancel', key }                        artık gerekmeyen isteği bırak
 * Giden iletiler:
 *   { type: 'ready', maxzoom } | { type: 'error', message }
 *   { type: 'tile', key, image, ver, ms }          image: ImageBitmap (Worker) ya da tuval
 *   { type: 'labels', dkey, list }                 her veri karosu için bir kez
 *   { type: 'fail', key }                          ağ hatası: ana taraf sonra yeniden ister
 */
export function createEngine(post, { makeCanvas, finish }) {
  let template = null, maxzoom = DATA_MAX_ZOOM, colors = null, ver = 0, hide = [];
  const data = new Map();     // dkey -> { state, tile, ctrl, waiting: Set(job) }
  const DATA_CACHE = 48;
  const queue = [];           // çizilmeye hazır işler (verisi gelmiş)
  const jobs = new Map();     // key -> job
  let loading = 0;
  const MAX_FETCH = 6;
  const fetchQueue = [];      // indirilmeyi bekleyen veri karoları (dkey)

  async function init(url) {
    try {
      if (url.includes('{z}')) template = url;
      else {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`TileJSON ${res.status}`);
        const tj = await res.json();
        template = tj.tiles?.[0];
        if (!template) throw new Error('TileJSON içinde karo adresi yok');
        if (Number.isFinite(tj.maxzoom)) maxzoom = Math.min(DATA_MAX_ZOOM, tj.maxzoom);
      }
      post({ type: 'ready', maxzoom });
      pump();
    } catch (e) {
      post({ type: 'error', message: String(e?.message || e) });
    }
  }

  function dataFor(job) {
    const dz = Math.min(job.z, maxzoom), k = job.z - dz;
    const dx = job.x >> k, dy = job.y >> k;
    return { dz, dx, dy, k, sx: job.x - (dx << k), sy: job.y - (dy << k), dkey: `${dz}/${dx}/${dy}` };
  }

  function want(job) {
    if (jobs.has(job.key)) return;
    Object.assign(job, dataFor(job));
    jobs.set(job.key, job);
    let d = data.get(job.dkey);
    if (d) { data.delete(job.dkey); data.set(job.dkey, d); }   // LRU: en sona al
    if (d?.state === 'ready') { queue.push(job); schedule(); return; }
    if (!d) { d = { state: 'queued', waiting: new Set() }; data.set(job.dkey, d); fetchQueue.push(job.dkey); }
    d.waiting.add(job);
    pump();
  }

  function cancel(key) {
    const job = jobs.get(key);
    if (!job) return;
    jobs.delete(key);
    const i = queue.indexOf(job);
    if (i >= 0) queue.splice(i, 1);
    const d = data.get(job.dkey);
    if (d?.waiting) {
      d.waiting.delete(job);
      // Kimse beklemiyorsa indirmeyi bırak
      if (!d.waiting.size && (d.state === 'queued' || d.state === 'loading')) { d.ctrl?.abort(); data.delete(job.dkey); }
    }
  }

  function pump() {
    if (!template) return;
    while (loading < MAX_FETCH && fetchQueue.length) {
      const dkey = fetchQueue.shift();
      const d = data.get(dkey);
      if (!d || d.state !== 'queued') continue;
      load(dkey, d);
    }
  }

  async function load(dkey, d) {
    const [z, x, y] = dkey.split('/').map(Number);
    d.state = 'loading';
    d.ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    loading++;
    try {
      const res = await fetch(template.replace('{z}', z).replace('{x}', x).replace('{y}', y), { signal: d.ctrl?.signal });
      // 204/404: o karoda veri yok (ör. deniz); boş karo çizilir.
      const tile = res.status === 204 || res.status === 404 ? {} : res.ok ? decodeTile(await res.arrayBuffer()) : null;
      if (!tile) throw new Error(`karo ${res.status}`);
      d.state = 'ready'; d.tile = dropBuildings(tile, z, x, y, hide);
      post({ type: 'labels', dkey, list: extractLabels(tile, z, x, y) });
      for (const job of d.waiting) queue.push(job);
      d.waiting = null;
      schedule();
    } catch (e) {
      if (e?.name !== 'AbortError') for (const job of d.waiting || []) { jobs.delete(job.key); post({ type: 'fail', key: job.key }); }
      data.delete(dkey);
    } finally {
      loading--;
      trim();
      pump();
    }
  }

  function trim() {
    if (data.size <= DATA_CACHE) return;
    for (const [k, d] of data) {
      if (data.size <= DATA_CACHE) break;
      if (d.state === 'ready') data.delete(k);
    }
  }

  // Çizim işleri sırayla; her birinden sonra iletilere fırsat verilir (iptaller işlensin).
  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(run, 0);
  }
  function run() {
    scheduled = false;
    const job = queue.shift();
    if (!job) return;
    jobs.delete(job.key);
    const d = data.get(job.dkey);
    if (d?.state === 'ready' && colors) {
      const t0 = performance.now();
      const c = makeCanvas(job.size);
      const g = c.getContext('2d');
      paintTile(g, d.tile, { z: job.z, size: job.size, px: job.px, sub: { k: job.k, sx: job.sx, sy: job.sy }, colors });
      const image = finish(c);
      const transfer = typeof ImageBitmap === 'function' && image instanceof ImageBitmap ? [image] : [];
      post({ type: 'tile', key: job.key, image, ver: job.ver, ms: performance.now() - t0 }, transfer);
    } else if (!d) want({ ...job, key: job.key });     // veri bu arada atıldıysa yeniden iste
    if (queue.length) schedule();
  }

  return function handle(m) {
    if (m.type === 'init') { hide = m.hide || []; init(m.url); }
    else if (m.type === 'theme') { colors = m.colors; ver = m.ver; }
    else if (m.type === 'bake') want({ key: m.key, z: m.z, x: m.x, y: m.y, size: m.size, px: m.px, ver: m.ver ?? ver });
    else if (m.type === 'cancel') cancel(m.key);
  };
}

