/*
 * Harita yazıları: yer, sokak, önemli nokta, su ve tepe adları.
 *
 * Yerleşim "dünya pikseli" uzayında yapılır (Web Mercator metre × ölçek). Bu uzayda kaydırma hiçbir şeyi
 * değiştirmez; bu yüzden harita sürüklenirken yazılar yer değiştirmez, titremez. Yerleşim yalnızca
 * yakınlık değişince, yeni karo verisi gelince ya da işaretler değişince yeniden yapılır.
 *  - Çakışma denetimi ızgarayla (her kutu yalnızca komşu hücrelere bakar).
 *  - Önceki yerleşimde görünen yazılara küçük bir öncelik payı verilir: yakınlaşırken yazılar yer kapmaca oynamaz.
 *  - Aynı sokak adı birbirine yakın tekrarlanmaz; uzun yollarda belli aralıkla yinelenir.
 *  - Sokak adları yolun kıvrımını harf harf izler, her zaman okunur yönde durur; çok kıvrımlı parçaya yazılmaz.
 *  - Haritadaki işaretler (mekân, durak) engel sayılır: yazı işaretin altında kalmaz.
 */
const TS = ' ';
const PLACE = {
  city: { z: [8, 14], pri: 100, size: 16, w: 800, display: true, caps: true },
  town: { z: [10, 15], pri: 92, size: 14, w: 800, display: true, caps: true },
  village: { z: [11.5, 16.2], pri: 74, size: 12.5, w: 750, display: true, caps: true },
  suburb: { z: [12.5, 16.6], pri: 78, size: 12, w: 750, display: true, caps: true, soft: true },
  quarter: { z: [14, 17.6], pri: 56, size: 11.5, w: 650, soft: true },
  neighbourhood: { z: [14.6, 18], pri: 46, size: 11.5, w: 650, soft: true },
  hamlet: { z: [15, 18], pri: 40, size: 11, w: 650, soft: true },
  isolated_dwelling: { z: [16.5, 19], pri: 20, size: 10.5, w: 600, soft: true },
};
const ROAD = {
  motorway: { z: 12.5, pri: 66, size: 12, w: 700 }, trunk: { z: 12.5, pri: 66, size: 12, w: 700 },
  primary: { z: 13, pri: 62, size: 12, w: 700 }, secondary: { z: 13.6, pri: 54, size: 11.5, w: 700 },
  tertiary: { z: 14.5, pri: 46, size: 11.5, w: 650 }, minor: { z: 15.6, pri: 34, size: 11, w: 600 },
  pedestrian: { z: 16.4, pri: 26, size: 10.5, w: 600 }, service: { z: 16.8, pri: 20, size: 10.5, w: 600 },
  track: { z: 17, pri: 16, size: 10.5, w: 600 }, path: { z: 17.2, pri: 14, size: 10.5, w: 600 },
};
// Önemli noktalar: sınıf → [en düşük yakınlık, öncelik, mürekkep]
const POI = {
  college: [14.6, 50, 'orange'], school: [16, 36, 'yellow'], kindergarten: [17, 24, 'yellow'],
  hospital: [14.8, 50, 'pink'], doctors: [17.2, 22, 'pink'], pharmacy: [16.8, 24, 'pink'],
  town_hall: [15, 46, 'ink'], police: [16.4, 30, 'blue'], post: [16.8, 26, 'blue'], library: [16.2, 30, 'blue'],
  stadium: [15, 44, 'green'], sports: [16.6, 26, 'green'], park: [15.6, 34, 'green'], zoo: [15, 40, 'green'], campsite: [16.4, 24, 'green'],
  museum: [15.4, 40, 'blue'], attraction: [15.4, 40, 'pink'], theatre: [16.2, 32, 'pink'], cinema: [16.2, 32, 'pink'], art_gallery: [16.6, 28, 'pink'],
  place_of_worship: [16, 30, 'ink'], railway: [14.6, 48, 'ink'], aerialway: [15.4, 36, 'ink'],
  lodging: [16.8, 24, 'blue'], fuel: [16.8, 22, 'ink'], bank: [17.2, 18, 'blue'],
  shop: [17.6, 12, 'yellow'], grocery: [17.4, 14, 'yellow'], cafe: [17.4, 14, 'orange'], restaurant: [17.4, 14, 'orange'], fast_food: [17.8, 10, 'orange'], bar: [17.8, 10, 'orange'],
};
const DEDUPE = { road: 300, place: 160, poi: 160, water: 220, peak: 120 };
const CELL = 56;

