# Avlu

Öğrencilerin etkinlikleri keşfettiği, birbirine yardım ettiği, kullanmadığı eşyaları takasladığı, okul duyurularını takip ettiği ve kampüsün çevresini (yemek, kahve, günlük ihtiyaçlar, ulaşım) keşfettiği dijital kampüs alanı.

> 🔗 **Sunucusuz önizleme:** [silay-code.github.io/avlu_preview](https://silay-code.github.io/avlu_preview/) (kurallar tarayıcıda, örnek verilerle çalışır; sayfa yenilenince sıfırlanır)

![Avlu ana sayfa: etkinlik afişleri ipte asılı](docs/screenshots/home.png)

| Civar | Takas |
| --- | --- |
| ![Civar: kampüs çevresi haritası](docs/screenshots/civar.png) | ![Takas](docs/screenshots/takas.png) |
| **Etkinlikler** | **Duyurular** |
| ![Etkinlikler](docs/screenshots/etkinlikler.png) | ![Duyurular](docs/screenshots/duyurular.png) |

### Öne çıkanlar

- **Framework yok:** Arayüz saf JavaScript (ES modülleri) ve Vite ile yazıldı. Sunucu tarafında hiçbir dış paket yok; veritabanı Node'un yerleşik SQLite modülü.
- **Kendi harita çizicisi:** Civar haritası Canvas ile çiziliyor; kampüs, binalar ve mekânlar OpenStreetMap'ten, duraklar ve hatlar Denizli Büyükşehir Belediyesi'nin CBS servisinden.
- **Doğrulanmış katkıya puan:** Puan yalnızca başka birinin doğruladığı katkıdan gelir (yoklama kodu, sorunu çözülen kişinin seçimi, takasın iki tarafının onayı); hile önleme sınırları sunucuda uygulanır.
- **Güvenlik ve kişisel veri:** `HttpOnly` çerezli oturum, CSRF koruması, XSS'e karşı güvenli çıktı, okul hesabıyla giriş (OpenID Connect), KVKK için "Verilerimi indir" ve "Hesabımı sil".
- **212 otomatik test:** Erişim ve puan kuralları, takas, moderasyon, veritabanı, Civar ve rota motoru (`npm test`).
- **WebGL afiş ipi:** Etkinlik afişleri koddan üretilir (Canvas 2D) ve three.js ile ipte sallanır.

> **Prototip.** Etkinlikler, Avlu'da yayımlanan duyurular, ilanlar ve öğrenciler örnek veridir (hayali). Duyurular'daki "PAÜ sitesi" etiketli duyurular gerçektir: sunucu bunları pau.edu.tr'den saatte bir okur (internet yoksa projeyle gelen kopya gösterilir). Civar gerçek veriyle açılır: Pamukkale Üniversitesi Kınıklı Kampüsü ve Denizli MYO'nun binaları ve çevredeki mekânlar OpenStreetMap'ten, duraklar ve hatlar Denizli Büyükşehir Belediyesi'nin CBS servisinden; sefer saati yoktur (`civar.config.json` silinirse hayali örnek kampüse döner). Okulun kimlik sistemiyle (OpenID Connect) giriş hazırdır ama ayar ister (docs/MIMARI.md bölüm 4); ayarlanmadıysa giriş demo öğrenci hesaplarıyla yapılır. Gerçek kullanıma geçiş adımları [docs/MIMARI.md](docs/MIMARI.md) içinde.

## Çalıştırma

Node 22.13 veya üstü gerekir. Projeyi indirdikten sonra (`git clone https://github.com/silay-code/avlu.git` ve `cd avlu`) aşağıdaki komutları çalıştır. Sunucu tarafında bağımlılık yoktur; veritabanı Node'un yerleşik SQLite modülüdür (`data/avlu.db`, ayrı kurulum gerekmez). Komutlar Windows (PowerShell, cmd), macOS ve Linux'ta aynıdır; terminali `package.json` dosyasının bulunduğu klasörde aç.

```bash
npm install
npm run dev            # API (8787) + arayüz (5173): http://localhost:5173
npm test               # erişim, puan, takas, moderasyon, Civar ve rota motoru testleri
npm run build          # üretim derlemesi (dist/)
npm start              # üretim: tek süreç, http://localhost:8787, demo girişi kapalı
npm run start:demo     # üretim, sunum için demo girişi açık
npm run reset          # veritabanını sil, örnek verileri sıfırla (sunucuyu sonra yeniden başlat)
npm run yetkili -- <e-posta>  # var olan bir hesabı yetkili yap (üretimde ilk yetkili için)
npm run db             # veritabanı: tablolar ve kayıt sayıları (ayrıca: sema, sorgu, disa-aktar, ice-aktar)
npm run build:preview  # sunucusuz tek dosyalık önizleme: dist-preview/avlu-onizleme.html
```

Live Server ile açılmaz: sayfa Vite ile derlenir ve veriler Node sunucusundan gelir. Live Server ile açmak istersen `npm run build:preview` ile üretilen tek dosyayı aç.

**Örnek verilerin tarihleri.** Etkinlik ve duyuru tarihleri, veritabanının ilk oluştuğu ana göre hesaplanır. Demo modunda (`npm run dev` ya da `npm run start:demo`) veri 4 saatten eskiyse sunucu açılışta örnek verileri bugüne göre yeniden oluşturur; böylece "Gece Kodlama Maratonu" hep süren etkinlik olarak kalır. Demo hesaplarla yaptığın denemeler bu sırada silinir. Gerçek veride (demo hesap içermeyen) hiçbir şey değişmez.

## Demo

| Hesap | Durum |
| --- | --- |
| Deniz Aydın | 2 günlük hesap, 10 puan. Takas kilitli. |
| Elif Kaya | 80 puan. **Yazılım Kulübü görevlisi**: Gece Kodlama Maratonu'nun (büyük) kodlarını yansıtır, Kod Okuma Buluşması'nda (küçük) QR okutur, biten Açık Kaynak Atölyesi'nin yoklama sonuçlarını değerlendirir. Voleybol topuna bekleyen bir teklifi var (geri çekmeyi denemek için). |
| Mert Demir | 216 puan. **Öğrenci Konseyi moderatörü** ve Konsey adına **duyuru yayıncısı** (Duyurular'da "Duyuru yayımla"). Masa lambası ilanına iki bekleyen teklif var (kabul, reddet, iptal, onay). |
| Kaan Erdem | Denizli Teknik Bilimler MYO, Bilgisayar Programcılığı 1. sınıf. Civar'ın Kampüs bölümü kendi yerleşkesiyle (çitli MYO) açılır. |
| Hülya Tekin | **Yetkili (Öğrenci İşleri)**, öğrenci değil. Sağ üstteki "Yönetim" sayfasında moderatör, duyuru yayıncısı ve kulüp görevlisi atar. |

**Giriş.** Öğrenciler PAÜ öğrenci hesabıyla girer (OpenID Connect; ayar docs/MIMARI.md bölüm 4): ad, e-posta, numara, bölüm ve sınıf okuldan gelir. Avlu'da kayıt formu ve kayıt onayı yoktur; öğrenci ilk girişte hemen kullanmaya başlar. Proje, okulla ortak çalışıldığı varsayımıyla hazırlandı; gerçek bağlantı kurulana kadar sunumda demo hesaplar kullanılır. Üretimde ilk yetkili, kişi okul hesabıyla bir kez girdikten sonra `npm run yetkili -- <e-posta>` ile atanır.

**Yoklama ve puan.** Yöntem etkinliğin boyutuna bağlıdır (ayrıntı: docs/MIMARI.md bölüm 3.1).
- *Küçük (en fazla 40 kişi):* öğrenci kişisel QR kodunu gösterir (etkinlikte ya da katkı kartında "QR kodum"), etkinlik sahibi "QR okut" ile okutur.
- *Büyük:* etkinlik sahibi giriş ve çıkış kodunu yansıtır, öğrenci okutur ya da yazar. Çıkış kodu son 20 dakikada açılır. Konum isteğe bağlıdır ve puanı etkilemez.
- Etkinlik bitince sahibi `/yoklama/<etkinlik>` sayfasında satırları onaylar ya da reddeder ve sonuçları kesinleştirir; puan ancak o zaman işlenir (10, giriş ve çıkış birlikteyse +5). Denemek için Elif olarak Açık Kaynak Atölyesi'ni aç.

Canlı kamera ve konum yalnızca HTTPS'te ya da `localhost`'ta çalışır (tarayıcı kuralı). Yerel ağdan `http://192.168...` ile açılan telefonda fotoğraf çekerek okutma ve kodu elle yazma kullanılabilir.
Ortam değişkenleri: `AVLU_ORTAK_AG` aynı ağ işaretinden muaf adresler (kampüs Wi-Fi'ının çıkış adresleri, virgülle ayrılmış); `AVLU_PROXY=1` sunucu bir ters vekilin arkasındaysa istemci adresini `X-Forwarded-For` başlığından alır.

1. Elif Kaya olarak gir, "Gece Kodlama Maratonu"nu aç. Görevli kutusunda güncel kod görünür; "Ekrana yansıt" ile tam ekran gösterilir.
2. Katkı kartından çıkış yap, Deniz Aydın olarak gir ve aynı etkinlikte kodu yaz.
3. Deniz 30 puan kazanır (20 katılım + 10 ilk etkinlik görevi), 40 puana ulaşır ve takas teklifi verme özelliği açılır.

**Takas.** Mert olarak "Masa lambası"nı aç: teklifleri kabul et, reddet, kabul ettiğin takası iptal et ya da onayla. Elif olarak "Voleybol topu"nu aç: teklifini geri çek ve yeniden teklif ver.

**Moderasyon.** Deniz ya da Elif olarak "Ödev ve proje yaptırılır" ilanını şikâyet et (moderatör kendi şikâyetine karar veremez), sonra Mert olarak sağ üstteki "Moderasyon" bağlantısından şikâyeti incele.

**Etkinlik önerisi.** 120 puan ve doğrulanmış hesapla açılır. Mert olarak Etkinlikler'de "Etkinlik öner" de: form doldukça afiş canlı çizilir. Moderasyon sayfasındaki "Etkinlik önerileri" bölümünde Emre'nin örnek önerisini yayımla ya da reddet (kendi önerine karar veremezsin). Yayımlanan etkinliğin yoklamasını öneren alır ama kendi etkinliğinden puan alamaz; öğrenci etkinliği şikâyet edilip kaldırılırsa o etkinlikten kazanılan yoklama puanları geri alınır.

**Duyurular.** Okulun sitesindeki duyurular (pau.edu.tr, "PAÜ sitesi" etiketi) ve kampüs birimlerinin Avlu'da yayımladıkları tek akışta.

1. Arama kutusuna "erasmus" ya da "burs" yaz; kaynak sekmeleri (Tümü, Birimler, PAÜ sitesi) ve kategori çipleriyle süz. Personel ilanları "Tümü"nde gizlidir, listenin altındaki "Göster" ile açılır.
2. Bir PAÜ duyurusunu aç: metni, dosyaları ve "Okulun sayfasında aç" bağlantısı görünür. Adres `/duyurular/okul-…` olur; "Paylaş" bağlantıyı kopyalar.
3. Okunmamış duyurular mavi noktayla işaretlidir (bu cihazda tutulur); "Tümünü okundu say" temizler.
4. Deniz olarak "Takip ayarları"ndan kategori seç; "Takip ettiklerim" çipi yalnızca onları gösterir. Mert olarak "Duyuru yayımla" ile Konsey adına duyuru yayımla: takip edenlere bildirim gider, bildirim duyurunun kendisini açar.

Okulun duyurularının anlık kopyasını yenilemek için: `npm run duyuru` (sırayla ve aralıklı ~40 istek, yaklaşık bir dakika). `AVLU_OKUL_DUYURU=kopya` sunucunun siteye hiç gitmemesini, `kapali` bölümün gizlenmesini sağlar.

**Civar.** Menüdeki beşinci bölüm (`/civar`). Giriş yapmadan da gezilir.

1. Keşfet'te "Ye" kategorisini ve "Cebe uygun" süzgecini seç; haritadaki bir işarete ya da listedeki bir yere dokun.
2. Mekân kartında "Buraya nasıl giderim?" de: Ulaşım sekmesi açılır, örnek tarifeye göre seçenekler haritada çizilir.
3. Ulaşım'da Nereye kutusuna "Merkez" yaz: 41K seçenekleri, aktarma ve yürüme süreleriyle. Haritadaki bir durağa dokununca sıradaki kalkışlar görünür.
4. Deniz olarak bir mekâna not yaz, fiyat bildir, "Bilgi yanlış mı?" ile düzeltme gönder. Haritaya yer eklemek Deniz'de kilitlidir (40 puan).
5. Elif olarak Keşfet'te "Yer ekle"ye bas, haritada yere dokunup "Yer burası" de, bilgileri yazıp "Haritaya ekle"ye bas. Yer onay beklemeden görünür; kartından "Yeri kaldır" ile silebilir, başkası şikâyet edebilir.
6. Mert olarak Moderasyon sayfasının Civar bölümünde düzeltmeleri kabul et.
7. Kampüs sekmesinde "bilgisayar" ya da "yemekhane" ara: eşleşen binalar haritada öne çıkar. "Kampüsü 3B gez" ile binalar kat sayısına göre yükselir; üstteki "Gerçekçi" düğmesi çizim görünümüne geçirir, bina adına dokununca bina kartı açılır.
8. Üstteki seçiciden "Teknik Bilimler MYO"ya geç: harita yerleşkeye yaklaşır, sınırı çitle çizilir (kapıların önü açık), kapılar, güvenlik noktaları, Uçak Kafe ve 7 bina (ör. PAÜSEM, MYO Öğrenci İşleri) listelenir; 3B görünümde tel çit de vardır.
9. Kaan Erdem olarak gir: Kampüs bölümü doğrudan Teknik Bilimler MYO ile açılır ("Senin yerleşken: Bilgisayar Programcılığı"). Elif olarak girince Kınıklı açılır ve kart "Binana git" ile Mühendislik Fakültesi'ni gösterir. Yerleşke, okul hesabından gelen bölümden bulunur.

**Kişisel veriler.** Sayfa altındaki ve giriş panelindeki bağlantı KVKK aydınlatma metnini açar (`/kvkk`, taslak). Katkı kartında "Verilerimi indir" ve "Hesabımı sil" vardır.

## Tasarım sistemi

Görsel dil [DESIGN.md](DESIGN.md) içinde yazılıdır: renk ve yazı belirteçleri, bileşenler, yapılacaklar ve yapılmayacaklar (riso baskı, dört bölüm dört mürekkep). Ürünün kime ve neden hizmet ettiği [PRODUCT.md](PRODUCT.md) içindedir. Yeni bir sayfa ya da bileşen bu iki dosyaya uyar; yeni bir renk ya da yazı tipi gerekiyorsa önce DESIGN.md güncellenir.

## Yapı

```
shared/policy.js     seviyeler, puan kuralları, özellik gereksinimleri (tek kaynak)
server/              Node API: oturum, CSRF, kurallar, katkı defteri, örnek veri
  providers/pau-duyuru.js  okulun sitesindeki duyurular (önbellekli, kaynak gösterilerek)
  providers/sehir-etkinlik.js  Denizli'deki konser ve sahne etkinlikleri (belediyenin iki sayfası, 6 saatte bir; AVLU_SEHIR_ETKINLIK=kopya|kapali)
shared/duyuru.js     duyuru kategorileri ve okul duyurularının otomatik sınıflandırılması
kampusler/denizli/pau-duyuru.json  okul duyurularının anlık kopyası (internet yoksa, önizlemede)
kampusler/denizli/sehir-etkinlik.json  şehir etkinliklerinin anlık kopyası (yenilemek için: npm run sehir-etkinlik)
  core/service.js    tüm yetki ve iş kuralları
  core/ledger.js     puan defteri ve kötüye kullanım sınırları
  db/schema.js       SQLite şeması: tablolar, kısıtlar, indeksler, görünümler
  db/sqlite-store.js veritabanı deposu (değişen kayıtları transaction ile yazar)
src/
  gl/ribbon.js       afiş ipi (WebGL, three.js)
  ui/poster.js       riso baskı afiş üretici
  views/             ana sayfa, Etkinlikler, Duyurular, Takas, Yardımlaşma, katkı kartı
  preview/           sunucusuz önizleme için aynı kuralları tarayıcıda çalıştıran taşıyıcı
shared/checkin.js    yoklama kuralları: dönen kodlar, imzalı kişisel QR, süreler
server/core/attendance.js  yoklama, işaretler, onay ve kesinleştirme
src/views/mod.js     moderasyon sayfası
src/views/admin.js   yönetim: görevlendirme (yetkili)
src/views/kvkk.js    KVKK aydınlatma metni (taslak)
shared/kampus.js     kampüs binaları: türler, kat tahmini, arama
src/map/campus-3d.js 3B kampüs görünümü (Three.js, ilk açılışta yüklenir)
src/views/civar-kampus.js  Civar'ın Kampüs bölümü: bina ve kapı listesi, bina kartı
kampusler/denizli/   Kınıklı Kampüsü ve MYO (myo/) bina ve bilgi dosyaları
shared/geo.js        koordinat, uzaklık ve yürüme tahmini
shared/transit.js    tarife modeli ve rota motoru (Connection Scan Algorithm)
shared/civar.js      mekân kategorileri, etiketler, çalışma saatleri
server/providers/denizli-cbs.js  belediyenin CBS servisi: duraklar, güzergâhlar, dolum noktaları
src/views/civar-belediye.js     Ulaşım: belediye hat/durak arama, hat ve durak kartları
server/core/civar.js Civar kuralları: notlar, fiyat bildirimi, öneri, düzeltme, rota
server/civar-data.js örnek (hayali) kampüs, mekânlar ve hatlar
server/civar-config.js gerçek kampüs, harita karoları ve GTFS ayarları
src/map/riso-map.js  bağımlılıksız riso harita çizici
src/views/civar*.js  Civar: Keşfet, Ulaşım, mekân ve durak kartları
scripts/import-gtfs.js  belediyenin GTFS paketini içe aktarır
scripts/import-osm.js   OpenStreetMap (Overpass) mekânlarını içe aktarır
tests/               erişim, puan, takas, yoklama ve moderasyon kuralları
docs/MIMARI.md       mimari, güvenlik, okul girişi entegrasyonu
```

## İçerik ekleme

Prototipte içerik `server/seed.js` içinde. Etkinliğin afişi `art` alanından üretilir:

```js
art: { ink: 'pink' | 'blue' | 'yellow' | 'green', shape: 'grid' | 'sun' | 'stripes' | 'checker' | 'orbit' | 'wave' | 'ball' | 'arch' | 'drop', word: 'AFİŞTEKİ KELİME' }
```

Puan ve erişim koşulları `shared/policy.js` içinde değiştirilir; arayüzdeki tüm açıklamalar (kilit panelleri, kurallar tablosu, seviyeler) buradan beslenir.

## Civar'ı gerçek kampüse bağlamak: Denizli

**Proje Denizli kurulu olarak gelir.** `civar.config.json` ve `kampusler/denizli/` klasörü, Pamukkale Üniversitesi Kınıklı Kampüsü için 15 Ekim 2026'da OpenStreetMap'ten indirilmiş veriyi içerir: kampüs sınırı ve 3 km çevrede 371 mekân. Rota hesabı için hatlar belediyenin CBS servisinden: 58 otobüs hattının iki yönü, gerçek güzergâh çizgileri ve 1780 durak (29 Ekim 2026). OSM'de yalnızca 1 hat (110) ve onun tek yönü kayıtlı olduğu için hatlar oradan alınmıyor. `npm run dev` ile doğrudan Denizli açılır. Harita karoları tarayıcında OpenStreetMap'ten yüklenir, internet gerekir.

Örnek (hayali) kampüse dönmek, veriyi yenilemek ya da başka kampüs kurmak için:

```bash
npm run kampus -- ornek              # örnek kampüse dön (demo akışları örnek kampüsle çalışır)
npm run kampus -- denizli            # kayıtlı ham veriden Denizli'yi yeniden kur
npm run kampus -- denizli --yenile   # OpenStreetMap'ten güncel veriyi yeniden indir
npm run kampus -- denizli --osm-hatlar  # hatları belediye yerine yalnızca OpenStreetMap'ten al
```

Kurulumdan sonra çalışan sunucuyu yeniden başlat: veri dosyaları yalnızca açılışta okunur.

`--yenile` internet ister (OpenStreetMap'in Overpass sunucusuna üç sorgu gönderir; sunucu yoğunsa birkaç dakika sonra tekrar dene). Ham yanıtlar `kampusler/denizli/osm/` altında saklanır; dönüştürülmüş dosyalar `places.json` ve `transit.json`. Not: README'deki Civar demo adımları (Elif'in önerisi, örnek fiyatlar) örnek kampüse aittir; Denizli'de bu örnek katkılar yoktur.

**Ne gelir, ne gelmez:**

| | Kaynak | Durum |
| --- | --- | --- |
| Harita | OpenStreetMap karoları | Hemen çalışır. Bu karolar geliştirme ve düşük trafik içindir; çok kullanıcılı yayında kendi karo sunucunu ya da bir sağlayıcı kullan. |
| Kampüs sınırı, mekânlar | OpenStreetMap | Haritada ne kadar işaretliyse o kadar gelir. Eksikleri öğrenciler "Yer ekle" ile ekler. |
| Duraklar ve hatlar (rota hesabı) | Belediyenin CBS servisi (kurulumda alınır); ulaşılamazsa OpenStreetMap | Sefer saati yoktur. Ulaşım sekmesi "hangi hat gider" sonucunu tahmini süreyle verir; aktarmalı rota hesaplanmaz. Hangi durağın hangi hatta olduğu güzergâhtan **tahmin** edilir. |
| Yürüme süreleri ve yaya rotası | OSRM (FOSSGIS'in ortak sunucusu, OpenStreetMap yolları) | Hemen çalışır. Ortak sunucu adil kullanım içindir ve yoğunlukta kısıtlar; o zaman kuş uçuşu tahmin gösterilir. Çok kullanıcılı yayında kendi sunucunu kur ([docs/MIMARI.md](docs/MIMARI.md) bölüm 8.10). |
| Şehrin bütün durakları, hat güzergâhları, kart dolum noktaları | Belediyenin CBS servisi (`adres.denizli.bel.tr`) | Hemen çalışır, anahtar istemez. Ulaşım sekmesinde "Belediye hatları ve durakları": hat ve durak arama, güzergâh çizimi, durak kartı, dolum noktaları. Durak–hat eşleşmesi kayıtta yok, güzergâhtan **tahmin** edilir ve öyle yazılır. |
| Sefer saatleri, aktarmalı rota, canlı otobüs, varış süresi, duyurular | Denizli Büyükşehir Belediyesi ulaşım portalı (`ulasim.denizli.bel.tr`) | Belediyenin izni ve API anahtarı gerekir (aşağıda). İzin yokken gösterilmez, tahmin de edilmez. |

**Belediyenin CBS servisi.** Sunucu açılışta veriyi alır (yaklaşık 2 sn), 24 saat önbellekte ve `data/denizli-cbs.json` kopyasında tutar (git'e girmez); servise ulaşılamazsa kayıtlı kopyayı "eski" diye gösterir. Kapatmak için `AVLU_CBS=0`. Kullanım koşulları serviste yazılı değil; herkese açık yayında kullanmadan önce belediyeden yazılı onay alınması önerilir (ayrıntı [docs/MIMARI.md](docs/MIMARI.md) bölüm 8.9).

**Belediye ulaşım portalı.** `ulasim.denizli.bel.tr` rota planlama, sefer saatleri, canlı otobüs konumu ve duyurular sunuyor; ama sitenin `robots.txt` uyarısına göre izinsiz erişim, kazıma, uç noktaların taklidi ve yeniden yayın yasak. Uygulamalar ancak belediyenin vereceği bir API anahtarıyla kullanabilir. Anahtarı Denizli Büyükşehir Belediyesi Ulaşım Dairesi'nden iste (https://ulasim.denizli.bel.tr/iletisim). Anahtar gelince dosyaya yazma, ortam değişkeni olarak ver:

```powershell
$env:AVLU_DENIZLI_API_KEY="anahtar"; npm run dev      # PowerShell
```
```bash
AVLU_DENIZLI_API_KEY=anahtar npm run dev              # macOS / Linux
```

Bağlantı hazır ve testli (belgelenen yanıt biçimleriyle); gerçek anahtarla henüz denenmedi. Anahtar gelince önce `npm run denizli-dene` ile doğrula: bir rota ve bir durak sorgusu gönderir, sonucu yazar. Ayrıntılar [docs/MIMARI.md](docs/MIMARI.md) bölüm 8.8.

**Başka bir kampüs:** `npm run kampus -- ozel --center=ENLEM,BOYLAM --name="Kampüs adı" --city=Şehir --match=Üniversite`. Belediyenin GTFS paketi varsa `scripts/import-gtfs.js` ile saatli tarife de eklenebilir (bölüm 8.5).

## Veri kaynakları

- **OpenStreetMap:** Kampüs sınırları, binalar ve mekânlar © [OpenStreetMap katkıcıları](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/) lisansıyla. `kampusler/denizli/` altındaki bu veriler aynı lisansla paylaşılır.
- **Denizli Büyükşehir Belediyesi CBS servisi:** Duraklar ve otobüs hatları (`adres.denizli.bel.tr`). Sefer saati yoktur; durak-hat eşleşmesi güzergâh çizgisine uzaklıktan çıkarılmıştır, resmî durak listesi değildir.
- **Pamukkale Üniversitesi duyuruları:** "PAÜ sitesi" etiketli duyurular pau.edu.tr'den okunur; projeyle gelen kopya yalnızca internet yokken gösterilir. Metinlerin hakları üniversiteye aittir.
- **Yazı tipleri:** Anybody ve Atkinson Hyperlegible, SIL Open Font License.
- Etkinlikler, Avlu'da yayımlanan duyurular, ilanlar ve öğrenci hesapları hayalidir.
