/*
 * Avlu vektör harita stili: OpenMapTiles şemasındaki karoları Canvas 2D'ye çizer.
 * Hem Web Worker'da (OffscreenCanvas) hem ana iş parçacığında çalışır; DOM'a dokunmaz.
 *
 * Kartografik ilkeler:
 *  - Zemin kâğıt; su, yeşil alan ve kurumlar (üniversite, okul, hastane) Avlu mürekkeplerinin çok açık tonları.
 *  - Yol hiyerarşisi kalınlık ve renkle: ana yollar sıcak sarı tonda ve kenarlı, sokaklar beyaz ve ince,
 *    patikalar kesik çizgi. Kalınlıklar yakınlığa göre üstel büyür (her düzeyde yaklaşık 2 kat).
 *  - Binalar gerçek tabanlarıyla; yakında hafif bir gölge kayması derinlik verir (yükseklik uydurulmaz).
 *  - Yazılar burada çizilmez: ayrı katmanda, çakışma denetimiyle yerleşir (vector-labels.js).
 */
export const DATA_MAX_ZOOM = 14;
const R = 6378137, WORLD = 2 * Math.PI * R;

/* ---------- renkler ---------- */
export function themeColors(pal) {
  const d = pal.dark;
  const ink = (a) => (d ? `rgba(233,235,230,${a})` : `rgba(23,25,30,${a})`);
  return {
    land: pal.paper,
    residential: ink(d ? 0.025 : 0.035),
    built: ink(d ? 0.04 : 0.05),
    university: d ? 'rgba(255,108,47,0.09)' : 'rgba(255,108,47,0.075)',
    school: d ? 'rgba(255,207,31,0.06)' : 'rgba(255,207,31,0.13)',
    hospital: d ? 'rgba(255,79,163,0.08)' : 'rgba(255,79,163,0.07)',
    green: d ? 'rgba(0,163,108,0.13)' : 'rgba(0,163,108,0.15)',
    wood: d ? 'rgba(0,163,108,0.19)' : 'rgba(0,163,108,0.23)',
    pitch: d ? 'rgba(0,163,108,0.2)' : 'rgba(0,163,108,0.24)',
    pitchLine: d ? 'rgba(233,235,230,0.18)' : 'rgba(255,255,255,0.85)',
    farm: d ? 'rgba(200,180,110,0.05)' : 'rgba(176,160,90,0.09)',
    sand: d ? 'rgba(220,200,140,0.06)' : 'rgba(210,190,130,0.16)',
    cemetery: d ? 'rgba(0,163,108,0.09)' : 'rgba(0,120,80,0.09)',
    water: pal.water,
    waterLine: d ? '#2b3a63' : '#b3c3ea',
    building: d ? '#2a2d34' : '#dcdbd3',
    buildingLine: d ? '#363a43' : '#c6c5bc',
    buildingShade: d ? 'rgba(0,0,0,0.45)' : 'rgba(23,25,30,0.11)',
    boundary: d ? 'rgba(233,235,230,0.25)' : 'rgba(85,90,99,0.4)',
    rail: d ? '#4a4e57' : '#aeb0aa',
    railDash: d ? pal.paper : '#f6f7f4',
    path: d ? 'rgba(233,235,230,0.32)' : 'rgba(23,25,30,0.34)',
    road: {
      motorway: d ? ['#6e4c2c', '#2a1f14'] : ['#ffcf98', '#dd9b56'],
      trunk: d ? ['#6e4c2c', '#2a1f14'] : ['#ffcf98', '#dd9b56'],
      primary: d ? ['#5c4b2b', '#251f14'] : ['#ffe39b', '#dcb75a'],
      secondary: d ? ['#4a4232', '#211e17'] : ['#fff1c8', '#ddc584'],
      tertiary: d ? ['#3a3e47', '#1d1f24'] : ['#ffffff', '#cfd0c8'],
      minor: d ? ['#33363e', '#1d1f24'] : ['#ffffff', '#d3d4cd'],
      service: d ? ['#2e3138', '#1d1f24'] : ['#fbfbf8', '#d8d9d2'],
      pedestrian: d ? ['#30333a', '#24272d'] : ['#f7f5ef', '#d9d6cc'],
      track: d ? ['#3b3a35', null] : ['#d9cdb0', null],
    },
  };
}

