import { distance, walkMinutes, walkMeters } from './geo.js';

/*
 * Toplu taşıma: tarife modeli ve rota motoru.
 *
 * Veri modeli GTFS'e (Google'ın açık toplu taşıma biçimi) yakın tutuldu; böylece bir belediyenin GTFS
 * paketi scripts/import-gtfs.js ile aynı yapıya dönüştürülebilir:
 *
 *   stops:    [{ id, name, at: [enlem, boylam], code? }]
 *   routes:   [{ id, short, name, mode: 'bus'|'ring'|'ferry'|'metro'|'tram'|'minibus', ink, agency }]
 *   patterns: [{ id, routeId, headsign, stops: [stopId], offsets: [dk], shape: [[enlem, boylam]],
 *                trips: { weekday: [başlangıç dk], saturday: [...], sunday: [...] } }]
 *
 * Bir "pattern", aynı durak dizisini izleyen seferlerin ortak güzergâhıdır (GTFS'te aynı stop_times
 * dizisine sahip trip'ler). Sefer başlangıçları gece yarısından itibaren dakika; 1440'ı geçebilir.
 * Bir sefer kendi durak sürelerini taşıyabilir: { start, offsets }.
 *
 * Rota motoru Connection Scan Algorithm (Dibbelt ve ark., 2013) kullanır: günün tüm "bağlantıları"
 * (bir aracın iki ardışık durak arasındaki hareketi) kalkış saatine göre sıralanır ve bir kez taranır.
 * Sınırlar: tatil günleri ayrı tarife olarak tanınmaz; yürüme süresi kuş uçuşu uzaklıktan tahmin edilir.
 */

export const DAY_TYPES = ['weekday', 'saturday', 'sunday'];
export const DAY_LABEL = { weekday: 'Hafta içi', saturday: 'Cumartesi', sunday: 'Pazar' };
export const MODE_LABEL = { bus: 'Otobüs', ring: 'Ring', ferry: 'Vapur', metro: 'Metro', tram: 'Tramvay', minibus: 'Minibüs', rail: 'Tren' };

const MAX_ACCESS_MIN = 15;   // başlangıçtan durağa ve duraktan varışa en fazla yürüme
const TRANSFER_RADIUS = 650; // aktarma için yürünebilecek duraklar arası kuş uçuşu uzaklık (m)
const CHANGE_MIN = 1;        // aynı durakta araç değiştirme payı
const HORIZON_MIN = 240;     // aramanın ileriye bakacağı süre

