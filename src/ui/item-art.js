import { svg } from '../lib/dom.js';

/*
 * Takas ilanları için basit, riso baskı hissinde nesne çizimleri.
 * Gerçek kullanımda ilan sahibi fotoğraf yükler; fotoğraf yoksa bu çizimler yer tutucu olarak kalır.
 */
const ICONS = {
  book: '<path d="M22 24h26a6 6 0 0 1 6 6v46H28a6 6 0 0 1-6-6z"/><path d="M78 24H54v52h24z"/><path d="M30 36h16M30 44h16M30 52h10"/>',
  calc: '<rect x="30" y="18" width="40" height="64" rx="5"/><rect x="36" y="25" width="28" height="12"/><path d="M38 47h4M50 47h4M62 47h0M38 57h4M50 57h4M38 67h4M50 67h4M62 55v14"/>',
  cable: '<path d="M20 70c18 0 14-34 32-34s16 30 30 30"/><rect x="12" y="64" width="12" height="12" rx="2"/><rect x="78" y="60" width="12" height="12" rx="2"/>',
  lamp: '<path d="M30 80h40"/><path d="M50 80V50l16-18"/><path d="M58 22l22 12-8 12-22-12z"/><circle cx="50" cy="50" r="3"/>',
  plant: '<path d="M34 60h32l-5 22H39z"/><path d="M50 60V40"/><path d="M50 46c-14 0-18-10-18-18 10 0 18 6 18 18zM50 40c0-12 8-18 18-18 0 8-4 18-18 18z"/>',
  ball: '<circle cx="50" cy="50" r="28"/><path d="M50 22c-10 10-10 46 0 56M22 50c14 6 42 6 56 0M28 32c12 8 32 8 44 0"/>',
  headphones: '<path d="M26 60V48a24 24 0 0 1 48 0v12"/><rect x="20" y="58" width="12" height="20" rx="4"/><rect x="68" y="58" width="12" height="20" rx="4"/>',
  box: '<path d="M24 36l26-12 26 12v30L50 78 24 66z"/><path d="M24 36l26 12 26-12M50 48v30"/>',
};

let n = 0;
export function itemArt(icon, ink = 'yellow') {
  const id = 'ht' + (++n);
  return svg(`<svg class="item-art" viewBox="0 0 100 100" aria-hidden="true" data-ink="${ink}">
    <defs><pattern id="${id}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(30)"><circle cx="2.5" cy="2.5" r="1.5" class="ht-dot"/></pattern></defs>
    <rect width="100" height="100" class="art-ground"/>
    <circle cx="64" cy="40" r="30" fill="url(#${id})"/>
    <g class="art-line" transform="translate(1.5 1)">${ICONS[icon] || ICONS.box}</g>
  </svg>`);
}
