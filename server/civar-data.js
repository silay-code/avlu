/*
 * CİVAR İÇİN ÖRNEK VERİ. Hayali bir kampüs ve çevresi: gerçek bir yere, işletmeye, hatta ya da tarifeye ait değildir.
 *
 * Koordinatlar bilerek 0° enlem, 0° boylam çevresinde (Gine Körfezi'nin ortası) seçildi. Örnek mekânlar
 * yanlışlıkla gerçek bir haritanın üstüne düşse bile okyanusta görünür; gerçek bir sokakla karıştırılmaz.
 * Gerçek kampüs verisi gelince bu dosyanın yerini okulun mekân listesi ve belediyenin GTFS paketi alır
 * (bkz. scripts/import-gtfs.js, scripts/import-osm.js ve docs/MIMARI.md).
 *
 * Konumlar okunaklı olsun diye kampüs ana kapısına göre metre cinsinden (doğu, kuzey) yazılır.
 */
import { fromLocal, distance } from '../shared/geo.js';
import { expandBands } from '../shared/transit.js';

export const ORIGIN = [0, 0];
const P = (e, n) => fromLocal(ORIGIN, e, n);
const line = (pts) => pts.map(([e, n]) => P(e, n));

/* ---------- Altlık çizimi (harita) ---------- */
function rect(e0, n0, e1, n1, inset = 0) {
  const [a, b] = [Math.min(e0, e1) + inset, Math.max(e0, e1) - inset];
  const [c, d] = [Math.min(n0, n1) + inset, Math.max(n0, n1) - inset];
  return line([[a, c], [b, c], [b, d], [a, d]]);
}
function grid(xs, ys, inset, skip = []) {
  const out = [];
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
    if (skip.some(([si, sj]) => si === i && sj === j)) continue;
    out.push(rect(xs[i], ys[j], xs[i + 1], ys[j + 1], inset));
  }
  return out;
}

export function basemap() {
  const land = line([[-3800, 1500], [2400, 1500], [2400, -1030], [1700, -1000], [1300, -985], [1000, -1005], [880, -955],
    [640, -965], [300, -930], [0, -950], [-420, -925], [-900, -965], [-1500, -1000], [-2100, -1075], [-2800, -1150], [-3800, -1210]]);
  const campus = line([[-650, -320], [650, -320], [705, 250], [560, 650], [-80, 710], [-650, 560], [-710, 100]]);
  const parks = [
    { name: 'Çim Amfi', poly: line([[-160, 420], [60, 400], [120, 500], [-20, 580], [-180, 530]]) },
    { name: 'Kuzey Koru', poly: line([[-620, 520], [-420, 470], [-380, 640], [-600, 600]]) },
    { name: 'Kordon Parkı', poly: rect(14, -634, 506, -870) },
    { name: 'Çamlık', poly: line([[-900, 900], [-300, 1020], [-200, 1250], [-1000, 1200]]) },
  ];
  const buildings = [
    rect(-240, 110, -120, 190), rect(110, 10, 210, 70), rect(-15, 225, 95, 295), rect(280, 335, 440, 425), rect(-400, 335, -260, 425),
    rect(-415, -145, -345, -95), rect(-120, -150, 0, -90), rect(370, -195, 490, -105), rect(-560, 120, -460, 230), rect(150, 470, 260, 560),
  ];
  const tracks = [line([[400, 50], [540, 50], [560, 90], [540, 130], [400, 130], [380, 90], [400, 50]])];
  const blocks = [
    ...grid([-1000, -780, -420, 0, 260, 520, 1000], [-880, -620, -360], 13, [[3, 0], [4, 0]]),
    ...grid([1000, 1250, 1700], [-360, 50, 450], 16),
    ...grid([-3400, -3200, -3000, -2800, -2600], [-900, -650, -400, -150, 100], 14),
    ...grid([-2400, -2000, -1600, -1200], [-560, -380], 18),
    ...grid([-1700, -1300, -900], [960, 1100], 20),
  ];
  const piers = [line([[800, -958], [825, -1150], [700, -1185]]), line([[540, -948], [540, -1010]])];
  return { land, campus, parks, buildings, tracks, blocks, piers };
}

