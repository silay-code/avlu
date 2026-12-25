import { project, unproject, R_EARTH } from '../../shared/geo.js';
import { h, reduced } from '../lib/dom.js';

/*
 * Riso harita: Avlu'nun baskı diline göre çizilen, bağımlılıksız bir harita.
 *
 * Katmanlar (alttan üste):
 *  1. Altlık: örnek çizim (deniz, kara, yapı adaları, parklar, sokaklar), gerçek vektör karolar
 *     (OpenStreetMap / OpenMapTiles; Worker'da çizilir, bkz. vector-basemap.js) ya da raster XYZ karoları
 *  2. Hat ve rota çizgileri: üst üste binen mürekkepler riso baskıdaki gibi karışır (multiply)
 *  3. Yazılar: semt ve sokak adları, yakınlaştıkça açılır (vektör altlıkta çakışma denetimli, bkz. vector-labels.js)
 *  4. İşaretler: gerçek <button> öğeleri; klavyeyle gezilebilir, ekran okuyucu adlarını okur
 *
 * Kamera Web Mercator metresiyle tutulur; yakınlaştırma düzeyi OSM karolarıyla aynı ölçektedir,
 * böylece gerçek karolar açıldığında çizimler birebir örtüşür.
 */
const TILE = 256;
const FAR_Z = 15.3;   // bunun altında mekân işaretleri simgesiz küçük nokta
const WORLD = 2 * Math.PI * R_EARTH;
const scaleAt = (z) => (TILE * 2 ** z) / WORLD; // metre başına piksel
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export function createRisoMap(el, opts) {
  const { drawing, minZoom = 13 } = opts;
  let basemap = opts.basemap || { kind: 'sample' };
  const maxZoom = opts.maxZoom || basemap.maxZoom || 19;
  const canvas = h('canvas.map-canvas', { 'aria-hidden': 'true' });
  const pinLayer = h('div.map-pins');
  el.prepend(canvas, pinLayer);
  const ctx = canvas.getContext('2d');

  let W = 0, H = 0, dpr = 1;
  const cam = { x: 0, y: 0, z: 15 };
  let pad = { top: 0, right: 0, bottom: 0, left: 0 };
  let palette = readPalette();
  let raf = 0;
  let anim = null;
  let destroyed = false;

  /* ---------- vektör altlık: yalnızca gerektiğinde yüklenir ---------- */
  let vec = null;
  const fontsOf = () => ({ text: palette.text, display: palette.display });
  if (basemap.kind === 'vector') {
    import('./vector-basemap.js').then(({ createVectorBasemap }) => {
      if (destroyed) return;
      vec = createVectorBasemap({
        url: basemap.url, hide: basemap.hide,
        onChange: invalidate,
        onStatus: (st) => {
          // Kaynak açılamazsa varsa raster yedeğe geç; yoksa düz zemin ve açık bir uyarı.
          if (st.state === 'error') {
            vec?.destroy(); vec = null;
            if (basemap.fallback?.url) basemap = { kind: 'xyz', ...basemap.fallback };
            else basemap = { kind: 'none', attribution: basemap.attribution };
            invalidate();
          }
          opts.onBasemap?.({ ...st, basemap });
        },
      });
      vec.setTheme(palette, fontsOf());
      document.fonts?.ready.then(() => vec?.refreshFonts(fontsOf()));
    }).catch((e) => { console.error(e); opts.onBasemap?.({ state: 'error', message: String(e?.message || e), basemap }); });
  }

  /* ---------- veri hazırlığı: koordinatlar bir kez metreye çevrilir ---------- */
  const P = (ll) => project(ll);
  const poly = (pts) => pts.map(P);
  const dr = drawing ? {
    land: poly(drawing.land),
    campus: poly(drawing.campus),
    parks: drawing.parks.map((p) => ({ name: p.name, pts: poly(p.poly) })),
    buildings: drawing.buildings.map(poly),
    tracks: drawing.tracks.map(poly),
    blocks: drawing.blocks.map(poly),
    piers: drawing.piers.map(poly),
    streets: drawing.streets.map((s) => ({ ...s, pts: poly(s.path) })),
    areas: drawing.areas.map((a) => ({ ...a, p: P(a.at) })),
  } : null;

  let lines = [];      // [{ id, pts(m), ink, width, dash, alpha, casing }]
  // Gerçek kampüste (OpenStreetMap'ten gelen) kampüs sınırı karoların üstüne turuncu kesik çizgiyle çizilir.
  // Birden çok yerleşke varsa (ör. meslek yüksekokulu) her birinin sınırı ayrı çizilir.
  // Çitli yerleşkenin (opts.fenced[i]) sınırı kesik çizgi yerine çit olarak çizilir: düz hat ve direkler, kapılarda boşluk.
  const rawOutlines = opts.outlines || (opts.outline ? [opts.outline] : []);
  const outlines = rawOutlines.map((o, i) => (o ? { pts: o.map(P), fenced: !!opts.fenced?.[i] } : null)).filter(Boolean);
  const outline = outlines.length ? outlines : null;
  let fences = [];     // [[{x, y}]]: setFences ile, kapılar bilinince
  function drawOutline() {
    for (const o of outlines) {
      pathOf(o.pts, true);
      ctx.fillStyle = palette.dark ? 'rgba(255,108,47,0.10)' : 'rgba(255,108,47,0.08)'; ctx.fill();
      if (o.fenced && fences.length) continue;
      ctx.setLineDash([7, 5]); ctx.lineWidth = 2; ctx.strokeStyle = palette.orange; ctx.stroke(); ctx.setLineDash([]);
    }
    if (fences.length) drawFences();
  }
  function drawFences() {
    const s = S();
    const near = s > 0.9;                  // yakında direkler ve tel görünür
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
    for (const run of fences) {
      const sp = run.map(toScreen);
      ctx.beginPath(); sp.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.lineWidth = near ? 3.2 : 2.4; ctx.strokeStyle = palette.ink; ctx.stroke();
      if (near) { ctx.lineWidth = 1; ctx.strokeStyle = palette.paper; ctx.setLineDash([2, 3]); ctx.stroke(); ctx.setLineDash([]); }
      // Direkler: ekranda yaklaşık 3 m'de bir (çok sıklaşırsa seyrekleşir)
      const gapPx = Math.max(9, 3 * s);
      ctx.fillStyle = palette.ink;
      const r = near ? 2.6 : 1.8;
      let next = 0;      // bir sonraki direğe kalan mesafe (piksel)
      for (let i = 0; i < sp.length - 1; i++) {
        const a = sp[i], b = sp[i + 1], len = Math.hypot(b.x - a.x, b.y - a.y) || 1e-6;
        let d = next;
        for (; d <= len; d += gapPx) { const t = d / len; ctx.fillRect(a.x + (b.x - a.x) * t - r, a.y + (b.y - a.y) * t - r, r * 2, r * 2); }
        next = d - len;
      }
      const e = sp[sp.length - 1]; ctx.fillRect(e.x - r, e.y - r, r * 2, r * 2);
    }
    ctx.restore();
  }
  // Kampüs binaları: tabanlar türün mürekkebiyle basılır, tıklanınca opts.onShape(id) çağrılır.
  let shapes = [];     // [{ id, pts(m), ink, state: 'normal'|'dim'|'selected', box }]
  let shapeHover = null;
  function drawShapes() {
    if (!shapes.length) return;
    ctx.save();
    ctx.lineJoin = 'round';
    for (const sh of shapes) {
      const sel = sh.state === 'selected', dim = sh.state === 'dim', hov = sh.id === shapeHover;
      pathOf(sh.pts, true);
      ctx.globalAlpha = sel ? 0.92 : dim ? 0.12 : hov ? 0.7 : 0.42;
      ctx.fillStyle = inkColor(sh.ink); ctx.fill();
      ctx.globalAlpha = dim ? 0.25 : 1;
      ctx.lineWidth = sel ? 3 : hov ? 2 : 1.2;
      ctx.strokeStyle = sel || hov ? palette.ink : inkColor(sh.ink); ctx.stroke();
    }
    ctx.restore();
  }
  function shapeAt(sx, sy) {
    const w = toWorld(sx, sy);
    // Üstte çizilen (listede sonra gelen) önce
    for (let i = shapes.length - 1; i >= 0; i--) {
      const sh = shapes[i];
      if (sh.state === 'dim' || w.x < sh.box.x0 || w.x > sh.box.x1 || w.y < sh.box.y0 || w.y > sh.box.y1) continue;
      let inside = false;
      for (let a = 0, b = sh.pts.length - 1; a < sh.pts.length; b = a++) {
        const p = sh.pts[a], q = sh.pts[b];
        if ((p.y > w.y) !== (q.y > w.y) && w.x < ((q.x - p.x) * (w.y - p.y)) / (q.y - p.y) + p.x) inside = !inside;
      }
      if (inside) return sh.id;
    }
    return null;
  }
  let pins = [];       // [{ id, at, p(m), el, priority, ... }]
  let selectedId = null, hoverId = null;
  let user = null;     // { p, accuracy }

  /* ---------- dönüşümler ---------- */
  const S = () => scaleAt(cam.z);
  const viewCenter = () => ({ x: pad.left + (W - pad.left - pad.right) / 2, y: pad.top + (H - pad.top - pad.bottom) / 2 });
  function toScreen(p) {
    const s = S(), c = viewCenter();
    return { x: (p.x - cam.x) * s + c.x, y: -(p.y - cam.y) * s + c.y };
  }
  function toWorld(sx, sy) {
    const s = S(), c = viewCenter();
    return { x: cam.x + (sx - c.x) / s, y: cam.y - (sy - c.y) / s };
  }

  /* ---------- çizim ---------- */
  function readPalette() {
    const cs = getComputedStyle(el);
    const v = (n, d) => cs.getPropertyValue(n).trim() || d;
    const dark = matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.dataset.theme !== 'light' || document.documentElement.dataset.theme === 'dark';
    return {
      dark,
      paper: v('--paper', '#eceeea'), paper2: v('--paper-2', '#e2e5e0'), sheet: v('--sheet', '#f6f7f4'),
      ink: v('--ink', '#17191e'), ink2: v('--ink-2', '#555a63'),
      pink: v('--pink', '#ff4fa3'), blue: v('--blue', '#3a5be0'), yellow: v('--yellow', '#ffcf1f'), green: v('--green', '#00a36c'), orange: v('--orange', '#ff6c2f'),
      water: v('--map-water', '#c9d6f2'), road: v('--map-road', '#fbfbf8'), display: v('--display', 'sans-serif'), text: v('--text', 'sans-serif'),
    };
  }
  const inkColor = (ink, color) => (color ? `#${color}` : palette[ink] || palette.ink);

  // Yarım ton (halftone) desenleri: noktalar ekranda sabit boyutta kalır, harita kaydıkça birlikte kayar.
  const patterns = {};
  function dotPattern(key, color, size, r) {
    if (patterns[key]) return patterns[key];
    const c = document.createElement('canvas');
    c.width = c.height = size * dpr;
    const g = c.getContext('2d');
    g.fillStyle = color;
    g.beginPath(); g.arc(size * dpr / 2, size * dpr / 2, r * dpr, 0, Math.PI * 2); g.fill();
    return (patterns[key] = ctx.createPattern(c, 'repeat'));
  }
  function anchored(pattern, size) {
    // Desenin başlangıcını dünyanın bir noktasına sabitle.
    const o = toScreen({ x: 0, y: 0 });
    const m = new DOMMatrix().translateSelf(((o.x % size) + size) % size * dpr, ((o.y % size) + size) % size * dpr);
    pattern.setTransform?.(m);
    return pattern;
  }

  function pathOf(pts, close) {
    ctx.beginPath();
    pts.forEach((p, i) => { const s = toScreen(p); if (i) ctx.lineTo(s.x, s.y); else ctx.moveTo(s.x, s.y); });
    if (close) ctx.closePath();
  }

  function drawSample() {
    const z = cam.z;
    // Deniz: mavi yarım ton
    ctx.fillStyle = palette.water;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = anchored(dotPattern('sea', palette.dark ? 'rgba(111,139,255,0.35)' : 'rgba(58,91,224,0.22)', 7, 1.3), 7);
    ctx.fillRect(0, 0, W, H);
    // Kara
    pathOf(dr.land, true); ctx.fillStyle = palette.paper; ctx.fill();
    // Kampüs: turuncu nokta dokusu ve kesik kenar
    pathOf(dr.campus, true);
    ctx.fillStyle = palette.dark ? 'rgba(255,108,47,0.10)' : 'rgba(255,108,47,0.09)'; ctx.fill();
    ctx.fillStyle = anchored(dotPattern('campus', palette.dark ? 'rgba(255,108,47,0.45)' : 'rgba(255,108,47,0.55)', 9, 1.1), 9); ctx.fill();
    ctx.setLineDash([6, 5]); ctx.lineWidth = 1.5; ctx.strokeStyle = palette.orange; ctx.stroke(); ctx.setLineDash([]);
    // Parklar
    for (const p of dr.parks) {
      pathOf(p.pts, true);
      ctx.fillStyle = anchored(dotPattern('park', palette.dark ? 'rgba(0,163,108,0.55)' : 'rgba(0,163,108,0.5)', 5, 1.2), 5); ctx.fill();
    }
    // Yapı adaları: siyah mürekkep yarım tonu
    const blockPat = anchored(dotPattern('block', palette.dark ? 'rgba(233,235,230,0.22)' : 'rgba(23,25,30,0.2)', 4, 0.95), 4);
    for (const b of dr.blocks) { pathOf(b, true); ctx.fillStyle = blockPat; ctx.fill(); }
    // Kampüs binaları
    for (const b of dr.buildings) {
      pathOf(b, true); ctx.fillStyle = palette.dark ? 'rgba(233,235,230,0.16)' : 'rgba(23,25,30,0.16)'; ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = palette.dark ? 'rgba(233,235,230,0.35)' : 'rgba(23,25,30,0.35)'; ctx.stroke();
    }
    for (const t of dr.tracks) { pathOf(t, false); ctx.lineWidth = Math.max(2, 8 * S()); ctx.strokeStyle = palette.dark ? 'rgba(255,79,163,0.4)' : 'rgba(255,79,163,0.45)'; ctx.stroke(); }
    // İskeleler
    for (const p of dr.piers) { pathOf(p, false); ctx.lineCap = 'round'; ctx.lineWidth = Math.max(3, 14 * S()); ctx.strokeStyle = palette.paper; ctx.stroke(); }
    // Sokaklar: önce kenar çizgisi, sonra yol
    const width = (rank) => Math.max([0, 4, 3, 2, 1.4][rank], [0, 22, 16, 11, 7][rank] * S());
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const pass of [0, 1]) {
      for (const s of dr.streets) {
        if (s.rank === 4 && z < 15) continue;
        if (s.rank === 3 && z < 14.2) continue;
        pathOf(s.pts, false);
        const w = width(s.rank);
        if (pass === 0) { ctx.lineWidth = w + 2; ctx.strokeStyle = palette.dark ? 'rgba(233,235,230,0.18)' : 'rgba(23,25,30,0.22)'; }
        else { ctx.lineWidth = w; ctx.strokeStyle = s.rank === 4 ? (palette.dark ? 'rgba(233,235,230,0.12)' : 'rgba(255,255,255,0.7)') : palette.road; }
        if (s.rank === 4) ctx.setLineDash(pass ? [] : [1, 0]);
        ctx.stroke();
      }
    }
  }

  // Gerçek karolar (XYZ). Önbellek sınırlı (en son kullanılan kalır); ağdan gelen her karo yüklenince yeniden çizilir.
  // Riso süzgeci (ctx.filter) her karede uygulanırsa çok pahalıdır; her karo yüklenince bir kez
  // süzgeçten geçirilip ayrı bir tuvale "pişirilir", sonra karelerde süzgeçsiz çizilir.
  const tiles = new Map();
  const TILE_CACHE = 160;
  const tileFilter = () => (palette.dark ? 'grayscale(0.6) invert(0.92) hue-rotate(180deg) brightness(0.9)' : 'grayscale(0.55) sepia(0.12) contrast(0.95)');
  function bake(img) {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.filter = tileFilter();
    g.drawImage(img, 0, 0);
    return c;
  }
  function tileAt(z, x, y, fetch) {
    const key = `${z}/${x}/${y}`;
    let t = tiles.get(key);
    if (t) { tiles.delete(key); tiles.set(key, t); return t; }
    if (!fetch) return null;
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'strict-origin-when-cross-origin';
    t = { img, ready: null };
    img.onload = () => { if (tiles.get(key) === t) { t.ready = bake(img); t.img = null; invalidate(); } };
    img.src = basemap.url.replace('{z}', z).replace('{x}', x).replace('{y}', y).replace('{s}', 'abc'[(x + y) % 3]);
    tiles.set(key, t);
    while (tiles.size > TILE_CACHE) {
      const [k, old] = tiles.entries().next().value;
      if (old.img) { old.img.onload = null; old.img.src = ''; }
      tiles.delete(k);
    }
    return t;
  }
  function drawTiles() {
    ctx.fillStyle = palette.paper2; ctx.fillRect(0, 0, W, H);
    const zi = clamp(Math.round(cam.z), 0, maxZoom);
    const n = 2 ** zi;
    const size = TILE * 2 ** (cam.z - zi);
    const tl = toWorld(0, 0), br = toWorld(W, H);
    const tx = (x) => ((x + WORLD / 2) / WORLD) * n, ty = (y) => ((WORLD / 2 - y) / WORLD) * n;
    const x0 = Math.floor(tx(tl.x)), x1 = Math.floor(tx(br.x)), y0 = Math.floor(ty(tl.y)), y1 = Math.floor(ty(br.y));
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      if (y < 0 || y >= n) continue;
      const xw = ((x % n) + n) % n;
      const wx = (x / n) * WORLD - WORLD / 2, wy = WORLD / 2 - (y / n) * WORLD;
      const s = toScreen({ x: wx, y: wy });
      const dx = Math.floor(s.x), dy = Math.floor(s.y), ds = Math.ceil(size) + 1;
      const t = tileAt(zi, xw, y, true);
      if (t.ready) { ctx.drawImage(t.ready, dx, dy, ds, ds); continue; }
      // Karo henüz gelmediyse önbellekteki bir üst düzey karonun ilgili parçasını büyütüp göster (boş kare yerine).
      for (let k = 1; k <= 4 && zi - k >= 0; k++) {
        const p = tileAt(zi - k, xw >> k, y >> k, false);
        if (!p?.ready) continue;
        const part = p.ready.width / 2 ** k;
        ctx.drawImage(p.ready, (xw - ((xw >> k) << k)) * part, (y - ((y >> k) << k)) * part, part, part, dx, dy, ds, ds);
        break;
      }
    }
  }

  function drawLines() {
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.globalCompositeOperation = palette.dark ? 'screen' : 'multiply';
    for (const l of lines) {
      if (l.casing) {
        ctx.globalCompositeOperation = 'source-over';
        pathOf(l.pts, false); ctx.setLineDash([]); ctx.lineWidth = l.width + 5; ctx.strokeStyle = palette.paper; ctx.globalAlpha = 0.9; ctx.stroke();
        ctx.globalCompositeOperation = palette.dark ? 'screen' : 'multiply';
      }
      pathOf(l.pts, false);
      ctx.globalAlpha = l.alpha ?? 1;
      ctx.setLineDash(l.dash || []);
      ctx.lineWidth = l.width;
      ctx.strokeStyle = inkColor(l.ink, l.color);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawLabels() {
    if (!dr) return;
    const placed = [];
    const free = (b) => !placed.some((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // Semtler
    for (const a of dr.areas) {
      const minZ = a.size === 1 ? 14.6 : a.size === 2 ? 13.2 : 14.6;
      if (cam.z < minZ || (a.size === 1 && cam.z > 17.2)) continue;
      const s = toScreen(a.p);
      const fs = a.size === 1 ? 15 : a.size === 2 ? 14 : 12;
      ctx.font = `800 ${fs}px ${palette.display}`;
      const text = a.name.toLocaleUpperCase('tr-TR').split('').join(' ');
      const w = ctx.measureText(text).width;
      const b = { x: s.x - w / 2 - 4, y: s.y - fs, w: w + 8, h: fs * 2 };
      if (!free(b)) continue;
      placed.push(b);
      ctx.lineWidth = 4; ctx.strokeStyle = palette.paper; ctx.strokeText(text, s.x, s.y);
      ctx.fillStyle = a.size === 1 ? palette.orange : palette.ink2; ctx.fillText(text, s.x, s.y);
    }
    // Sokak adları: en uzun düz parçanın ortasına, okunur yönde
    ctx.font = `700 11px ${palette.text}`;
    for (const st of dr.streets) {
      if (st.rank === 4) continue;
      const minZ = st.rank === 1 ? 14.6 : st.rank === 2 ? 15.6 : 16.4;
      if (cam.z < minZ) continue;
      let best = null;
      for (let i = 1; i < st.pts.length; i++) {
        const a = toScreen(st.pts[i - 1]), b = toScreen(st.pts[i]);
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (mid.x < 20 || mid.x > W - 20 || mid.y < 20 || mid.y > H - 20) continue;
        if (!best || len > best.len) best = { a, b, len, mid };
      }
      if (!best) continue;
      const w = ctx.measureText(st.name).width;
      if (best.len < w + 24) continue;
      let ang = Math.atan2(best.b.y - best.a.y, best.b.x - best.a.x);
      if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
      const bb = { x: best.mid.x - w / 2 - 6, y: best.mid.y - 10, w: w + 12, h: 20 };
      if (!free(bb)) continue;
      placed.push(bb);
      ctx.save();
      ctx.translate(best.mid.x, best.mid.y); ctx.rotate(ang);
      ctx.lineWidth = 3; ctx.strokeStyle = palette.road; ctx.strokeText(st.name, 0, 0);
      ctx.fillStyle = palette.ink2; ctx.fillText(st.name, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawUser() {
    if (!user) return;
    const s = toScreen(user.p);
    const r = clamp((user.accuracy || 30) * S(), 10, 120);
    ctx.save();
    ctx.fillStyle = palette.dark ? 'rgba(111,139,255,0.18)' : 'rgba(58,91,224,0.14)';
    ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = palette.blue; ctx.strokeStyle = palette.sheet; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(s.x, s.y, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  // İşaret yerleşimi pahalıdır (yüzlerce DOM öğesi). Yalnızca kaydırma varken (yakınlık değişmeden)
  // tek tek yerleştirmek yerine bütün katman tek bir transform ile kaydırılır; katman PAN_SLACK
  // pikselden fazla kayınca ya da yakınlık, seçim, işaret listesi değişince baştan yerleştirilir.
  const PAN_SLACK = 240;
  let pinBase = null, pinsDirty = true, pinOrder = null;
  const markPins = (order = false) => { pinsDirty = true; if (order) pinOrder = null; };

  // Mekân adları en çok iki satıra bölünür (Google'daki gibi); boyutu çakışma denetimi için tuvalde ölçülür.
  const measure = document.createElement('canvas').getContext('2d');
  const LABEL_MAX = 150, LINE = 15;
  function fitLabel(btn) {
    const lab = btn.classList.contains('pin-place') ? btn.querySelector('.pin-label') : null;
    if (!lab) return { lw: 0, lh: 0 };
    const text = (lab.dataset.full ??= lab.textContent.trim());
    if (!text) return { lw: 0, lh: 0 };
    measure.font = `700 12px ${palette.text}`;
    const wOf = (t) => measure.measureText(t).width;
    const full = wOf(text);
    if (full <= LABEL_MAX) { lab.textContent = text; return { lw: full, lh: LINE }; }
    const words = text.split(/\s+/);
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
      const w = Math.max(wOf(a), wOf(b));
      if (!best || w < best.w) best = { a, b, w };
    }
    if (!best) { lab.textContent = text; return { lw: Math.min(full, LABEL_MAX), lh: LINE * 2 }; }
    lab.textContent = `${best.a}
${best.b}`;
    return { lw: Math.min(best.w, LABEL_MAX), lh: LINE * (best.w > LABEL_MAX ? 3 : 2) };
  }
  // Yazı tipi geç yüklenirse adlar yeniden ölçülür.
  document.fonts?.ready.then(() => { if (destroyed) return; for (const p of pins) Object.assign(p, fitLabel(p.el)); markPins(); invalidate(); });

  function layoutPins() {
    const c = viewCenter(), sc = S();
    if (!pinsDirty && pinBase && pinBase.z === cam.z && pinBase.cx === c.x && pinBase.cy === c.y && pinBase.W === W && pinBase.H === H) {
      const dx = (pinBase.x - cam.x) * sc, dy = (cam.y - pinBase.y) * sc;
      if (Math.abs(dx) < PAN_SLACK && Math.abs(dy) < PAN_SLACK) { pinLayer.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`; return; }
    }
    pinBase = { x: cam.x, y: cam.y, z: cam.z, cx: c.x, cy: c.y, W, H };
    pinsDirty = false;
    pinLayer.style.transform = '';
    // Uzaktayken mekânlar küçük renkli nokta olarak çizilir (simgeler yakınlaşınca açılır); çakışma payı da ona göre.
    const far = cam.z < FAR_Z;
    if (far !== el.classList.contains('is-far')) el.classList.toggle('is-far', far);
    // Çakışan işaretlerden önceliği düşük olan gizlenir; seçili her zaman görünür. Google Haritalar'daki gibi
    // önce simge yerleşir, adı da sığıyorsa yanına yazılır; ad sığmazsa yalnızca simge kalır.
    // Çakışma denetimi kutularla ve ızgarayla: yüzlerce işaret olsa da her kutu yalnızca komşu hücrelere bakar.
    const CELL = 48, grid = new Map();
    const cells = (b, fn) => { for (let gx = Math.floor(b[0] / CELL); gx <= Math.floor(b[2] / CELL); gx++) for (let gy = Math.floor(b[1] / CELL); gy <= Math.floor(b[3] / CELL); gy++) if (fn(gx * 100003 + gy)) return true; return false; };
    const hit = (b) => cells(b, (k) => grid.get(k)?.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]));
    const put = (b) => cells(b, (k) => { if (!grid.has(k)) grid.set(k, []); grid.get(k).push(b); });
    const order = (pinOrder ||= [...pins].sort((a, b) => (b.id === selectedId) - (a.id === selectedId) || (b.id === hoverId) - (a.id === hoverId) || b.priority - a.priority));
    // Katman PAN_SLACK kadar kayabileceği için ekran dışındaki o şerit de yerleştirilir.
    const M = PAN_SLACK + 40;
    for (const p of order) {
      const s = toScreen(p.p);
      const off = s.x < -M || s.y < -M || s.x > W + M || s.y > H + M;
      const sel = p.id === selectedId, place = p.kind !== 'stop';
      const minZ = p.minZoom ?? 0;
      let hide = off || cam.z < minZ, bare = true;
      if (!hide) {
        // Seçili mekân damla iğneyle gösterilir: kutusu iğnenin kendisi (ucu yerin üstünde).
        const r = !place ? 12 : far && !p.full ? 6 : 14;
        const mark = sel && place ? [s.x - 16, s.y - 44, s.x + 16, s.y + 3] : [s.x - r, s.y - r, s.x + r, s.y + r];
        if (!sel && hit(mark)) hide = true;
        else {
          put(mark);
          if (place && p.lw && (!far || sel)) {
            const x0 = sel ? s.x + 17 : s.x + r, cy = sel ? s.y - 27 : s.y;
            const lb = [x0, cy - p.lh / 2, x0 + p.lw + 6, cy + p.lh / 2];
            if (sel || !hit(lb)) { put(lb); bare = false; }
          }
        }
      }
      if (bare !== p.bare) { p.bare = bare; p.el.classList.toggle('no-label', bare); }
      // Uzaktaki gizli işaretlerin yerini güncellemeye gerek yok. translate3d değil translate: her işaret ayrı katman olmasın.
      if (!off) p.el.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px)`;
      if (hide !== p.hidden) {
        p.hidden = hide;
        p.el.classList.toggle('is-hidden', hide);
        p.el.tabIndex = hide ? -1 : 0;
        if (hide) p.el.setAttribute('aria-hidden', 'true'); else p.el.removeAttribute('aria-hidden');
      }
    }
  }

  function render() {
    raf = 0;
    if (!W || !H) return;
    if (anim) stepAnim();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const view = vec ? { cam, W, H, dpr, toScreen, toWorld } : null;
    let busy = false;
    if (vec) busy = vec.draw(ctx, view);
    else if (basemap.kind === 'xyz') drawTiles();
    else if (dr) drawSample();
    else { ctx.fillStyle = palette.paper2; ctx.fillRect(0, 0, W, H); }
    if (outline) drawOutline();
    drawShapes();
    drawLines();
    if (vec) {
      const settled = !anim && !drag && !inertia && !onWheel.t;
      // İşaretler yazılara engel: görünen her işaretin çevresi boş kalır.
      const obstacles = [];
      const farNow = cam.z < FAR_Z;
      for (const p of pins) {
        if (p.hidden) continue;
        const sel = p.id === selectedId && p.kind !== 'stop';
        obstacles.push({ x: p.p.x, y: p.p.y, r: p.kind === 'stop' ? 12 : farNow ? 7 : 15, w: p.bare ? 0 : p.lw + 22, up: sel ? 32 : 0 });
      }
      if (user) obstacles.push({ x: user.p.x, y: user.p.y, r: 12 });
      if (vec.drawLabels(ctx, view, obstacles, settled)) busy = true;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!settled) { clearTimeout(render.t); render.t = setTimeout(invalidate, 140); }
    } else drawLabels();
    drawUser();
    layoutPins();
    opts.onMove?.();
    if (anim || busy) invalidate();
  }
  function invalidate() { if (!raf) raf = requestAnimationFrame(render); }

  /* ---------- kamera hareketleri ---------- */
  function setView(x, y, z) {
    cam.z = clamp(z, minZoom, maxZoom);
    cam.x = x; cam.y = y;
    invalidate();
  }

  function stepAnim() {
    const t = clamp((performance.now() - anim.t0) / anim.dur, 0, 1);
    const e = easeInOut(t);
    const bump = anim.bump * Math.sin(Math.PI * t);
    cam.x = anim.from.x + (anim.to.x - anim.from.x) * e;
    cam.y = anim.from.y + (anim.to.y - anim.from.y) * e;
    cam.z = anim.from.z + (anim.to.z - anim.from.z) * e - bump;
    if (t >= 1) { anim = null; opts.onSettle?.(); }
  }

  /** Bir noktaya yumuşakça uç. Uzak noktalarda önce biraz uzaklaşıp sonra yaklaşır. */
  function flyTo(at, z = cam.z, { instant = false } = {}) {
    const to = { ...(Array.isArray(at) ? P(at) : at), z: clamp(z, minZoom, maxZoom) };
    inertia = null;
    if (instant || reduced() || !W) { anim = null; setView(to.x, to.y, to.z); return; }
    const distPx = Math.hypot(to.x - cam.x, to.y - cam.y) * S();
    const span = Math.max(W, H);
    const bump = distPx > span * 0.8 ? Math.min(2, Math.log2(distPx / (span * 0.8)) + 0.4) : 0;
    anim = { from: { ...cam }, to, t0: performance.now(), dur: clamp(420 + distPx * 0.25, 450, 1100), bump };
    invalidate();
  }

  function fitPoints(points, { maxZ = 17, padding = 56 } = {}) {
    if (!points.length) return;
    const ps = points.map((q) => (Array.isArray(q) ? P(q) : q));
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of ps) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const vw = Math.max(80, W - pad.left - pad.right - padding * 2), vh = Math.max(80, H - pad.top - pad.bottom - padding * 2);
    const dx = Math.max(1, x1 - x0), dy = Math.max(1, y1 - y0);
    const z = Math.log2((Math.min(vw / dx, vh / dy) * WORLD) / TILE);
    flyTo({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, Math.min(maxZ, z));
  }

  function zoomAround(sx, sy, dz, animate = false) {
    const before = toWorld(sx, sy);
    const z = clamp(cam.z + dz, minZoom, maxZoom);
    if (animate && !reduced()) {
      // Dokunulan nokta yerinde kalacak şekilde hedef merkezi hesapla
      const s = scaleAt(z), c = viewCenter();
      const tx = before.x - (sx - c.x) / s, ty = before.y + (sy - c.y) / s;
      anim = { from: { ...cam }, to: { x: tx, y: ty, z }, t0: performance.now(), dur: 320, bump: 0 };
      invalidate();
      return;
    }
    cam.z = z;
    const after = toWorld(sx, sy);
    cam.x += before.x - after.x; cam.y += before.y - after.y;
    invalidate();
  }

  /* ---------- etkileşim ---------- */
  const pointers = new Map();
  let drag = null, inertia = null, moved = false;
  // Konum her pointermove'da ölçülürse tarayıcı her olayda yerleşimi yeniden hesaplar; kutu yalnızca
  // boyut değişince ve her dokunuş/teker hareketinin başında ölçülür.
  let box = el.getBoundingClientRect();
  const local = (e) => ({ x: e.clientX - box.left, y: e.clientY - box.top });

  function onDown(e) {
    if (e.target.closest('.pin, .map-ui')) return;
    if (!pointers.size) box = el.getBoundingClientRect();
    el.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, local(e));
    anim = null; inertia = null; moved = false;
    drag = { last: local(e), t: performance.now(), vx: 0, vy: 0, pinch: null };
    if (pointers.size === 2) startPinch();
  }
  function startPinch() {
    const [a, b] = [...pointers.values()];
    drag.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: cam.z, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }
  function onMove(e) {
    if (!pointers.size && shapes.length && opts.onShape && e.pointerType === 'mouse' && !e.target.closest('.pin, .map-ui')) {
      const p = local(e);
      const id = shapeAt(p.x, p.y);
      if (id !== shapeHover) { shapeHover = id; el.classList.toggle('is-over-shape', !!id); opts.onShapeHover?.(id); invalidate(); }
    }
    if (!pointers.has(e.pointerId)) return;
    const p = local(e);
    const prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, p);
    if (drag?.pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      // Önce iki parmağın ortası kadar kaydır, sonra o noktada yakınlaştır
      const s = S();
      cam.x -= (mid.x - drag.pinch.mid.x) / s; cam.y += (mid.y - drag.pinch.mid.y) / s;
      drag.pinch.mid = mid;
      zoomAround(mid.x, mid.y, drag.pinch.z + Math.log2(d / drag.pinch.d) - cam.z);
      moved = true;
      return;
    }
    if (!drag) return;
    const dx = p.x - prev.x, dy = p.y - prev.y;
    if (Math.abs(p.x - drag.last.x) + Math.abs(p.y - drag.last.y) > 4) moved = true;
    const s = S();
    cam.x -= dx / s; cam.y += dy / s;
    const now = performance.now(), dt = Math.max(1, now - drag.t);
    drag.vx = 0.8 * (dx / dt) + 0.2 * drag.vx; drag.vy = 0.8 * (dy / dt) + 0.2 * drag.vy; drag.t = now;
    el.classList.add('is-dragging');
    invalidate();
  }
  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 1 && drag) { drag.pinch = null; drag.last = [...pointers.values()][0]; return; }
    if (pointers.size) return;
    el.classList.remove('is-dragging');
    if (!moved) {
      const p = local(e);
      const hit = opts.onShape && shapes.length ? shapeAt(p.x, p.y) : null;
      if (hit) opts.onShape(hit);
      else opts.onBackground?.(unproject(toWorld(p.x, p.y)));
    } else if (drag && !reduced() && performance.now() - drag.t < 80 && Math.hypot(drag.vx, drag.vy) > 0.15) {
      inertia = { vx: drag.vx, vy: drag.vy, t: performance.now() };
      glide();
    } else opts.onSettle?.();
    drag = null;
  }
  function glide() {
    if (!inertia) return;
    const now = performance.now(), dt = now - inertia.t; inertia.t = now;
    const s = S();
    cam.x -= (inertia.vx * dt) / s; cam.y += (inertia.vy * dt) / s;
    const f = Math.pow(0.992, dt);
    inertia.vx *= f; inertia.vy *= f;
    invalidate();
    if (Math.hypot(inertia.vx, inertia.vy) > 0.02) requestAnimationFrame(glide); else { inertia = null; opts.onSettle?.(); }
  }
  function onWheel(e) {
    e.preventDefault();
    if (!onWheel.t) box = el.getBoundingClientRect();
    const p = local(e);
    const k = e.ctrlKey ? 0.012 : e.deltaMode === 1 ? 0.06 : 0.0022;
    anim = null;
    zoomAround(p.x, p.y, -e.deltaY * k);
    clearTimeout(onWheel.t); onWheel.t = setTimeout(() => { onWheel.t = 0; opts.onSettle?.(); }, 180);
  }
  function onDbl(e) {
    if (e.target.closest('.pin, .map-ui')) return;
    const p = local(e);
    zoomAround(p.x, p.y, e.shiftKey ? -1 : 1, true);
  }
  function onKey(e) {
    if (e.target !== el) return;
    const step = 90 / S();
    const k = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (k) { e.preventDefault(); flyTo({ x: cam.x + k[0], y: cam.y + k[1] }, cam.z); return; }
    if (e.key === '+' || e.key === '=') { e.preventDefault(); flyTo({ x: cam.x, y: cam.y }, cam.z + 1); }
    if (e.key === '-' || e.key === '_') { e.preventDefault(); flyTo({ x: cam.x, y: cam.y }, cam.z - 1); }
  }

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  el.addEventListener('wheel', onWheel, { passive: false });
  el.addEventListener('dblclick', onDbl);
  el.addEventListener('keydown', onKey);

  function resize() {
    const r = (box = el.getBoundingClientRect());
    W = Math.round(r.width); H = Math.round(r.height);
    const nd = Math.min(2, window.devicePixelRatio || 1);
    if (nd !== dpr) { dpr = nd; for (const k in patterns) delete patterns[k]; }
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    invalidate();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(el);
  resize();
  const mq = matchMedia('(prefers-color-scheme: dark)');
  // Pişmiş karolar eski temanın süzgeciyle; temizlenip yeniden indirilir (tarayıcı önbelleğinden gelir).
  const onTheme = () => { palette = readPalette(); for (const k in patterns) delete patterns[k]; tiles.clear(); vec?.setTheme(palette, fontsOf()); invalidate(); };
  mq.addEventListener?.('change', onTheme);
  // Uygulama içinden tema seçilince de (html[data-theme])
  const themeObs = new MutationObserver(onTheme);
  themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  /* ---------- dış arayüz ---------- */
  return {
    get zoom() { return cam.z; },
    center: () => unproject({ x: cam.x, y: cam.y }),
    setView: (at, z) => { const p = P(at); anim = null; setView(p.x, p.y, z); },
    flyTo,
    fitPoints,
    zoomBy: (dz) => flyTo({ x: cam.x, y: cam.y }, cam.z + dz),
    setPadding(p) { pad = { ...pad, ...p }; invalidate(); },
    screenOf: (at) => toScreen(P(at)),
    /** İşaretleri yeniden kurar. list: [{ id, at, kind, priority, minZoom, build(el) }] */
    setPins(list) {
      const keep = new Map(pins.map((p) => [p.id, p]));
      const next = [];
      for (const d of list) {
        let p = keep.get(d.id);
        if (p && p.sig === d.sig) { keep.delete(d.id); p.priority = d.priority; p.minZoom = d.minZoom; next.push(p); continue; }
        if (p) { p.el.remove(); keep.delete(d.id); }
        const btn = d.build();
        btn.classList.add('pin');
        btn.addEventListener('click', (e) => { e.stopPropagation(); opts.onPin?.(d.id); });
        btn.addEventListener('pointerenter', () => { hoverId = d.id; markPins(true); opts.onHover?.(d.id); });
        btn.addEventListener('pointerleave', () => { if (hoverId === d.id) { hoverId = null; markPins(true); opts.onHover?.(null); } });
        btn.addEventListener('focus', () => opts.onHover?.(d.id));
        pinLayer.append(btn);
        next.push({ ...d, el: btn, p: P(d.at), hidden: null, bare: null, ...fitLabel(btn) });
      }
      for (const p of keep.values()) p.el.remove();
      pins = next;
      markPins(true);
      vec?.markLabels();
      this.setSelected(selectedId);
      invalidate();
    },
    setSelected(id) {
      selectedId = id;
      markPins(true);
      for (const p of pins) { p.el.classList.toggle('is-selected', p.id === id); if (p.id === id) p.el.setAttribute('aria-current', 'true'); else p.el.removeAttribute('aria-current'); }
      invalidate();
    },
    setHover(id) {
      hoverId = id;
      markPins(true);
      for (const p of pins) p.el.classList.toggle('is-hover', p.id === id);
      invalidate();
    },
    /** Çizgiler: [{ id, path: [[enlem, boylam]], ink, width, dash, alpha, casing }] */
    setLines(list) { lines = list.map((l) => ({ ...l, pts: l.path.map(P) })); invalidate(); },
    /** Çit hatları: [[[enlem, boylam], ...]] (shared/kampus.js fenceRuns) */
    setFences(runs) { fences = (runs || []).map((r) => r.map(P)); invalidate(); },
    /** Bina tabanları: [{ id, poly: [[enlem, boylam]], ink, state }] */
    setShapes(list) {
      shapes = list.map((d) => {
        const pts = d.poly.map(P);
        const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
        return { ...d, pts, box: { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) } };
      });
      if (shapeHover && !shapes.some((x) => x.id === shapeHover)) { shapeHover = null; el.classList.remove('is-over-shape'); }
      invalidate();
    },
    setUser(u) { user = u ? { p: P(u.at), accuracy: u.accuracy } : null; invalidate(); },
    invalidate,
    /** Altlık ölçümleri (geliştirme ve testler için). */
    get basemapStats() { return vec?.stats || null; },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf); clearTimeout(render.t); ro.disconnect(); mq.removeEventListener?.('change', onTheme); themeObs.disconnect();
      vec?.destroy(); vec = null;
      el.removeEventListener('pointerdown', onDown); el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp); el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('wheel', onWheel); el.removeEventListener('dblclick', onDbl); el.removeEventListener('keydown', onKey);
      canvas.remove(); pinLayer.remove(); tiles.clear();
    },
  };
}