/* ---------- kalınlıklar (CSS pikseli, çizildiği tam sayı yakınlıkta) ---------- */
const WIDTH = {
  motorway: [[5, 0.5], [10, 1.4], [13, 2.8], [15, 6.5], [17, 17], [19, 46]],
  trunk: [[5, 0.5], [10, 1.4], [13, 2.8], [15, 6.5], [17, 17], [19, 46]],
  primary: [[7, 0.4], [10, 1], [13, 2.3], [15, 5.6], [17, 14], [19, 38]],
  secondary: [[9, 0.4], [11, 0.8], [13, 1.9], [15, 4.8], [17, 12], [19, 32]],
  tertiary: [[10, 0.3], [12, 0.7], [14, 2], [15, 3.6], [17, 10], [19, 26]],
  minor: [[12, 0.3], [14, 1.1], [15, 2.3], [17, 7], [19, 20]],
  service: [[13, 0.3], [15, 1], [17, 3.6], [19, 10]],
  pedestrian: [[14, 0.6], [16, 2], [19, 9]],
  track: [[13, 0.4], [16, 1.2], [19, 3]],
  path: [[14, 0.5], [16, 1], [19, 2.2]],
  rail: [[10, 0.4], [14, 0.9], [17, 1.8], [19, 2.6]],
  river: [[8, 0.5], [12, 1.2], [15, 3], [19, 10]],
  stream: [[12, 0.3], [15, 1], [19, 3]],
};
const MIN_Z = { motorway: 5, trunk: 5, primary: 7, secondary: 9, tertiary: 10, minor: 12, service: 14, pedestrian: 14, track: 14, path: 15, rail: 10, river: 8, stream: 13 };
// Kenar çizgisi (casing) bu yakınlıktan itibaren
const CASE_Z = { motorway: 9, trunk: 9, primary: 11, secondary: 12, tertiary: 13, minor: 14, service: 15, pedestrian: 15 };

export function widthAt(table, z) {
  const t = WIDTH[table];
  if (z <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    const [z1, w1] = t[i];
    if (z <= z1) { const [z0, w0] = t[i - 1]; return w0 * (w1 / w0) ** ((z - z0) / (z1 - z0)); }
  }
  const [zl, wl] = t[t.length - 1], [zp, wp] = t[t.length - 2];
  return wl * (wl / wp) ** ((z - zl) / (zl - zp));
}

/** OpenMapTiles yol sınıfını stil sınıfına çevirir. */
export function roadClass(p) {
  const c = p.class;
  if (c === 'motorway' || c === 'trunk' || c === 'primary' || c === 'secondary' || c === 'tertiary' || c === 'minor' || c === 'service' || c === 'track') return c;
  if (c === 'path') return p.subclass === 'pedestrian' ? 'pedestrian' : 'path';
  if (c === 'rail' || c === 'transit') return 'rail';
  if (c === 'busway') return 'service';
  if (c === 'raceway') return 'minor';
  return null;
}
const ROAD_ORDER = ['path', 'track', 'service', 'pedestrian', 'minor', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];

/**
 * Yıkılmış ama harita verisinde kalmış binaları karodan çıkarır.
 * hide: [[enlem, boylam], ...] tabanları. Halkanın bütün köşeleri bu tabanların içinde ya da kenarında
 * (~2,5 m) ise çizilmez; böylece karo sınırında bölünmüş ya da bitişikleriyle birleştirilmiş parçalar da düşer.
 */
export function dropBuildings(tile, z, x, y, hide) {
  const feats = tile.building?.features;
  if (!feats || !hide?.length) return tile;
  const ext = 4096, n = 2 ** z, tol = 5;
  const polys = hide.map((p) => p.map(([la, lo]) => {
    const s = Math.sin((la * Math.PI) / 180);
    return [((lo + 180) / 360 * n - x) * ext, ((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - y) * ext];
  })).filter((p) => p.some(([a, b]) => a > -ext && a < 2 * ext && b > -ext && b < 2 * ext));
  if (!polys.length) return tile;
  const near = (px, py) => polys.some((p) => {
    let inside = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [ax, ay] = p[i], [bx, by] = p[j], dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(ax + dx * t - px, ay + dy * t - py) <= tol) return true;
      if ((ay > py) !== (by > py) && px < (dx * (py - ay)) / dy + ax) inside = !inside;
    }
    return inside;
  });
  const gone = (ring) => { for (let i = 0; i < ring.length; i += 2) if (!near(ring[i], ring[i + 1])) return false; return true; };
  tile.building.features = feats.map((ft) => {
    if (ft.type !== 3) return ft;
    const geom = ft.geom.filter((r) => !gone(r));
    return geom.length === ft.geom.length ? ft : { ...ft, geom, bb: undefined };
  }).filter((ft) => ft.geom.length);
  return tile;
}