export const STREETS = [
  { name: 'Üniversite Caddesi', rank: 1, path: line([[-3300, -360], [-2600, -360], [-1000, -360], [0, -360], [1000, -360], [1900, -360]]) },
  { name: 'Sahil Yolu', rank: 1, path: line([[-3300, -1020], [-2600, -1000], [-2000, -900], [-1000, -880], [0, -885], [520, -900], [1000, -950], [1900, -960]]) },
  { name: 'Eski Yol', rank: 1, path: line([[-3000, -360], [-2700, 300], [-1800, 850], [-500, 950], [200, 700]]) },
  { name: 'Çarşı Caddesi', rank: 2, path: line([[-1000, -620], [1000, -620]]) },
  { name: 'Kampüs Sokağı', rank: 2, path: line([[0, -320], [0, -885]]) },
  { name: 'Fırın Sokak', rank: 3, path: line([[-420, -360], [-420, -880]]) },
  { name: 'Kuyu Sokak', rank: 3, path: line([[-780, -360], [-780, -880]]) },
  { name: 'Bahçe Sokak', rank: 3, path: line([[260, -360], [260, -620]]) },
  { name: 'Liman Caddesi', rank: 2, path: line([[520, -360], [520, -905]]) },
  { name: 'Yurt Yolu', rank: 2, path: line([[1250, -360], [1250, 480], [560, 650]]) },
  { name: 'Terminal Caddesi', rank: 2, path: line([[-3000, -360], [-3000, -1010]]) },
  { name: 'Kampüs içi yol', rank: 4, path: line([[0, -320], [0, -150], [-250, 0], [-450, 250], [-300, 520], [100, 640], [420, 520], [560, 250], [440, -60], [150, -150], [0, -150]]) },
];

export const AREAS = [
  { name: 'Avlu Üniversitesi', at: P(0, 340), size: 1 },
  { name: 'Çarşı', at: P(-600, -500), size: 2 },
  { name: 'Kordon', at: P(260, -760), size: 3 },
  { name: 'Yurtlar', at: P(1480, 40), size: 2 },
  { name: 'Şehir Merkezi', at: P(-3000, -40), size: 2 },
  { name: 'Liman', at: P(760, -1080), size: 3 },
  { name: 'Eski Sanayi', at: P(-1800, -470), size: 3 },
  { name: 'Çamlık', at: P(-600, 1100), size: 3 },
];

/* ---------- Toplu taşıma (örnek tarife) ---------- */
const STOP_DEFS = [
  ['ak', 'Ana Kapı', 0, -372, 'Üniversite Caddesi üzerinde, kampüs girişinin tam karşısı.'],
  ['akr', 'Ana Kapı (Ring)', 0, -300, 'Kampüs girişinin içinde, güvenlik kulübesinin yanı.'],
  ['rek', 'Rektörlük', -10, -175],
  ['kut', 'Kütüphane', -230, 30],
  ['fen', 'Fen Fakültesi', -440, 290],
  ['kkr', 'Kuzey Kapı (Ring)', 120, 630],
  ['muh', 'Mühendislik', 440, 470],
  ['spr', 'Spor Salonu', 470, -40],
  ['kk', 'Kuzey Kapı', 230, 715, 'Eski Yol üzerinde, kuzey girişin dışı.'],
  ['mer', 'Merkez Terminali', -3000, -372],
  ['san', 'Eski Sanayi', -2000, -372],
  ['frn', 'Fırın Sokak', -420, -372],
  ['lim', 'Liman Caddesi', 520, -372],
  ['yur', 'Yurtlar', 1250, -372],
  ['yuk', 'Yurtlar Kuzey', 1235, 470],
  ['cam', 'Çamlık', -500, 935],
  ['esk', 'Eski Yol', -1800, 835],
  ['bal', 'Balıkçılar', -2000, -912],
  ['kuy', 'Kuyu Sokak', -780, -895],
  ['kor', 'Kordon', 0, -898],
  ['lms', 'Liman', 520, -915],
  ['isk', 'İskele', 540, -1000, 'Vapur iskelesi; bilet gişesi girişte.'],
  ['kki', 'Karşı Kıyı İskelesi', 1600, -3600, 'Haritanın dışında; körfezin karşı yakası.'],
];

const SPEED = { bus: 290, ring: 240, ferry: 380 }; // dk başına metre, duraklarda bekleme dahil değil
const DWELL = { bus: 0.6, ring: 0.5, ferry: 0 };

