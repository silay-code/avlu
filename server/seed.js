/*
 * ÖRNEK VERİ. Gerçek öğrenci, etkinlik veya duyuru içermez.
 * Tarihler çalıştırma anına göre hesaplanır; böylece prototip her açıldığında "yaklaşan" etkinlikler görünür.
 *
 * Yoklama (shared/checkin.js): Elif Kaya, Yazılım Kulübü görevlisidir ve üç örneği de o yönetir:
 *   "Gece Kodlama Maratonu"  büyük, sürüyor: giriş kodunu yansıtır
 *   "Kod Okuma Buluşması"    küçük, sürüyor: öğrencilerin QR kodunu okutur
 *   "Açık Kaynak Atölyesi"   büyük, bitti: yoklama sonuçlarını değerlendirip kesinleştirir
 * Mert Demir, Öğrenci Konseyi moderatörüdür.
 */
import { newSecret } from '../shared/checkin.js';
import * as civar from './civar-data.js';

/** Örnek verinin yapısı değişince artar; sunucu eski sürümdeki demo verisini yeniden oluşturur. */
export const SEED_VERSION = 13;

const H = 3600000, D = 24 * H, M = 60000;

export function seed(now, sha256) {
  const at = (days, hour = 0, min = 0) => {
    const d = new Date(now + days * D); d.setHours(hour, min, 0, 0); return d.getTime();
  };

  const users = [
    { id: 'u1', firstName: 'Deniz', lastName: 'Aydın', studentNo: '2025001', dept: 'Mimarlık', year: 1, demo: true, demoNote: 'İki günlük hesap. Takas henüz kilitli.', createdAt: now - 2 * D, verified: true },
    { id: 'u2', firstName: 'Elif', lastName: 'Kaya', studentNo: '2023114', dept: 'Bilgisayar Mühendisliği', year: 3, demo: true, demoNote: 'Yazılım Kulübü görevlisi: kulübün etkinliklerinde yoklama alır ve sonuçları kesinleştirir. Takas teklifi verebilir, ilan açamaz.', organizes: ['Yazılım Kulübü'], createdAt: now - 41 * D, verified: true },
    { id: 'u3', firstName: 'Mert', lastName: 'Demir', studentNo: '2022087', dept: 'İktisat', year: 4, demo: true, demoNote: 'Öğrenci Konseyi moderatörü: şikâyetleri inceler, Konsey adına duyuru yayımlar. Tüm özellikler açık.', roles: ['moderator', 'duyuru_yayinci'], publishesAs: 'Öğrenci Konseyi', createdAt: now - 400 * D, verified: true },
    { id: 'u4', firstName: 'Zeynep', lastName: 'Arslan', studentNo: '2024031', dept: 'Moleküler Biyoloji', year: 2, createdAt: now - 200 * D, verified: true },
    { id: 'u5', firstName: 'Can', lastName: 'Yıldız', studentNo: '2023205', dept: 'Elektrik-Elektronik Müh.', year: 3, createdAt: now - 300 * D, verified: true },
    { id: 'u6', firstName: 'Ayşe', lastName: 'Şahin', studentNo: '2025044', dept: 'Psikoloji', year: 1, createdAt: now - 20 * D, verified: true },
    { id: 'u7', firstName: 'Emre', lastName: 'Koç', studentNo: '2022150', dept: 'Matematik', year: 4, createdAt: now - 500 * D, verified: true },
    { id: 'u8', firstName: 'Selin', lastName: 'Öztürk', studentNo: '2024099', dept: 'Endüstri Mühendisliği', year: 2, createdAt: now - 150 * D, verified: true },
    // Ana kampüs dışındaki yerleşkeden bir öğrenci: Civar'ın Kampüs bölümü Teknik Bilimler MYO ile açılır.
    { id: 'u12', firstName: 'Kaan', lastName: 'Erdem', studentNo: '2026071', dept: 'Bilgisayar Programcılığı', year: 1, demo: true, demoNote: 'Denizli Teknik Bilimler MYO öğrencisi: Civar\'ın Kampüs bölümü kendi yerleşkesiyle açılır.', createdAt: now - 9 * D, verified: true },
    // Yetkili: öğrenci değil, okulun görevlendirdiği personel. Görev verir.
    { id: 'u9', firstName: 'Hülya', lastName: 'Tekin', email: 'ogrenci.isleri@ornek.edu.tr', dept: 'Öğrenci İşleri', demo: true, demoNote: 'Yetkili (Öğrenci İşleri): moderatör, duyuru yayıncısı ve kulüp görevlisi atar.', roles: ['yetkili'], createdAt: now - 900 * D, verified: true },
    { id: 'u10', firstName: 'Burak', lastName: 'Çelik', studentNo: '2026012', dept: 'Makine Mühendisliği', year: 1, createdAt: now - 3 * H, verified: true },
    { id: 'u11', firstName: 'Ece', lastName: 'Yalçın', studentNo: '2026048', dept: 'Hemşirelik', year: 1, createdAt: now - 26 * H, verified: true },
  ].map((u) => ({ email: `${u.studentNo}@ogrenci.ornek.edu.tr`, interests: [], follows: [], roles: [], organizes: [], ...u }));
  users[0].interests = ['Fotoğraf', 'Maket']; users[0].follows = ['Akademik takvim', 'Ulaşım'];
  users[1].interests = ['Yazılım', 'Fotoğraf']; users[1].follows = ['Akademik takvim', 'Kütüphane'];
  users[2].interests = ['Ekonomi', 'Münazara', 'Bisiklet']; users[2].follows = ['Burs', 'Ulaşım', 'Genel'];

  let n = 0;
  const ev = (o) => {
    n += 1;
    return { id: 'e' + n, slug: o.slug, featured: false, capacity: null, ...o, checkinSecret: newSecret() };
  };
  const events = [
    ev({ slug: 'gece-kodlama', title: 'Gece Kodlama Maratonu', org: 'Yazılım Kulübü', category: 'Kulüp', startsAt: now - 40 * M, endsAt: now + 5 * H, place: 'Mühendislik Fakültesi, Z-12', capacity: 80, featured: true, size: 'buyuk', checkRadius: 150,
      summary: 'Sabaha kadar kendi projen üzerinde çalış; mentörler masa masa geziyor, çorba gece yarısı.',
      art: { ink: 'pink', shape: 'grid', word: 'GECE' } }),
    ev({ slug: 'yeni-yil-konseri', title: 'Yeni Yıl Konseri', org: 'Öğrenci Konseyi', category: 'Kültür', startsAt: at(1, 19), endsAt: at(1, 22), place: 'Amfi Tiyatro', capacity: 1200, featured: true,
      summary: 'Kampüs gruplarının ardından sürpriz bir konuk. Giriş öğrenci kimliğiyle.',
      art: { ink: 'yellow', shape: 'sun', word: 'MÜZİK' } }),
    ev({ slug: 'cv-atolyesi', title: 'CV ve LinkedIn Atölyesi', org: 'Kariyer Merkezi', category: 'Kariyer', startsAt: at(1, 13), endsAt: at(1, 15), place: 'Kütüphane Seminer Salonu', capacity: 40,
      summary: 'Getirdiğin CV üzerinden birebir geri bildirim. Yer sınırlı.',
      art: { ink: 'blue', shape: 'stripes', word: 'CV' } }),
    ev({ slug: 'satranc', title: 'Satranç Turnuvası', org: 'Satranç Kulübü', category: 'Kulüp', startsAt: at(2, 14), endsAt: at(2, 18), place: 'Öğrenci Merkezi, 2. kat', capacity: 64,
      summary: 'İsviçre sistemi, 5 tur. Başlangıç seviyesi için ayrı grup var.',
      art: { ink: 'green', shape: 'checker', word: 'ŞAH' } }),
    ev({ slug: 'kuantum-semineri', title: 'Kuantum Hesaplamaya Giriş', org: 'Fizik Bölümü', category: 'Akademik', startsAt: at(3, 15), endsAt: at(3, 17), place: 'Fen Fakültesi, B-201',
      summary: 'Konuk araştırmacıdan, matematik bilgisi gerektirmeyen bir giriş semineri.',
      art: { ink: 'blue', shape: 'orbit', word: 'QUBIT' } }),
    ev({ slug: 'camlik-temizligi', title: 'Çamlık Temizliği', org: 'Doğa Topluluğu', category: 'Gönüllülük', startsAt: at(4, 9), endsAt: at(4, 13), place: 'Buluşma: Ana kapı servis durağı', capacity: 50,
      summary: 'Eldiven ve çuval bizden. Servis 09.00\'da kalkıyor.',
      art: { ink: 'green', shape: 'wave', word: 'DOĞA' } }),
    ev({ slug: 'futbol-final', title: 'Fakülteler Arası Futbol Finali', org: 'Spor Birimi', category: 'Spor', startsAt: at(4, 17), endsAt: at(4, 19), place: 'Kampüs Stadı',
      summary: 'Mühendislik ve İktisat finalde. Tribün herkese açık.',
      art: { ink: 'pink', shape: 'ball', word: 'FİNAL' } }),
    ev({ slug: 'film-gecesi', title: 'Kış Film Gecesi', org: 'Sinema Kulübü', category: 'Kültür', startsAt: at(5, 20, 30), endsAt: at(5, 23), place: 'Kongre Merkezi',
      summary: 'Salonda, sıcak çay eşliğinde. Film oylaması kulübün sayfasında.',
      art: { ink: 'yellow', shape: 'arch', word: 'FİLM' } }),
    ev({ slug: 'staj-gunleri', title: 'Staj Günleri', org: 'Kariyer Merkezi', category: 'Kariyer', startsAt: at(6, 10), endsAt: at(6, 17), place: 'Kongre Merkezi', featured: true,
      summary: '30\'dan fazla kurum, yaz stajı başvuruları yerinde.',
      art: { ink: 'blue', shape: 'grid', word: 'STAJ' } }),
    ev({ slug: 'kan-bagisi', title: 'Kan Bağışı Kampanyası', org: 'Sağlık Merkezi', category: 'Gönüllülük', startsAt: at(7, 10), endsAt: at(7, 16), place: 'Mediko önü',
      summary: 'Bağış öncesi kahvaltı yapmış ol. Kimlik kartını unutma.',
      art: { ink: 'pink', shape: 'drop', word: 'KAN' } }),
    ev({ slug: 'munazara', title: 'Münazara Ligi: Çeyrek Final', org: 'Münazara Kulübü', category: 'Kulüp', startsAt: at(8, 18), endsAt: at(8, 21), place: 'Hukuk Fakültesi, Konferans Salonu',
      summary: 'Önerge son anda açıklanacak. İzleyiciler oylamaya katılabilir.',
      art: { ink: 'green', shape: 'stripes', word: 'SÖZ' } }),
    ev({ slug: 'yoga', title: 'Sabah Yogası', org: 'Spor Birimi', category: 'Spor', startsAt: at(9, 8), endsAt: at(9, 9), place: 'Spor Salonu, Stüdyo 2', capacity: 25,
      summary: 'Mat salonda var. Başlangıç seviyesi.',
      art: { ink: 'yellow', shape: 'sun', word: 'NEFES' } }),
    // geçmiş etkinlikler: puan geçmişinin kaynağı
    ev({ slug: 'kampus-turu', title: 'Yeni Öğrenci Kampüs Turu', org: 'Öğrenci Konseyi', category: 'Kulüp', startsAt: now - 30 * D, endsAt: now - 30 * D + 2 * H, place: 'Ana kapı', art: { ink: 'pink', shape: 'arch', word: 'TUR' } }),
    ev({ slug: 'bilim-sohbet', title: 'Bilim Sohbetleri', org: 'Fen Fakültesi', category: 'Akademik', startsAt: now - 12 * D, endsAt: now - 12 * D + 2 * H, place: 'Fen Fakültesi', art: { ink: 'blue', shape: 'orbit', word: 'BİLİM' } }),
    ev({ slug: 'fidan', title: 'Fidan Dikimi', org: 'Doğa Topluluğu', category: 'Gönüllülük', startsAt: now - 6 * D, endsAt: now - 6 * D + 3 * H, place: 'Kuzey kampüs', art: { ink: 'green', shape: 'wave', word: 'FİDAN' } }),
    // Yoklama örnekleri (Yazılım Kulübü)
    ev({ slug: 'kod-okuma', title: 'Kod Okuma Buluşması', org: 'Yazılım Kulübü', category: 'Kulüp', startsAt: now - 20 * M, endsAt: now + 5 * H, place: 'Kütüphane Seminer Salonu', capacity: 25, size: 'kucuk',
      summary: 'Açık kaynak bir projeyi birlikte okuyup tartışıyoruz. Bilgisayar getirmen gerekmez.',
      art: { ink: 'blue', shape: 'stripes', word: 'OKU' } }),
    ev({ slug: 'acik-kaynak', title: 'Açık Kaynak Atölyesi', org: 'Yazılım Kulübü', category: 'Kulüp', startsAt: now - 4 * H, endsAt: now - H, place: 'Mühendislik Fakültesi, Z-12', capacity: 120, size: 'buyuk', checkRadius: 150,
      summary: 'İlk katkını adım adım birlikte gönderiyoruz.',
      art: { ink: 'green', shape: 'grid', word: 'AÇIK' } }),
  ];

  // Biten atölyenin yoklaması: otomatik onaylı, onay bekleyen ve işaretli satırlar.
  let ai = 0;
  const A = (userId, entryMin, exitMin, entryLoc, exitLoc, flags = []) => {
    const locs = [entryLoc, exitLoc].filter(Boolean);
    const loc = ['disinda', 'verilmedi', 'icinde'].find((v) => locs.includes(v));
    const auto = loc === 'icinde' && !flags.length;
    return { id: 'at' + (++ai), eventId: 'e17', userId, method: 'kod', status: auto ? 'approved' : 'pending', auto, entryAt: now - 4 * H + entryMin * M, entryLoc, loc, flags,
      ...(exitMin != null ? { exitAt: now - 4 * H + exitMin * M, exitLoc } : {}) };
  };
  const attendances = [
    A('u4', 3, 172, 'icinde', 'icinde'),
    A('u12', 5, null, 'icinde'),
    A('u1', 6, 174, 'verilmedi', 'verilmedi'),
    A('u6', 9, null, 'icinde', null, ['ayni_cihaz']),
    A('u8', 10, null, 'icinde', null, ['ayni_cihaz']),
    A('u7', 171, 173, 'icinde', 'icinde', ['kisa_sure']),
    A('u5', 14, 176, 'disinda', 'disinda', ['alan_disi']),
  ];

  const announcements = [
    { id: 'a1', title: 'Final sınav programı yayımlandı', category: 'Akademik takvim', importance: 'kritik', source: 'Öğrenci İşleri', publishedAt: now - 5 * H, until: at(14),
      body: 'Dönem sonu sınav programı öğrenci bilgi sistemine yüklendi. Çakışan sınavın varsa 3 iş günü içinde bölüm sekreterliğine dilekçe ver.' },
    { id: 'a2', title: 'Ring seferleri hafta sonu değişiyor', category: 'Ulaşım', importance: 'onemli', source: 'İdari İşler', publishedAt: now - 26 * H, until: at(3),
      body: 'Cumartesi ve pazar günleri ring seferleri 30 dakikada bir, ilk sefer 08.30\'da. Kuzey kampüs durağı geçici olarak spor salonu önüne taşındı.' },
    { id: 'a3', title: 'Kütüphane sınav döneminde 24 saat açık', category: 'Kütüphane', importance: 'onemli', source: 'Kütüphane', publishedAt: now - 2 * D, until: at(20),
      body: 'Sınav dönemi boyunca merkez kütüphane kesintisiz açık. Gece 00.00\'dan sonra girişte öğrenci kartı okutulması gerekiyor.' },
    { id: 'a4', title: 'Burs başvuruları için son gün cuma', category: 'Burs', importance: 'onemli', source: 'Burs Ofisi', publishedAt: now - 3 * D, until: at(2, 17),
      body: 'Başarı ve ihtiyaç burslarına başvurular cuma 17.00\'de kapanıyor. Gelir belgesi eksik olan başvurular değerlendirmeye alınmıyor.' },
    { id: 'a5', title: 'Yemekhanede vejetaryen menü her gün', category: 'Yemekhane', importance: 'bilgi', source: 'Beslenme Birimi', publishedAt: now - 4 * D,
      body: 'Öğle ve akşam yemeğinde her gün bir vejetaryen ana yemek seçeneği sunuluyor. Haftalık menü yemekhane girişinde.' },
    { id: 'a6', title: 'Mediko\'da grip aşısı randevuları açıldı', category: 'Sağlık', importance: 'bilgi', source: 'Sağlık Merkezi', publishedAt: now - 5 * D,
      body: 'Randevular sağlık merkezinin telefonundan veya bankosundan alınabiliyor. Aşı öğrenciler için ücretsiz.' },
    { id: 'a7', title: 'Ders kayıtlarında danışman onayı süresi uzatıldı', category: 'Akademik takvim', importance: 'bilgi', source: 'Öğrenci İşleri', publishedAt: now - 7 * D,
      body: 'Danışman onayları için son tarih bir hafta uzatıldı. Onayı bekleyen derslerin sistemde sarı görünüyor.' },
    { id: 'a8', title: 'Kampüs içi bisiklet park alanları genişletildi', category: 'Ulaşım', importance: 'bilgi', source: 'İdari İşler', publishedAt: now - 9 * D,
      body: 'Kütüphane ve öğrenci merkezi önüne 120 yeni park yeri eklendi. Kilitsiz bırakılan bisikletler haftalık olarak toplanıyor.' },
    { id: 'a9', title: 'Kayıp eşya bürosu yer değiştirdi', category: 'Genel', importance: 'bilgi', source: 'Güvenlik', publishedAt: now - 11 * D,
      body: 'Kayıp eşya bürosu artık öğrenci merkezinin giriş katında. Çalışma saatleri hafta içi 09.00 ile 17.00 arası.' },
    { id: 'a10', title: 'Isıtma sisteminde planlı bakım', category: 'Genel', importance: 'onemli', source: 'Yapı İşleri', publishedAt: now - 1 * D, until: at(1, 12),
      body: 'Yarın 08.00 ile 12.00 arasında B ve C bloklarında ısıtma kapalı olacak. Dersler planlandığı gibi yapılacak.' },
  ];

  const listings = [
    { id: 'l1', ownerId: 'u4', title: 'Campbell Biyoloji, 11. baskı', category: 'Kitap', condition: 'İyi', wants: 'Organik kimya kitabı ya da kahve', desc: 'Birkaç sayfada kurşun kalem notu var, silinebilir.', art: { icon: 'book' }, createdAt: now - 3 * H },
    { id: 'l2', ownerId: 'u5', title: 'Bilimsel hesap makinesi', category: 'Ders materyali', condition: 'Yeni gibi', wants: 'USB-C kulaklık', desc: 'Sınavlarda kullanımı serbest model. Kılıfıyla birlikte.', art: { icon: 'calc' }, createdAt: now - 9 * H },
    { id: 'l3', ownerId: 'u3', title: 'Masa lambası', category: 'Yurt ve ev', condition: 'İyi', wants: 'Her şeye açığım', desc: 'Sıcak ışıklı, kıskaçlı. Yurt odasına uygun.', art: { icon: 'lamp' }, createdAt: now - 20 * H },
    { id: 'l4', ownerId: 'u7', title: 'Lineer Cebir ders notları (basılı)', category: 'Ders materyali', condition: 'Kullanılmış', wants: 'Bir çay', desc: 'MAT 201 için tüm dönem, ciltli.', art: { icon: 'book' }, createdAt: now - 1.5 * D },
    { id: 'l5', ownerId: 'u8', title: 'Şarj kablosu seti', category: 'Elektronik', condition: 'Yeni gibi', wants: 'Kitap ayracı, defter', desc: 'USB-C ve Lightning, ikişer adet.', art: { icon: 'cable' }, createdAt: now - 2 * D },
    { id: 'l6', ownerId: 'u6', title: 'Saksıda sukulent', category: 'Yurt ve ev', condition: 'Yeni gibi', wants: 'Başka bir bitki', desc: 'Az su ister, odayı şenlendirir.', art: { icon: 'plant' }, createdAt: now - 2.5 * D },
    { id: 'l7', ownerId: 'u5', title: 'Voleybol topu', category: 'Spor', condition: 'Kullanılmış', wants: 'Badminton raketi', desc: 'Havası yeni basıldı.', art: { icon: 'ball' }, createdAt: now - 3 * D },
    { id: 'l8', ownerId: 'u4', title: 'Kablolu kulaklık', category: 'Elektronik', condition: 'İyi', wants: 'Kütüphane için kulak tıkacı ve bir tatlı', desc: 'Mikrofonlu, 3.5 mm.', art: { icon: 'headphones' }, createdAt: now - 4 * D },
    // Kurallara aykırı örnek ilan: moderasyon kuyruğunda şikâyetli görünür.
    { id: 'l9', ownerId: 'u5', title: 'Ödev ve proje yaptırılır', category: 'Diğer', condition: 'Yeni gibi', wants: 'Ücret karşılığı, mesaj atın', desc: 'Her dersten ödev yapılır, fiyat konuşulur.', art: { icon: 'box' }, createdAt: now - 6 * H },
  ].map((l) => ({ status: 'open', ...l }));

  // Takas akışlarını göstermek için bekleyen teklifler:
  // Mert'in masa lambasına iki teklif (kabul / reddet), Elif'in voleybol topuna teklifi (geri çekme).
  const offers = [
    { id: 'o1', listingId: 'l3', fromId: 'u4', message: 'Kablolu kulaklığımı verebilirim, yarın öğlen kütüphanedeyim.', createdAt: now - 5 * H },
    { id: 'o2', listingId: 'l3', fromId: 'u8', message: 'Bir defter ve kitap ayracı seti önerebilirim. Hafta içi her gün kampüsteyim.', createdAt: now - 2 * H },
    { id: 'o3', listingId: 'l7', fromId: 'u2', message: 'Badminton raketim var, cuma spor salonunda buluşabiliriz.', createdAt: now - 1 * D },
  ].map((o) => ({ status: 'pending', confirmedBy: [], ...o }));

  const reports = [
    { id: 'rp1', targetType: 'listing', targetId: 'l9', ownerId: 'u5', reporterId: 'u7', reason: 'ucretli', note: 'Takas alanında ücretli ödev hizmeti veriliyor.', createdAt: now - 3 * H },
    { id: 'rp2', targetType: 'listing', targetId: 'l9', ownerId: 'u5', reporterId: 'u8', reason: 'kopya', note: '', createdAt: now - 1 * H },
  ].map((r) => ({ status: 'open', ...r }));

  const posts = [
    { id: 'p1', type: 'yardim', authorId: 'u6', course: 'İstatistik', title: 'Hipotez testlerinde p değerini yorumlayamıyorum', body: 'Ödevde iki örneklem t testi var. Sonucu buldum ama hipotezi reddetmeli miyim emin değilim. 20 dakikalık bir anlatım yeter.', createdAt: now - 25 * M },
    { id: 'p2', type: 'soru', authorId: 'u1', course: 'Statik', title: 'Kafes sistemlerde düğüm noktası yöntemi mi kesim yöntemi mi?', body: 'Hangi durumda hangisini seçmek daha hızlı oluyor? Sınavda zaman yetmiyor.', createdAt: now - 2 * H },
    { id: 'p3', type: 'calisma', authorId: 'u2', course: 'Veri Yapıları', title: 'Final öncesi haftada iki akşam çalışma grubu', body: 'Ağaçlar ve graf algoritmaları üzerinden soru çözeceğiz. 4 kişiye kadar.', meet: 'Salı ve perşembe 19.00, kütüphane grup odası 3', createdAt: now - 5 * H },
    { id: 'p4', type: 'not', authorId: 'u7', course: 'Lineer Cebir', title: 'Öz değer ve öz vektör özet notu', body: 'Tanımlar, köşegenleştirme adımları ve çözümlü 6 örnek. İki sayfa.', createdAt: now - 1 * D, usefulBy: ['u4', 'u5', 'u8'] },
    { id: 'p5', type: 'yardim', authorId: 'u8', course: 'Python', title: 'Pandas ile iki tabloyu birleştirirken satırlar çoğalıyor', body: 'merge sonrası satır sayısı ikiye katlanıyor. Anahtar sütunda tekrar var sanırım ama nasıl temizleyeceğimi bilmiyorum.', createdAt: now - 3 * H },
    { id: 'p6', type: 'soru', authorId: 'u4', course: 'Organik Kimya', title: 'SN1 ve SN2 tepkimelerini ayırt etmek için kısa yol', body: 'Substrat, nükleofil ve çözücüye bakarak hızlı karar vermenin bir yolu var mı?', createdAt: now - 7 * H },
    { id: 'p7', type: 'not', authorId: 'u2', course: 'Ayrık Matematik', title: 'Tümevarım ispatları için şablon', body: 'Sık yapılan hatalarla birlikte adım adım ispat şablonu.', createdAt: now - 3 * D, usefulBy: ['u1'] },
    { id: 'p8', type: 'calisma', authorId: 'u3', course: 'Makroekonomi', title: 'IS-LM modeli tekrar grubu', body: 'Geçmiş yılların sorularını birlikte çözüyoruz.', meet: 'Cumartesi 14.00, İİBF kantini', createdAt: now - 1 * D },
    { id: 'p9', type: 'yardim', authorId: 'u5', course: 'Devre Analizi', title: 'Thevenin eşdeğerini bulurken bağımlı kaynak', body: 'Bağımlı kaynak olduğunda test kaynağı yöntemi nasıl uygulanıyor?', createdAt: now - 4 * D, status: 'resolved', resolvedResponseId: 'r4' },
    { id: 'p10', type: 'yardim', authorId: 'u1', course: 'Teknik Çizim', title: 'AutoCAD\'de katmanlar yazdırırken kayboluyor', body: 'Çıktıda bazı katmanlar görünmüyor. Ayarlara baktım ama bulamadım.', createdAt: now - 50 * M },
  ].map((p) => ({ status: 'open', usefulBy: [], ...p }));

  const responses = [
    { id: 'r1', postId: 'p2', authorId: 'u7', body: 'Tek bir elemanın kuvveti soruluyorsa kesim yöntemi çok daha hızlı. Tüm elemanlar isteniyorsa düğüm noktası.', createdAt: now - 90 * M },
    { id: 'r2', postId: 'p1', authorId: 'u2', body: 'Bu akşam kütüphanedeyim, 20.00 gibi uğrarsan birlikte bakarız.', createdAt: now - 10 * M },
    { id: 'r3', postId: 'p6', authorId: 'u8', body: 'Üçüncül substrat ve protik çözücü gördüğünde önce SN1\'i düşün. Birincil ve güçlü nükleofil varsa SN2.', createdAt: now - 6 * H },
    { id: 'r4', postId: 'p9', authorId: 'u2', body: 'Bağımsız kaynakları söndür, uçlara 1 A test kaynağı bağla ve gerilimi bul; V/1A Thevenin direncin.', createdAt: now - 3.8 * D },
    { id: 'r5', postId: 'p5', authorId: 'u3', body: 'Birleştirmeden önce sağ tabloda drop_duplicates(subset="anahtar") dene; validate="one_to_one" ile de kontrol edebilirsin.', createdAt: now - 2 * H },
  ];

  // Etkinliklerin altındaki konuşmalar: soru, birlikte gitmek için arkadaş arayışı, düzenleyenin yanıtı.
  const eventMessages = [
    { id: 'm1', eventId: 'e1', authorId: 'u1', kind: 'soru', body: 'Gece yarısından sonra gelsem içeri girebilir miyim? Dersten geç çıkıyorum.', createdAt: now - 2 * H },
    { id: 'm2', eventId: 'e1', authorId: 'u2', kind: 'mesaj', replyTo: 'm1', replyParent: 'm1', body: 'Evet, kapı 02.00\'ye kadar açık. Girişte öğrenci kartın yeterli.', createdAt: now - 100 * M },
    { id: 'm3', eventId: 'e2', authorId: 'u6', kind: 'birlikte', body: 'Konsere tek gitmek istemiyorum. Psikoloji birinci sınıflardan giden var mı?', createdAt: now - 5 * H },
    { id: 'm4', eventId: 'e2', authorId: 'u4', kind: 'mesaj', replyTo: 'm3', replyParent: 'm3', body: 'Ben de gidiyorum. 18.30\'da kütüphane önünde buluşup birlikte yürüyebiliriz.', createdAt: now - 4 * H },
    { id: 'm5', eventId: 'e3', authorId: 'u8', kind: 'soru', body: 'CV\'yi çıktı olarak mı getirmek gerekiyor, yoksa bilgisayarda göstermek yeterli mi?', createdAt: now - 20 * H },
  ];

  // Puan geçmişi: puanlar yalnızca bu kayıtların toplamıdır.
  let li = 0;
  const L = (userId, rule, ref, points, daysAgo, pairWith = null) => ({ id: 'g' + (++li), userId, rule, ref, points, pairWith, at: now - daysAgo * D, note: null });
  const ledger = [
    L('u1', 'task', 'profile', 5, 1.5), L('u1', 'task', 'follow', 5, 1.4),
    L('u2', 'task', 'profile', 5, 40), L('u2', 'task', 'follow', 5, 40), L('u2', 'event_checkin', 'e13', 10, 30), L('u2', 'event_checkin', 'e14', 10, 12), L('u2', 'task', 'first_event', 10, 30),
    L('u2', 'help_resolved', 'p9', 30, 3.7, 'u5'), L('u2', 'task', 'first_help', 10, 3.7),
    L('u3', 'task', 'profile', 5, 380), L('u3', 'task', 'follow', 5, 380), L('u3', 'task', 'first_event', 10, 300),
    L('u3', 'event_checkin', 'e13', 10, 30), L('u3', 'event_checkin', 'e14', 10, 12), L('u3', 'event_checkin', 'e15', 10, 6),
    L('u3', 'help_resolved', 'x1', 30, 60, 'u6'), L('u3', 'help_resolved', 'x2', 30, 45, 'u4'), L('u3', 'task', 'first_help', 10, 60),
    L('u3', 'answer_accepted', 'x3', 10, 20, 'u8'), L('u3', 'answer_accepted', 'x4', 10, 14, 'u1'),
    L('u3', 'note_useful', 'x5', 8, 50), L('u3', 'note_useful', 'x6', 8, 25),
    L('u3', 'swap_completed', 'x7', 10, 70, 'u5'), L('u3', 'swap_completed', 'x8', 10, 33, 'u7'),
    L('u3', 'help_resolved', 'x9', 30, 9, 'u5'), L('u3', 'answer_accepted', 'x10', 10, 4, 'u6'),
    L('u7', 'note_useful', 'p4', 8, 0.5),
    // Defter denetiminde görünmesi için: iki öğrenci birbirinin cevabını sık sık kabul ediyor.
    L('u8', 'answer_accepted', 'x11', 10, 6, 'u4'), L('u4', 'answer_accepted', 'x12', 10, 5, 'u8'),
    L('u8', 'answer_accepted', 'x13', 10, 3, 'u4'), L('u4', 'answer_accepted', 'x14', 10, 2, 'u8'),
  ];

  // Öğrenci etkinliği önerisi: Mert (moderatör) Moderasyon sayfasında yayımlayıp ya da reddedip deneyebilir.
  const eventProposals = [
    { id: 'ep1', status: 'pending', proposedBy: 'u7', createdAt: now - 5 * H, title: 'Matematik Kafesi: Bulmaca Akşamı', category: 'Akademik',
      org: 'Matematik öğrencileri', place: 'Öğrenci Merkezi, 2. kat', startsAt: at(3, 18), endsAt: at(3, 20), capacity: 25, size: 'kucuk',
      summary: 'Masa masa mantık ve olasılık bulmacaları. Çözümleri birlikte tartışıyoruz; matematik bölümünden olmak gerekmez.',
      art: { ink: 'blue', shape: 'checker', word: 'BULMACA' } },
  ];

  // Bildirimler: Mert'in zilinde masa lambasına gelen iki teklif okunmamış görünür.
  const notifications = [
    { id: 'n1', userId: 'u3', kind: 'swap', text: 'Zeynep A., "Masa lambası" ilanına teklif verdi.', link: '/takas/l3', at: now - 5 * H, read: false },
    { id: 'n2', userId: 'u3', kind: 'swap', text: 'Selin Ö., "Masa lambası" ilanına teklif verdi.', link: '/takas/l3', at: now - 2 * H, read: false },
  ];

  // seededAt: örnek tarihler bu ana göre hesaplandı; sunucu eskiyen demo verisini buna bakarak yeniler.
  return { seededAt: now, seedVersion: SEED_VERSION, users, events, attendances, announcements, listings, offers, reports, posts, responses, eventMessages, eventProposals, notifications, ledger, rsvps: [
    { eventId: 'e2', userId: 'u2', at: now - D }, { eventId: 'e9', userId: 'u3', at: now - D }, { eventId: 'e1', userId: 'u4', at: now - 3 * H },
    { eventId: 'e2', userId: 'u4', at: now - 4 * H }, { eventId: 'e2', userId: 'u6', at: now - 5 * H },
    ...attendances.map((a) => ({ eventId: a.eventId, userId: a.userId, at: a.entryAt })),
  ], sessions: [], rate: {},
  // Civar: öğrencilerin katkıları. Altlık çizimi ve tarife depoda değil, sunucu açılırken yüklenir.
  places: civar.places(now), placeSuggestions: civar.suggestions(now), placeTips: civar.tips(now),
  placePrices: civar.priceReports(now), placeFixes: civar.fixes(now) };
}
