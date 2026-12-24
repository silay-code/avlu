/*
 * Yol ağı üzerinde rota: OpenStreetMap verisiyle OSRM (FOSSGIS'in herkese açık sunucuları).
 *  - walk: yaya yolları; mesafe ve süre servisten gelir, uygulama tahmin üretmez.
 *  - drive: araç yolları; otobüs bacağını duraklardan geçirerek sokaklara oturtmak için.
 * Ortak sunucu adil kullanımla açık: yalnızca kullanıcı istediğinde çağrılır, sonuçlar oturum
 * boyunca önbellekte tutulur. Başka bir OSRM ya da uyumlu sunucu createRouter({ url, carUrl }) ile verilebilir.
 */
// Tarayıcı önbelleğine bırakılmaz: sunucunun 429 (sınır aşıldı) yanıtı orada kalıp aynı adres her istendiğinde
// yeniden dönüyordu. Başarılı sonuçlar aşağıdaki oturum önbelleğinde tutulur.
const NO_STORE = { cache: 'no-store' };

export function createRouter({
  url = 'https://routing.openstreetmap.de/routed-foot/route/v1/driving',
  carUrl = 'https://routing.openstreetmap.de/routed-car/route/v1/driving',
} = {}) {
  const cache = new Map();
  // Önbellekte istek de tutulur: aynı rota aynı anda iki yerden istenirse sunucuya bir kez gidilir.
  function request(base, pts, alternatives) {
    const key = `${base}|${pts.map((p) => p.map((v) => v.toFixed(5)).join(',')).join(';')}`;
    if (cache.has(key)) return cache.get(key);
    const job = fetchRoute(base, pts, alternatives);
    cache.set(key, job);
    job.catch(() => cache.delete(key));
    if (cache.size > 60) cache.delete(cache.keys().next().value);
    return job;
  }
  async function fetchRoute(base, pts, alternatives) {
    const coords = pts.map(([la, lo]) => `${lo.toFixed(6)},${la.toFixed(6)}`).join(';');
    const res = await fetch(`${base}/${coords}?overview=full&geometries=geojson&alternatives=${alternatives}&steps=false`, NO_STORE);
    if (!res.ok) throw new Error(res.status === 429 ? 'Rota servisi şu an yoğun; biraz sonra yeniden dene.' : `Rota servisi yanıt vermedi (${res.status}).`);
    const j = await res.json();
    if (j.code !== 'Ok' || !j.routes?.length) throw new Error(j.code === 'NoRoute' ? `Bu iki nokta arasında ${base === url ? 'yaya yolu' : 'araç yolu'} bulunamadı.` : 'Rota hesaplanamadı.');
    return j.routes.slice(0, 3).map((r) => ({
      distance: r.distance, duration: r.duration,
      path: r.geometry.coordinates.map(([lo, la]) => [la, lo]),
    }));
  }
  const walk = (from, to) => request(url, [from, to], true);
  /** Bir noktadan birçok noktaya yürüme süresi ve mesafesi (OSRM tablo servisi), 300'lük parçalarla. Ulaşılamayan nokta null. */
  async function walkTable(from, pts) {
    const out = [];
    for (let i = 0; i < pts.length; i += 300) {
      const part = pts.slice(i, i + 300);
      const coords = [from, ...part].map(([la, lo]) => `${lo.toFixed(5)},${la.toFixed(5)}`).join(';');
      const tableUrl = url.replace('/route/', '/table/');
      const res = await fetch(`${tableUrl}/${coords}?sources=0&annotations=duration,distance`, NO_STORE);
      if (!res.ok) throw new Error(`Rota servisi yanıt vermedi (${res.status}).`);
      const j = await res.json();
      if (j.code !== 'Ok') throw new Error('Yürüme süreleri hesaplanamadı.');
      part.forEach((_, k) => {
        const d = j.durations?.[0]?.[k + 1], m = j.distances?.[0]?.[k + 1];
        out.push(d == null ? null : { minutes: Math.max(1, Math.round(d / 60)), meters: Math.round(m) });
      });
    }
    return out;
  }
  // Duraklar sırayla ara nokta: araç yolu duraktan durağa sokakları izler.
  const drive = async (pts) => (await request(carUrl, pts, false))[0];
  return { walk, walkTable, drive, provider: 'OSRM · FOSSGIS', network: 'OpenStreetMap yolları' };
}

export const fmtDistance = (m) => (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km`);
export const fmtMinutes = (s) => `${Math.max(1, Math.round(s / 60))} dk`;