function buildPattern(id, routeId, headsign, mode, shapeLocal, stopIds, stopsById, trips) {
  const shape = line(shapeLocal);
  // Her durağın güzergâh boyunca konumu: güzergâhın en yakın noktasına kadar olan yol uzunluğu.
  const cum = [0];
  for (let i = 1; i < shape.length; i++) cum.push(cum[i - 1] + distance(shape[i - 1], shape[i]));
  let from = 0;
  const along = stopIds.map((sid) => {
    const at = stopsById[sid].at;
    let best = from, bd = Infinity;
    for (let i = from; i < shape.length; i++) { const d = distance(at, shape[i]); if (d < bd) { bd = d; best = i; } }
    from = best;
    return cum[best];
  });
  const offsets = along.map((m, k) => Math.round(m / SPEED[mode] + k * DWELL[mode]));
  for (let k = 1; k < offsets.length; k++) if (offsets[k] <= offsets[k - 1]) offsets[k] = offsets[k - 1] + 1;
  return { id, routeId, headsign, stops: stopIds, offsets, shape, trips };
}

export function transit() {
  const stops = STOP_DEFS.map(([id, name, e, n, note]) => ({ id, name, at: P(e, n), note: note || null }));
  const byId = Object.fromEntries(stops.map((s) => [s.id, s]));
  const routes = [
    { id: 'r41k', short: '41K', name: 'Merkez – Kampüs – Yurtlar', mode: 'bus', ink: 'blue', agency: 'Örnek Belediye Otobüsleri' },
    { id: 'r22', short: '22', name: 'Merkez – Sahil – Liman', mode: 'bus', ink: 'green', agency: 'Örnek Belediye Otobüsleri' },
    { id: 'r12y', short: '12Y', name: 'Merkez – Eski Yol – Kuzey Kapı', mode: 'bus', ink: 'pink', agency: 'Örnek Belediye Otobüsleri' },
    { id: 'rring', short: 'R', name: 'Kampüs Ringi (ücretsiz)', mode: 'ring', ink: 'orange', agency: 'Avlu Üniversitesi' },
    { id: 'rv', short: 'V', name: 'İskele – Karşı Kıyı', mode: 'ferry', ink: 'ink', agency: 'Örnek Şehir Hatları' },
  ];

  const s41 = [[-3000, -372], [-2600, -372], [-2000, -372], [-1000, -372], [-420, -372], [0, -372], [520, -372], [1000, -372], [1250, -372]];
  const s22 = [[-3000, -372], [-3000, -700], [-3000, -1010], [-2600, -990], [-2000, -912], [-1000, -895], [-780, -895], [0, -898], [520, -912], [540, -1000]];
  const s12 = [[-3000, -372], [-2700, 300], [-1800, 835], [-500, 935], [230, 715], [560, 650], [1235, 470]];
  const sRing = [[0, -300], [0, -175], [-10, -175], [-230, 30], [-440, 290], [-300, 520], [120, 630], [440, 470], [560, 250], [470, -40], [150, -150], [0, -175], [0, -300]];
  const sFerry = [[540, -1000], [700, -1400], [1100, -2600], [1600, -3600]];
  const rev = (a) => [...a].reverse();

  const W = (bands) => expandBands(bands);
  const t41 = { weekday: W([['06:20', '09:30', 8], ['09:30', '16:00', 15], ['16:00', '20:00', 10], ['20:00', '23:40', 20]]), saturday: W([['07:00', '23:00', 15]]), sunday: W([['08:00', '23:00', 20]]) };
  const t22 = { weekday: W([['06:40', '23:00', 20]]), saturday: W([['07:30', '23:00', 30]]), sunday: W([['08:00', '22:30', 30]]) };
  const t12 = { weekday: W([['07:00', '10:00', 15], ['10:00', '22:30', 30]]), saturday: W([['08:00', '22:00', 30]]), sunday: W([['09:00', '21:00', 40]]) };
  // Duyurulardaki örnekle uyumlu: hafta sonu ring 30 dakikada bir, ilk sefer 08.30.
  const tRing = { weekday: W([['07:30', '21:00', 10]]), saturday: W([['08:30', '20:00', 30]]), sunday: W([['08:30', '20:00', 30]]) };
  const tFerry = { weekday: W([['07:00', '22:00', 30]]), saturday: W([['08:00', '22:00', 60]]), sunday: W([['09:00', '21:00', 60]]) };

  const st41 = ['mer', 'san', 'frn', 'ak', 'lim', 'yur'];
  const st22 = ['mer', 'bal', 'kuy', 'kor', 'lms', 'isk'];
  const st12 = ['mer', 'esk', 'cam', 'kk', 'yuk'];
  const stRing = ['akr', 'rek', 'kut', 'fen', 'kkr', 'muh', 'spr', 'akr'];
  const stFerry = ['isk', 'kki'];

  const patterns = [
    buildPattern('p41k-a', 'r41k', 'Yurtlar', 'bus', s41, st41, byId, t41),
    buildPattern('p41k-b', 'r41k', 'Merkez Terminali', 'bus', rev(s41), rev(st41), byId, t41),
    buildPattern('p22-a', 'r22', 'İskele', 'bus', s22, st22, byId, t22),
    buildPattern('p22-b', 'r22', 'Merkez Terminali', 'bus', rev(s22), rev(st22), byId, t22),
    buildPattern('p12y-a', 'r12y', 'Yurtlar Kuzey', 'bus', s12, st12, byId, t12),
    buildPattern('p12y-b', 'r12y', 'Merkez Terminali', 'bus', rev(s12), rev(st12), byId, t12),
    buildPattern('pring', 'rring', 'Kampüs turu', 'ring', sRing, stRing, byId, tRing),
    buildPattern('pv-a', 'rv', 'Karşı Kıyı', 'ferry', sFerry, stFerry, byId, tFerry),
    buildPattern('pv-b', 'rv', 'İskele', 'ferry', rev(sFerry), rev(stFerry), byId, tFerry),
  ];

  return {
    source: {
      kind: 'sample', name: 'Örnek tarife',
      note: 'Hatlar, duraklar ve sefer saatleri hayalidir. Gerçek bir belediyenin tarifesi değildir; canlı araç konumu yoktur.',
    },
    stops, routes, patterns,
  };
}

