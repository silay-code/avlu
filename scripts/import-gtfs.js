// GTFS içe aktarma: bir belediyenin GTFS paketini (açılmış klasör) Civar'ın tarife biçimine dönüştürür.
//
//   node scripts/import-gtfs.js <gtfs-klasörü> --center=41.0255,28.9744 --radius=6000 --out=data/transit.json [--date=2026-10-15]
//
// Ardından sunucuyu AVLU_TRANSIT=data/transit.json ile başlat. Yalnızca kampüs çevresindeki (radius metre)
// duraklar ve bu duraklardan geçen seferler alınır. Sınırlar:
//  - Gün türleri (hafta içi, cumartesi, pazar) --date haftasındaki çarşamba, cumartesi ve pazara göre seçilir;
//    resmî tatiller ayrı tarife olarak tanınmaz.
//  - Canlı veri (GTFS-Realtime) içermez; sefer saatleri planlanan saatlerdir.
import { createReadStream, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { distance } from '../shared/geo.js';

/** RFC 4180 CSV satırı (tırnaklı alanlar dahil). */
export function parseCsvLine(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

async function* rows(file) {
  if (!existsSync(file)) return;
  const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  let head = null;
  for await (let line of rl) {
    if (!line.trim()) continue;
    if (!head) { head = parseCsvLine(line.replace(/^﻿/, '')).map((h) => h.trim()); continue; }
    const v = parseCsvLine(line);
    const o = {};
    head.forEach((h, i) => { o[h] = (v[i] ?? '').trim(); });
    yield o;
  }
}
async function all(file) { const out = []; for await (const r of rows(file)) out.push(r); return out; }

const toMin = (t) => { const [h, m, s] = t.split(':').map(Number); return h * 60 + m + Math.round((s || 0) / 60); };
const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

function modeOf(type) {
  const t = Number(type);
  if (t === 0 || t === 900 || (t >= 900 && t < 1000)) return 'tram';
  if (t === 1 || (t >= 400 && t < 500)) return 'metro';
  if (t === 2 || (t >= 100 && t < 200)) return 'rail';
  if (t === 4 || t === 1000 || t === 1200) return 'ferry';
  return 'bus';
}
const INKS = ['blue', 'green', 'pink', 'orange', 'ink', 'yellow'];

export async function convertGtfs(dir, { center, radius = 6000, date = new Date() }) {
  const f = (n) => join(dir, n);
  for (const n of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']) if (!existsSync(f(n))) throw new Error(`${n} bulunamadı: geçerli bir GTFS klasörü değil.`);

  // 1. Duraklar: yalnızca kampüs çevresindekiler.
  const stops = new Map();
  for await (const s of rows(f('stops.txt'))) {
    if (s.location_type && s.location_type !== '0') continue;
    const at = [Number(s.stop_lat), Number(s.stop_lon)];
    if (!Number.isFinite(at[0]) || distance(at, center) > radius) continue;
    stops.set(s.stop_id, { id: s.stop_id, name: s.stop_name || s.stop_id, at: [Number(at[0].toFixed(6)), Number(at[1].toFixed(6))], code: s.stop_code || null });
  }

  // 2. Gün türleri: --date haftasının çarşambası, cumartesisi ve pazarı.
  const d = new Date(date); const dow = (d.getDay() + 6) % 7; // pazartesi = 0
  const monday = new Date(d); monday.setDate(d.getDate() - dow);
  const pick = { weekday: 2, saturday: 5, sunday: 6 };
  const repDate = Object.fromEntries(Object.entries(pick).map(([k, off]) => { const x = new Date(monday); x.setDate(monday.getDate() + off); return [k, x]; }));
  const dayCol = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const services = new Map(); // service_id -> Set(dayType)
  const cal = await all(f('calendar.txt'));
  for (const c of cal) {
    const set = new Set();
    for (const [dt, x] of Object.entries(repDate)) {
      const inRange = (!c.start_date || c.start_date <= ymd(x)) && (!c.end_date || c.end_date >= ymd(x));
      if (inRange && c[dayCol[x.getDay()]] === '1') set.add(dt);
    }
    services.set(c.service_id, set);
  }
  for (const c of await all(f('calendar_dates.txt'))) {
    for (const [dt, x] of Object.entries(repDate)) {
      if (c.date !== ymd(x)) continue;
      if (!services.has(c.service_id)) services.set(c.service_id, new Set());
      if (c.exception_type === '1') services.get(c.service_id).add(dt);
      if (c.exception_type === '2') services.get(c.service_id).delete(dt);
    }
  }

  // 3. Hatlar ve seferler
  const routes = new Map();
  for (const r of await all(f('routes.txt'))) routes.set(r.route_id, r);
  const trips = new Map();
  for (const t of await all(f('trips.txt'))) {
    const days = services.get(t.service_id);
    if (days?.size) trips.set(t.trip_id, { ...t, days });
  }

  // 4. Durak saatleri: yalnızca çevredeki duraklar.
  const times = new Map(); // trip_id -> [{seq, stopId, arr, dep}]
  for await (const st of rows(f('stop_times.txt'))) {
    if (!trips.has(st.trip_id) || !stops.has(st.stop_id) || !st.departure_time) continue;
    if (!times.has(st.trip_id)) times.set(st.trip_id, []);
    times.get(st.trip_id).push({ seq: Number(st.stop_sequence), stopId: st.stop_id, arr: toMin(st.arrival_time || st.departure_time), dep: toMin(st.departure_time) });
  }

  const freq = new Map();
  for (const fr of await all(f('frequencies.txt'))) {
    if (!freq.has(fr.trip_id)) freq.set(fr.trip_id, []);
    freq.get(fr.trip_id).push({ a: toMin(fr.start_time), b: toMin(fr.end_time), every: Math.max(1, Math.round(Number(fr.headway_secs) / 60)) });
  }

  const shapes = new Map();
  for await (const sp of rows(f('shapes.txt'))) {
    if (!shapes.has(sp.shape_id)) shapes.set(sp.shape_id, []);
    shapes.get(sp.shape_id).push({ seq: Number(sp.shape_pt_sequence), at: [Number(sp.shape_pt_lat), Number(sp.shape_pt_lon)] });
  }

  // 5. Güzergâhlar (pattern): aynı hat, aynı yön adı ve aynı durak dizisi.
  const patterns = new Map();
  for (const [tripId, list] of times) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.seq - b.seq);
    const t = trips.get(tripId);
    const key = `${t.route_id}|${t.trip_headsign}|${list.map((x) => x.stopId).join('>')}`;
    const start = list[0].dep;
    const offsets = list.map((x, i) => (i === 0 ? 0 : x.arr - start));
    if (!patterns.has(key)) {
      let shape = list.map((x) => stops.get(x.stopId).at);
      const sp = t.shape_id && shapes.get(t.shape_id);
      if (sp?.length) {
        const pts = sp.sort((a, b) => a.seq - b.seq).map((p) => p.at);
        const near = (at, from) => { let b = from, bd = Infinity; for (let i = from; i < pts.length; i++) { const dd = distance(at, pts[i]); if (dd < bd) { bd = dd; b = i; } } return b; };
        const i0 = near(shape[0], 0), i1 = near(shape[shape.length - 1], i0);
        if (i1 > i0) shape = pts.slice(i0, i1 + 1);
      }
      patterns.set(key, { id: `g${patterns.size + 1}`, routeId: t.route_id, headsign: t.trip_headsign || stops.get(list[list.length - 1].stopId).name, stops: list.map((x) => x.stopId), offsets, shape, trips: { weekday: [], saturday: [], sunday: [] } });
    }
    const p = patterns.get(key);
    const same = offsets.every((o, i) => o === p.offsets[i]);
    const starts = freq.has(tripId)
      ? freq.get(tripId).flatMap(({ a, b, every }) => { const out = []; for (let x = a; x < b; x += every) out.push(x); return out; })
      : [start];
    for (const dt of t.days) for (const s of starts) p.trips[dt].push(same ? s : { start: s, offsets });
  }
  for (const p of patterns.values()) for (const dt of Object.keys(p.trips)) p.trips[dt].sort((a, b) => (a.start ?? a) - (b.start ?? b));

  const usedStops = new Set([...patterns.values()].flatMap((p) => p.stops));
  const usedRoutes = [...new Set([...patterns.values()].map((p) => p.routeId))];
  const agencies = await all(f('agency.txt'));
  return {
    source: {
      kind: 'gtfs',
      name: agencies.map((a) => a.agency_name).filter(Boolean).join(', ') || basename(dir),
      note: `Planlanan sefer saatleri (GTFS, ${repDate.weekday.toLocaleDateString('tr-TR')} haftası). Canlı araç konumu yok; resmî tatillerde tarife farklı olabilir.`,
      importedAt: Date.now(),
    },
    stops: [...stops.values()].filter((s) => usedStops.has(s.id)),
    routes: usedRoutes.map((id, i) => {
      const r = routes.get(id) || {};
      return { id, short: r.route_short_name || r.route_long_name || id, name: r.route_long_name || r.route_short_name || id, mode: modeOf(r.route_type), ink: INKS[i % INKS.length], agency: agencies.find((a) => a.agency_id === r.agency_id)?.agency_name || agencies[0]?.agency_name || '' };
    }),
    patterns: [...patterns.values()],
  };
}

async function main() {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith('--'));
  const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
  if (!dir || !opt.center) {
    console.log('Kullanım: node scripts/import-gtfs.js <gtfs-klasörü> --center=enlem,boylam [--radius=6000] [--out=data/transit.json] [--date=YYYY-MM-DD]');
    process.exit(1);
  }
  const center = opt.center.split(',').map(Number);
  const out = opt.out || 'data/transit.json';
  const res = await convertGtfs(dir, { center, radius: Number(opt.radius || 6000), date: opt.date ? new Date(opt.date) : new Date() });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(res));
  const trips = res.patterns.reduce((a, p) => a + p.trips.weekday.length, 0);
  console.log(`${res.stops.length} durak, ${res.routes.length} hat, ${res.patterns.length} güzergâh, hafta içi ${trips} sefer -> ${out}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e.message); process.exit(1); });
