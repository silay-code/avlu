import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sampleCivar } from './core/civar.js';
import { isLatLng } from '../shared/geo.js';
import { createDenizliProvider } from './providers/denizli.js';
import { createDenizliCbs } from './providers/denizli-cbs.js';
import { mergeCampus } from '../shared/kampus.js';

/*
 * Civar veri kaynakları. Hiçbir ayar yoksa örnek (hayali) kampüs kullanılır.
 *
 * En kolay yol: `npm run kampus -- denizli` komutu proje klasörüne civar.config.json yazar
 * (bkz. scripts/kampus-kur.js). Sunucu açılırken bu dosyayı okur; ortam değişkeni gerekmez.
 *
 * civar.config.json:
 *   {
 *     "campus":  { "name": "Kınıklı Kampüsü", "at": [enlem, boylam], "outline": [[enlem, boylam], ...] },
 *     "tiles":   { "type": "vector", "url": "https://tiles.openfreemap.org/planet", "attribution": "…", "maxZoom": 20,
 *                "fallback": { "url": "https://tile.openstreetmap.org/{z}/{x}/{y}.png", "attribution": "© OpenStreetMap katkıcıları", "maxZoom": 19 } },
 *     "transit": "kampusler/denizli/transit.json",
 *     "places":  "kampusler/denizli/places.json",
 *     "transitApi": { "provider": "denizli", "keyEnv": "AVLU_DENIZLI_API_KEY" },
 *     "cbs":     { "provider": "denizli" },
 *     "kampus":  { "binalar": "kampusler/denizli/kampus-binalar.json", "bilgi": "kampusler/denizli/kampus-bilgi.json" },
 *     "yerleskeler": [{ "id": "myo", "name": "Denizli Meslek Yüksekokulu", "short": "Meslek Yüksekokulu", "at": [enlem, boylam],
 *                       "outline": [[enlem, boylam], ...], "binalar": "…/kampus-binalar.json", "bilgi": "…/kampus-bilgi.json",
 *                       "cit": true (sınır çitle çevrili: haritada çit, kapılarda boşluk) }]
 *   }
 *
 * transitApi: belediyenin ulaşım servisi. Anahtar dosyaya yazılmaz; keyEnv'de adı verilen ortam değişkeninden
 * okunur. Anahtar yoksa bu bölüm yok sayılır ve OpenStreetMap'teki saatsiz hat bilgisi kullanılır.
 *
 * tiles: "type": "vector" ise url bir TileJSON adresi ya da .pbf şablonudur (OpenMapTiles şeması); harita kendi
 * stilimizle tarayıcıda çizilir (src/map/vector-style.js). type verilmezse url raster XYZ karo şablonudur.
 * fallback: vektör kaynak açılamazsa kullanılacak raster karolar.
 *
 * cbs: belediyenin herkese açık CBS (ArcGIS) servisi: şehirdeki bütün duraklar, hat güzergâhları ve kart dolum
 * noktaları. Anahtar istemez; sunucu veriyi alır, 24 saat önbellekte ve data/denizli-cbs.json kopyasında tutar
 * (bkz. server/providers/denizli-cbs.js). AVLU_CBS=0 kapatır.
 *
 * kampus: 3B kampüs görünümü ve bina rehberi. "binalar" OpenStreetMap'ten çıkarılan bina tabanları
 * (scripts/import-kampus.js), "bilgi" okulun ya da ekibin yazdığı adlar, bölümler ve hizmetler. İkisi açılışta birleşir.
 *
 * yerleskeler: ana kampüsün dışındaki ayrı yerleşkeler (ör. meslek yüksekokulu). Her birinin kendi sınırı ve bina
 * dosyaları vardır; Kampüs bölümünde üstteki seçiciyle geçilir. Ana kampüs "ana" kimliğiyle listenin başındadır.
 *
 * Ortam değişkenleri dosyadaki değerleri geçersiz kılar:
 *   AVLU_CAMPUS="enlem,boylam,Ad"  AVLU_MAP_TILES  AVLU_MAP_ATTRIBUTION  AVLU_MAP_MAXZOOM  AVLU_TRANSIT  AVLU_PLACES
 *   AVLU_CIVAR_CONFIG=başka/bir/dosya.json
 *
 * Karo sağlayıcısının kullanım koşullarına uymak işletenin sorumluluğundadır. tile.openstreetmap.org
 * geliştirme ve düşük trafikli denemeler içindir; üretimde kendi karo sunucunuzu ya da bir sağlayıcıyı kullanın.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const resolve = (p) => (isAbsolute(p) ? p : join(root, p));

export function readCivarFile(env = process.env) {
  const file = env.AVLU_CIVAR_CONFIG ? resolve(env.AVLU_CIVAR_CONFIG) : join(root, 'civar.config.json');
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (e) { throw new Error(`${file} okunamadı: ${e.message}`); }
}

export function loadCivar(env = process.env) {
  const f = readCivarFile(env) || {};
  const campusEnv = env.AVLU_CAMPUS ? String(env.AVLU_CAMPUS).split(',') : null;
  const at = campusEnv ? [Number(campusEnv[0]), Number(campusEnv[1])] : f.campus?.at;
  const name = campusEnv ? campusEnv.slice(2).join(',').trim() : f.campus?.name;
  const tilesUrl = env.AVLU_MAP_TILES || f.tiles?.url;
  const attribution = env.AVLU_MAP_ATTRIBUTION || f.tiles?.attribution;
  const transitPath = env.AVLU_TRANSIT || f.transit;
  const placesPath = env.AVLU_PLACES || f.places;

  if (!at && !tilesUrl && !transitPath) return sampleCivar();

  if (!isLatLng(at)) throw new Error('Kampüs konumu eksik: civar.config.json içinde campus.at ya da AVLU_CAMPUS="enlem,boylam,Ad" verilmeli.');
  if (tilesUrl && !attribution) throw new Error('Harita karoları için atıf (attribution) da verilmeli; karo sağlayıcıları bunu ister.');

  let transit = { source: { kind: 'none', name: 'Tarife yok', note: 'Bu kampüs için henüz toplu taşıma verisi yüklenmedi.' }, stops: [], routes: [], patterns: [] };
  if (transitPath) {
    transit = JSON.parse(readFileSync(resolve(transitPath), 'utf8'));
    if (!Array.isArray(transit.stops) || !Array.isArray(transit.patterns)) throw new Error(`${transitPath}: tarife dosyası scripts/import-gtfs.js ya da npm run kampus çıktısı olmalı.`);
  }
  const outline = Array.isArray(f.campus?.outline) && f.campus.outline.every(isLatLng) ? f.campus.outline : null;
  // Belediye ulaşım servisi: yalnızca anahtar ortam değişkeniyle verildiyse (anahtar dosyaya yazılmaz).
  let provider = null;
  if (f.transitApi?.provider === 'denizli') {
    const key = env[f.transitApi.keyEnv || 'AVLU_DENIZLI_API_KEY'];
    if (key) provider = createDenizliProvider({ key });
  }
  const cbs = f.cbs?.provider === 'denizli' && env.AVLU_CBS !== '0'
    ? createDenizliCbs({ cacheFile: resolve(env.AVLU_CBS_CACHE || join('data', 'denizli-cbs.json')), log: (m) => console.log(m) })
    : null;
  const campus = loadCampus(f.kampus);
  const yerleskeler = campus ? [
    { id: 'ana', name: name || 'Kampüs', short: f.campus?.short || name || 'Kampüs', at, outline, campus },
    ...(Array.isArray(f.yerleskeler) ? f.yerleskeler : []).map((y, i) => {
      if (!y?.id || y.id === 'ana' || !isLatLng(y.at)) throw new Error(`civar.config.json yerleskeler[${i}]: id ve at (enlem, boylam) gerekli.`);
      const o = Array.isArray(y.outline) && y.outline.every(isLatLng) ? y.outline : null;
      return { id: String(y.id), name: y.name || y.id, short: y.short || y.name || y.id, at: y.at, outline: o, cit: y.cit === true && !!o, campus: loadCampus(y) };
    }).filter((y) => y.campus),
  ] : null;
  return {
    config: {
      dataKind: 'real',
      city: f.city || null,
      dataNote: [f.note, transit.source?.note].filter(Boolean).join(' ') || null,
      basemap: { ...basemapOf(tilesUrl, attribution, f.tiles, env), hide: (yerleskeler || []).flatMap((y) => y.campus.removed) },
      reference: { name: name || 'Kampüs', at },
      outline,
      realtime: provider ? provider.id : null,
      cbs: cbs ? cbs.id : null,
      campus3d: !!campus,
      // Kampüs bölümündeki yerleşke seçicisi: yalnızca birden çok yerleşke varsa gösterilir.
      // Çitli yerleşkede kapılar da gider: haritada çit kapıların önünde açık bırakılır.
      yerleskeler: yerleskeler ? yerleskeler.map(({ id, name, short, at, outline, cit, campus: c }) => ({ id, name, short, at, outline, cit: !!cit,
        gates: cit ? (c.points || []).filter((p) => p.type === 'kapi').map((p) => p.at) : [] })) : null,
    },
    campus,
    yerleskeler,
    drawing: null,
    transit,
    provider,
    cbs,
    placesFile: placesPath ? resolve(placesPath) : null,
  };
}

/** Kampüs binaları: geometri (OSM) + bilgi dosyası. Bilgi dosyası yoksa yalnızca OSM'deki adlar kullanılır. */
/** Altlık ayarı: vektör (TileJSON ya da .pbf şablonu) ya da raster XYZ. */
export function basemapOf(url, attribution, t = {}, env = {}) {
  if (!url) return { kind: 'none', attribution: '' };
  const maxZoom = Number(env.AVLU_MAP_MAXZOOM || t?.maxZoom || 19);
  const vector = t?.type === 'vector' || /\.(pbf|mvt)(\?|$)/.test(url) && url.includes('{z}');
  if (!vector) return { kind: 'xyz', url, attribution, maxZoom };
  const fb = t?.fallback?.url && t.fallback.attribution ? { url: t.fallback.url, attribution: t.fallback.attribution, maxZoom: Number(t.fallback.maxZoom || 19) } : null;
  return { kind: 'vector', url, attribution, maxZoom: Math.min(21, maxZoom), fallback: fb };
}

export function loadCampus(k) {
  if (!k?.binalar) return null;
  const geo = JSON.parse(readFileSync(resolve(k.binalar), 'utf8'));
  if (!Array.isArray(geo.buildings)) throw new Error(`${k.binalar}: bina dosyası scripts/import-kampus.js çıktısı olmalı.`);
  const info = k.bilgi && existsSync(resolve(k.bilgi)) ? JSON.parse(readFileSync(resolve(k.bilgi), 'utf8')) : {};
  const campus = mergeCampus(geo, info);
  if (campus.missing.length) console.warn(`Kampüs: bilgi dosyasındaki ${campus.missing.length} bina, bina dosyasında yok (${campus.missing.slice(0, 5).join(', ')}).`);
  return campus;
}
