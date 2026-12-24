# Avlu: mimari, güvenlik ve entegrasyon

Bu belge prototipin nasıl kurulduğunu, hangi kararların neden alındığını ve gerçek kullanıma geçmek için nelerin yapılması gerektiğini anlatır.

## 1. Katmanlar

```
tarayıcı (src/)                      sunucu (server/)
─────────────────                    ──────────────────────────────
views/*  ── api.js ── fetch ──────►  index.js   HTTP, çerez, CSRF, statik dosyalar
                                       auth.js   oturum, kimlik sağlayıcılar
                                       core/routes.js   uç noktalar → servis
                                       core/service.js  TÜM yetki ve iş kuralları
                                       core/ledger.js   katkı defteri ve sınırlar
                                       db/              SQLite veritabanı: şema ve depo
shared/policy.js  ◄──── iki taraf da okur: seviyeler, kurallar, özellik gereksinimleri
```

- **Kural tek yerde.** `shared/policy.js` seviyeleri, puan kurallarını ve hangi özelliğin hangi koşulla açıldığını tanımlar. Sunucu bu dosyayı kuralları uygulamak için, arayüz yalnızca açıklamak için kullanır.
- **Karar sunucuda.** Arayüz bir düğmeyi gösterip göstermemeye `/api/access` yanıtına bakarak karar verir; ama her işlemde `service.js` içindeki `requireFeature` kuralı yeniden uygular. Arayüzde bir kilidi kaldırmak hiçbir şeyi açmaz.
- **Puan bir sayaç değil.** Puan, `ledger` (katkı defteri) kayıtlarının toplamıdır. Her kaydın kuralı, kaynağı ve tarihi vardır; yanlış verilen puan negatif kayıtla geri alınır.

## 2. Erişim katmanları

| Katman | Örnek | Koşul |
| --- | --- | --- |
| Herkese açık | Etkinlikleri, duyuruları, ilanları, yardım taleplerini görmek | Yok |
| Giriş gerekli | Katılım bildirmek, yoklama, etkinliğin altına yazmak, soru sormak, yanıt yazmak, takip | Geçerli oturum |
| Katkıyla açılan | Takas teklifi (40 puan), çalışma grubu (40), ilan açmak (120 + 7 günlük hesap + hakkında açık şikâyet yok), etkinlik önermek (120) | `policy.js` içindeki `req` |
| Görevle verilen | Şikâyetleri incelemek (moderatör), bir etkinliğin yoklama kodunu görmek (o etkinliği düzenleyen kulübün görevlisi) | Kullanıcının `roles` ve `organizes` alanları; puanla açılmaz |

Herkese açık görünümlerde kişisel veri yoktur: yalnızca ad ve soyadın baş harfi, bölüm ve seviye. E-posta yalnızca kabul edilmiş ya da tamamlanmış bir takasın iki tarafına açılır; reddedilen, geri çekilen ya da iptal edilen tekliflerde kapalıdır. Etkinliklerin yoklama anahtarı hiçbir yanıtta yer almaz. Bunlar `tests/` altında test edilir.

## 3. Puanın kötüye kullanımını önleyen kurallar

1. **Puan yalnızca başka birinin doğruladığı eylemden gelir.** Yoklama kodu görevliden, yardım puanı sorunu çözülen kişinin seçiminden, not puanı üç farklı kişinin işaretinden, takas puanı iki tarafın onayından gelir. Katılım bildirmek, gönderi açmak, beğenmek puan getirmez.
2. **Her kaynak bir kez.** Aynı etkinlik, gönderi ya da takas için ikinci puan verilmez.
3. **Çift sınırı.** Aynı iki kişi arasında belirli sürede sınırlı sayıda puan (ör. yardımda 30 günde 2). Arkadaşların birbirine sonsuz puan üretmesini engeller.
4. **Günlük sınırlar.** Kural başına ve toplamda (80 puan) günlük üst sınır.
5. **Dönen yoklama kodu.** Kod sabit değildir: etkinliğin gizli anahtarından 5 dakikada bir yeniden üretilir (`shared/checkin.js`), bir önceki dilimin kodu da kabul edilir. Bir kod en fazla 10 dakika geçerlidir; mesaj grubunda dolaşan kod kısa sürede işe yaramaz. Kod yalnızca etkinlikten 30 dk önce ile bittikten 1 saat sonrası arasında üretilir ve geçerlidir. Alfabe birbirine karışan karakterleri (I, O, 1, 0) içermez; Türkçe klavyedeki İ/ı sorunu da böylece ortadan kalkar.
6. **Hız sınırı.** Yoklama denemesi, gönderi, teklif ve yanıt için kullanıcı başına sınırlar (kod tahminini de zorlaştırır).
7. **Sınıra takılan katkı kaybolmaz.** Defterde 0 puanla ve nedeniyle görünür; öğrenci yaptığı işi kartında görür.
8. **Kaldırılan içeriğin puanı geri alınır.** Moderatör bir içeriği kaldırınca o içerikten kazanılmış puanlar defterde negatif kayıtla (`reversal`) geri alınır. Örneğin bir arkadaşa puan kazandırmak için açılmış sahte bir yardım talebi kaldırılınca yardım eden görünen kişinin puanı da düşer. Moderatör, karar vermeden önce geri alınacak puanları görür.
9. **Defter denetimi.** Moderasyon sayfası son 30 günde birbirinin yardımını ya da cevabını sık sık onaylayan öğrenci çiftlerini ve sınıra sık takılanları listeler. Bunlar kanıt değil, bakılması gereken örüntülerdir.

Dönen kodun sınırı: etkinlikte bulunan biri o anki kodu dışarıdaki bir arkadaşına anında iletebilir. Bunu tamamen önlemek için konum doğrulaması ya da görevlinin katılımcıyı tek tek onaylaması gerekir; ikisi de prototipte yok. QR kod da eklenmedi (bir kütüphane gerektirir); büyük ekranda gösterilen 6 karakterli kod aynı işi görür.

## 3a. Şikâyet ve moderasyon

- Giriş yapmış her öğrenci bir takas ilanını, yardımlaşma gönderisini, yanıtı ya da etkinlik mesajını şikâyet edebilir (neden seçerek, isteğe bağlı kısa açıklamayla). Kendi içeriğini şikâyet edemez, aynı içeriği iki kez şikâyet edemez, günde en fazla 10 şikâyet. İçerik sahibine kimin şikâyet ettiği gösterilmez.
- Açık şikâyet sayısı saklanmaz, şikâyetlerden hesaplanır. Hakkında açık şikâyet olan öğrenci yeni takas ilanı açamaz.
- Moderatörler (`roles: ['moderator']`) şikâyetleri içerik başına toplu görür ve iki karardan birini verir: **kaldır** (içerik gizlenir, açık teklifleri kapanır, kazanılmış puanlar geri alınır) ya da **reddet** (içerik kalır). Aynı içerik hakkındaki bütün açık şikâyetler birlikte sonuçlanır. Moderatör kendi içeriği hakkındaki ve kendi yaptığı şikâyete karar veremez; başka bir moderatör bakar.

