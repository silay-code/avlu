/*
 * Önizlemenin gerçek kampüsü. Veri derleme sırasında gömülür (scripts/preview-civar.js); burada yalnızca
 * sunucunun açılışta yaptığı hazırlık tekrarlanır.
 */

/** Gömülü CBS kopyasından, sunucudaki sağlayıcıyla aynı biçimde okunan durağan sağlayıcı. */
export function staticCbs(c) {
  if (!c) return null;
  const d = c.data;
  const stopLines = new Map();
  for (const l of d.lines) for (const x of l.dirs) for (const sid of x.stops) {
    if (!stopLines.has(sid)) stopLines.set(sid, new Map());
    const m = stopLines.get(sid);
    if (!m.has(l.no)) m.set(l.no, new Set());
    m.get(l.no).add(x.dir);
  }
  const data = {
    ...d, stopLines,
    stopById: new Map(d.stops.map((s) => [s.id, s])),
    lineByNo: new Map(d.lines.map((l) => [l.no, l])),
    topupById: new Map(d.topups.map((k) => [k.id, k])),
  };
  return { id: c.id, attribution: c.attribution, nearMeters: c.nearMeters, get: async () => ({ data, stale: false }) };
}

/** Örnek kampüsün mekânlarını ve katkılarını çıkarır, gerçek mekânları koyar (server/index.js ile aynı kural). */
export function useRealPlaces(data, places) {
  for (const k of ['places', 'placeSuggestions', 'placeTips', 'placePrices', 'placeFixes']) data[k] = (data[k] || []).filter((x) => !x.sample);
  data.places.push(...places);
  return data;
}

/** createService'in beklediği civar nesnesi; gerçek kampüs yoksa undefined (örnek kampüs). */
export function realCivar(real) {
  if (!real) return undefined;
  return { config: real.config, campus: real.campus, yerleskeler: real.yerleskeler, transit: real.transit, drawing: null, provider: null, cbs: staticCbs(real.cbs), placesFile: null };
}
