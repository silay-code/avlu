import { h, svg } from '../lib/dom.js';

/*
 * Harita ve liste simgeleri: 24×24 çizgi simgeler, rengi currentColor'dan alır.
 * Tek harfli damgaların yerine geçer; mekân türü harfi bilmeden de ilk bakışta anlaşılsın diye.
 * Hepsi bu projeye özel çizildi; yalnızca sabit (geliştiricinin yazdığı) işaretlerdir.
 */
const P = {
  cutlery: '<path d="M7 3v5a2 2 0 0 0 2 2 2 2 0 0 0 2-2V3M9 10v11M17 21V3c-2.2 1-3.5 3.8-3.5 7.5V13H17"/>',
  burger: '<path d="M5 10.5a7 5 0 0 1 14 0ZM4 14h16M5 17h14v.5a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 17.5Z"/>',
  bread: '<path d="M6 19v-6c-1.2 0-2-.8-2-2 0-2.5 3.5-5 8-5s8 2.5 8 5c0 1.2-.8 2-2 2v6Z"/><path d="M10 13l1.2-2.2M13.5 13l1.2-2.2"/>',
  cloche: '<path d="M3 18h18M5 18a7 7 0 0 1 14 0M12 11V8.5M10.5 8.5h3"/>',
  cup: '<path d="M5 9h11v4.5A5.5 5.5 0 0 1 10.5 19 5.5 5.5 0 0 1 5 13.5ZM16 10.5h1.2a2.3 2.3 0 0 1 0 4.6H16M8.5 3.5c-.8 1 .8 2 0 3M12.5 3.5c-.8 1 .8 2 0 3"/>',
  tea: '<path d="M8 4h8l-1.4 6.5 1.4 7.5H8l1.4-7.5ZM6 21h12M9.6 10.5h4.8"/>',
  book: '<path d="M12 6.5C10.5 5 8 4.5 4 4.5v14c4 0 6.5.5 8 2 1.5-1.5 4-2 8-2v-14c-4 0-6.5.5-8 2ZM12 6.5v14"/>',
  cart: '<path d="M3 4h2.2l2.3 10.5h10.2L20 7.5H6"/><circle cx="9" cy="19" r="1.6"/><circle cx="16.5" cy="19" r="1.6"/>',
  cross: '<path d="M9.5 3.5h5v6h6v5h-6v6h-5v-6h-6v-5h6Z" fill="currentColor" stroke="none"/>',
  pencil: '<path d="M4 20l1.2-4.6L15.5 5.1a2 2 0 0 1 2.8 0l.6.6a2 2 0 0 1 0 2.8L8.6 18.8ZM13.8 6.8l3.4 3.4"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v5M18 9.5v5"/>',
  washer: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="13" r="4.2"/><path d="M8 6.5h3"/>',
  box: '<path d="M4 7.8 12 4l8 3.8v8.4L12 20l-8-3.8ZM4 7.8l8 3.8 8-3.8M12 11.6V20"/>',
  wrench: '<path d="M14.5 3.6a4.5 4.5 0 0 0-4.2 6L3.8 16.1a2 2 0 0 0 2.8 2.8l6.5-6.5a4.5 4.5 0 0 0 6-4.2l-2.9 2.9-2.8-.8-.8-2.8Z"/>',
  office: '<path d="M5 21V5.5L12 3l7 2.5V21M3 21h18M9 8.5h2M13 8.5h2M9 12.5h2M13 12.5h2M10.5 21v-4h3v4"/>',
  dumbbell: '<path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/>',
  dot: '<circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none"/>',
  star: '<path d="m12 3.2 2.7 5.5 6 .8-4.4 4.2 1.1 6L12 16.9l-5.4 2.8 1.1-6-4.4-4.2 6-.8Z" fill="currentColor" stroke="none"/>',
  marker: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/>',
  card: '<rect x="2.5" y="5.5" width="19" height="13" rx="2"/><path d="M2.5 10h19M6.5 14.5h4"/>',
  cap: '<path d="M2.5 9 12 4.5 21.5 9 12 13.5ZM6.5 11v4.6c3 2.5 8 2.5 11 0V11M21.5 9v5"/>',
  flask: '<path d="M9 3h6M10 3v6.2L5 18a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-8.8V3M7.4 15h9.2"/>',
  note: '<path d="M9 18V5.5l10-2V16"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  bed: '<path d="M3 5v15M3 15h18v5M21 15v-2.5A2.5 2.5 0 0 0 18.5 10H11v5"/><circle cx="7" cy="11.5" r="2"/>',
  dome: '<path d="M3 21h18M6 21v-5.5a6 6 0 0 1 12 0V21M12 9.5V6.5M12 6.5a1.5 1.5 0 0 1 0-3M20 21V9"/>',
  gate: '<path d="M3 21V8.5M21 21V8.5M3 11h18M3 15.5h18M7.5 11v4.5M12 11v4.5M16.5 11v4.5M2 8.5h3M19 8.5h3"/>',
  shield: '<path d="M12 3 5 5.8v5.4c0 4.3 2.9 8 7 9.8 4.1-1.8 7-5.5 7-9.8V5.8Z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  building: '<rect x="6" y="3.5" width="12" height="17.5" rx="1"/><path d="M9.5 7.5h5M9.5 11h5M9.5 14.5h5M3 21h18"/>',
};

