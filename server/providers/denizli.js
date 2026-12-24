/*
 * Denizli Büyükşehir Belediyesi ulaşım servisi (ulasim.denizli.bel.tr) bağlantısı.
 *
 * Belediyenin erişim politikasına göre (https://ulasim.denizli.bel.tr/ai/access.md; 16 Ekim 2026'da 404, sitenin
 * robots.txt uyarısı izinsiz erişimi ve kazımayı yasaklıyor) uygulamalar bu servisi
 * belediyenin verdiği bir API anahtarıyla (x-api-key) kullanır. Anahtar yoksa bu bağlantı hiç çalışmaz;
 * Civar o zaman OpenStreetMap'ten gelen saatsiz hat bilgisiyle devam eder.
 *
 * Politikadaki kurallar burada uygulanır:
 *  - Toplu indirme, durak numarası tarama, veriyi yeniden dağıtma yok: yalnızca öğrencinin o an sorduğu
 *    rota ve baktığı durak sorgulanır.
 *  - Hız sınırları: 10 dakikada genel 120, pahalı uç noktalar (/api/plan) 60 istek. Burada biraz altında
 *    kalınır; 429 gelirse Retry-After süresince istek gönderilmez.
 *  - Önbellek: rota 60 sn, canlı kalkışlar 15 sn (politika: bir durağı en sık 10 sn'de bir sorgula).
 *  - Atıf: her sonuçta "Kaynak: ulasim.denizli.bel.tr".
 *
 * Yanıt biçimleri belediyenin OpenAPI belgesinden (https://ulasim.denizli.bel.tr/ai/openapi.json).
 */
const BASE = 'https://ulasim.denizli.bel.tr';
const WINDOW = 10 * 60000;
const ATTRIBUTION = 'Kaynak: ulasim.denizli.bel.tr (Denizli Büyükşehir Belediyesi).';

export class ProviderError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** Google kodlu çizgi (polyline) çözücü. Belediye servisi 7 basamak hassasiyet kullanır. */
export function decodePolyline(str, precision = 7) {
  const f = 10 ** precision;
  const out = [];
  let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (k === 0) lat += d; else lng += d;
    }
    out.push([lat / f, lng / f]);
  }
  return out;
}