/* ---------- karo çizimi ---------- */
/**
 * g: 2B bağlam (size×size piksel, dpr dahil). tile: decodeTile çıktısı (veri karosu).
 * z: çizilen yakınlık (tam sayı). sub: veri karosu daha düşük yakınlıktaysa (aşırı yakınlaştırma)
 *   {k, sx, sy} = 2^k alt karo içinde (sx, sy) parçası. px: CSS pikseli başına aygıt pikseli.
 */
export function paintTile(g, tile, { z, size, px = 1, sub = { k: 0, sx: 0, sy: 0 }, colors: C }) {
  const ext = 4096;
  const n = 2 ** sub.k;
  const f = (size * n) / ext;                       // veri birimi → aygıt pikseli
  const ox = -sub.sx * size, oy = -sub.sy * size;
  // Bu alt karoya düşen veri penceresi (biraz taşmayla: kalın çizgiler kenarda kesilmesin)
  const pad = 96 / f;
  const win = { x0: (sub.sx * ext) / n - pad, y0: (sub.sy * ext) / n - pad, x1: ((sub.sx + 1) * ext) / n + pad, y1: ((sub.sy + 1) * ext) / n + pad };
  const vis = (ft) => {
    const b = ft.bb || (ft.bb = bbox(ft.geom));
    return b[2] >= win.x0 && b[0] <= win.x1 && b[3] >= win.y0 && b[1] <= win.y1;
  };
  const trace = (ft, close) => {
    g.beginPath();
    for (const part of ft.geom) {
      g.moveTo(part[0] * f + ox, part[1] * f + oy);
      for (let i = 2; i < part.length; i += 2) g.lineTo(part[i] * f + ox, part[i + 1] * f + oy);
      if (close) g.closePath();
    }
  };
  const fillAll = (feats, color) => { if (!feats.length) return; g.fillStyle = color; for (const ft of feats) { trace(ft, true); g.fill('evenodd'); } };
  const layer = (name) => (tile[name]?.features || []).filter((ft) => vis(ft));

  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = C.land; g.fillRect(0, 0, size, size);
  g.lineJoin = 'round';

  /* zemin örtüsü ve kullanım */
  const lc = layer('landcover').filter((ft) => ft.type === 3);
  fillAll(lc.filter((ft) => ['farmland'].includes(ft.props.class)), C.farm);
  fillAll(lc.filter((ft) => ['sand', 'rock'].includes(ft.props.class)), C.sand);
  fillAll(lc.filter((ft) => ['grass', 'wetland'].includes(ft.props.class)), C.green);
  fillAll(lc.filter((ft) => ft.props.class === 'wood'), C.wood);
  const lu = layer('landuse').filter((ft) => ft.type === 3);
  const luc = (...cls) => lu.filter((ft) => cls.includes(ft.props.class));
  if (z >= 11) fillAll(luc('residential', 'suburb', 'quarter', 'neighbourhood'), C.residential);
  if (z >= 12) fillAll(luc('commercial', 'industrial', 'retail', 'railway', 'garages'), C.built);
  fillAll(luc('university', 'college'), C.university);
  fillAll(luc('school', 'kindergarten'), C.school);
  fillAll(luc('hospital'), C.hospital);
  fillAll(luc('cemetery'), C.cemetery);
  fillAll(layer('park').filter((ft) => ft.type === 3 && ft.props.class !== 'national_park' && ft.props.class !== 'protected_area' && ft.props.class !== 'nature_reserve'), C.green);
  const pitches = luc('pitch', 'playground', 'stadium');
  fillAll(pitches, C.pitch);
  if (z >= 16) { g.strokeStyle = C.pitchLine; g.lineWidth = 1.2 * px; for (const ft of pitches) { trace(ft, true); g.stroke(); } }

  /* su */
  fillAll(layer('water').filter((ft) => ft.type === 3), C.water);
  g.strokeStyle = C.waterLine; g.lineCap = 'round';
  for (const ft of layer('waterway')) {
    const big = ['river', 'canal'].includes(ft.props.class);
    if (z < (big ? MIN_Z.river : MIN_Z.stream)) continue;
    g.lineWidth = widthAt(big ? 'river' : 'stream', z) * px;
    trace(ft, false); g.stroke();
  }

  /* binalar */
  if (z >= 14) {
    const bs = layer('building').filter((ft) => ft.type === 3);
    g.globalAlpha = z >= 15 ? 1 : 0.7;
    if (z >= 16) {
      // Hafif gölge kayması: güneybatıdan gelen ışık; yükseklik bilgisinden bağımsız, sabit ve küçük.
      const s = (z >= 18 ? 2.2 : z >= 17 ? 1.6 : 1.1) * px;
      g.save(); g.translate(s * 0.6, s);
      fillAll(bs, C.buildingShade);
      g.restore();
    }
    fillAll(bs, C.building);
    if (z >= 16) { g.strokeStyle = C.buildingLine; g.lineWidth = 0.8 * px; for (const ft of bs) { trace(ft, true); g.stroke(); } }
    g.globalAlpha = 1;
  }

  /* yollar: tünel, zemin, köprü sırasıyla; her katmanda önce bütün kenarlar sonra dolgular */
  const roads = { tunnel: [], ground: [], bridge: [] };
  for (const ft of layer('transportation')) {
    if (ft.type !== 2) continue;
    const cls = roadClass(ft.props);
    if (!cls || z < MIN_Z[cls]) continue;
    if (cls === 'path' && z < 16 && ft.props.subclass !== 'cycleway') continue;
    roads[ft.props.brunnel === 'tunnel' ? 'tunnel' : ft.props.brunnel === 'bridge' ? 'bridge' : 'ground'].push({ ft, cls });
  }
  const sortByRank = (a, b) => ROAD_ORDER.indexOf(a.cls) - ROAD_ORDER.indexOf(b.cls);
  for (const level of ['tunnel', 'ground', 'bridge']) {
    const list = roads[level].sort(sortByRank);
    if (!list.length) continue;
    g.globalAlpha = level === 'tunnel' ? 0.45 : 1;
    g.lineCap = level === 'ground' ? 'round' : 'butt';
    // Kenarlar
    for (const { ft, cls } of list) {
      const col = C.road[cls];
      if (!col || !col[1] || z < (CASE_Z[cls] ?? 99)) continue;
      const w = widthAt(cls, z);
      g.lineWidth = (w + Math.min(3, Math.max(1, w * 0.16)) * (level === 'bridge' ? 2.6 : 2)) * px;
      g.strokeStyle = col[1];
      if (level === 'tunnel') g.setLineDash([3 * px, 3 * px]);
      trace(ft, false); g.stroke();
      g.setLineDash([]);
    }
    // Dolgular
    for (const { ft, cls } of list) {
      const w = widthAt(cls, z) * px;
      if (cls === 'rail') {
        g.lineCap = 'butt'; g.strokeStyle = C.rail; g.lineWidth = w; trace(ft, false); g.stroke();
        if (z >= 15) { g.strokeStyle = C.railDash; g.lineWidth = w * 0.55; g.setLineDash([5 * px, 5 * px]); g.stroke(); g.setLineDash([]); }
        g.lineCap = level === 'ground' ? 'round' : 'butt';
        continue;
      }
      if (cls === 'path') {
        g.strokeStyle = C.path; g.lineWidth = Math.max(0.8 * px, w);
        g.setLineDash([Math.max(2, w * 2), Math.max(2, w * 1.6)]);
        trace(ft, false); g.stroke(); g.setLineDash([]);
        continue;
      }
      const col = C.road[cls];
      g.strokeStyle = col[0]; g.lineWidth = w;
      if (cls === 'track') g.setLineDash([w * 3, w * 2]);
      trace(ft, false); g.stroke();
      if (cls === 'track') g.setLineDash([]);
    }
  }
  g.globalAlpha = 1;

  /* idari sınırlar (il, ilçe): yalnızca uzakta */
  if (z <= 13) {
    g.strokeStyle = C.boundary; g.lineWidth = 1 * px; g.setLineDash([6 * px, 4 * px]); g.lineCap = 'butt';
    for (const ft of layer('boundary')) { if (ft.props.admin_level > 6 || ft.props.maritime) continue; trace(ft, false); g.stroke(); }
    g.setLineDash([]);
  }
}