/* ---------- Mekânlar ---------- */
// Saatler: [pazar, pazartesi, ..., cumartesi]; her gün için [[açılış dk, kapanış dk]] ya da [] (kapalı).
const hm = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const span = (s) => (s ? s.split(',').map((x) => x.split('-').map(hm)) : []);
const week = (weekday, sat = weekday, sun = sat) => [span(sun), ...Array(5).fill(0).map(() => span(weekday)), span(sat)];

const PLACE_DEFS = [
  // id, ad, kategori, tür, doğu, kuzey, adres, saatler, açıklama, özellikler
  ['yemekhane', 'Merkez Yemekhane', 'kampus', 'yemekhane', 160, 40, 'Kampüs, Öğrenci Merkezi arkası', week('11:30-14:30,17:00-19:30', '12:00-14:00', ''), 'Öğle ve akşam tabldot. Haftalık menü girişte asılı.', ['Vejetaryen seçenek', 'Öğrenci kartıyla ödeme']],
  ['kantin', 'Mühendislik Kantini', 'kampus', 'kafe', 330, 330, 'Mühendislik Fakültesi zemin kat', week('08:00-18:00', '', ''), 'Tost, çay, simit. Ders arası kalabalık.', []],
  ['kutuphane', 'Merkez Kütüphane', 'kampus', 'kutuphane', -180, 150, 'Kampüs, Çim Amfi\'nin güneyi', week('08:00-24:00', '10:00-22:00'), 'Sessiz çalışma katları ve grup odaları. Gece yarısından sonra girişte kart okutuluyor.', ['Grup odası rezervasyonu', 'Priz her masada']],
  ['mediko', 'Mediko (Sağlık Merkezi)', 'kampus', 'saglik', -380, -120, 'Kampüs, batı yerleşke', week('08:30-17:00', '', ''), 'Pratisyen hekim ve hemşirelik hizmeti. Acil durumda 112.', []],
  ['ogrenciisleri', 'Öğrenci İşleri', 'kampus', 'idari', -60, -120, 'Rektörlük binası, giriş kat', week('09:00-12:00,13:30-16:30', '', ''), 'Belge, transkript ve kayıt işlemleri.', []],
  ['ogrencimerkezi', 'Öğrenci Merkezi', 'kampus', 'idari', 40, 260, 'Kampüs ortası', week('08:00-22:00', '10:00-20:00'), 'Kulüp odaları, kayıp eşya bürosu (giriş kat), çok amaçlı salon.', ['Kayıp eşya bürosu']],
  ['spor', 'Spor Salonu', 'kampus', 'spor', 430, -150, 'Kampüs, güneydoğu', week('07:00-22:00', '09:00-20:00'), 'Fitness, stüdyo dersleri, kapalı saha.', []],
  ['fotokopi', 'Kampüs Kırtasiye ve Fotokopi', 'ihtiyac', 'kirtasiye', 70, 200, 'Öğrenci Merkezi zemin kat', week('08:30-19:00', '10:00-15:00', ''), 'Çıktı, cilt, fotokopi. Sınav haftası sıra oluyor.', []],
  ['atm', 'ATM noktası', 'ihtiyac', 'atm', 40, -290, 'Ana Kapı içi', week('00:00-24:00'), 'Üç farklı bankanın ATM\'si.', []],

  ['carsilokanta', 'Çarşı Lokantası', 'yemek', 'lokanta', -210, -660, 'Çarşı Caddesi No: 14', week('11:00-21:00', '11:00-21:00', ''), 'Ev yemekleri; günün tenceresi öğlen bitebiliyor.', []],
  ['durumcu', 'Köşe Dürüm', 'yemek', 'fastfood', 45, -400, 'Kampüs Sokağı No: 2', week('10:00-02:00'), 'Ana Kapı\'nın karşısında, gece geç saate kadar açık.', ['Paket servis']],
  ['firin', 'Mahalle Fırını', 'yemek', 'firin', -450, -480, 'Fırın Sokak No: 9', week('06:00-20:00', '06:00-20:00', '07:00-13:00'), 'Simit, poğaça, sıcak ekmek. Sabah ilk saatlerde taze.', []],
  ['manti', 'Mantı Evi', 'yemek', 'lokanta', -620, -660, 'Çarşı Caddesi No: 38', week('12:00-22:00', '12:00-22:00', ''), 'Mantı ve gözleme. Masalar az, akşam bekleme olabiliyor.', []],
  ['pide', 'Pide Salonu', 'yemek', 'lokanta', 300, -400, 'Üniversite Caddesi No: 61', week('11:00-23:00'), 'Kaşarlı ve kıymalı pide; büyük gruplar için uygun.', ['Paket servis']],
  ['vegan', 'Yeşil Tabak', 'yemek', 'lokanta', 230, -580, 'Bahçe Sokak No: 5', week('11:30-21:30', '11:30-21:30', '12:00-18:00'), 'Bitkisel menü, günlük çorba.', ['Vegan menü']],
  ['balik', 'Kordon Balıkçısı', 'yemek', 'lokanta', 180, -905, 'Sahil Yolu No: 3', week('12:00-23:30'), 'Deniz kenarında, akşamları kalabalık.', []],
  ['corba', 'Gece Çorbacısı', 'yemek', 'lokanta', 560, -400, 'Liman Caddesi No: 1', week('18:00-04:00'), 'Gece açık; sınav dönemi uğrak yeri.', []],

  ['noktakahve', 'Nokta Kahve', 'kahve', 'kafe', -60, -420, 'Üniversite Caddesi No: 40', week('08:00-23:00', '09:00-23:00'), 'Uzun masalar, çalışma için uygun.', ['Kablosuz internet']],
  ['caybahcesi', 'Kordon Çay Bahçesi', 'kahve', 'cay', 300, -860, 'Kordon Parkı içi', week('09:00-23:00'), 'Deniz manzaralı açık hava çay bahçesi.', []],
  ['sayfa', 'Sayfa Kitap Kafe', 'kahve', 'kafe', -420, -640, 'Fırın Sokak No: 22', week('10:00-22:00', '10:00-22:00', '12:00-20:00'), 'Kitap raflarıyla dolu sakin bir kafe.', ['Sessiz alan']],
  ['gece24', 'Gece 24 Kafe', 'kahve', 'kafe', 1210, -300, 'Yurt Yolu No: 7', week('00:00-24:00'), 'Yurtların yanında 24 saat açık.', ['Kablosuz internet']],
  ['kutuphanekafe', 'Kütüphane Kafe', 'kahve', 'kafe', -120, 200, 'Merkez Kütüphane giriş kat', week('08:00-22:00', '10:00-20:00'), 'Kahve ve sandviç; kütüphane girişinde.', []],

  ['market', 'Mahalle Market', 'ihtiyac', 'market', -150, -420, 'Üniversite Caddesi No: 33', week('07:00-24:00'), 'Temel gıda ve temizlik ürünleri.', []],
  ['ekomarket', 'Ekonomik Market', 'ihtiyac', 'market', 470, -650, 'Liman Caddesi No: 18', week('09:00-22:00'), 'İndirimli ürün rafı geniş.', []],
  ['eczane', 'Çarşı Eczanesi', 'ihtiyac', 'eczane', -10, -660, 'Kampüs Sokağı No: 21', week('08:30-19:30', '09:00-19:00', ''), 'Nöbetçi olduğu günler kapısında yazıyor.', []],
  ['camasir', 'Yurt Çamaşırhanesi', 'ihtiyac', 'camasir', 1300, 60, 'Yurtlar, C blok altı', week('08:00-23:00'), 'Jetonlu makineler; kurutma ayrı.', []],
  ['kargo', 'Kargo Şubesi', 'ihtiyac', 'kargo', 300, -640, 'Çarşı Caddesi No: 50', week('09:00-18:00', '09:00-13:00', ''), 'Gönderim ve teslim alma.', []],
  ['bisiklet', 'Bisiklet Tamircisi', 'ihtiyac', 'tamir', -790, -420, 'Kuyu Sokak No: 3', week('10:00-19:00', '10:00-16:00', ''), 'Lastik, fren, zincir bakımı.', []],
];