export function createLabels({ measureCtx }) {
  const sources = new Map();          // dkey -> aday listesi
  let placed = [];                    // son yerleşim
  let layoutZ = null, lastIds = new Set(), dirty = true, lastLayout = 0;
  const seen = new Map();             // id -> ilk görünme zamanı (belirme geçişi için)
  const widths = new Map();
  const sprites = new Map();
  let pal = null, fonts = null;

  function font(st) {
    const fam = st.display ? fonts.display : fonts.text;
    return `${st.italic ? 'italic ' : ''}${st.w} ${st.size}px ${fam}`;
  }
  function widthOf(text, f) {
    const k = f + '|' + text;
    let w = widths.get(k);
    if (w == null) { measureCtx.font = f; w = measureCtx.measureText(text).width; widths.set(k, w); if (widths.size > 6000) widths.clear(); }
    return w;
  }
  const caps = (s) => s.toLocaleUpperCase('tr-TR').split('').join(TS);
  const inkOf = (name) => pal[name] || pal.ink;

  /* ---------- yerleşim ---------- */
  function layout(z, dkeys, obstacles) {
    const s = 256 * 2 ** z / (2 * Math.PI * 6378137);
    const grid = new Map();
    const boxes = [];
    const hit = (b) => {
      const gx0 = Math.floor(b[0] / CELL), gx1 = Math.floor(b[2] / CELL), gy0 = Math.floor(b[1] / CELL), gy1 = Math.floor(b[3] / CELL);
      for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
        for (const o of grid.get(gx * 1e6 + gy) || []) if (b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]) return true;
      }
      return false;
    };
    const add = (b) => {
      boxes.push(b);
      const gx0 = Math.floor(b[0] / CELL), gx1 = Math.floor(b[2] / CELL), gy0 = Math.floor(b[1] / CELL), gy1 = Math.floor(b[3] / CELL);
      for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) { const k = gx * 1e6 + gy; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(b); }
    };
    for (const o of obstacles) { const x = o.x * s, y = -o.y * s; add([x - o.r, y - o.r - (o.up || 0), x + o.r + (o.w || 0), y + o.r]); }

    // Adaylar ve öncelikleri
    const cands = [];
    for (const k of dkeys) for (const c of sources.get(k) || []) {
      let st, pri;
      if (c.kind === 'place') { st = PLACE[c.cls]; if (!st || z < st.z[0] || z > st.z[1]) continue; pri = st.pri - Math.min(9, c.rank) * 0.3; }
      else if (c.kind === 'road') { st = ROAD[c.cls]; if (!st || z < st.z) continue; pri = st.pri; }
      else if (c.kind === 'poi') {
        const d = POI[c.cls]; if (!d || z < d[0] + Math.max(0, (c.rank - 12) * 0.08)) continue;
        st = { size: 11, w: 650, ink: d[2] }; pri = d[1] - Math.min(40, c.rank) * 0.12;
      } else if (c.kind === 'water') { if (z < (c.cls === 'lake' ? 13 : 14.5)) continue; st = { size: 12, w: 600, italic: true, water: true }; pri = 44; }
      else if (c.kind === 'peak') { if (z < 12 || z > 16.5) continue; st = { size: 11, w: 650, peak: true }; pri = 38 - Math.min(9, c.rank) * 0.5; }
      else continue;
      const id = c.kind + '|' + c.name + '|' + (c.kind === 'road' ? Math.round(c.line[0]) + ',' + Math.round(c.line[1]) : Math.round(c.x) + ',' + Math.round(c.y));
      if (lastIds.has(id)) pri += 6;   // önceki yerleşimdekine öncelik payı
      cands.push({ c, st, pri, id });
    }
    cands.sort((a, b) => b.pri - a.pri);

    const out = [], names = new Map();
    const near = (kind, name, x, y) => {
      const list = names.get(kind + name);
      const r = DEDUPE[kind];
      return list?.some((p) => (p[0] - x) ** 2 + (p[1] - y) ** 2 < r * r);
    };
    const remember = (kind, name, x, y) => { const k = kind + name; if (!names.has(k)) names.set(k, []); names.get(k).push([x, y]); };

    for (const { c, st, id } of cands) {
      if (c.kind === 'road') {
        const f = font(st);
        for (const pl of placeLine(c, s, f, st.size)) {
          if (near('road', c.name, pl.ax, pl.ay)) continue;
          if (pl.boxes.some(hit)) continue;
          pl.boxes.forEach(add);
          remember('road', c.name, pl.ax, pl.ay);
          out.push({ type: 'line', id: id + '#' + Math.round(pl.ax), wx: pl.ax / s, wy: -pl.ay / s, glyphs: pl.glyphs, font: f, st });
        }
        continue;
      }
      const x = c.x * s, y = -c.y * s;
      if (near(c.kind, c.name, x, y)) continue;
      const text = st.caps ? caps(c.name) : c.kind === 'peak' ? c.name : c.name;
      const f = font(st);
      const tw = widthOf(text, f), hgt = st.size * 1.25;
      let box, dx = 0, dy = 0, align = 'center';
      if (c.kind === 'poi') {
        // Nokta sağda yazı; olmazsa solda
        const right = [x - 4, y - hgt / 2, x + 7 + tw + 2, y + hgt / 2];
        const left = [x - 7 - tw - 2, y - hgt / 2, x + 4, y + hgt / 2];
        if (!hit(right)) { box = right; align = 'left'; } else if (!hit(left)) { box = left; align = 'right'; } else continue;
      } else {
        const extra = c.kind === 'peak' ? 12 : 0;
        box = [x - tw / 2 - 3 - extra / 2, y - hgt / 2, x + tw / 2 + 3 + extra / 2, y + hgt / 2];
        if (hit(box)) continue;
      }
      add(box);
      remember(c.kind, c.name, x, y);
      out.push({ type: 'point', id, wx: c.x, wy: c.y, text, font: f, st, align, kind: c.kind, dx, dy });
    }
    placed = out;
    layoutZ = z;
    lastIds = new Set(out.map((p) => p.id.split('#')[0]));
    const now = performance.now();
    for (const p of out) if (!seen.has(p.id)) seen.set(p.id, now);
    if (seen.size > 4000) { const keep = new Set(out.map((p) => p.id)); for (const k of seen.keys()) if (!keep.has(k)) seen.delete(k); }
  }

  function placeLine(c, s, f, size) {
    const n = c.line.length / 2;
    if (n < 2) return [];
    const xs = new Float64Array(n), ys = new Float64Array(n), cum = new Float64Array(n);
    for (let i = 0; i < n; i++) { xs[i] = c.line[2 * i] * s; ys[i] = -c.line[2 * i + 1] * s; if (i) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]); }
    const L = cum[n - 1];
    const chars = [...c.name];
    const cw = chars.map((ch) => widthOf(ch, f));
    const tw = cw.reduce((a, b) => a + b, 0);
    if (L < tw + 24) return [];
    const at = (d) => {
      let i = 1;
      while (i < n - 1 && cum[i] < d) i++;
      const seg = cum[i] - cum[i - 1] || 1, t = (d - cum[i - 1]) / seg;
      return [xs[i - 1] + (xs[i] - xs[i - 1]) * t, ys[i - 1] + (ys[i] - ys[i - 1]) * t, Math.atan2(ys[i] - ys[i - 1], xs[i] - xs[i - 1]), i];
    };
    const centers = [L / 2];
    for (let k = 1; L / 2 + k * 620 + tw / 2 < L - 8; k++) centers.push(L / 2 + k * 620, L / 2 - k * 620);
    const res = [];
    for (const cen of centers) {
      const a = cen - tw / 2, b = cen + tw / 2;
      if (a < 4 || b > L - 4) continue;
      // Kıvrım denetimi
      const pa = at(a), pb = at(b);
      let turn = 0, maxTurn = 0, prev = pa[2];
      for (let i = pa[3]; i < pb[3]; i++) {
        const ang = Math.atan2(ys[i + 1] - ys[i], xs[i + 1] - xs[i]);
        let d = ang - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
        turn += Math.abs(d); maxTurn = Math.max(maxTurn, Math.abs(d)); prev = ang;
      }
      if (maxTurn > 0.7 || turn > 1.2) continue;
      const rev = pb[0] - pa[0] < 0;
      const [ax, ay] = at(cen);
      const glyphs = [], boxes = [];
      let acc = 0;
      for (let i = 0; i < chars.length; i++) {
        const d = rev ? b - (acc + cw[i] / 2) : a + acc + cw[i] / 2;
        acc += cw[i];
        const [gx, gy, ang] = at(d);
        glyphs.push([chars[i], gx - ax, gy - ay, rev ? ang + Math.PI : ang]);
        const r = size * 0.62;
        boxes.push([gx - r, gy - r, gx + r, gy + r]);
      }
      res.push({ ax, ay, glyphs, boxes });
    }
    return res;
  }

  /* ---------- çizim ---------- */
  function sprite(p, dpr) {
    const key = p.text + '|' + p.font + '|' + p.align + '|' + (p.st.ink || '') + '|' + p.kind + '|' + dpr;
    let sp = sprites.get(key);
    if (sp) { sprites.delete(key); sprites.set(key, sp); return sp; }
    const tw = widthOf(p.text, p.font), hgt = Math.ceil(p.st.size * 1.6), halo = 3;
    const dot = p.kind === 'poi' ? 10 : p.kind === 'peak' ? 12 : 0;
    const w = Math.ceil(tw + halo * 2 + dot + 2);
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * dpr); c.height = Math.ceil(hgt * dpr);
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.font = p.font; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const tx = halo + (p.align === 'left' ? dot : 0), ty = hgt / 2;
    let ox;   // sprite içinde çapanın (anchor) konumu
    if (p.kind === 'poi') {
      const cx = p.align === 'left' ? halo + 3 : w - halo - 3;
      g.fillStyle = pal.sheet; g.beginPath(); g.arc(cx, ty, 4.2, 0, Math.PI * 2); g.fill();
      g.fillStyle = inkOf(p.st.ink); g.beginPath(); g.arc(cx, ty, 3, 0, Math.PI * 2); g.fill();
      ox = cx;
    } else if (p.kind === 'peak') {
      g.fillStyle = pal.ink2; g.beginPath(); g.moveTo(halo + 5, ty - 4.5); g.lineTo(halo + 10, ty + 4); g.lineTo(halo, ty + 4); g.closePath(); g.fill();
      ox = w / 2;
    } else ox = w / 2;
    const textX = p.kind === 'poi' ? (p.align === 'left' ? halo + dot : halo) : p.kind === 'peak' ? halo + dot : tx;
    g.lineWidth = halo; g.strokeStyle = pal.halo; g.strokeText(p.text, textX, ty);
    g.fillStyle = p.st.water ? pal.waterText : p.kind === 'place' && !p.st.soft ? pal.ink : pal.ink2;
    g.fillText(p.text, textX, ty);
    sp = { c, w, h: hgt, ox, oy: ty };
    sprites.set(key, sp);
    if (sprites.size > 700) sprites.delete(sprites.keys().next().value);
    return sp;
  }

  function lineSprite(p, dpr) {
    const pad = p.st.size;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [, gx, gy] of p.glyphs) { x0 = Math.min(x0, gx); y0 = Math.min(y0, gy); x1 = Math.max(x1, gx); y1 = Math.max(y1, gy); }
    x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
    const w = Math.ceil(x1 - x0), hgt = Math.ceil(y1 - y0);
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * dpr); c.height = Math.ceil(hgt * dpr);
    const g = c.getContext('2d');
    g.font = p.font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.lineWidth = 3; g.strokeStyle = pal.halo; g.fillStyle = pal.ink2;
    for (const pass of [0, 1]) {
      for (const [ch, gx, gy, ang] of p.glyphs) {
        const cs = Math.cos(ang), sn = Math.sin(ang);
        g.setTransform(cs * dpr, sn * dpr, -sn * dpr, cs * dpr, (gx - x0) * dpr, (gy - y0) * dpr);
        if (pass) g.fillText(ch, 0, 0); else g.strokeText(ch, 0, 0);   // önce bütün hale, sonra harfler: komşu harfin halesi harfi örtmesin
      }
    }
    return { c, x0, y0, w, h: hgt, dpr };
  }

  function draw(ctx, view) {
    if (!placed.length) return false;
    const { toScreen, W, H, dpr, z } = view;
    const k = 2 ** (z - layoutZ);
    const calm = performance.now() - lastLayout > 280 && k === 1;
    const now = performance.now();
    let fading = false;
    ctx.save();
    for (const p of placed) {
      const a = toScreen({ x: p.wx, y: p.wy });
      if (a.x < -300 || a.y < -60 || a.x > W + 300 || a.y > H + 60) continue;
      const age = now - (seen.get(p.id) ?? 0);
      const alpha = age >= 220 ? 1 : Math.max(0, age / 220);
      if (alpha < 1) fading = true;
      ctx.globalAlpha = alpha;
      if (p.type === 'point') {
        const sp = sprite(p, dpr);
        const x = Math.round((a.x - sp.ox) * dpr) / dpr, y = Math.round((a.y - sp.oy) * dpr) / dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.drawImage(sp.c, x, y, sp.w, sp.h);
        continue;
      }
      // Kıvrımlı sokak adı: yakınlık değişirken harf harf çizilir (yerleşim sık yenilenir, tuval üretmek pahalı);
      // harita durunca bir kez küçük bir tuvale basılır ve kaydırırken her karede tek drawImage ile konur.
      if (calm && (!p.sprite || p.sprite.dpr !== dpr)) p.sprite = lineSprite(p, dpr);
      if (p.sprite && k === 1) {
        const sp = p.sprite;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.drawImage(sp.c, Math.round((a.x + sp.x0) * dpr) / dpr, Math.round((a.y + sp.y0) * dpr) / dpr, sp.w, sp.h);
        continue;
      }
      ctx.font = p.font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      ctx.lineWidth = 3; ctx.strokeStyle = pal.halo; ctx.fillStyle = pal.ink2;
      for (const pass of [0, 1]) for (const [ch, gx, gy, ang] of p.glyphs) {
        const cs = Math.cos(ang), sn = Math.sin(ang);
        ctx.setTransform(cs * dpr, sn * dpr, -sn * dpr, cs * dpr, (a.x + gx * k) * dpr, (a.y + gy * k) * dpr);
        if (pass) ctx.fillText(ch, 0, 0); else ctx.strokeText(ch, 0, 0);
      }
    }
    ctx.restore();
    return fading;
  }

  return {
    setSource(dkey, list) { sources.set(dkey, list); if (sources.size > 96) sources.delete(sources.keys().next().value); dirty = true; },
    hasSource: (dkey) => sources.has(dkey),
    setTheme(p, f) { pal = p; fonts = f; sprites.clear(); widths.clear(); },
    markDirty() { dirty = true; },
    /** Gerekirse yeniden yerleştir. settled: hareket bitti mi (bittiyse hemen, sürüyorsa en çok ~10 kez/sn). */
    update(z, dkeys, obstacles, settled) {
      const now = performance.now();
      const zChanged = layoutZ == null || Math.abs(z - layoutZ) > 1e-3;
      if (!dirty && !zChanged) return;
      if (!settled && !dirty && now - lastLayout < 110) return;
      dirty = false; lastLayout = now;
      layout(z, dkeys, obstacles);
    },
    draw,
    clear() { sources.clear(); placed = []; },
  };
}
