import { createEngine } from './vector-engine.js';
import { themeColors, DATA_MAX_ZOOM } from './vector-style.js';
import { createLabels } from './vector-labels.js';

/*
 * Vektör altlık (ana iş parçacığı tarafı): hangi karoların gerektiğine karar verir, Worker'dan çizilmiş
 * karoları alır, önbellekte tutar ve her karede yerleştirir. Yazıları vector-labels.js yerleştirir.
 *
 *  - Karolar tam sayı yakınlıkta çizilir (256 CSS pikseli × dpr); ara yakınlıkta 0,7–1,4 kat ölçeklenir.
 *  - Görünen alan merkezden dışa doğru istenir; görünmez olan istekler iptal edilir.
 *  - Henüz gelmemiş karonun yerine önbellekteki üst (ya da alt) düzey karo gösterilir: boş kare görünmez.
 *  - Önbellek bellek bütçesiyle sınırlı (en son kullanılan kalır); atılan ImageBitmap'ler serbest bırakılır.
 *  - Veri kaynağı açılamazsa onStatus({ state: 'error' }) çağrılır; çağıran yedek altlığa geçebilir.
 */
const TILE = 256;
const WORLD = 2 * Math.PI * 6378137;
const MAX_Z = 22;

export function createVectorBasemap({ url, hide = [], onChange, onStatus }) {
  const tiles = new Map();          // key -> { image, ver, t, bytes }
  const pending = new Map();        // key -> { t, z }
  const failed = new Map();         // key -> zaman (bir süre yeniden istenmez)
  let dataMax = DATA_MAX_ZOOM, ver = 0, colors = null, ready = false, dead = false, bytes = 0, budget = 64 * 2 ** 20;
  const measureCtx = document.createElement('canvas').getContext('2d');
  const labels = createLabels({ measureCtx });
  const stats = { baked: 0, bakeMs: 0 };
  let labelPal = null;

  /* ---------- motor: Worker, olmazsa ana iş parçacığı ---------- */
  let post = null, worker = null;
  function onMessage(m) {
    if (dead) { if (m.image?.close) m.image.close(); return; }
    if (m.type === 'nooffscreen') { worker?.terminate(); worker = null; startInline(); return; }
    if (m.type === 'ready') { dataMax = m.maxzoom; ready = true; onStatus?.({ state: 'ready', engine: worker ? 'worker' : 'main' }); onChange(); return; }
    if (m.type === 'error') { onStatus?.({ state: 'error', message: m.message }); return; }
    if (m.type === 'labels') { labels.setSource(m.dkey, m.list); onChange(); return; }
    if (m.type === 'fail') { pending.delete(m.key); failed.set(m.key, performance.now()); setTimeout(onChange, 8000); return; }
    if (m.type === 'tile') {
      const p = pending.get(m.key);
      pending.delete(m.key);
      if (!p || m.ver !== ver) { m.image.close?.(); return; }   // istenmemiş ya da eski tema
      put(m.key, m.image);
      stats.baked++; stats.bakeMs += m.ms;
      onChange();
    }
  }
  function startInline() {
    const handle = createEngine((m) => queueMicrotask(() => onMessage(m)), {
      makeCanvas: (size) => { const c = document.createElement('canvas'); c.width = c.height = size; return c; },
      finish: (c) => c,
    });
    post = (m) => handle(m);
    post({ type: 'init', url, hide });
    if (colors) post({ type: 'theme', colors, ver });
    for (const [key] of pending) { pending.delete(key); }   // yeniden istenecek
    onChange();
  }
  try {
    worker = new Worker(new URL('./vector-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => onMessage(e.data);
    worker.onerror = () => { if (!worker) return; worker.terminate(); worker = null; startInline(); };
    post = (m) => worker?.postMessage(m);
    post({ type: 'init', url, hide });
  } catch { startInline(); }

  function put(key, image) {
    const old = tiles.get(key);
    if (old) { bytes -= old.bytes; old.image.close?.(); tiles.delete(key); }
    const b = image.width * image.height * 4;
    tiles.set(key, { image, ver, t: performance.now(), bytes: b });
    bytes += b;
    while (bytes > budget && tiles.size > 16) {
      const [k, o] = tiles.entries().next().value;
      tiles.delete(k); bytes -= o.bytes; o.image.close?.();
    }
  }
  function get(key) {
    const t = tiles.get(key);
    if (t) { tiles.delete(key); tiles.set(key, t); }
    return t;
  }

  /* ---------- çizim ---------- */
  let lastWanted = new Set();
  function draw(ctx, view) {
    const { cam, W, H, dpr, toScreen, toWorld } = view;
    const zi = Math.max(0, Math.min(MAX_Z, Math.round(cam.z)));
    const n = 2 ** zi, size = TILE * 2 ** (cam.z - zi);
    const px = Math.min(2, dpr), dev = Math.round(TILE * px);
    budget = Math.max(32, Math.min(96, Math.ceil((W * H * px * px * 4 * 6) / 2 ** 20))) * 2 ** 20;
    const tl = toWorld(0, 0), br = toWorld(W, H);
    const tx = (x) => ((x + WORLD / 2) / WORLD) * n, ty = (y) => ((WORLD / 2 - y) / WORLD) * n;
    const x0 = Math.floor(tx(tl.x)), x1 = Math.floor(tx(br.x)), y0 = Math.max(0, Math.floor(ty(tl.y))), y1 = Math.min(n - 1, Math.floor(ty(br.y)));
    ctx.fillStyle = colors?.land || '#eceeea';
    ctx.fillRect(0, 0, W, H);
    // Merkezden dışa sırayla iste
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const list = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) list.push([x, y, (x - cx) ** 2 + (y - cy) ** 2]);
    list.sort((a, b) => a[2] - b[2]);
    const wanted = new Set();
    const now = performance.now();
    let fading = false;
    for (const [x, y] of list) {
      const xw = ((x % n) + n) % n;
      const key = `${zi}/${xw}/${y}`;
      wanted.add(key);
      const wx = (x / n) * WORLD - WORLD / 2, wy = WORLD / 2 - (y / n) * WORLD;
      const s = toScreen({ x: wx, y: wy });
      const dx = Math.floor(s.x), dy = Math.floor(s.y), ds = Math.ceil(s.x + size) - dx;
      const t = get(key);
      if ((!t || t.ver !== ver) && ready && !pending.has(key) && !(failed.get(key) > now - 8000)) {
        pending.set(key, { z: zi });
        post({ type: 'bake', key, z: zi, x: xw, y, size: dev, px, ver });
      }
      const age = t ? now - t.t : 0;
      if (!t || age < 160) drawFallback(ctx, zi, xw, y, dx, dy, ds);
      if (t) {
        if (age < 160) { ctx.globalAlpha = age / 160; fading = true; }
        ctx.drawImage(t.image, dx, dy, ds, ds);
        ctx.globalAlpha = 1;
      }
    }
    // Artık görünmeyen istekleri bırak
    for (const key of pending.keys()) if (!wanted.has(key)) { pending.delete(key); post({ type: 'cancel', key }); }
    lastWanted = wanted;
    return fading;
  }
  function drawFallback(ctx, zi, x, y, dx, dy, ds) {
    // Önce üst düzey (daha kaba) karonun ilgili parçası
    for (let k = 1; k <= 6 && zi - k >= 0; k++) {
      const p = tiles.get(`${zi - k}/${x >> k}/${y >> k}`);
      if (!p) continue;
      const part = p.image.width / 2 ** k;
      ctx.drawImage(p.image, (x - ((x >> k) << k)) * part, (y - ((y >> k) << k)) * part, part, part, dx, dy, ds, ds);
      break;
    }
    // Uzaklaşırken: alt düzeyin dört karosu
    if (zi + 1 <= MAX_Z) {
      const h = ds / 2;
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        const c = tiles.get(`${zi + 1}/${x * 2 + i}/${y * 2 + j}`);
        if (c) ctx.drawImage(c.image, dx + i * h, dy + j * h, h, h);
      }
    }
  }

  /* ---------- yazılar ---------- */
  function labelKeys(view) {
    const { cam, W, H, toWorld } = view;
    const dz = Math.min(dataMax, Math.max(0, Math.round(cam.z)));
    const n = 2 ** dz;
    const tl = toWorld(-W * 0.25, -H * 0.25), br = toWorld(W * 1.25, H * 1.25);
    const tx = (x) => Math.floor(((x + WORLD / 2) / WORLD) * n), ty = (y) => Math.floor(((WORLD / 2 - y) / WORLD) * n);
    const keys = [];
    for (let x = tx(tl.x); x <= tx(br.x); x++) for (let y = Math.max(0, ty(tl.y)); y <= Math.min(n - 1, ty(br.y)); y++) keys.push(`${dz}/${((x % n) + n) % n}/${y}`);
    return keys;
  }

  return {
    draw,
    /** Yazıları güncelle ve çiz. obstacles: [{ x, y (metre), r (piksel) }]. Belirme sürüyorsa true döner. */
    drawLabels(ctx, view, obstacles, settled) {
      labels.update(view.cam.z, labelKeys(view), obstacles, settled);
      return labels.draw(ctx, { ...view, z: view.cam.z });
    },
    markLabels: () => labels.markDirty(),
    setTheme(pal, fonts) {
      colors = themeColors(pal);
      ver++;
      labelPal = { ...pal, halo: pal.paper, waterText: pal.dark ? '#8ea3ff' : '#3a55b8' };
      labels.setTheme(labelPal, fonts);
      labels.markDirty();
      post?.({ type: 'theme', colors, ver });
      onChange();
    },
    /** Yazı tipleri yüklenince ölçüler değişir: yazılar yeniden ölçülüp yerleşir (karolar değişmez). */
    refreshFonts(fonts) {
      if (!labelPal) return;
      labels.setTheme(labelPal, fonts);
      labels.markDirty();
      onChange();
    },
    get stats() { return { ...stats, cached: tiles.size, mb: Math.round(bytes / 2 ** 20), pending: pending.size, engine: worker ? 'worker' : 'main' }; },
    destroy() {
      dead = true;
      worker?.terminate();
      for (const t of tiles.values()) t.image.close?.();
      tiles.clear(); pending.clear(); labels.clear();
    },
  };
}