function bbox(geom) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const part of geom) {
    for (let i = 0; i < part.length; i += 2) {
      const x = part[i], y = part[i + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return [x0, y0, x1, y1];
}

/* ---------- yazı adayları ---------- */
/**
 * Veri karosundaki adlandırılmış öğeleri dünya koordinatına (Web Mercator metre) çevirir.
 * Yerleşim ana iş parçacığında yapılır; burada yalnızca ayıklama ve dönüşüm var.
 */
export function extractLabels(tile, z, x, y) {
  const n = 2 ** z, out = [];
  const toW = (ext) => {
    const k = WORLD / n / ext;
    return [(px) => x * (WORLD / n) + px * k - WORLD / 2, (py) => WORLD / 2 - (y * (WORLD / n) + py * k)];
  };
  const nameOf = (p) => p['name:tr'] || p['name:latin'] || p.name || null;
  const inside = (ext, px, py) => px >= 0 && px < ext && py >= 0 && py < ext;
  for (const ft of tile.place?.features || []) {
    const name = nameOf(ft.props);
    if (!name || ft.type !== 1) continue;
    const ext = tile.place.extent, [fx, fy] = toW(ext);
    const [px, py] = ft.geom[0];
    if (!inside(ext, px, py)) continue;
    out.push({ kind: 'place', cls: ft.props.class, rank: ft.props.rank ?? 10, name, x: fx(px), y: fy(py) });
  }
  for (const ft of tile.transportation_name?.features || []) {
    const name = nameOf(ft.props);
    if (!name || ft.type !== 2) continue;
    const cls = roadClass(ft.props);
    if (!cls || cls === 'rail') continue;
    const ext = tile.transportation_name.extent, [fx, fy] = toW(ext);
    for (const part of ft.geom) {
      const line = new Float64Array(part.length);
      for (let i = 0; i < part.length; i += 2) { line[i] = fx(part[i]); line[i + 1] = fy(part[i + 1]); }
      out.push({ kind: 'road', cls, name, line });
    }
  }
  for (const ft of tile.poi?.features || []) {
    const name = nameOf(ft.props);
    if (!name || ft.type !== 1) continue;
    const ext = tile.poi.extent, [fx, fy] = toW(ext);
    const [px, py] = ft.geom[0];
    if (!inside(ext, px, py)) continue;
    out.push({ kind: 'poi', cls: ft.props.class, sub: ft.props.subclass, rank: ft.props.rank ?? 99, name, x: fx(px), y: fy(py) });
  }
  for (const ft of tile.water_name?.features || []) {
    const name = nameOf(ft.props);
    if (!name) continue;
    const ext = tile.water_name.extent, [fx, fy] = toW(ext);
    const pts = ft.type === 1 ? ft.geom[0] : ft.geom[0]?.slice(Math.floor(ft.geom[0].length / 4) * 2, Math.floor(ft.geom[0].length / 4) * 2 + 2);
    if (!pts || !inside(ext, pts[0], pts[1])) continue;
    out.push({ kind: 'water', cls: ft.props.class, name, x: fx(pts[0]), y: fy(pts[1]) });
  }
  for (const ft of tile.mountain_peak?.features || []) {
    const name = nameOf(ft.props);
    if (!name || ft.type !== 1) continue;
    const ext = tile.mountain_peak.extent, [fx, fy] = toW(ext);
    const [px, py] = ft.geom[0];
    if (!inside(ext, px, py)) continue;
    out.push({ kind: 'peak', cls: 'peak', rank: ft.props.rank ?? 10, name, ele: ft.props.ele || null, x: fx(px), y: fy(py) });
  }
  return out;
}
