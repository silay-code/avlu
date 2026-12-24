# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Pamukkale Üniversitesi öğrencileri (Kınıklı Kampüsü ve Denizli Teknik Bilimler MYO). Çoğunlukla telefondan, ders arasında, yürürken ya da kampüse giderken bakarlar: kısa oturumlar, tek elle kullanım. İkincil kullanıcılar: kulüp görevlileri (etkinlik, yoklama kodu), Öğrenci Konseyi moderatörleri ve duyuru yayıncıları, Öğrenci İşleri yetkilisi (kayıt onayı, rol atama).

## Product Purpose

Avlu dijital kampüs alanıdır: öğrenciler etkinlikleri keşfeder ve yoklamaya katılır, birbirine yardım eder (not, soru, çalışma), kullanmadığı eşyaları puanla takaslar, okul duyurularını takip eder ve kampüsün çevresini (yemek, kahve, günlük ihtiyaç, ulaşım) harita üzerinde keşfeder. Başarı: öğrencinin kampüste "bugün ne var, nereye gideceğim, kime sorayım" sorusunu tek yerde, telefonda birkaç saniyede yanıtlaması.

## Positioning

Genel bir sosyal ağ ya da ilan sitesi değil; okulun kimlik sistemine bağlı (OpenID Connect), yalnızca o kampüsün öğrencilerine açık, gerçek kampüs verisiyle (OpenStreetMap binaları, Denizli Büyükşehir CBS durak ve hatları, pau.edu.tr duyuruları) çalışan bir alan. Güven, katkıyla kazanılan puan ve kilitlerle kurulur (yeni hesapta takas kilitli).

## Operating Context

Telefonda tarayıcı ya da ana ekrana eklenmiş PWA. Ders programı, yürüme mesafesi ve otobüs hattı gündelik bağlamdır. Proje bir okul projesi olarak sunulur (teslim 18 Aralık 2026); sunumda demo hesaplarla (Deniz, Elif, Mert, Kaan, Hülya) gezilir.

## Capabilities and Constraints

- Bölümler: Ana sayfa, Etkinlikler, Duyurular, Takas, Yardımlaşma, Civar (kampüs 3B, harita, ulaşım), Ben (profil), Yönetim, Moderasyon, KVKK.
- Saf JavaScript + Vite; çerçeve yok. Haritalar ve 3B kampüs Three.js ve kendi vektör motoruyla. Sunucu Node 22 + yerleşik SQLite; bağımlılık yok.
- Giriş okul hesabıyla; panelde "Kayıt ol" yok (kendi kaydı `AVLU_KAYIT=acik` ile açılır). Bölüm ve sınıf okuldan gelir, profilde kilitlidir.
- Prototip: etkinlikler, ilanlar ve öğrenciler örnek veridir; "PAÜ sitesi" etiketli duyurular gerçektir.

## Brand Commitments

Ad: Avlu. Arayüz dili Türkçe, sade ve doğrudan; öğrenciye "sen" diye hitap eder. Görsel kimlik DESIGN.md'de: fotokopi kâğıdı üzerine riso baskı, dört bölüm dört mürekkep.

## Evidence on Hand

Gerçek veri: kampüs binaları ve mekânlar (OSM), duraklar ve hatlar (Denizli CBS, `data/denizli-cbs.json`), PAÜ duyuruları (`data/pau-duyuru.json`). Gerçek kullanıcı yorumu, kullanım istatistiği ya da referans yoktur; bunlar uydurulmaz.

## Product Principles

1. Telefon önce: her ekran önce 390 px genişlikte doğru olmalı, masaüstü genişler.
2. Güven katkıyla kazanılır: kilitler ne gerektiğini ve ne kadar kaldığını açıkça söyler.
3. Gerçek veri sahte veriden ayrı işaretlenir; prototip olduğu gizlenmez.
4. Okulun verdiği bilgi (ad, bölüm, sınıf) öğrenciden tekrar istenmez.

## Accessibility & Inclusion

Okunabilirlik için Atkinson Hyperlegible gövde yazısı; 44 px dokunma hedefleri; görünür odak halkası; `prefers-reduced-motion` ve koyu tema desteği. Küçük metin her zaman siyah mürekkeple yazılır (renkli mürekkep yalnızca yüzey ve işaret).