export function dayType(t) {
  const d = new Date(t).getDay();
  return d === 0 ? 'sunday' : d === 6 ? 'saturday' : 'weekday';
}
export function midnight(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
export const minuteOfDay = (t) => Math.floor((t - midnight(t)) / 60000);

const tripStart = (tr) => (typeof tr === 'number' ? tr : tr.start);
const tripOffsets = (tr, p) => (typeof tr === 'number' ? p.offsets : tr.offsets || p.offsets);

/**
 * Veri kümesinin dizinlenmiş hâli. Rota hesabında tekrar tekrar kullanılan yapılar bir kez kurulur.
 * Veri değişirse (yeni GTFS içe aktarımı) yeniden oluşturulmalıdır.
 */
export function indexTransit(ds) {
  const stopById = new Map(ds.stops.map((s) => [s.id, s]));
  const routeById = new Map(ds.routes.map((r) => [r.id, r]));
  const patternById = new Map(ds.patterns.map((p) => [p.id, p]));

  // Her durağın güzergâh çizgisindeki en yakın noktası: binilen ve inilen durak arasındaki yolu çizmek için.
  const shapeIdx = new Map();
  for (const p of ds.patterns) {
    // Yollara oturtulmuş şekilde durakların yeri içe aktarmada kaydedilir (aynı yoldan iki kez geçen hatlar için).
    if (p.stopIdx?.length === p.stops.length) { shapeIdx.set(p.id, p.stopIdx); continue; }
    const idx = [];
    let from = 0;
    for (const sid of p.stops) {
      const at = stopById.get(sid).at;
      let best = from, bd = Infinity;
      for (let i = from; i < p.shape.length; i++) {
        const d = distance(at, p.shape[i]);
        if (d < bd) { bd = d; best = i; }
      }
      idx.push(best);
      from = best;
    }
    shapeIdx.set(p.id, idx);
  }

  // Aktarma için yürünebilecek komşu duraklar.
  const transfers = new Map();
  for (const a of ds.stops) {
    const list = [];
    for (const b of ds.stops) {
      if (a === b) continue;
      if (distance(a.at, b.at) <= TRANSFER_RADIUS) list.push({ to: b.id, min: walkMinutes(a.at, b.at) + CHANGE_MIN });
    }
    transfers.set(a.id, list);
  }

  // Durağa uğrayan hatlar
  const routesAtStop = new Map();
  for (const p of ds.patterns) for (const sid of p.stops) {
    if (!routesAtStop.has(sid)) routesAtStop.set(sid, new Set());
    routesAtStop.get(sid).add(p.routeId);
  }

  const connCache = new Map();
  /** Bir gün türünün tüm bağlantıları, kalkışa göre sıralı. */
  function connections(dt) {
    if (connCache.has(dt)) return connCache.get(dt);
    const out = [];
    for (const p of ds.patterns) {
      (p.trips[dt] || []).forEach((tr, i) => {
        const s = tripStart(tr), off = tripOffsets(tr, p);
        const trip = `${p.id}#${dt}#${i}`;
        for (let k = 0; k < p.stops.length - 1; k++) {
          out.push({ dep: s + off[k], arr: s + off[k + 1], from: p.stops[k], to: p.stops[k + 1], fromIdx: k, toIdx: k + 1, trip, patternId: p.id });
        }
      });
    }
    out.sort((a, b) => a.dep - b.dep || a.arr - b.arr);
    connCache.set(dt, out);
    return out;
  }

  return { ds, stopById, routeById, patternById, shapeIdx, transfers, routesAtStop, connections };
}

const lowerBound = (arr, min) => {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m].dep < min) lo = m + 1; else hi = m; }
  return lo;
};

/** Noktaya yürüme mesafesindeki duraklar, yakından uzağa. */
export function nearbyStops(ix, at, { maxMin = MAX_ACCESS_MIN, limit = 50 } = {}) {
  const out = [];
  for (const s of ix.ds.stops) {
    const min = walkMinutes(at, s.at);
    if (min <= maxMin) out.push({ stop: s, min, meters: Math.round(walkMeters(at, s.at)) });
  }
  return out.sort((a, b) => a.meters - b.meters).slice(0, limit);
}

const MAX_RIDES = 4;      // en fazla 3 aktarma
const SLACK_MIN = 6;      // en erken varıştan en fazla bu kadar geç varan yolculuklar da değerlendirilir
const TRANSFER_PENALTY = 5; // her aktarma 5 dakikalık gecikme kadar sayılır
const WALK_WEIGHT = 0.6;    // 8 dakikayı aşan her yürüme dakikası 0,6 dakika gecikme kadar sayılır

/**
 * Aktarma sayısını da gözeten en erken varış araması (CSA'nın tur sayılı biçimi).
 * k. katmandaki etiket: en fazla k araçla o durağa en erken varış. Bağlantılar bir kez taranır;
 * bir sefere binen yolcu, binişe izin veren en küçük katmandan (k-1) gelir.
 * Sonuçta en erken varışa en fazla SLACK_MIN dakika uzak olan en az araçlı yolculuk seçilir.
 * t0: gün başından dakika. Dönüş: { arrive, legs } ya da null.
 */