export function createDenizliProvider({ key, fetch: fetchImpl = globalThis.fetch, now = () => Date.now(), userAgent = 'Avlu/1.0 (kampus uygulamasi)' }) {
  if (!key) throw new Error('Denizli ulaşım servisi için API anahtarı gerekli.');
  const cache = new Map();
  const calls = { general: [], plan: [] };
  let blockedUntil = 0;

  async function get(path, params, { ttl, bucket }) {
    const qs = new URLSearchParams(params).toString();
    const ck = `${path}?${qs}`;
    const hit = cache.get(ck);
    if (hit && hit.until > now()) return hit.value;
    const t = now();
    if (t < blockedUntil) throw new ProviderError(503, 'Belediyenin ulaşım servisi kısa süreliğine istek kabul etmiyor. Biraz sonra tekrar dene.');
    const list = calls[bucket] = calls[bucket].filter((x) => x > t - WINDOW);
    if (list.length >= (bucket === 'plan' ? 50 : 100)) throw new ProviderError(429, 'Belediyenin ulaşım servisine kısa sürede çok istek gitti. Birkaç dakika sonra tekrar dene.');
    list.push(t);
    let res;
    try {
      res = await fetchImpl(`${BASE}${path}?${qs}`, { headers: { 'x-api-key': key, 'user-agent': userAgent, accept: 'application/json' } });
    } catch {
      throw new ProviderError(503, 'Belediyenin ulaşım servisine ulaşılamadı.');
    }
    if (res.status === 429) {
      blockedUntil = t + (Number(res.headers?.get?.('retry-after')) || 60) * 1000;
      throw new ProviderError(503, 'Belediyenin ulaşım servisi kısa süreliğine istek kabul etmiyor. Biraz sonra tekrar dene.');
    }
    const body = await res.json().catch(() => null);
    if (res.status === 400) throw new ProviderError(400, 'Bu rota belediyenin servisine uygun değil (konum Denizli dışında olabilir).');
    if (res.status === 404) throw new ProviderError(404, 'Belediyenin kayıtlarında böyle bir durak ya da hat yok.');
    if (res.status === 401 || res.status === 403) throw new ProviderError(503, 'Belediyenin ulaşım servisi anahtarı kabul etmedi. Yöneticiye haber ver.');
    if (!res.ok || !body?.isSuccess) throw new ProviderError(503, 'Belediyenin ulaşım servisi şu an yanıt vermiyor.');
    cache.set(ck, { value: body.value, until: now() + ttl });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return body.value;
  }

  const inBounds = ([la, lo]) => la >= 36 && la <= 39 && lo >= 27.5 && lo <= 30.5;
  const ms = (iso) => Date.parse(iso);
  const stop = (s) => ({ id: s.stopId || null, name: s.name, at: [s.lat, s.lon] });

  function mapLeg(l) {
    const path = l.polyline ? decodePolyline(l.polyline) : [[l.from.lat, l.from.lon], [l.to.lat, l.to.lon]];
    const base = { from: stop(l.from), to: stop(l.to), startAt: ms(l.startTime), endAt: ms(l.endTime), minutes: Math.max(1, Math.round(l.duration / 60)), path };
    if (l.mode === 'WALK') return { kind: 'walk', ...base, meters: Math.round(l.distance || 0) };
    const via = (l.intermediateStops || []).map((s) => s.name);
    return {
      kind: 'ride', ...base, routeId: l.routeShortName || '?', short: l.routeShortName || 'Otobüs', mode: 'bus', ink: 'blue',
      color: /^[0-9a-f]{6}$/i.test(l.routeColor || '') ? l.routeColor : null, headsign: l.headsign || l.to.name, stops: via.length + 1, via,
    };
  }
  function mapItinerary(it) {
    const legs = it.legs.map(mapLeg);
    return {
      departAt: ms(it.startTime), arriveAt: ms(it.endTime), minutes: Math.round(it.duration / 60), transfers: it.transfers,
      walkMinutes: legs.filter((l) => l.kind === 'walk').reduce((a, l) => a + l.minutes, 0), legs, live: false,
    };
  }

  return {
    id: 'denizli',
    attribution: ATTRIBUTION,
    /** Öğrencinin sorduğu rota: en fazla 3 seçenek ve yalnızca yürüyerek seçeneği. */
    async plan({ from, to, at }) {
      if (!inBounds(from.at) || !inBounds(to.at)) throw new ProviderError(400, 'Belediyenin rota servisi yalnızca Denizli çevresini kapsıyor.');
      const minute = Math.floor(at / 60000) * 60000;
      const v = await get('/api/plan', { fromPlace: from.at.join(','), toPlace: to.at.join(','), time: new Date(minute).toISOString() }, { ttl: 60000, bucket: 'plan' });
      const direct = v.direct?.[0];
      return {
        options: (v.itineraries || []).slice(0, 3).map(mapItinerary),
        walk: direct ? { minutes: Math.round(direct.duration / 60), meters: Math.round(direct.legs.reduce((a, l) => a + (l.distance || 0), 0)) } : null,
      };
    },
    /** Duraktan yaklaşan otobüsler (canlı). stopNo: belediyenin durak numarası (OSM'deki ref etiketi). */
    async live(stopNo) {
      if (!/^\d{1,6}$/.test(String(stopNo))) return null;
      const v = await get('/api/bus-data', { waitingStation: String(stopNo) }, { ttl: 15000, bucket: 'general' });
      const groups = new Map();
      for (const b of v.busList || []) {
        const min = Number(b.sure);
        if (!Number.isFinite(min)) continue;
        const k = b.hatno || '?';
        if (!groups.has(k)) groups.set(k, { routeId: k, short: k, mode: 'bus', ink: 'blue', headsign: b.hatadi || '', live: true, next: [] });
        groups.get(k).next.push({ at: now() + min * 60000, inMin: Math.max(0, Math.round(min)), stopsAway: Number(b.kalanduraksayisi) || null });
      }
      for (const g of groups.values()) g.next.sort((a, b) => a.inMin - b.inMin).splice(3);
      return [...groups.values()].sort((a, b) => a.next[0].inMin - b.next[0].inMin);
    },
  };
}
