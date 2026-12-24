/*
 * Adres ve yer araması: OpenStreetMap verisiyle çalışan Photon servisi (https://photon.komoot.io).
 * Anahtar istemez; ortak sunucu adil kullanım kuralıyla açıktır. Bu yüzden:
 *  - yazarken değil, kullanıcı aramayı istediğinde çalışır (Enter ya da "adreslerde ara");
 *  - saniyede en çok bir istek; aynı sorgu oturum boyunca önbellekten gelir;
 *  - sonuçlar şehrin çevresiyle sınırlanır ve kampüse yakın olanlar öne alınır.
 * Arama metni Photon'a gönderilir; arayüz bunu kullanıcıya söyler. Kendi Photon sunucunuz varsa
 * createGeocoder({ url }) ile değiştirilebilir (arama, harita ve rota servisleri birbirinden bağımsız).
 */
const KIND = {
  university: 'Üniversite', college: 'Yüksekokul', school: 'Okul', kindergarten: 'Anaokulu', hospital: 'Hastane', clinic: 'Klinik',
  pharmacy: 'Eczane', bus_stop: 'Durak', station: 'İstasyon', townhall: 'Belediye', police: 'Karakol', post_office: 'Postane',
  library: 'Kütüphane', park: 'Park', mosque: 'Cami', place_of_worship: 'İbadet yeri', restaurant: 'Lokanta', cafe: 'Kafe',
  fast_food: 'Hızlı yemek', supermarket: 'Market', convenience: 'Bakkal', bank: 'Banka', atm: 'ATM', hotel: 'Otel', dormitory: 'Yurt',
  stadium: 'Stadyum', sports_centre: 'Spor merkezi', mall: 'AVM', marketplace: 'Pazar yeri', fuel: 'Akaryakıt',
  primary: 'Cadde', secondary: 'Cadde', tertiary: 'Cadde', residential: 'Sokak', living_street: 'Sokak', pedestrian: 'Yaya yolu', unclassified: 'Yol', service: 'Yol',
  suburb: 'Mahalle', neighbourhood: 'Mahalle', quarter: 'Mahalle', village: 'Köy', town: 'İlçe', city: 'Şehir', district: 'İlçe',
};
const kindOf = (p) => KIND[p.osm_value] || (p.osm_key === 'highway' ? 'Yol' : p.osm_key === 'building' ? 'Bina' : p.type === 'house' ? 'Adres' : 'Yer');

export function createGeocoder({ center, radiusDeg = 0.25, url = 'https://photon.komoot.io/api/' } = {}) {
  const cache = new Map();
  let last = 0, ctrl = null;
  const bbox = center ? [center[1] - radiusDeg, center[0] - radiusDeg, center[1] + radiusDeg, center[0] + radiusDeg] : null;

  async function search(q) {
    const query = q.trim().replace(/\s+/g, ' ');
    if (query.length < 3) return [];
    const key = query.toLocaleLowerCase('tr-TR');
    if (cache.has(key)) return cache.get(key);
    ctrl?.abort();
    ctrl = new AbortController();
    const wait = 1000 - (Date.now() - last);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const params = new URLSearchParams({ q: query, limit: '8' });
    if (center) { params.set('lat', String(center[0])); params.set('lon', String(center[1])); }
    if (bbox) params.set('bbox', bbox.join(','));
    const res = await fetch(`${url}?${params}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(res.status === 429 ? 'Adres servisi şu an yoğun; biraz sonra yeniden dene.' : `Adres servisi yanıt vermedi (${res.status}).`);
    const j = await res.json();
    const seen = new Set();
    const out = [];
    for (const f of j.features || []) {
      const p = f.properties || {};
      const [lon, lat] = f.geometry?.coordinates || [];
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const street = [p.street, p.housenumber].filter(Boolean).join(' No:');
      const name = p.name || street || p.district || p.city;
      if (!name) continue;
      const area = [p.name && street ? street : null, p.district || p.locality, p.city || p.county].filter(Boolean);
      const id = `${p.osm_type || ''}${p.osm_id || out.length}`;
      const sig = `${name}|${area.join(',')}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push({ id, name, kind: kindOf(p), address: [...new Set(area)].join(', '), at: [lat, lon] });
    }
    cache.set(key, out);
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    return out;
  }
  return { search, provider: 'Photon (OpenStreetMap)' };
}