function scan(ix, from, to, dt, t0) {
  const conns = ix.connections(dt);
  const K = MAX_RIDES;
  const A = Array.from({ length: K + 1 }, () => new Map());   // varış (çıkış için)
  const Rdy = Array.from({ length: K + 1 }, () => new Map()); // biniş için hazır olma (aktarma payı dahil)
  const how = Array.from({ length: K + 1 }, () => new Map());
  const tripK = new Map(); // sefer -> { k, enter }
  const get = (m, key) => (m.has(key) ? m.get(key) : Infinity);

  const egress = new Map();
  for (const n of nearbyStops(ix, to)) egress.set(n.stop.id, n.min);
  for (const n of nearbyStops(ix, from)) {
    const t = t0 + n.min;
    A[0].set(n.stop.id, t); Rdy[0].set(n.stop.id, t); how[0].set(n.stop.id, { type: 'origin', min: n.min });
  }
  if (!A[0].size || !egress.size) return null;

  const best = Array(K + 1).fill(Infinity), bestStop = Array(K + 1).fill(null);
  let bestAll = Infinity;
  const consider = (k, sid) => {
    if (!egress.has(sid)) return;
    const c = A[k].get(sid) + egress.get(sid);
    if (c < best[k]) { best[k] = c; bestStop[k] = sid; bestAll = Math.min(bestAll, c); }
  };
  // Hem k katmanını hem de üstündekileri günceller (k araçla varılan yere k+1 araçla da varılmış sayılır).
  const setAt = (k, sid, arr, rdy, h) => {
    for (let j = k; j <= K; j++) {
      if (arr >= get(A[j], sid)) break;
      A[j].set(sid, arr); Rdy[j].set(sid, rdy); how[j].set(sid, h);
      consider(j, sid);
    }
  };
  // Yürüyerek ulaşılan duraklardan bir yürüme aktarması daha (ör. durağın yanından geçip ileriki iskeleye yürümek).
  for (const [sid, t] of [...A[0]]) {
    for (const nb of ix.transfers.get(sid) || []) {
      const tt = t + nb.min - CHANGE_MIN;
      if (tt < get(A[0], nb.to)) { A[0].set(nb.to, tt); Rdy[0].set(nb.to, tt); how[0].set(nb.to, { type: 'walk', fromStop: sid, min: nb.min - CHANGE_MIN }); }
    }
  }
  // Başlangıçtan yürüyerek varılan duraklar tüm katmanlarda geçerlidir.
  for (const [sid, t] of A[0]) for (let j = 1; j <= K; j++) { A[j].set(sid, t); Rdy[j].set(sid, t); how[j].set(sid, how[0].get(sid)); }

  for (let i = lowerBound(conns, t0); i < conns.length; i++) {
    const c = conns[i];
    if (c.dep > t0 + HORIZON_MIN || c.dep >= bestAll + SLACK_MIN) break;
    let tk = tripK.get(c.trip);
    // Bu sefere daha az araçla binilebiliyor mu?
    for (let k = 1; k <= (tk ? tk.k - 1 : K); k++) {
      if (get(Rdy[k - 1], c.from) <= c.dep) { tk = { k, enter: c }; tripK.set(c.trip, tk); break; }
    }
    if (!tk) continue;
    const k = tk.k;
    if (c.arr < get(A[k], c.to)) {
      setAt(k, c.to, c.arr, c.arr + CHANGE_MIN, { type: 'ride', enter: tk.enter, exit: c });
      for (const nb of ix.transfers.get(c.to) || []) {
        const t = c.arr + nb.min;
        setAt(k, nb.to, t, t, { type: 'walk', fromStop: c.to, min: nb.min });
      }
    }
  }
  if (!Number.isFinite(bestAll)) return null;

  // Geriye doğru yolculuğu kur: her araç bir alt katmana iner.
  const rebuild = (k) => {
    const end = bestStop[k];
    const legs = [{ kind: 'walk', fromStop: end, toPoint: true, min: egress.get(end) }];
    let s = end, level = k, guard = 0;
    while (guard++ < 30) {
      const h = how[level].get(s);
      if (!h) return null;
      if (h.type === 'origin') { legs.unshift({ kind: 'walk', fromPoint: true, toStop: s, min: h.min }); return legs; }
      if (h.type === 'walk') { legs.unshift({ kind: 'walk', fromStop: h.fromStop, toStop: s, min: h.min, transfer: true }); s = h.fromStop; continue; }
      legs.unshift({ kind: 'ride', enter: h.enter, exit: h.exit });
      s = h.enter.from;
      level -= 1;
      if (level < 0) return null;
    }
    return null;
  };
  // Aday yolculuklar arasında seçim: varış, aktarma ve yürüme birlikte tartılır.
  // Aynı saatte varan iki yolculuktan aktarmasız olan seçilir; ama 20 dakika yürütmek yerine
  // kısa bir ring aktarması daha iyidir.
  let pick = null;
  for (let k = 1; k <= K; k++) {
    if (!(best[k] <= bestAll + SLACK_MIN)) continue;
    const legs = rebuild(k);
    if (!legs) continue;
    const rides = legs.filter((l) => l.kind === 'ride').length;
    const walk = legs.reduce((a, l) => a + (l.kind === 'walk' ? l.min : 0), 0);
    const score = best[k] + TRANSFER_PENALTY * (rides - 1) + WALK_WEIGHT * Math.max(0, walk - 8);
    if (!pick || score < pick.score) pick = { score, arrive: best[k], legs };
  }
  return pick && { arrive: pick.arrive, legs: pick.legs };
}