/** Mekân türü → simge (shared/civar.js KINDS). */
export const PLACE_ICON = {
  lokanta: 'cutlery', fastfood: 'burger', firin: 'bread', yemekhane: 'cloche', kafe: 'cup', cay: 'tea',
  kutuphane: 'book', market: 'cart', eczane: 'cross', kirtasiye: 'pencil', atm: 'cash', camasir: 'washer',
  kargo: 'box', tamir: 'wrench', saglik: 'cross', idari: 'office', spor: 'dumbbell', diger: 'dot',
};
/** Kampüs bina türü → simge (shared/kampus.js). */
export const BUILDING_ICON = {
  fakulte: 'cap', arastirma: 'flask', idari: 'office', yemek: 'cutlery', saglik: 'cross', spor: 'dumbbell',
  kultur: 'note', konaklama: 'bed', ibadet: 'dome', teknik: 'wrench', diger: 'building',
};

const cache = new Map();
/** Simge öğesi (her çağrıda yeni kopya). Bilinmeyen ad için nokta. */
export function icon(name) {
  const key = P[name] ? name : 'dot';
  let el = cache.get(key);
  if (!el) {
    el = svg(`<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${P[key]}</svg>`);
    cache.set(key, el);
  }
  return el.cloneNode(true);
}
/** Kampüs noktası türü → simge (shared/kampus.js POINT_TYPES). */
export const POINT_ICON = { kapi: 'gate', guvenlik: 'shield', acil: 'cross', kafe: 'cup' };
export const pointIcon = (type) => icon(POINT_ICON[type] || 'dot');
export const placeIcon = (kind) => icon(PLACE_ICON[kind] || 'dot');
export const buildingIcon = (kind) => icon(BUILDING_ICON[kind] || 'building');

/*
 * Haritadaki mekân işaretinin parçaları (Google Haritalar düzeni):
 *  - pin-stamp: küçük renkli yuvarlak, içinde türün simgesi
 *  - pin-drop: seçilince çıkan kırmızı damla iğne; ucu tam yerin üstündedir
 *  - pin-label: yanında türün renginde yazılan yer adı (sığmazsa riso-map gizler)
 */
const DROP = '<svg class="drop-svg" viewBox="0 0 30 42" aria-hidden="true" focusable="false"><path d="M15 40.5S2 25.4 2 14.6a13 13 0 0 1 26 0C28 25.4 15 40.5 15 40.5Z"/></svg>';
export function pinParts(ico, label) {
  const drop = svg(`<span class="pin-drop" aria-hidden="true">${DROP}</span>`);
  drop.append(ico.cloneNode(true));
  return [h('span.pin-stamp', { 'aria-hidden': 'true' }, ico), drop, h('span.pin-label', { 'aria-hidden': 'true' }, label)];
}