/** Öğrencilerin önerdiği ve moderatörün yayımladığı bir mekân (doğrulanmamış). */
const COMMUNITY = [
  ['tostcu', 'Arka Sokak Tostçusu', 'yemek', 'fastfood', -330, -400, 'Fırın Sokak girişi', week('09:00-20:00', '09:00-20:00', ''), 'Öğrencilerin önerdiği küçük tostçu.', [], 'u7'],
];

export function places(now) {
  const D = 86400000;
  const mk = ([id, name, cat, kind, e, n, address, hours, desc, features], extra = {}) => ({
    id, name, cat, kind, at: P(e, n), address, hours, desc, features, status: 'active', source: 'kurum', sample: true,
    checkedAt: now - ((id.length * 7) % 40 + 3) * D, createdAt: now - 200 * D, updates: [], ...extra,
  });
  return [
    ...PLACE_DEFS.map((d) => mk(d)),
    ...COMMUNITY.map((d) => mk(d, { source: 'ogrenci', suggestedBy: d[10], checkedAt: null, createdAt: now - 9 * D, publishedAt: now - 8 * D })),
  ];
}

/** Moderatör onayı bekleyen örnek öneri: Elif önerdi, Mert yayımlayabilir. */
export function suggestions(now) {
  return [{
    id: 'sg1', status: 'pending', sample: true, suggestedBy: 'u2', createdAt: now - 5 * 3600000,
    name: 'Sahil Simitçisi', cat: 'yemek', kind: 'firin', at: P(-60, -915), address: 'Sahil Yolu, Kordon önü',
    desc: 'Sabahları sahilde arabayla simit satıyor; vapura yetişirken uğranıyor.', hoursText: 'Hafta içi 07:00 ile 11:00 arası',
  }];
}