/**
 * Başlangıçtan varışa en fazla `max` yolculuk seçeneği.
 *  from, to: { at: [enlem, boylam], name }
 *  at: zaman damgası (ms)
 */
export function plan(ix, { from, to, at, max = 3 }) {
  const dt = dayType(at);
  const base = midnight(at);
  const t0 = minuteOfDay(at);
  const directMin = walkMinutes(from.at, to.at);
  const options = [];
  const seen = new Set();
  let start = t0;
  for (let k = 0; k < max + 3 && options.length < max; k++) {
    const r = scan(ix, from.at, to.at, dt, start);
    if (!r) break;
    const rides = r.legs.filter((l) => l.kind === 'ride');
    if (!rides.length) break;
    const sig = rides.map((l) => l.enter.trip).join('>');
    let firstWalk = 0;
    for (const l of r.legs) { if (l.kind !== 'walk') break; firstWalk += l.min; }
    const leaveAt = rides[0].enter.dep - firstWalk;
    // Yürümek aynı sürede ya da daha hızlı götürüyorsa bu seçenek gösterilmez.
    if (!seen.has(sig) && r.arrive - leaveAt < directMin) {
      seen.add(sig);
      options.push(buildJourney(ix, r, { from, to, base, leaveAt }));
    }
    // Bir sonraki seçenek: ilk araca bir sonraki seferden binmek.
    start = rides[0].enter.dep - firstWalk + 1;
  }
  // Başka bir seçenek hem daha geç çıkıp hem daha erken (ya da aynı anda) varıyorsa bu seçenek gereksizdir.
  const kept = options.filter((o) => !options.some((x) => x !== o && x.departAt >= o.departAt && x.arriveAt <= o.arriveAt && (x.departAt > o.departAt || x.arriveAt < o.arriveAt)));
  kept.sort((a, b) => a.arriveAt - b.arriveAt || a.departAt - b.departAt);
  return {
    dayType: dt,
    options: kept,
    walk: { minutes: directMin, meters: Math.round(walkMeters(from.at, to.at)) },
  };
}

