import { PAU } from '../../shared/duyuru.js';

/*
 * Okul duyurularının ağa çıkmayan hâli: projeyle gelen anlık kopyayı (kampusler/denizli/pau-duyuru.json) sunar.
 * Sunucusuz önizlemede kullanılır (tarayıcı okulun sitesine doğrudan istek atamaz). Arayüz `source.snapshot`
 * ile bunun canlı olmadığını söyler.
 */
export function staticSchool(saved) {
  const items = Array.isArray(saved?.items) ? saved.items : [];
  return {
    async list() { return items; },
    status() { return { name: PAU.name, short: PAU.short, url: PAU.list, fetchedAt: Number(saved?.fetchedAt) || null, error: null, snapshot: true, count: items.length }; },
    async detail(slug) { return items.find((x) => x.slug === slug) || null; },
  };
}