export function tips(now) {
  const H = 3600000, D = 24 * H;
  return [
    { id: 't1', targetType: 'place', targetId: 'carsilokanta', authorId: 'u4', recommend: true, tags: ['uygun'], text: 'Günün tenceresi öğlen 13.00\'te bitiyor, erken git. Porsiyonlar büyük.', createdAt: now - 3 * D, usefulBy: ['u5', 'u8', 'u7'] },
    { id: 't2', targetType: 'place', targetId: 'carsilokanta', authorId: 'u7', recommend: true, tags: ['uygun', 'hizli'], text: 'Ders arasına sığıyor, servis hızlı.', createdAt: now - 6 * D, usefulBy: ['u4'] },
    { id: 't3', targetType: 'place', targetId: 'noktakahve', authorId: 'u8', recommend: true, tags: ['priz', 'sessiz'], text: 'Arka taraftaki uzun masada her koltuğun yanında priz var. Öğleden sonra sakin.', createdAt: now - 2 * D, usefulBy: ['u4', 'u6'] },
    { id: 't4', targetType: 'place', targetId: 'noktakahve', authorId: 'u5', recommend: false, tags: [], text: 'Akşam 19.00\'dan sonra müzik açılıyor, çalışmak zorlaşıyor.', createdAt: now - 9 * D, usefulBy: [] },
    { id: 't5', targetType: 'place', targetId: 'durumcu', authorId: 'u6', recommend: true, tags: ['gec', 'uygun'], text: 'Kütüphaneden gece çıkınca açık olan tek yer.', createdAt: now - 1 * D, usefulBy: ['u8'] },
    { id: 't6', targetType: 'place', targetId: 'sayfa', authorId: 'u4', recommend: true, tags: ['sessiz'], text: 'Üst kat neredeyse kütüphane kadar sessiz.', createdAt: now - 12 * D, usefulBy: ['u7', 'u6', 'u5'] },
    { id: 't7', targetType: 'place', targetId: 'firin', authorId: 'u8', recommend: true, tags: ['uygun'], text: 'Sabah 7 gibi poğaçalar yeni çıkmış oluyor.', createdAt: now - 4 * D, usefulBy: [] },
    { id: 't8', targetType: 'place', targetId: 'yemekhane', authorId: 'u5', recommend: true, tags: ['uygun'], text: 'Kuyruk 12.15 ile 12.45 arası en uzun; 13.00\'ten sonra rahat.', createdAt: now - 5 * D, usefulBy: ['u4', 'u6'] },
    { id: 't9', targetType: 'place', targetId: 'tostcu', authorId: 'u4', recommend: true, tags: ['uygun', 'hizli'], text: 'Karışık tost hızlı geliyor, ayran yanında.', createdAt: now - 7 * D, usefulBy: [] },
    { id: 't10', targetType: 'place', targetId: 'ekomarket', authorId: 'u6', recommend: true, tags: ['uygun'], text: 'Akşam 20.00 sonrası ekmek ve süt rafında indirim etiketleri oluyor.', createdAt: now - 2 * D, usefulBy: ['u8'] },
    { id: 't11', targetType: 'stop', targetId: 'ak', authorId: 'u8', recommend: null, tags: [], text: 'Sabah 08.00-08.30 arası 41K Merkez yönünden dolu geliyor; Fırın Sokak\'tan binmek daha kolay.', createdAt: now - 3 * D, usefulBy: ['u4', 'u5'] },
    { id: 't12', targetType: 'stop', targetId: 'akr', authorId: 'u7', recommend: null, tags: [], text: 'Ring yağmurda gecikiyor; Kuzey Kapı\'ya yürümek 12 dakika sürüyor.', createdAt: now - 6 * D, usefulBy: ['u6'] },
  ].map((t) => ({ status: 'active', sample: true, ...t }));
}