function buildJourney(ix, r, { from, to, base, leaveAt }) {
  // Art arda gelen yürüyüşler tek bacakta birleşir (başlangıçtan durağa, oradan başka bir durağa).
  const merged = [];
  for (const l of r.legs) {
    const prev = merged[merged.length - 1];
    if (l.kind === 'walk' && prev?.kind === 'walk') {
      merged[merged.length - 1] = { kind: 'walk', fromPoint: prev.fromPoint, fromStop: prev.fromStop, toPoint: l.toPoint, toStop: l.toStop, min: prev.min + l.min, transfer: prev.transfer && l.transfer };
    } else merged.push(l);
  }
  r = { ...r, legs: merged };
  const ms = (m) => base + m * 60000;
  const stopRef = (id) => { const s = ix.stopById.get(id); return { id: s.id, name: s.name, at: s.at }; };
  const legs = r.legs.map((l) => {
    if (l.kind === 'walk') {
      const a = l.fromPoint ? { name: from.name, at: from.at } : stopRef(l.fromStop);
      const b = l.toPoint ? { name: to.name, at: to.at } : stopRef(l.toStop);
      return { kind: 'walk', from: a, to: b, minutes: l.min, meters: Math.round(walkMeters(a.at, b.at)), transfer: !!l.transfer, path: [a.at, b.at] };
    }
    const p = ix.patternById.get(l.enter.patternId);
    const route = ix.routeById.get(p.routeId);
    const si = ix.shapeIdx.get(p.id);
    const i0 = l.enter.fromIdx, i1 = l.exit.toIdx;
    return {
      kind: 'ride', routeId: route.id, short: route.short, mode: route.mode, ink: route.ink, headsign: p.headsign, patternId: p.id,
      from: stopRef(l.enter.from), to: stopRef(l.exit.to), startAt: ms(l.enter.dep), endAt: ms(l.exit.arr),
      minutes: l.exit.arr - l.enter.dep, stops: i1 - i0, via: p.stops.slice(i0 + 1, i1).map((id) => ix.stopById.get(id).name),
      path: p.shape.slice(si[i0], si[i1] + 1),
    };
  });
  // Yürüme bacaklarının saatleri: araç saatlerine göre geriye/ileriye.
  let clock = leaveAt;
  for (const l of legs) {
    if (l.kind === 'ride') { clock = (l.endAt - base) / 60000; continue; }
    l.startAt = ms(clock); l.endAt = ms(clock + l.minutes); clock += l.minutes;
  }
  // İlk yürüyüşün başlangıcı, ilk araca yetişecek şekilde.
  if (legs[0].kind === 'walk' && legs[1]) { legs[0].endAt = legs[1].startAt; legs[0].startAt = legs[1].startAt - legs[0].minutes * 60000; }
  const departAt = legs[0].startAt;
  const arriveAt = legs[legs.length - 1].endAt;
  const rides = legs.filter((l) => l.kind === 'ride');
  return {
    departAt, arriveAt, minutes: Math.round((arriveAt - departAt) / 60000),
    transfers: Math.max(0, rides.length - 1),
    walkMinutes: legs.filter((l) => l.kind === 'walk').reduce((a, l) => a + l.minutes, 0),
    legs,
  };
}

/** Duraktan kalkacak seferler (örnek ya da içe aktarılmış tarifeye göre). */
export function departures(ix, stopId, at, { limit = 3, horizon = 120 } = {}) {
  const dt = dayType(at), base = midnight(at), now = minuteOfDay(at);
  const byPattern = [];
  for (const p of ix.ds.patterns) {
    const k = p.stops.indexOf(stopId);
    if (k < 0 || k === p.stops.length - 1) continue;
    const times = [];
    for (const tr of p.trips[dt] || []) {
      const t = tripStart(tr) + tripOffsets(tr, p)[k];
      if (t >= now && t <= now + horizon) times.push(t);
    }
    times.sort((a, b) => a - b);
    const route = ix.routeById.get(p.routeId);
    byPattern.push({
      routeId: route.id, short: route.short, mode: route.mode, ink: route.ink, headsign: p.headsign, patternId: p.id,
      next: times.slice(0, limit).map((t) => ({ at: base + t * 60000, inMin: t - now })),
    });
  }
  return byPattern.sort((a, b) => (a.next[0]?.inMin ?? 1e9) - (b.next[0]?.inMin ?? 1e9));
}

/** Hattın gün içindeki seyri: ilk ve son sefer, zaman dilimlerine göre sefer aralığı. */
export function routeSummary(ix, routeId, dt) {
  const pats = ix.ds.patterns.filter((p) => p.routeId === routeId);
  const bands = [['Sabah', 420, 600], ['Öğle', 660, 900], ['Akşam', 960, 1140], ['Gece', 1260, 1500]];
  return pats.map((p) => {
    const starts = (p.trips[dt] || []).map(tripStart).sort((a, b) => a - b);
    const every = bands.map(([label, a, b]) => {
      const inBand = starts.filter((s) => s >= a && s < b);
      if (inBand.length < 2) return { label, every: null };
      const gaps = inBand.slice(1).map((s, i) => s - inBand[i]).sort((x, y) => x - y);
      return { label, every: gaps[Math.floor(gaps.length / 2)] };
    });
    return {
      patternId: p.id, headsign: p.headsign, first: starts[0] ?? null, last: starts[starts.length - 1] ?? null, trips: starts.length,
      every, minutes: p.offsets[p.offsets.length - 1], stops: p.stops.map((id) => ix.stopById.get(id).name),
    };
  });
}

