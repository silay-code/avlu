/*
 * Mapbox Vector Tile (MVT, protobuf) çözücü. Bağımlılıksız; yalnızca haritanın ihtiyacı kadar:
 * katman adı, kapsam (extent), özellik türü, özellikler (tags) ve geometri.
 *
 * Çıktı: { [katman]: { extent, features: [{ type: 1|2|3, props, geom }] } }
 *  - type 1 nokta: geom = [[x, y], ...]
 *  - type 2 çizgi: geom = [[x0, y0, x1, y1, ...], ...]   (düz sayı dizileri; çizimde hızlı)
 *  - type 3 alan:  geom = [halka, ...] aynı biçimde; dış ve iç halkalar sırayla (evenodd ile doldurulur)
 * Koordinatlar karo içi birimlerdir (0..extent).
 *
 * Şema: OpenMapTiles (https://openmaptiles.org/schema/).
 */
export function decodeTile(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const r = { b, p: 0 };
  const out = {};
  while (r.p < b.length) {
    const tag = varint(r);
    if (tag >> 3 === 3 && (tag & 7) === 2) {
      const len = varint(r), end = r.p + len;
      const layer = readLayer(r, end);
      out[layer.name] = layer;
      r.p = end;
    } else skip(r, tag & 7);
  }
  return out;
}

function readLayer(r, end) {
  const keys = [], values = [], raw = [];
  let name = '', extent = 4096;
  while (r.p < end) {
    const tag = varint(r), f = tag >> 3, w = tag & 7;
    if (f === 1 && w === 2) name = str(r);
    else if (f === 2 && w === 2) { const len = varint(r); raw.push([r.p, r.p + len]); r.p += len; }
    else if (f === 3 && w === 2) keys.push(str(r));
    else if (f === 4 && w === 2) { const len = varint(r); values.push(readValue(r, r.p + len)); }
    else if (f === 5 && w === 0) extent = varint(r);
    else skip(r, w);
  }
  const features = [];
  for (const [s, e] of raw) {
    r.p = s;
    let type = 0, tags = null, geo = null, id;
    while (r.p < e) {
      const tag = varint(r), f = tag >> 3, w = tag & 7;
      if (f === 1 && w === 0) id = varint(r);
      else if (f === 2 && w === 2) tags = packed(r);
      else if (f === 3 && w === 0) type = varint(r);
      else if (f === 4 && w === 2) geo = packed(r);
      else skip(r, w);
    }
    const props = {};
    if (tags) for (let i = 0; i + 1 < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
    if (geo && type) features.push({ id, type, props, geom: geometry(geo, type) });
  }
  return { name, extent, features };
}

function geometry(cmds, type) {
  const parts = [];
  let x = 0, y = 0, cur = null;
  for (let i = 0; i < cmds.length;) {
    const c = cmds[i++], op = c & 7, n = c >> 3;
    if (op === 1 || op === 2) {
      for (let k = 0; k < n; k++) {
        x += zz(cmds[i++]); y += zz(cmds[i++]);
        if (op === 1) { cur = [x, y]; parts.push(cur); } else cur.push(x, y);
      }
    } else if (op === 7 && cur) cur.push(cur[0], cur[1]);   // halkayı kapat
  }
  if (type === 1) { const pts = []; for (const p of parts) for (let k = 0; k < p.length; k += 2) pts.push([p[k], p[k + 1]]); return pts; }
  return parts;
}

function readValue(r, end) {
  let v = null;
  while (r.p < end) {
    const tag = varint(r), f = tag >> 3, w = tag & 7;
    if (f === 1) v = str(r);
    else if (f === 2) { v = new DataView(r.b.buffer, r.b.byteOffset + r.p, 4).getFloat32(0, true); r.p += 4; }
    else if (f === 3) { v = new DataView(r.b.buffer, r.b.byteOffset + r.p, 8).getFloat64(0, true); r.p += 8; }
    else if (f === 4 || f === 5) v = varint(r);
    else if (f === 6) v = zz(varint(r));
    else if (f === 7) v = !!varint(r);
    else skip(r, w);
  }
  return v;
}

const zz = (n) => (n >>> 1) ^ -(n & 1);
// 2^53'e kadar doğru; karolardaki kimlikler ve sayılar bu aralıkta.
function varint(r) {
  let v = 0, mul = 1, byte;
  do { byte = r.b[r.p++]; v += (byte & 0x7f) * mul; mul *= 128; } while (byte & 0x80);
  return v;
}
function packed(r) {
  const len = varint(r), end = r.p + len, out = [];
  while (r.p < end) out.push(varint(r));
  return out;
}
const td = new TextDecoder();
function str(r) { const len = varint(r); const s = td.decode(r.b.subarray(r.p, r.p + len)); r.p += len; return s; }
function skip(r, w) {
  if (w === 0) varint(r);
  else if (w === 1) r.p += 8;
  else if (w === 2) r.p += varint(r);
  else if (w === 5) r.p += 4;
  else throw new Error('MVT: bilinmeyen tel türü ' + w);
}