/** Öğrencilerin fiyat bildirimleri: 1 = cebe uygun, 2 = orta, 3 = pahalı. */
export function priceReports(now) {
  const D = 86400000;
  const rows = {
    carsilokanta: [['u4', 1], ['u5', 1], ['u7', 1], ['u8', 2]],
    durumcu: [['u6', 1], ['u8', 1], ['u5', 1]],
    firin: [['u4', 1], ['u8', 1], ['u6', 1]],
    yemekhane: [['u4', 1], ['u5', 1], ['u6', 1], ['u7', 1]],
    manti: [['u4', 2], ['u5', 2], ['u8', 1]],
    pide: [['u5', 2], ['u7', 2], ['u6', 2]],
    vegan: [['u8', 2], ['u4', 3]],
    balik: [['u7', 3], ['u5', 3], ['u4', 3]],
    noktakahve: [['u8', 2], ['u4', 2], ['u6', 2]],
    caybahcesi: [['u7', 1], ['u5', 1], ['u6', 1]],
    tostcu: [['u4', 1], ['u7', 1]],
    ekomarket: [['u6', 1], ['u8', 1], ['u5', 1]],
    corba: [['u5', 1], ['u6', 2], ['u7', 1]],
  };
  const out = [];
  let i = 0;
  for (const [placeId, list] of Object.entries(rows)) for (const [userId, level] of list) out.push({ placeId, userId, level, at: now - ((i++ * 5) % 30 + 1) * D, sample: true });
  return out;
}