/** Sefer aralığı bantlarından başlangıç dakikaları (GTFS frequencies.txt ile aynı fikir). */
export function expandBands(bands) {
  const out = [];
  for (const [from, to, every] of bands) {
    const a = toMin(from), b = toMin(to);
    for (let t = a; t <= b; t += every) out.push(t);
  }
  return [...new Set(out)].sort((x, y) => x - y);
}
export function toMin(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; }
export const fmtMin = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Veri kümesinde sefer saati var mı? (OpenStreetMap'ten gelen hatlarda yoktur.) */
export const hasTimes = (ds) => ds.patterns.some((p) => DAY_TYPES.some((d) => (p.trips[d] || []).length));

/**
 * Sefer saatleri yokken: başlangıca ve varışa yürüme mesafesinde durağı olan hatları bulur.
 * Aktarmasız seçenekler, tahmini süreyle (yürüme + durak arası uzaklıktan araç süresi). Saat vermez.
 */
export function planByLines(ix, { from, to, max = 3, slack = 1 }) {
  const directMin = walkMinutes(from.at, to.at);
  const near = (at) => new Map(nearbyStops(ix, at).map((n) => [n.stop.id, n.min]));
  const A = near(from.at), B = near(to.at);
  const best = new Map();
  for (const p of ix.ds.patterns) {
    for (let i = 0; i < p.stops.length - 1; i++) {
      if (!A.has(p.stops[i])) continue;
      for (let j = i + 1; j < p.stops.length; j++) {
        if (!B.has(p.stops[j])) continue;
        const ride = Math.max(1, p.offsets[j] - p.offsets[i]);
        const total = A.get(p.stops[i]) + ride + B.get(p.stops[j]);
        const cur = best.get(p.routeId);
        if (!cur || total < cur.total) best.set(p.routeId, { p, i, j, ride, total });
      }
    }
  }
  const stopRef = (id) => { const s = ix.stopById.get(id); return { id: s.id, name: s.name, at: s.at }; };
  // slack > 1: yürümekten biraz yavaş görünen seçenekler de döner; istemci yürüme sürelerini yaya yolundan
  // hesaplayınca (kuş uçuşu tahmin gerçek yürümeyi çoğu zaman kısa gösterir) son elemeyi kendisi yapar.
  const options = [...best.values()].filter((o) => o.total < directMin * slack).sort((a, b) => a.total - b.total).slice(0, max).map(({ p, i, j, ride }) => {
    const route = ix.routeById.get(p.routeId);
    const si = ix.shapeIdx.get(p.id);
    const s0 = stopRef(p.stops[i]), s1 = stopRef(p.stops[j]);
    // Başlangıç ya da varış durağın kendisiyse (30 m'den yakın) o yürüme adımı yazılmaz.
    const m0 = Math.round(walkMeters(from.at, s0.at)), m1 = Math.round(walkMeters(s1.at, to.at));
    const w0 = m0 < 30 ? 0 : A.get(p.stops[i]), w1 = m1 < 30 ? 0 : B.get(p.stops[j]);
    return {
      estimated: true, minutes: w0 + ride + w1, transfers: 0, walkMinutes: w0 + w1,
      legs: [
        w0 ? { kind: 'walk', from: { name: from.name, at: from.at }, to: s0, minutes: w0, meters: m0, path: [from.at, s0.at] } : null,
        { kind: 'ride', routeId: route.id, short: route.short, mode: route.mode, ink: route.ink, headsign: p.headsign, patternId: p.id, from: s0, to: s1,
          minutes: ride, stops: j - i, via: p.stops.slice(i + 1, j).map((id) => ix.stopById.get(id).name), path: p.shape.slice(si[i], si[j] + 1) },
        w1 ? { kind: 'walk', from: s1, to: { name: to.name, at: to.at }, minutes: w1, meters: m1, path: [s1.at, to.at] } : null,
      ].filter(Boolean),
    };
  });
  return { options, walk: { minutes: directMin, meters: Math.round(walkMeters(from.at, to.at)) } };
}
