/*
 * Coğrafi yardımcılar: sunucu, tarayıcı ve testler aynı hesapları kullanır.
 * Koordinatlar her zaman WGS84 [enlem, boylam] çiftidir; harita çizimi Web Mercator metresiyle yapılır,
 * böylece gerçek harita karoları (OpenStreetMap uyumlu XYZ) açıldığında konumlar birebir örtüşür.
 */
export const R_EARTH = 6378137;
const D2R = Math.PI / 180;

/** [enlem, boylam] -> Web Mercator metre {x, y} (y kuzeye doğru artar). */
export function project([lat, lng]) {
  const la = Math.max(-85.05112878, Math.min(85.05112878, lat));
  return { x: R_EARTH * lng * D2R, y: R_EARTH * Math.log(Math.tan(Math.PI / 4 + (la * D2R) / 2)) };
}

/** Web Mercator metre -> [enlem, boylam] */
export function unproject({ x, y }) {
  return [(2 * Math.atan(Math.exp(y / R_EARTH)) - Math.PI / 2) / D2R, x / R_EARTH / D2R];
}

/** İki nokta arası büyük daire uzaklığı (metre). */
export function distance(a, b) {
  const dLat = (b[0] - a[0]) * D2R, dLng = (b[1] - a[1]) * D2R;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * D2R) * Math.cos(b[0] * D2R) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/*
 * Yürüme tahmini. Sokak ağı (OSM yaya yolları) olmadığı için kuş uçuşu uzaklığı 1,3 ile çarpıp
 * dakikada 75 metre (4,5 km/sa) hızla hesaplar. Arayüz bunu her zaman "tahmini" diye gösterir.
 */
export const WALK_DETOUR = 1.3;
export const WALK_M_PER_MIN = 75;
export const walkMeters = (a, b) => distance(a, b) * WALK_DETOUR;
export const walkMinutes = (a, b) => Math.max(1, Math.round(walkMeters(a, b) / WALK_M_PER_MIN));

/** Yerel metre ızgarasından (doğu, kuzey) koordinata: örnek veriyi okunur biçimde yazmak için. */
export function fromLocal(origin, east, north) {
  const lat = origin[0] + north / 111320;
  const lng = origin[1] + east / (111320 * Math.cos(origin[0] * D2R));
  return [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6];
}

export function bounds(points) {
  let s = Infinity, w = Infinity, n = -Infinity, e = -Infinity;
  for (const [la, lo] of points) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
  return { s, w, n, e };
}

export const isLatLng = (p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && Number.isFinite(v))
  && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