/** Bekleyen örnek bilgi düzeltmesi: moderatör kuyruğunda görünür. */
export function fixes(now) {
  return [{ id: 'fx1', sample: true, placeId: 'manti', reporterId: 'u4', field: 'hours', note: 'Artık pazartesi günleri de kapalı, kapıda yazıyor.', status: 'open', createdAt: now - 20 * 3600000 }];
}

/* ---------- Örnek kampüs binaları (3B görünüm ve bina rehberi) ---------- */
// Altlık çizimindeki bina dikdörtgenleri; adlar ve bölümler hayalidir.
const CAMPUS_DEFS = [
  ['ornek-kutuphane', 'Merkez Kütüphane', 'Kütüphane', 'idari', 4, [], ['Sessiz çalışma katları', 'Grup odaları']],
  ['ornek-yemekhane', 'Merkez Yemekhane', 'Yemekhane', 'yemek', 2, [], ['Öğle ve akşam tabldot']],
  ['ornek-ogrenci', 'Öğrenci Merkezi', 'Öğr. Merkezi', 'kultur', 3, [], ['Kulüp odaları', 'Kayıp eşya bürosu', 'Çok amaçlı salon']],
  ['ornek-muhendislik', 'Mühendislik Fakültesi', 'Mühendislik', 'fakulte', 5, ['Bilgisayar Mühendisliği', 'Elektrik-Elektronik Mühendisliği', 'Makine Mühendisliği', 'İnşaat Mühendisliği'], ['Dekanlık', 'Kantin (zemin kat)']],
  ['ornek-fen', 'Fen-Edebiyat Fakültesi', 'Fen-Edebiyat', 'fakulte', 4, ['Matematik', 'Fizik', 'Kimya', 'Biyoloji', 'Tarih', 'Psikoloji'], ['Dekanlık']],
  ['ornek-mediko', 'Mediko', 'Mediko', 'saglik', 2, [], ['Pratisyen hekim', 'Hemşirelik hizmeti']],
  ['ornek-rektorluk', 'Rektörlük', 'Rektörlük', 'idari', 4, [], ['Öğrenci İşleri (giriş kat)']],
  ['ornek-spor', 'Spor Salonu', 'Spor', 'spor', 2, [], ['Fitness', 'Kapalı saha']],
  ['ornek-iibf', 'İktisadi ve İdari Bilimler Fakültesi', 'İİBF', 'fakulte', 4, ['İktisat', 'İşletme', 'Kamu Yönetimi', 'Uluslararası İlişkiler'], ['Dekanlık']],
  ['ornek-egitim', 'Eğitim Fakültesi', 'Eğitim', 'fakulte', 3, ['Sınıf Öğretmenliği', 'İngilizce Öğretmenliği', 'Rehberlik ve Psikolojik Danışmanlık'], ['Dekanlık']],
];

export function campusGeo() {
  const rects = basemap().buildings;
  const walk = STREETS.find((s) => s.rank === 4);
  return {
    source: { name: 'Avlu örnek çizimi', license: null, attribution: 'Örnek veri' },
    buildings: rects.map((poly, i) => ({ id: CAMPUS_DEFS[i][0], name: null, kind: 'diger', levels: 2, estimated: true, poly })),
    paths: walk ? [{ kind: 'footway', width: 4, name: walk.name, pts: walk.path }] : [],
    areas: basemap().parks.map((p) => ({ kind: 'green', name: p.name, poly: p.poly })),
  };
}

export const CAMPUS_INFO = {
  note: 'Örnek veri: hayali bir kampüsün binaları. Gerçek kampüste bina tabanları OpenStreetMap\'ten, bölümler okulun listesinden gelir.',
  unitsVerified: false,
  buildings: Object.fromEntries(CAMPUS_DEFS.map(([id, name, short, kind, levels, units, services]) => [id, { name, short, kind, levels, units, services }])),
};