- **Uyarı ve geçici askı.** Moderatör, şikâyet kuyruğundaki içeriğin sahibine uyarı verebilir ya da hesabını 1, 3, 7 veya 30 gün askıya alabilir (`POST /api/mod/sanctions`). Kişi içerik üzerinden seçilir; kullanıcı kimliği arayüze gelmez. Kuyrukta sahibinin son 90 gündeki kararları ve süren askısı görünür. Moderatörlere yaptırım uygulanamaz (Öğrenci Konseyi'ne bırakılır). Askıdaki hesapta giriş ve katkı isteyen özellikler kapanır (`policy.evaluate` içinde `suspendedUntil`); süren takası tamamlamak, kendi içeriğini silmek, verilerini indirmek ve hesabını silmek açık kalır. Askı süresi dolunca kendiliğinden biter.
- **İtiraz.** Öğrenci kararı katkı kartında görür ve 14 gün içinde bir kez itiraz edebilir. İtiraz moderatörlere bildirilir; kararı veren moderatör itiraza bakamaz. Kabul edilirse karar kaldırılır, reddedilirse gerekçesi öğrenciye gösterilir.

## 3a-2. Etkinlik konuşması

- Her etkinliğin altında düz bir konuşma var: düz mesaj, düzenleyene **soru** ya da tek gitmek istemeyenler için **birlikte gidelim**. Herkes okur, giriş yapan yazar (`events.discuss`).
- Etkinlik bitene kadar yazılabilir, sonra yalnızca okunur. Kullanıcı başına saatte 10 mesaj, mesaj başına 500 karakter.
- Düzenleyen kulübün görevlisinin mesajı "Düzenleyen", katılacağını bildirenlerinki "Katılacak" olarak işaretlenir. Yazar yalnızca adının ve soyadının baş harfiyle görünür; iletişim bilgisi paylaşılmaz.
- Her mesaja yanıt verilebilir. Yanıtlar tek seviyelidir: bir yanıta verilen yanıt da ilk mesajın altına girer ve kime yanıt verildiği "Yanıt: Ad S." olarak görünür. Yanıtın türü olmaz. Yanıtı olan bir mesaj kaldırılınca yanıtlar kaybolmaz; yerinde "Bu mesaj kaldırıldı" izi kalır.
- Puan kazandırmaz. Yazar kendi mesajını silebilir; diğer mesajlar şikâyet edilip moderatörce kaldırılabilir.

## 3a-3. Bildirimler

- Sunucu, öğrenciyi ilgilendiren ve **başka birinin** yaptığı olaylarda bildirim kaydı (`notifications`) oluşturur: ilana teklif geldi, teklif kabul edildi/reddedildi, takas iptal edildi ya da karşı taraf onayladı, takas tamamlandı, teklif verilen ilan kaldırıldı; gönderiye yanıt geldi, yanıtın seçildi, notun işe yaradı; etkinlik mesajına yanıt geldi, düzenlenen etkinliğe soru soruldu; etkinlik önerisi, mekân önerisi ya da düzeltme hakkında karar verildi; içerik moderatörce kaldırıldı (şikâyet edenin kimliği yazılmaz).
- Kişi kendi işlemi için bildirim almaz. Kişi başına son 100 kayıt tutulur. Metinlerde yalnızca herkese açık ad (Ad S.) geçer, e-posta geçmez.
- Okunmamış sayısı `me.unreadNotifications` ile gelir; üst çubuk sekme görünürken dakikada bir `GET /api/notifications/unread` ile tazeler. Panel açılınca `GET /api/notifications` (son 50) ve `POST /api/notifications/read` (hepsi okundu).
- Anlık bildirim (Web Push, e-posta) yok; eklenecekse aynı `notify` noktalarından beslenir.

## 3b. Takas akışı

```
İlan:   open ──kabul──> reserved ──iki onay──> done
          ^                │
          └────iptal───────┘           open | reserved ──kaldır──> removed

Teklif: pending ──kabul──> accepted ──iki onay──> done
        pending ──geri çek──> withdrawn          pending ──reddet──> declined
        pending ──başka teklif kabul edildi──> set_aside ──o takas iptal──> pending
        accepted ──iptal──> cancelled            açık teklifler ──ilan kaldırıldı──> closed
```

- Her geçiş yalnızca ilgili kişiye açıktır ve sunucuda kontrol edilir. Arayüzdeki düğmeler sunucunun her teklif için gönderdiği `canAccept`, `canDecline`, `canWithdraw`, `canCancel`, `canConfirm` bayraklarından çizilir; arayüz kendi başına karar vermez.
- Bir teklif kabul edilince diğer bekleyen teklifler kapanmaz, bekletilir. Kabul edilen takas iptal olursa yeniden yanıt bekler; takas tamamlanırsa kapanır.
- Teklifini geri çeken ya da takası kendisi iptal eden yeniden teklif verebilir. İlan sahibinin reddettiği ya da iptal ettiği kişi aynı ilana yeniden teklif veremez.
- Geri alınamayan işlemler (reddetme, iptal, ilanı kaldırma) arayüzde iki adımlıdır ve ne olacağını önceden yazar.
- Aynı anda en fazla 3 etkin ilan; ayrılmış ilanlar da sayılır.
- **Takas mesajları** (`/api/offers/:id/messages`): teklif kabul edilince iki taraf uygulama içinde yazışır (mesaj başına 500 karakter, saatte 30). Takas tamamlanınca ya da iptal edilince konuşma salt okunur kalır. Üçüncü kişiler göremez, moderatör yalnızca şikâyet edilen mesajı görür. Karşı tarafa, okunmamış bir mesaj bildirimi yoksa tek bildirim gider.

## 4. Kimlik doğrulama

Asıl yol **okul hesabıyla giriştir** (OpenID Connect, aşağıda): öğrencinin adı, e-postası, numarası ve bölümü okuldan gelir, ayrıca kayıt olunmaz. Prototipte okulun kimlik sistemi bağlı değildir; giriş panelinde "Kayıt ol" sekmesi yoktur ve bunun yerine bu durum açıklanır. Okulla entegrasyon olmazsa diye **e-postayla kendi kaydı** altyapısı hazırdır ama varsayılan olarak kapalıdır (aşağıda). Ayrıca sunum için **demo sağlayıcı** vardır: örnek öğrencilerden biriyle giriş yapar ve `NODE_ENV=production` iken varsayılan olarak kapalıdır.

Oturum modeli gerçek kullanıma uygundur: 32 baytlık rastgele belirteç, `HttpOnly; SameSite=Lax; Secure` çerez, sunucuda yalnızca belirtecin SHA-256 özeti, 7 günlük ömür. Durum değiştiren her istek `x-avlu: 1` başlığı ister (başka siteden gönderilemez) ve `AVLU_ORIGIN` tanımlıysa kaynak denetlenir.

### E-posta ve şifreyle kayıt, yetkili onayı (varsayılan kapalı)

Okul hesabıyla giriş kurulamazsa öğrenciler kendileri kayıt olabilir. Bu yol yalnızca `AVLU_KAYIT=acik` ile açılır; kapalıyken `POST /api/auth/register` 403 döner ve giriş panelinde "Kayıt ol" görünmez. Şifreyle giriş formu, şifresi olan bir hesap varsa (ör. kayıt açıkken açılmış hesaplar) kayıt kapalıyken de görünür. Yetkili onayı ve Yönetim sayfası iki durumda da kullanılır (ör. okul girişinde öğrenci alanı eşleşmeyen hesaplar, görevlendirmeler); örnek verideki iki bekleyen kayıt bu akışı göstermek içindir. Kayıt açıkken:

1. **Kayıt** (`POST /api/auth/register`): ad, soyad, okul e-postası, öğrenci numarası, bölüm, sınıf, şifre ve aydınlatma onayı. E-posta yalnızca okulun alan adıyla kabul edilir (`AVLU_EMAIL_DOMAINS`, virgülle ayrılmış; varsayılan `edu.tr` ve bütün alt alan adları). E-posta ve öğrenci numarası tekildir. Şifre en az 8 karakter, harf ve rakam içerir, öğrenci numarasını ya da e-postayı içeremez. Saatte en fazla 60 kayıt.
2. **Şifre saklama** (`server/passwords.js`): yalnızca tuzlu scrypt özeti (`scrypt$N$r$p$tuz$özet`). Şifrenin kendisi hiçbir yerde tutulmaz; özet dışa aktarılan verilere ve yönetim ekranına girmez.
3. **Giriş** (`POST /api/auth/login`): e-posta ve şifre. Aynı e-postaya 15 dakikada en fazla 10 deneme. Hesap yoksa da şifre doğrulaması yapılır; yanıt süresinden hangi e-postanın kayıtlı olduğu anlaşılmaz ve hata her iki durumda aynıdır ("E-posta ya da şifre hatalı").
4. **Onay bekleyen hesap** (`approval: 'pending'`, `verified: false`): hemen kullanılır. Giriş isteyen özellikler (katılım, yoklama, soru, mesaj) açık; doğrulanmış hesap isteyen özellikler (takas, ilan, etkinlik ve mekân önerisi) kilitlidir. Katkı kartı bunu bir bantla açıklar.
5. **Yetkili** (`roles: ['yetkili']`, özellik `admin.users`, sayfa `/yonetim`): okulun görevlendirdiği kişi (ör. Öğrenci İşleri). Bilgileri öğrenci bilgi sistemiyle karşılaştırıp kaydı **onaylar** (`verified: true`, öğrenciye bildirim) ya da gerekçeyle **reddeder** (oturumları kapanır, giriş yaparken gerekçe gösterilir). Onaylı hesaplara görev verir: moderatör, duyuru yayıncısı (birim adıyla), kulüp görevlisi, yetkili. Yetkili kendi kaydına karar veremez ve kendi yetkili görevini kaldıramaz; başka bir yetkilinin hesabı reddedilemez. Yeni kayıt olunca yetkililere bildirim gider.
6. **İlk yetkili:** üretimde demo girişi kapalı olduğu için ilk yetkili arayüzden atanamaz. Kişi okul hesabıyla bir kez giriş yapar (kayıt açıksa kayıt olur), sonra sunucu kapalıyken `npm run yetkili -- <e-posta>` çalıştırılır. Sonraki yetkilileri Yönetim sayfasından atayabilir.

Uç noktalar: `GET /api/admin/users?q=`, `POST /api/admin/users/:id/decision` (`{ decision: 'approve' | 'reject', note }`), `POST /api/admin/users/:id/roles` (`{ roles, publishesAs, organizes }`). Testler: `tests/kayit-yetkili.test.js`.

**Sınır:** okul e-postasının gerçekten kayıt olan kişiye ait olduğu kanıtlanmaz (e-postaya kod gönderilmez); bunu yetkilinin onayı karşılar. E-posta doğrulaması ya da okul hesabıyla giriş (aşağıda) eklenirse onay adımı kısaltılabilir.

### Okul hesabıyla giriş için adımlar

Önce okulun bilgi işlem birimine hangi sistemi kullandığını sorun. Türkiye'deki üniversitelerin çoğunda öğrenci e-postası Microsoft 365 ya da Google Workspace üzerindedir; bu durumda en kısa yol OpenID Connect'tir. Bazı okullar CAS ya da SAML (ör. eduGAIN üzerinden) kullanır.

1. **Uygulama kaydı.** Bilgi işlemden Avlu için bir istemci kaydı isteyin: dönüş adresi `https://<alan-adı>/api/auth/oidc/callback`, istenen kapsamlar `openid profile email`. Microsoft Entra ID'de uygulama tek kiracılı (yalnızca okulun dizini) olmalı.
2. **Hangi bilgiler gelecek?** Öğrenci numarası, ad soyad, okul e-postası ve mümkünse bölüm ve sınıf. Öğrenci olduğunu kanıtlayan bir alan (grup üyeliği ya da `ogrenci` rolü) isteyin; `verified` alanı buna göre doldurulur, e-posta alan adına güvenmek tek başına yeterli değildir.
3. **Ayarlayın.** OIDC bağlantısı hazır (`server/oidc.js`, bağımlılıksız: keşif belgesi, yetkilendirme kodu + PKCE S256, `state` ve `nonce`, id_token imzasının JWKS ile doğrulanması, `iss`/`aud`/`azp`/`exp`/`iat` denetimi). Ortam değişkenleriyle açılır:

   ```bash
   AVLU_ORIGIN=https://avlu.okul.edu.tr
   AVLU_OIDC_ISSUER=https://login.microsoftonline.com/<kiracı-kimliği>/v2.0
   AVLU_OIDC_CLIENT_ID=...            AVLU_OIDC_CLIENT_SECRET=...
   AVLU_OIDC_STUDENT_CLAIM=groups     AVLU_OIDC_STUDENT_VALUE=<öğrenci grubunun kimliği>
   AVLU_OIDC_NUMBER_CLAIM=preferred_username   AVLU_OIDC_DEPT_CLAIM=department   # isteğe bağlı
   AVLU_OIDC_YEAR_CLAIM=<sınıf alanı>          # isteğe bağlı: 3, "3. Sınıf", "Hazırlık", "Yüksek lisans" anlaşılır
   ```

   Dönüş adresi varsayılan olarak `<AVLU_ORIGIN>/api/auth/oidc/callback`. İlk girişte hesap oluşur (`createdAt`), sonraki girişlerde sağlayıcıdaki kimlikle (`iss|sub`) bulunur; ad ve e-posta güncellenir. Bölüm ve sınıf da her girişte okuldan yazılır (yatay geçiş, sınıf atlama); okuldan gelen alan işaretlenir (`deptFromSchool`, `yearFromSchool`) ve öğrenci profilde değiştiremez, formda "Okul hesabından" notu görünür. Okul bir girişte alanı göndermezse son bilinen değer kalır; okuldan hiç gelmeyen alan öğrenci tarafından doldurulur. Bölüm, Civar'da öğrencinin yerleşkesini ve binasını seçmek için de kullanılır (bölüm 8.11). `verified` yalnızca öğrenci alanı eşleşirse `true` olur; eşleşmeyen hesap girer ama doğrulama isteyen özellikler kapalı kalır. Hata olursa tarayıcı `/?giris=hata` adresine döner ve arayüz bunu söyler. Sahte bir sağlayıcıyla (gerçek RSA imzası) `tests/oidc-kvkk.test.js` içinde test edilir; gerçek bir okul sağlayıcısıyla henüz denenmedi, ilk kurulumda bir test hesabıyla doğrulanmalı.
4. **Demo girişini kapatın.** Üretimde `AVLU_DEMO_LOGIN` tanımlamayın. OIDC ayarlıysa giriş panelindeki "Okul hesabınla gir" düğmesi kendiliğinden açılır.
5. **KVKK.** Avlu yalnızca ad, okul e-postası, öğrenci numarası, bölüm, sınıf ve platformdaki katkıları saklar; konum hiç saklanmaz. Katkı kartında:
   - **Verilerimi indir** (`GET /api/me/export`): kişinin bütün kayıtları JSON olarak; başka öğrencilerin kimliği (ör. puan çiftindeki karşı taraf, şikâyet edilen kişi) eklenmez.
   - **Hesabımı sil** (`POST /api/me/delete`, "SİL" yazarak onay): kişisel kayıt, oturumlar, bildirimler, katılım ve fiyat bildirimleri, puan defteri silinir; açık ilanlar kaldırılır, açık teklifler geri çekilir, kabul edilmiş takaslar iptal edilir ve karşı taraflara bildirilir. Gönderi, yanıt ve mesajlar konuşmaların anlamı bozulmasın diye kalır, "Silinmiş hesap" adıyla görünür. Demo hesapları silinemez.
   - **Aydınlatma metni** (`/kvkk`, `src/views/kvkk.js`): Avlu'nun gerçekte ne sakladığına göre yazılmış bir taslak. Giriş panelinden, kayıt formundaki onay kutusundan (yeni sekmede, form kaybolmasın diye) ve sayfa altından bağlantı verilir. Sayfada "Taslak" yazar; yayından önce hukuk birimince gözden geçirilmeli, veri sorumlusunun unvanı, başvuru adresi ve hukuki sebepler okulunkiyle doldurulmalı.

## 5. Veritabanı (SQLite)

Veriler `data/avlu.db` dosyasındaki bir **SQLite** veritabanında tutulur. Node'un yerleşik `node:sqlite` modülü kullanılır (Node 22.13 ve üstü); ek paket, ayrı bir veritabanı sunucusu ya da kurulum gerekmez. Dosyanın yeri `AVLU_DB` ile değiştirilebilir.

**Şema** (`server/db/schema.js`). Her koleksiyon ayrı bir tablodur: `users`, `sessions`, `events`, `rsvps`, `announcements`, `listings`, `offers`, `swap_messages`, `posts`, `responses`, `event_messages`, `event_proposals`, `reports`, `sanctions`, `notifications`, `ledger`, `places`, `place_suggestions`, `place_tips`, `place_prices`, `place_fixes`; ayrıca hız sınırı sayaçları (`rate_limits`) ve tekil ayarlar (`meta`). Tablolar `STRICT` tanımlıdır: bir sütuna yanlış tipte değer yazılamaz.

- Alanlar tipli sütunlardır (`firstName` → `first_name TEXT`). Zaman damgaları milisaniye cinsinden `INTEGER`, mantıksal alanlar `CHECK (x IN (0, 1))` ile `INTEGER`, diziler ve nesneler (`roles`, `art`, `hours` …) `CHECK (json_valid(x))` ile JSON metnidir.
- `ledger` tablosunda `UNIQUE (user_id, rule, ref)`: bütün puan kuralları "her kaynak bir kez" olduğu için aynı kişiye aynı kaynaktan ikinci puan veritabanı düzeyinde de reddedilir.
- `rsvps (event_id, user_id)` ve `place_prices (place_id, user_id)` birleşik birincil anahtarlıdır: bir öğrenci bir etkinliğe bir kez katılım bildirir, bir mekâna bir fiyat bildirimi yapar. `place_prices.level` için `CHECK (level BETWEEN 1 AND 3)`.
- İlişki sütunlarına (`user_id`, `event_id`, `listing_id` …) indeks konur. Yabancı anahtar kısıtı (FOREIGN KEY) bilerek yok: hesap silinince gönderi, yanıt ve mesajlar konuşmanın anlamı bozulmasın diye kalır ve "Silinmiş hesap" olarak görünür (bölüm 4, KVKK).
- Her tabloda `seq` (eklenme sırası) ve `extra` (JSON) sütunları vardır. `extra`, şemada sütunu olmayan, tipi sütuna uymayan ya da değeri açıkça `null` olan alanları saklar; böylece kodda yeni bir alan eklendiğinde veri kaybolmaz. Şemaya sonradan eklenen sütunlar açılışta `ALTER TABLE ... ADD COLUMN` ile eklenir; şema sürümü `PRAGMA user_version` içindedir.
- Rapor ve sunum için görünümler: `v_user_points` (defterden hesaplanan puan), `v_event_attendance` (katılım bildirimi ve yoklama sayısı), `v_open_reports` (içerik başına açık şikâyetler).

**Depo katmanı** (`server/db/sqlite-store.js`). Alan mantığı (`core/service.js`) depoya yalnızca `store.data` ve `store.save()` üzerinden eriştiği için değişmedi:

1. Açılışta bütün tablolar okunur ve `store.data` dizilerine yerleşir (`ORDER BY seq`).
2. Servis bir işlemden sonra `store.save()` der; 150 ms içinde `flush()` çalışır.
3. `flush()` son yazımdan beri eklenen, değişen ve silinen kayıtları bulur ve hepsini **tek bir transaction** içinde yazar (`INSERT ... ON CONFLICT DO UPDATE`, `DELETE`). Bir kısıt ihlal edilirse işlemin tamamı geri alınır (`ROLLBACK`), yarım yazım olmaz.
4. Sunucu kapanırken (Ctrl+C, `--watch` ile yeniden başlatma) bekleyen yazım tamamlanır.

Node tek iş parçacığında çalıştığı için puan sınırlarının denetimi (`award`) ile kaydın eklenmesi arasında başka bir istek araya giremez; aynı anda gelen iki isteğin sınırı aşması bu yüzden mümkün değildir. Birden çok sunucu süreciyle (yatay ölçekleme) çalışılacaksa servis içindeki dizi filtreleri SQL sorgularına çevrilmeli ve PostgreSQL gibi bir sunucu veritabanına geçilmelidir; şema bunun için doğrudan kullanılabilir.

**Eski JSON dosyasından geçiş.** Veritabanı boşsa ve `data/avlu.json` (ya da `AVLU_DATA`) varsa veriler açılışta bir kez oradan aktarılır; dosya yedek olarak kalır ve bir daha okunmaz.

**Örnek veri.** `seededAt` ve `seedVersion` `meta` tablosundadır; demo modunda 12 saatten eski ya da eski sürümden kalan örnek veri açılışta yeniden oluşturulur. Demo hesap içermeyen veride yalnızca yoklama anahtarı eksik etkinliklere anahtar eklenir. `npm run reset` veritabanını siler.

**Araç** (`npm run db`):

```bash
npm run db                                        # tablolar ve kayıt sayıları
npm run db -- sema                                # şemanın SQL hâli
npm run db -- sorgu "SELECT * FROM v_user_points" # salt okunur sorgu
npm run db -- disa-aktar yedek.json               # bütün veriyi JSON olarak dışa aktar
npm run db -- ice-aktar yedek.json                # veritabanını JSON dosyasından yeniden kur (sunucu kapalıyken)
```

Veritabanı dosyası herhangi bir SQLite aracıyla da açılabilir (ör. DB Browser for SQLite). Testler: `tests/veritabani.test.js` (kayıpsız gidiş-dönüş, yeniden açılışta kalıcılık, silme ve sıra, transaction geri alma, şema kısıtları, JSON'dan geçiş).

## 6. İçerik yönetimi

Örnek etkinlik ve duyurular `seed.js` içinde üretilip veritabanına yazılır. Gerçek kullanımda:

- **Duyurular** okulun resmi birimlerinden gelir. Yönetim paneli hazır: rolü `duyuru_yayinci` olan hesap (alanı `publishesAs`: birimin adı, ör. "Öğrenci İşleri") Duyurular sayfasından başlık, metin, kategori, önem derecesi ve isteğe bağlı geçerlilik tarihiyle yayımlar (`POST /api/announcements`). Duyuru birimin adıyla görünür; aynı birimin yayıncıları düzenleyip kaldırabilir. Yayımlanınca kategoriyi takip edenlere bildirim gider. Rol ve birim şimdilik veri dosyasında elle verilir. Okulun mevcut duyuru sisteminden RSS/JSON ile otomatik çekme henüz yok.
- **Etkinlikler** kulüp yöneticileri ve öğrenci konseyi tarafından girilir; her etkinlik oluşturulduğunda sunucu rastgele bir yoklama anahtarı üretir. Anahtardan türeyen kodu yalnızca o kulübün görevlileri (`organizes`) görür.
- **Öğrenci önerileri** (`events.propose`: 120 puan, doğrulanmış hesap) `eventProposals` kuyruğuna düşer (`POST /api/event-proposals`). Başlık, kategori, yer, en erken 1 saat ve en geç 90 gün sonrası, en fazla 12 saat süre, açıklama (bağlantısız), isteğe bağlı kontenjan ve afiş (mürekkep, desen, kelime). Aynı anda en fazla 3 bekleyen öneri, günde 3. Moderatör (`/api/mod/event-proposals/:id`) yayımlar ya da nedeniyle reddeder; kendi önerisine karar veremez. Yayımlanınca etkinlik oluşur, yoklama anahtarı o anda üretilir, `organizerIds` öneren öğrencidir: kodu o görür ama kendi etkinliğinden yoklama puanı alamaz. Öğrenci etkinlikleri (kulüp ve okul etkinlikleri değil) `event` türüyle şikâyet edilebilir; kaldırılınca takvimden çıkar ve o etkinlikten kazanılan yoklama puanları geri alınır. Böylece sahte bir etkinlikle arkadaşlara puan dağıtmak işe yaramaz.

- **Ders notu ekleri.** Ders notlarına en fazla 2 dosya eklenir: PDF (en fazla 5 MB) ya da tarayıcıda küçültülmüş fotoğraf. Tür ilk baytlardan belirlenir (`parseAttachment`, `shared/photo.js`); dosya adı temizlenir, uzantıyı gerçek tür belirler. Dosyalar ilan fotoğraflarıyla aynı klasörde durur ve `/api/photos/:id` ile sunulur. PDF `Content-Disposition: attachment` ve `sandbox` politikasıyla iner, tarayıcıda sitenin adresinde açılmaz. Kaldırılan notun ekleri yalnızca moderatöre açıktır. Telif hakkıyla korunan içeriğin denetimi şikâyet sistemiyle yapılır.

## 7. Ön yüz

- Yan paneller adrese bağlıdır (`/takas/l1`). Listeden açılan panel geçmişe kayıt ekler; tarayıcının ya da telefonun geri tuşu paneli kapatır.
- Afişler tuvale bir kez çizildiği için ilk çizimden önce afiş yazı tipinin yüklenmesi beklenir (en fazla 2,5 sn).

- Framework yok: Vite, ES modülleri ve küçük bir `h()` yardımcısı. Kullanıcı içeriği her zaman `textContent` ile yazılır; HTML olarak yorumlanmaz.
- WebGL yalnızca afiş ipinde kullanılır ve ayrı bir parçada (`ribbon`) yüklenir; diğer sayfalar three.js indirmez. WebGL yoksa ya da hareket azaltılmışsa afişler yatay kaydırılan düz bir diziye dönüşür.
- Afiş ipi ekrandan çıkınca ve sekme arka plandayken çizim durur. Dikey kaydırma hiçbir zaman engellenmez; ip yalnızca yatay sürükleme ve yatay tekerlekle hareket eder.
- Klavye: afişler arasında zaman cetvelindeki düğmelerle gezinilir; paneller `<dialog>` ile açılır (odak hapsi ve Esc yerleşik).

### 7.1 Uygulama olarak kurulum ve çevrimdışı (PWA)

- `public/manifest.webmanifest` ve simgeler (`node scripts/make-icons.js` üretir): telefonda "Ana ekrana ekle" ile uygulama gibi açılır; kısayollar: Etkinlikler, Rota bul.
- `public/sw.js` (yalnızca üretim derlemesinde, HTTPS ya da localhost'ta kaydedilir):
  - Sayfa: önce ağ, yoksa son kaydedilen `index.html`. `/assets/*`: değişmeyen dosyalar, önce önbellek.
  - Herkese açık okuma uç noktaları (kurallar, etkinlikler, duyurular, ilan ve gönderi listeleri, Civar haritası ve mekânlar) ile açılış için gereken `access`/`session`: önce ağ, yoksa son yanıt. Böyle bir yanıt `x-avlu-offline: 1` başlığıyla döner ve arayüz "son kaydedilen hâli görüyorsun" der.
  - Hiç önbelleğe alınmayanlar: yazma işlemleri, bildirimler, ilan ayrıntısı (takasın taraflarına iletişim bilgisi içerebilir), dosyalar, OpenStreetMap karoları (kullanım koşulları çevrimdışı önbelleği yasaklıyor) ve dış rota servisleri.
  - Hesap değişince (giriş, çıkış, başka hesapla açılış, hesap silme) API önbelleği silinir; paylaşılan cihazda önceki kişinin verisi görünmez.
  - Önbellek yapısı değişince `sw.js` içindeki `VERSION` artırılır; eski önbellekler etkinleşmede silinir.

## 8. Civar: kampüsün çevresi

Menüdeki beşinci bölüm. İki sekme var, harita her ikisinde de merkezde durur:

- **Keşfet:** yemek, kahve ve çalışma alanları, günlük ihtiyaçlar, kampüs içindeki önemli noktalar. Arama, kategori ve üç süzgeç (Cebe uygun, Şimdi açık, Öğrenci favorisi). Mekân kartında kaynak, çalışma saatleri, öğrencilerin fiyat bildirimi, notlar, en yakın durak ve "Buraya nasıl giderim?".
- **Ulaşım:** Nereden ve Nereye seçimi (mekân, durak, kampüs girişi, konumum ya da haritadan bir nokta), "şimdi" ya da bugün belirli bir saatte çıkış. Sonuçta en fazla üç seçenek, adım adım yol tarifi ve haritada çizim. Rota yokken yakındaki duraklar ve sıradaki kalkışlar, hatların gün içi seyri. Durak kartında hat hat kalkışlar ve öğrenci ipuçları.

### 8.1 İsim

Değerlendirilen adlar: Civar, Sokak, Kapı, Pusula, Rota. **Civar** seçildi: diğer menü adları gibi düz ve açıklayıcı, öğrencinin gündelik dilinde zaten var ("civarda ucuz ne yenir?") ve hem mekânları hem ulaşımı kapsıyor. Sokak ve Kapı (avludan dışarı açılan) şiirsel ama ne işe yaradığını ilk bakışta söylemiyor; Pusula ve Rota yalnızca yön bulmayı çağrıştırıyor.

### 8.2 Harita sağlayıcısı: neden kendi çizicimiz

| Seçenek | Artı | Kısıt |
| --- | --- | --- |
| OpenStreetMap karoları (tile.openstreetmap.org) | Ücretsiz, açık veri | Bağışla işletilir, SLA yok; yoğun kullanım, toplu indirme, çevrimdışı önbellek yasak; görünür atıf, uygulamayı tanıtan User-Agent ve Referer zorunlu. Ciddi bir üretim yükü için uygun değil. |
| OpenFreeMap (MapLibre vektör karoları) | API anahtarı yok, görüntüleme sınırı yok, kendi sunucuna kurulabilir | SLA yok; atıf zorunlu; MapLibre GL ile WebGL ve birkaç yüz KB ek paket gerekir. |
| Google Maps Platform | Toplu taşıma dahil rota, yer arama | Mart 2025'ten beri ürün başına aylık ücretsiz kullanım (Essentials 10.000, Pro 5.000 çağrı), sonrası ücretli; API anahtarı sunucuda saklanmalı, kullanım koşulları verinin saklanmasını kısıtlar. |
| Nominatim (OSM adres arama) | Ücretsiz | En fazla saniyede 1 istek, otomatik tamamlama yasak; uygulama içi arama için uygun değil. |

Prototipteki kampüs hayali olduğu için gerçek bir altlığın üstüne hayali mekânlar koymak örnek veriyi gerçekmiş gibi gösterirdi. Bu yüzden harita `src/map/riso-map.js` içinde bağımlılıksız yazıldı: Canvas 2D ile altlık (deniz, kara, yapı adaları, parklar, sokaklar) ve hat çizgileri, DOM ile işaretler. Kamera Web Mercator metresiyle tutulur ve yakınlaştırma düzeyi OSM karolarıyla aynı ölçektedir; `AVLU_MAP_TILES` ile herhangi bir XYZ raster karo kaynağı açılınca aynı çizici gerçek karoları çizer (testte doğrulandı). Üretimde önerilen yol: OpenFreeMap ya da kendi karo sunucusu (OpenMapTiles/Planetiler ile üretilmiş karolar). Karo sağlayıcısının koşullarına uymak işletenin sorumluluğundadır.

Mekân araması harici bir hizmete gitmez; depodaki mekânlar arasında yapılır. Böylece Nominatim'in otomatik tamamlama yasağı ve kullanım sınırı sorun olmaz.

### 8.3 Veri modeli

```
places           { id, name, cat, kind, at: [enlem, boylam], address, hours, hoursText, desc, features,
                   source: 'kurum' | 'osm' | 'ogrenci', status, checkedAt, updates[], suggestedBy? }
placeSuggestions { id, status: pending|published|rejected, suggestedBy, name, cat, kind, at, address, desc, hoursText }
placeTips        { id, targetType: 'place'|'stop', targetId, authorId, text, recommend, tags[], usefulBy[], status }
placePrices      { placeId, userId, level: 1|2|3, at }        (öğrenci başına bir bildirim)
placeFixes       { id, placeId, reporterId, field, note, status: open|accepted|dismissed }
```

- Kategoriler ve türler `shared/civar.js` içinde; yeni kategori bir satır eklemektir. Çalışma saatleri haftalık dakika aralıklarıdır (`[[açılış, kapanış]]`, gece yarısını geçen aralıklar desteklenir); OSM `opening_hours` alanının yaygın biçimleri çözülür, çözülemeyen metin tahmin edilmeden olduğu gibi gösterilir.
- Tarife GTFS'e yakın bir modeldir (`shared/transit.js` başındaki açıklama): duraklar, hatlar (`mode`: otobüs, ring, vapur, metro, tramvay, minibüs, tren) ve güzergâhlar; her güzergâhta gün türüne göre sefer başlangıçları. Birden çok kampüs için her kampüse ayrı bir tarife dosyası ve referans noktası verilir.
- Değişmeyen veriler (altlık, tarife) depoda tutulmaz, sunucu açılışta yükler. Öğrenci katkıları depodadır.

### 8.4 Rota motoru

`shared/transit.js`, Connection Scan Algorithm'in aktarma sayısını da tutan biçimidir: günün bütün araç hareketleri kalkış saatine göre bir kez taranır. Başlangıçtan ve varıştan en fazla 15 dakika yürünebilen duraklar, duraklar arasında 650 metreye kadar yürüyerek aktarma, aynı durakta 1 dakika aktarma payı. Aynı saatlerde varan seçenekler arasında aktarma (5 dk sayılır) ve 8 dakikayı aşan yürüme birlikte tartılır; yürümek daha hızlıysa araçlı seçenek gösterilmez. Sefer kalmadıysa ertesi sabahın ilk seçeneği gösterilir.

Sınırlar ve arayüzde nasıl söylendiği:
- **Canlı veri yok.** Saatler planlanan (ya da örnek) tarifedir; her sonuçta ve durak kartında yazar. GTFS-Realtime eklenirse `departures` çıktısına gecikme alanı eklenebilir; config'teki `realtime` alanı bunun için ayrıldı.
- **Sunucuda yürüme tahminidir.** Rota motoru sokak ağı bilmez: kuş uçuşu uzaklık × 1,3, dakikada 75 metre. Gerçek şehirde tarayıcı bunu yaya yolu rotasıyla düzeltir (bölüm 8.10); örnek kampüste ve rota servisi yanıt vermediğinde tahmin kalır ve "kuş uçuşu uzaklıktan tahmin" diye yazılır.
- **Tatiller ayrı tarife olarak tanınmaz.** İçe aktarma, seçilen haftanın çarşamba, cumartesi ve pazar seferlerini alır.

### 8.5 Toplu taşıma verisi nereden gelir?

GTFS, belediyelerin tarife yayımlamak için kullandığı açık biçimdir. Örneğin İBB Açık Veri Portalı'nda İETT GTFS verisi var; ancak sayfada bu verinin güncellenmeyeceği yazıyor ve Mobility Database bu beslemeyi indirilemiyor olarak gösteriyor. Yani her şehir için kaynağın güncelliği ayrıca kontrol edilmeli; bayat bir tarifeyi güncelmiş gibi göstermemek için içe aktarma tarihi arayüzde yazılır. Kampüsün kendi ring seferleri çoğu zaman hiçbir beslemede yoktur; bunlar için okulun ulaşım biriminden alınan saatlerle küçük bir GTFS dosyası hazırlanabilir (ya da `server/civar-data.js` biçiminde yazılabilir).

İçe aktarma: `node scripts/import-gtfs.js <klasör> --center=enlem,boylam --radius=6000 --out=data/transit.json`. Yalnızca kampüs çevresindeki duraklar ve bu duraklardan geçen seferler alınır; `frequencies.txt`, `calendar_dates.txt` ve `shapes.txt` desteklenir.

### 8.6 Öğrenci katkıları ve kötüye kullanım

| Katkı | Kim | Kural | Puan |
| --- | --- | --- | --- |
| Not yazmak (mekân ya da durak) | Giriş yapan | Yer başına bir not, günde 5; bağlantı ve telefon numarası kabul edilmez | Üç farklı öğrenci "işe yaradı" deyince +5 (haftada en fazla 4 not) |
| Fiyat bildirmek | Giriş yapan | Öğrenci başına bir bildirim (güncellenebilir), günde 20 | Yok |
| Yanlış bilgiyi bildirmek | Giriş yapan | Yer başına bir açık bildirim, günde 5 | Moderatör kabul ederse +5 |
| Yeni yer önermek | 40 puan, doğrulanmış hesap, hakkında açık şikâyet yok | Günde 3, aynı anda en fazla 3 bekleyen; kampüse 4 km'den uzak ya da yakında aynı adla bir yer varsa reddedilir | Moderatör yayımlarsa +10 |

- **Doğrulanmamış bilgi ayrı görünür.** Öğrenci önerisi haritada kesik kenarlı işaretle ve kartta "Öğrenci önerisi · bilgiler yerinde doğrulanmadı" etiketiyle görünür. Saatleri bilinmiyorsa "Öneren öğrenciye göre:" diye metin olarak yazılır, "açık/kapalı" hesaplanmaz.
- **Fiyat tutarı gösterilmez.** Doğrulanamadığı için yalnızca öğrencilerin bildirdiği seviye (cebe uygun, orta, pahalı) ve bildirim sayısı; en az 3 farklı öğrenci bildirmeden seviye görünmez. Öğrenci indirimi bilgisi hiç gösterilmez.
- **Puan yalnızca başkasının doğrulamasıyla.** Not yazmak, fiyat bildirmek ya da öneri göndermek tek başına puan getirmez.
- **Moderasyon.** Notlar ve mekânlar mevcut şikâyet sistemiyle şikâyet edilebilir; kaldırılınca o içerikten kazanılan puan geri alınır. Moderatör kendi önerisine ya da bildirimine karar veremez. Öneri, moderatörün ekranında konumuyla birlikte küçük bir haritada görünür.

### 8.7 Konum ve gizlilik

- Konum yalnızca öğrenci "Konumumu kullan" der ve ne için kullanılacağını anlatan açıklamayı onaylarsa tarayıcıdan istenir. İzin verilmezse her şey kampüs girişini başlangıç alarak çalışır.
- Konum bellekte tutulur, kaydedilmez. Rota isteği konumu POST gövdesinde gönderir (adres çubuğunda ve sunucu kayıtlarında görünmez); sunucu konumu yalnızca o hesaplamada kullanır, depoya yazmaz (`tests/civar.test.js` bunu doğrular).
- Örnek veride kampüs okyanusun ortasında olduğu için gerçek konum hiçbir zaman yakın çıkmaz; arayüz bunu söyler ve açıkça etiketli bir "örnek konum" önerir.

### 8.8 Gerçek kampüs: Denizli (Pamukkale Üniversitesi, Kınıklı Kampüsü)

`npm run kampus -- denizli` (`scripts/kampus-kur.js`) Overpass API'ye üç sorgu gönderir ve sonuçları `kampusler/denizli/osm/` altına ham olarak kaydeder (bir daha indirmeden yeniden dönüştürülebilir):

1. **Kampüs alanı:** hazır merkezin (Wikipedia'daki koordinat: 37.739787, 29.101539) 2,5 km çevresinde adında "Pamukkale" geçen `amenity=university` alanı. En büyük alan seçilir, sınırı sadeleştirilir; merkez ve sınır buradan alınır. Bulunamazsa hazır koordinat kullanılır. Ana giriş farklı bir noktadaysa `civar.config.json` içinde `campus.at` elle düzeltilebilir.
2. **Mekânlar:** 3 km çevrede adı olan lokanta, hızlı yemek, kafe, kütüphane, fırın, market, eczane, ATM, kırtasiye, çamaşırhane, kargo. Kampüs sınırının içindeki yemek yerleri ve kütüphaneler "Kampüs" kategorisine girer. `opening_hours` çözülebiliyorsa saatler, çözülemiyorsa metin olarak gösterilir.
3. **Duraklar ve hatlar:** 9 km çevredeki otobüs hattı ilişkileri (`type=route`) ve üyeleri olan duraklar; hat kaydı olmayan duraklar yalnızca 3 km çevreden. OSM'deki durak `ref` etiketi belediyenin durak numarasıdır (canlı kalkışlar için kullanılır).

**Hatlar belediyenin CBS servisinden.** OSM'de Denizli için tek hat (110) ve onun tek yönü kayıtlı; durakların bir kısmı belediyenin güzergâhından 200–500 m uzakta. Bu yüzden kurulum, rota hesabı için hatları belediyenin CBS servisinden (bölüm 8.9) kurar: 58 hattın 114 yönü, belediyenin güzergâh çizgisi ve çizgiye 25 m'den yakın duraklar (1780 durak). `cbsToTransit` (`server/providers/denizli-cbs.js`) her yönü bir güzergâha çevirir; durakların çizgi üzerindeki izdüşümü şekle eklenir (`stopIdx`), böylece binilen ve inilen durak arası tam yol çizgisiyle çizilir. Araç süresi güzergâh boyunca uzaklıktan tahmindir (dakikada 300 m). Durak adları büyük harften Türkçe başlık biçimine çevrilir (`trTitle`). `withCbs` (`scripts/kampus-kur.js`) OSM'deki aynı numaralı hatları çıkarır, belediyede olmayan hatları (ör. minibüs) ve onların duraklarını korur. CBS'e ulaşılamazsa ya da `--osm-hatlar` verilirse OSM hatları kullanılır; OSM'de güzergâh çizgisi olmadığı için onlar kurulumda OSRM araç yoluna oturtulur (`snapTransitShapes`, `--duz` ile kapatılır).

Harita yanıtı (`/api/civar/map`) güzergâh sayısı 40'ı aşınca şekilleri göndermez: 114 yönün soluk çizgileri okunmaz bir yumak olur ve yanıtı ~550 KB büyütür. Rota seçeneklerinin bacakları kendi çizgisini `/api/civar/plan` yanıtında taşır; belediye hat kartı güzergâhı ayrıca çizer. Durak çoksa Ulaşım'da yalnızca seçili rotanın durakları her yakınlıkta görünür, yakındakiler 15,2'de, gerisi 16,2'de.

**Saatsiz rota.** OpenStreetMap ve CBS sefer saati içermez. Bu durumda `planByLines` (shared/transit.js) başlangıca ve varışa yürüme mesafesinde durağı olan hatları bulur ve aktarmasız seçenekleri tahmini süreyle (yürüme + durak arası uzaklıktan araç süresi) sıralar. Arayüz "tahmini, bekleme hariç" der; saat göstermez, aktarmalı rota hesaplamaz.

**Belediye ulaşım servisi** (`server/providers/denizli.js`). Denizli Büyükşehir Belediyesi'nin `ulasim.denizli.bel.tr` servisi rota planlama (`/api/plan`), duraktan canlı kalkış ve otobüs konumu (`/api/bus-data`), sefer saatleri ve duyurular sunuyor. Bağlantı yazılırken okunan erişim politikası (https://ulasim.denizli.bel.tr/ai/access.md; 16 Ekim 2026'da bu adres 404 dönüyor, sitenin `robots.txt` dosyasındaki uyarı izinsiz erişimi, kazımayı, uç noktaların taklit edilmesini ve yeniden yayını yasaklıyor):
- Uygulamalar belediyenin verdiği `x-api-key` ile kullanır; anahtar Ulaşım Dairesi'nden istenir.
- Toplu indirme, durak numarası taramak ve veri setini yeniden dağıtmak yasak; GTFS dökümü bu yoldan verilmiyor.
- Hız sınırı: istemci başına 10 dakikada genel uç noktalar 120, `/api/plan` 60 istek. Atıf: ulasim.denizli.bel.tr.

Bağlantı bu kurallara göre yazıldı: yalnızca öğrencinin o an sorduğu rota ve baktığı durak sorgulanır (en yakın iki durak için canlı kalkış), istekler politikadaki sınırların altında tutulur, 429 yanıtında `Retry-After` süresince istek gönderilmez, rota 60 sn ve canlı kalkış 15 sn önbellekte tutulur, her sonuçta atıf yazılır. Anahtar yalnızca ortam değişkeninden okunur (`AVLU_DENIZLI_API_KEY`), adres çubuğuna konmaz. Servis yanıt vermezse Civar OpenStreetMap'teki saatsiz hat bilgisine düşer ve bunu söyler.

Not: Bu bağlantı belediyenin OpenAPI belgesindeki yanıt biçimlerine göre yazıldı ve sahte yanıtlarla test edildi (`tests/kampus.test.js`); gerçek anahtarla denenmedi. Anahtar gelince ilk iş olarak bir rota ve bir durak sorgusuyla doğrulanmalı. Anahtarla verilen erişimin koşulları (ör. ticari kullanım, önbellek süresi) belediyenin anlaşmasına göre değişebilir; kod onlara göre ayarlanmalı.

### 8.9 Belediyenin CBS servisi: bütün duraklar, güzergâhlar, kart dolum noktaları

`server/providers/denizli-cbs.js`, Denizli Büyükşehir Belediyesi'nin herkese açık ArcGIS servisini (`https://adres.denizli.bel.tr/arcgis/rest/services/Otobus/otbushatsorgu/MapServer`) kullanır. 16 Ekim 2026'da denendi:

| Katman | İçerik | Kullanılan alanlar |
| --- | --- | --- |
| 0 `durak` | 1836 durak (nokta) | `Adi` (ad), `Ulasimid` (belediyenin durak numarası; OSM'deki `ref` ile aynı). `Durakkodu`, `durak_no`, `hatyonid` boş. `Durak_durum` (1 ya da 2) anlamı belgelenmediği için kullanılmaz. |
| 1 `DOLUMNOKTASI` | 80 kart dolum noktası | `adi`, `aciklama`, `adres`, `bayituru` |
| 2 `hatyon` | 58 hattın 114 yön güzergâhı (çizgi) | `hatno`, `adi`, `hatyon` (1/2) |
| 3 `hat` | 51 kayıt | **Kullanılmaz:** eski hat numaraları (1–43); `hareketsaat` alanında saat yok, hat numarası tekrarlanıyor. |

`Otobus/duraklar`, `Otobus/dolumnoktasi` ve hat başına servisler (`Otobus/110` …) aynı verinin kopyaları. Servis anahtar istemiyor, JSON veriyor, `outSR=4326` ile WGS84 koordinat döndürüyor (yerel sistem Web Mercator 3857), CORS isteğin kaynağını kabul ediyor. Yine de istekler sunucudan gider: tarayıcı belediyeye hiç istek göndermez, veri önbellekten gelir.

Servisin kısıtları ve karşılıkları:
- **Sayfalama yok** (ArcGIS 10.31, `maxRecordCount` 1000): önce `returnIdsOnly`, sonra `objectIds` ile 400'lük parçalar. İstekler **POST** ile gider; 400 nesne numarası IIS'in adres uzunluğu sınırını aşıp 404 döndürüyor.
- **Sunucunun adı zaman zaman çözülemiyor** (DNS): her istek üç kez denenir; başarısız denemeden sonra 5 dakika yeniden denenmez.
- **Önbellek:** 24 saat bellekte; ham yanıtlar `data/denizli-cbs.json` kopyasında (git'e girmez). Servis yanıt vermezse son kopya tarihiyle ve "eski" uyarısıyla gösterilir; kopya da yoksa uç noktalar 503 döner ve arayüz "Tekrar dene" gösterir.
- **Durak–hat bağı kayıtta yok.** Sunucu her yön güzergâhına 25 metreden yakın durakları bulur ve güzergâh boyunca sıralar. Bu bir tahmindir: yolun karşı tarafındaki durak da eşleşebilir, otobüsün o durakta durduğu kesin değildir. 110 hattında OSM'deki 33 duraktan 31'i bulundu, ama toplam eşleşme 80'i aşıyor. Arayüzde her yerde "tahmini" yazar.

  29 Ekim 2026'dan beri bu eşleşme rota motoruna (`planByLines`) **beslenir** (bölüm 8.8): OSM'de tek hat ve tek yön olduğu için kampüsten şehir merkezine rota hiç çıkmıyordu. Bedeli: karşı şeritteki durak da "bu hattın durağı" sayılabilir. Durağın yolun hangi yanında kaldığına bakarak ayırmak denendi; CBS çizgileri şeride göre çizilmediği için güvenilir değil (OSM'deki 110 durakları iki yönün de solunda çıktı). Karşı şeritteki durak çoğunlukla aynı adı taşır ve yön, rota adımında "… yönü" diye yazılır. Tarife kaynağı notu (`transit.source.note`) eşleşmenin resmî durak listesi olmadığını her sonuçta söyler. Durak ve güzergâh verisi artık depodaki `kampusler/denizli/transit.json` içinde de durur: herkese açık yayından önce aşağıdaki kullanım koşulları notu buna da uygulanmalı.

Uç noktalar: `GET /api/civar/belediye` (hatlar, duraklar `[kimlik, no, ad, enlem, boylam]`, dolum noktaları), `GET /api/civar/belediye/hat/:no` (iki yön güzergâhı ve tahmini durak sırası), `GET /api/civar/belediye/durak/:id` (durak, yakından geçen hatlar, aynı numaralı OSM durağı). Belediyenin ulaşım servisi anahtarla bağlıysa durak kartı canlı kalkışları durak numarasıyla oradan alır; değilse kalkış ve varış süresi gösterilmez.

**Kullanım koşulları.** CBS servisinde lisans ya da kullanım şartı yazmıyor. Kart dolum noktaları ayrıca Denizli Açık Veri Platformu'nda (https://acikveri.denizli.bel.tr/dataset/denizli-otobus-kart-dolum-yerleri, KML/SHP/DWG, Eylül 2025) "Denizli Açık Veri Lisansı" ile yayımlanıyor: ticari dahil serbest kullanım, atıf zorunlu. Durak ve güzergâh verisi için böyle bir lisans bulunamadı; herkese açık yayından önce Ulaşım Dairesi'nden yazılı onay alınması önerilir. Platformun Ulaşım grubundaki diğer veri seti (otobüs yolcu sayıları, aylık toplam) bu özelliklerle ilgili değil.

**Bu kaynaklarda olmayanlar:** sefer saatleri, canlı otobüs konumu, tahmini varış süresi, ulaşım duyuruları. Hepsi yalnızca `ulasim.denizli.bel.tr` portalında ve belediyenin izni (API anahtarı) olmadan kullanılamaz. Arayüz bunu söyler ve portala bağlantı verir; saat ya da süre uydurmaz.

### 8.10 Yaya ve araç yolu rotası (OSRM)

Gerçek şehirde (`dataKind: 'real'`) tarayıcı, FOSSGIS'in herkese açık OSRM sunucularını kullanır (`src/map/route.js`): `routing.openstreetmap.de/routed-foot` (yaya) ve `routed-car` (araç). Örnek kampüste hiç çağrılmaz.

- **Rota sonuçları (Ulaşım):** sonuç gelince doğrudan yürüyüş ve her yürüme bacağı yaya yolu rotasıyla bir kez yeniden hesaplanır: mesafe, haritadaki çizgi, saatsiz seçeneklerde süre ve toplam. Sunucu gerçek şehirde biraz geniş bir aday listesi gönderir (`planByLines` `slack: 1.6`, en fazla 5); yürümekten yavaş kalan saatsiz seçenekleri istemci eler ve en fazla üçünü gösterir. Tarifeli seçeneklerde saatler değişmez, yalnızca mesafe ve çizgi. Başlangıç ya da varış durağın kendisiyse (30 m'den yakın) o yürüme adımı yazılmaz.
- **Listeler (Keşfet, Kampüs):** başlangıç noktasından bütün mekânlara ve binalara yürüme süresi tek bir tablo isteğiyle (`/table`, 300'lük parçalar) alınır; başlangıç değişince (konum) yeniden. Gelene kadar ve gelmezse kuş uçuşu tahmin gösterilir; kartlardaki not hangisi olduğunu söyler.
- **Kartlardaki "Yürüme rotasını haritada göster"** alternatif rotalarla birlikte çizer.
- **Araç yolu:** yalnızca güzergâh çizgisi olmayan (OSM'den gelen) hatları kurulumda yollara oturtmak için.

İstekler önbellekte tutulur (60 rota; istek sürerken de: aynı rota iki yerden aynı anda istenirse bir kez gider). Servis yanıt vermezse ya da sınır aşılırsa sessizce tahmine düşülür.

**Kullanım sınırı.** Ortak sunucu adil kullanım içindir; garanti ve hizmet sözü yoktur ve yoğun kullanımda istemciyi kısıtlar (29 Ekim 2026'da yoğun denemeden sonra "429 Bandwidth limit exceeded" döndü). Çok kullanıcılı yayında kendi OSRM sunucunu kullan: Türkiye OSM özütüyle (Geofabrik) `osrm-backend`'in `foot.lua` ve `car.lua` profilleri, ya da Valhalla/GraphHopper. Adres `createRouter({ url, carUrl })` ile verilir. Kampüs girişinden mekânlara süreler her ziyaretçi için aynıdır; trafik artarsa bunlar sunucuda günde bir hesaplanıp `/api/civar/places` yanıtına eklenebilir.

### 8.11 Kampüs bölümü: binalar, yerleşkeler ve 3B görünüm

Civar'ın üçüncü sekmesi (`/civar/kampus`) kampüsün içini gösterir: bina tabanları türlerinin mürekkebiyle boyanır, binalar ve kapılar listelenir, ad, bölüm ya da hizmetle aranır (`searchCampus`, `shared/kampus.js`).

**İki kaynak birleşir** (`shared/kampus.js`, sunucuda `campusData`):
- **Geometri:** `kampus-binalar.json`, OpenStreetMap'ten (`scripts/import-kampus.js`). Bina tabanı, varsa kat sayısı ve OSM'deki ad. Kat sayısı yoksa türüne göre tahmin edilir ve arayüzde `~` ile işaretlenir.
- **Bilgi:** `kampus-bilgi.json`, ekibin elle yazdığı dosya. Ad, kısa ad, tür, bölümler, hizmetler ve kapı, güvenlik, acil girişi gibi noktalar (`noktalar`). Geometrinin üstüne yazılır; OSM'de adı olmayan binaya ad verebilir. `unitsVerified: false` bölüm listelerinin okulun resmî listesiyle henüz karşılaştırılmadığını söyler; arayüz bunu "Bu rehber nereden geliyor?" bölümünde yazar.
- **Kaldırılanlar:** `kampus-binalar.json` içindeki `removed.ids`, yerinde olmadığı bildirilen ama OSM'de hâlâ kayıtlı binaları kaydeder. Bu binalar dosyanın `buildings` dizisinde yoktur; `scripts/import-kampus.js` dosyayı yeniden üretirken listeyi korur ve o binaları yeniden eklemez. Arka plan harita karolarında gri olarak görünmeye devam edebilirler.

**Yerleşkeler.** `civar.config.json` içindeki `yerleskeler` dizisi ana kampüsten ayrı yerleşkeleri tanımlar (şu an Denizli Teknik Bilimler Meslek Yüksekokulu, `kampusler/denizli/myo/`; okulun sitesindeki adres Kınıklı Mh. Fakülte Caddesi No: 38, yerleşkenin Fakülte Caddesi kapısıyla örtüşür). Her yerleşkenin adı, ortası (`at`), sınırı (`outline`), bina ve bilgi dosyası vardır. Kampüs sekmesinin üstündeki seçiciyle geçilir; liste, bina tabanları, işaretler ve açıksa 3B görünüm o yerleşkeye geçer, harita yerleşkenin sınırına sığdırılır. Veri `GET /api/civar/kampus?y=<kimlik>` ile alınır; bina kimlikleri yerleşkeler arasında çakışmaz, etkinlik yeri eşleştirmesi (`locate`) bütün yerleşkelerin binalarına bakar. Yürüme süreleri ana kampüste ana kampüsün ortasından, ek bir yerleşke seçiliyken o yerleşkenin ortasından hesaplanır (konum paylaşıldıysa her zaman konumdan).

**Çit.** Yerleşkede `"cit": true` varsa sınırı kesik çizgi yerine çit olarak çizilir: 2B haritada düz hat ve direkler (yakınlaşınca tel), 3B görünümde 2,1 m yüksekliğinde direkler, iki boru ve saydam tel örgü. Kapı noktalarının önünde (sınırın en yakın noktasında, ±4,5 m) çit açık bırakılır (`fenceRuns`, `shared/kampus.js`). Kapılar yapılandırmayla birlikte gönderilir; çit, Kampüs bölümü açılmadan Keşfet ve Ulaşım'da da çizilir.

**Öğrencinin yerleşkesi.** Okul hesabından gelen bölüm (`dept`) önce binaların bölüm listelerinde (`units`), sonra bilgi dosyalarındaki `programlar` listesinde aranır (`homeOf`). `programlar`, binası haritada işaretli olmayan birimleri tutar: ana kampüste Mimarlık ve Tasarım Fakültesi, Denizli Sosyal Bilimler MYO ve Denizli Sağlık Hizmetleri MYO (ikisinin adresi de Kınıklı); MYO yerleşkesinde Teknik Bilimler MYO'nun 13 programı (okulun sitesinden, Aralık 2026). Eşleşme tam yapılır; yazım farkları ("Müh.", "Programı", "(İÖ)") ve Türkçe harfler normalleştirilir, böylece MYO'nun "Makine" programı "Makine Mühendisliği" ile karışmaz. Kampüs bölümü ilk açılışta öğrencinin yerleşkesiyle gelir; listenin üstündeki kart bölümü ve fakülteyi gösterir, "Binana git" ya da "Yerleşkene geç" der. Öğrenci seçiciyle yerleşke değiştirirse o oturumda yeniden uygulanmaz. Bölüm bulunamazsa ana kampüs açılır ve kart bunu söyler. İlçelerdeki MYO'lar (Çal, Buldan, Tavas...) haritada yok.

MYO binalarının OSM'de adı yok; ekip onları kuzeyden güneye numaraladı ("Bina 1" …). Bunlar okulun resmî blok adları değildir ve bilgi dosyasının notunda böyle yazar. Yerinde olmadığı bildirilen 6, 7, 10, 11 ve 12 numaralı binalar kaldırıldı (14 Aralık 2026).

**3B görünüm** (`src/map/campus-3d.js`, Three.js). "Kampüsü 3B gez" ya da haritadaki 3B düğmesi açar; modül ve Three.js ilk açılışta indirilir, düz harita yalnız kullananlar için yük taşımaz.
- Bina tabanları kat sayısı × 3,6 m (`LEVEL_HEIGHT`) yükseltilir. Koordinatlar kampüs ortasına göre metredir.
- İki görünüm: **Gerçekçi** (gökyüzü, pencereli cepheler, dokulu zemin, gölge, yeşil alanlarda ağaç; koyu temada gece ve yanan pencereler) ve **Çizim** (Avlu'nun riso harita diliyle aynı). Ağaçlar ve cephe ayrıntısı temsilidir; gerçek olan yalnızca bina tabanı ve kat sayısıdır.
- Bina adları gerçek `<button>` öğeleridir: klavyeyle gezilir, ekran okuyucu okur, tıklanınca bina kartı açılır. Arama ve tür süzgeci 3B'de de uygulanır (eşleşmeyenler soluk).
- Kamera kıpırdamıyorsa kare çizilmez. Ekran kartı kullanılamıyorsa (yazılımsal çizici) ve telefonda dokular, gölge ve çözünürlük düşürülür.

## 9. Okulun sitesindeki duyurular

Duyurular sayfası iki kaynağı tek akışta gösterir: birimlerin Avlu'da yayımladıkları (bölüm 6, rol `duyuru_yayinci`) ve okulun sitesindeki duyurular (`server/providers/pau-duyuru.js`).

**Kaynak.** Pamukkale Üniversitesi'nin duyuru sayfası (`https://www.pau.edu.tr/pau/tr/duyurular`). Sitenin RSS beslemesi ve `robots.txt` dosyası yok (Aralık 2026). Liste sayfası bütün arşivi tek seferde verir (~2,7 MB, 2.700'ü aşkın duyuru); her duyurunun kendi sayfası vardır (`/pau/tr/duyuru/<adres>`).

**Nazik okuma.**
- Liste en fazla saatte bir alınır, hata olursa 15 dakika beklenir. Yalnızca en yeni 60 duyuru tutulur.
- Duyuru sayfaları yalnızca yeni duyurular için, sırayla ve aralarında 1,5 saniye beklenerek alınır (açılışta en çok 12). Öğrenci metni henüz alınmamış bir duyuruyu açarsa o an tek bir istek gider.
- Yalnızca listede görülen adresler istenir; istemci sunucuya başka bir adres sorgulatamaz.
- İstekler kendini tanıtan bir User-Agent ile gider. Okul bir API ya da besleme sunarsa bu bağlantı onunla değiştirilmeli; okulla anlaşma bunu da kapsamalı.

**Önbellek ve kopya.** Son durum `data/pau-duyuru.json` dosyasına yazılır; site yanıt vermezse son kopya gösterilir ve arayüz "son denemede siteye ulaşılamadı" der. Bu dosya da yoksa projeyle gelen anlık kopya (`kampusler/denizli/pau-duyuru.json`, `npm run duyuru` yeniler) gösterilir. Sunucusuz önizleme de bu kopyayı kullanır (`server/core/school-static.js`). `AVLU_OKUL_DUYURU=kopya` ağa hiç çıkmaz, `kapali` bölümü gizler.

**Güvenlik.** Okulun HTML'i istemciye HTML olarak gitmez. Sunucu metni bloklara (paragraf, ara başlık, madde) ve bağlantılara çevirir; betik, stil ve biçim atılır, bağlantılarda yalnızca `http`, `https` ve `mailto` kalır. Arayüz blokları `textContent` ile yazar. Görseller aktarılmaz; sayısı söylenir ve okulun sayfasına yönlendirilir.

**Kategori.** Okulun duyurularında kategori yok. `shared/duyuru.js` başlıktan kural tabanlı bir kategori çıkarır (Burs, Uluslararası, Akademik takvim, Kariyer ve staj, Kurs ve sertifika, Personel ilanı...). Metne yalnızca belirgin işaretlerle bakılır ("Erasmus", "yatay geçiş"), çünkü "uluslararası" ya da "eğitimi" gibi genel kelimeler yanıltır. Personel ilanları öğrenciye dönük olmadığından "Tümü" görünümünde gizlenir ve sayısı söylenir.

**Arayüz.**
- Arama başlık, özet, kaynak ve kategoride çalışır. Kaynak sekmeleri ve kategori çipleri vardır; çiplerde yalnızca o kaynakta geçen kategoriler sayılarıyla görünür. Akış Bugün, Bu hafta, Bu ay ve Daha eski diye gruplanır, 20'şer gösterilir.
- Her duyurunun adresi vardır (`/duyurular/<id>`, okulunkiler `okul-<adres>`). Bildirimler ve ana sayfa doğrudan duyuruyu açar.
- Okunmamış işareti yalnızca bu cihazda tutulur (`localStorage`), sunucuya gitmez. İlk ziyarette son üç günün duyuruları yeni sayılır.
- Okulun duyurusunda kaynak, okulun sayfasına bağlantı ve "bağlayıcı olan okulun sayfasıdır" notu her zaman görünür.

**Sınırlar.** Takip edilen kategoride okulun sitesinde yeni duyuru çıkınca bildirim gönderilmiyor; yalnızca Avlu'da yayımlananlar bildirim üretir. Fakülte ve birim sitelerinin duyuruları (`/<birim>/tr/duyurular`, aynı yapı) henüz okunmuyor; bağlantı birim listesiyle genişletilebilir.
