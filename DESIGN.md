---
name: Avlu
description: Fotokopi kâğıdı üzerine riso baskı; dört bölüm, dört mürekkep.
colors:
  paper: "#eceeea"
  paper-sunk: "#e2e5e0"
  sheet: "#f6f7f4"
  ink: "#17191e"
  ink-soft: "#555a63"
  ink-pink: "#ff4fa3"
  ink-blue: "#3a5be0"
  ink-yellow: "#ffcf1f"
  ink-green: "#00a36c"
  ink-orange: "#ff6c2f"
  danger: "#b3261e"
  map-water: "#cdd8ef"
  map-road: "#fdfdfb"
typography:
  display:
    fontFamily: "Anybody, Arial Black, system-ui, sans-serif"
    fontSize: "clamp(2rem, 6vw + 0.9rem, 5.6rem)"
    fontWeight: 800
    lineHeight: 0.9
    letterSpacing: "-0.025em"
    fontVariation: "'wdth' 120"
  title:
    fontFamily: "Anybody, Arial Black, system-ui, sans-serif"
    fontSize: "clamp(1.9rem, 4vw, 2.6rem)"
    fontWeight: 800
    lineHeight: 0.98
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Atkinson Hyperlegible, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.55
    fontFeature: "'tnum'"
  label:
    fontFamily: "Atkinson Hyperlegible, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 700
    lineHeight: 1.4
  fine:
    fontFamily: "Atkinson Hyperlegible, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
rounded:
  print: "4px"
  row: "6px"
  card: "12px"
  toast: "14px"
  pill: "999px"
spacing:
  gutter: "clamp(16px, 3vw, 40px)"
  max: "1360px"
  bar: "64px"
  touch: "44px"
components:
  button:
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "10px 18px"
    height: "44px"
  button-ink:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.pill}"
    padding: "10px 18px"
    height: "44px"
  chip:
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "6px 14px"
    height: "38px"
  chip-selected:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.pill}"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.toast}"
    padding: "14px 18px 14px 14px"
  aside-print:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.print}"
    padding: "22px"
---

# Design System: Avlu

Kaynak: `src/styles/main.css` (belirteçler ve ortak bileşenler), `src/styles/views.css` (sayfalar), `src/styles/civar.css` (harita ve kampüs). Bu dosya var olan sistemi kaydeder; yeni değer uydurmaz. Belirteçler CSS'te `--paper`, `--ink`, `--pink` gibi adlarla durur; yeni kodda her zaman CSS değişkeni kullanılır, hex yazılmaz.

## Overview

**Creative North Star: "Okul panosuna asılmış riso baskı"**

Avlu, kampüs koridorundaki ilan panosunun dijital hâlidir: açık gri fotokopi kâğıdı, üstünde az sayıda canlı mürekkeple basılmış afişler, el ilanları ve listeler. Mürekkepler `multiply` ile üst üste biner (koyu temada `screen`), kâğıdın üzerinde çok hafif bir nokta dokusu vardır. Arayüz bir uygulamadır, pazarlama sayfası değil: hız, taranabilirlik ve tek elle kullanım önce gelir; kişilik mürekkepte, büyük geniş başlıklarda ve afiş öğelerinde yaşar.

Her bölümün bir mürekkebi vardır ve o bölümün her yerinde aynı kalır. Renkli mürekkep yüzey ve işarettir; okunacak küçük metin her zaman siyah mürekkep (`--ink`) ile yazılır.

**Key Characteristics:**
- Dört bölüm, dört mürekkep: Etkinlikler pembe, Duyurular mavi, Takas sarı, Yardımlaşma yeşil; Civar turuncu.
- Geniş ve ağır Anybody başlıklar, okunaklı Atkinson Hyperlegible gövde.
- Satır listeleri (ince çizgiyle ayrılmış), kart ızgarası değil.
- Afiş ve el ilanı öğelerinde üstte ya da solda kalın mürekkep şeridi (baskı izi).
- Telefonda altta sekme çubuğu; üst çubuk aşağı kaydırınca gizlenir.

## Colors

Kâğıt, siyah mürekkep ve beş baskı mürekkebi. Mürekkepler `[data-ink]` özniteliğiyle `--c` (mürekkep) ve `--on-c` (üstündeki metin) olarak verilir.

### Primary
- **Etkinlik Pembesi** (#ff4fa3, `--pink`): Etkinlikler bölümü; ana sayfadaki nokta işareti.
- **Duyuru Mavisi** (#3a5be0, `--blue`; koyu temada #6f8bff): Duyurular; üstündeki metin `--on-blue`.
- **Takas Sarısı** (#ffcf1f, `--yellow`): Takas; üstünde her zaman siyah metin.
- **Yardım Yeşili** (#00a36c, `--green`): Yardımlaşma.
- **Civar Turuncusu** (#ff6c2f, `--orange`): Civar, harita ve ulaşım.

### Neutral
- **Fotokopi Kâğıdı** (#eceeea, `--paper`): Sayfa zemini.
- **Gömme Kâğıt** (#e2e5e0, `--paper-2`): Üzerine gelinen satır, gömülü alanlar.
- **Üst Yaprak** (#f6f7f4, `--sheet`): Panel, yan panel, seçili sekme; zeminin üstünde duran kâğıt.
- **Siyah Mürekkep** (#17191e, `--ink`): Metin, birincil düğme, seçili çip.
- **Soluk Mürekkep** (#555a63, `--ink-2`): İkincil metin, meta bilgisi.
- **Çizgi** (`--rule` %14, `--rule-strong` %32 siyah): Ayırıcılar ve sessiz kenarlıklar.
- **Tehlike** (#b3261e, `--danger`): Hata, yaptırım, silme.

### Named Rules
**Siyah Mürekkep Kuralı.** 16 px altındaki metin renkli mürekkeple yazılmaz; renk noktada, şeritte ya da yüzeyde kalır.
**Bir Bölüm Bir Mürekkep Kuralı.** Bir bölümün mürekkebi başka bölümde vurgu olarak kullanılmaz; karışık sayfalarda (Ana sayfa, Ben) her öğe kendi bölümünün mürekkebini taşır.

## Typography

**Display Font:** Anybody (değişken, 120–125 % genişlik, 800 ağırlık), yedek Arial Black. Afiş başlığı gibi geniş ve sıkı.
**Body Font:** Atkinson Hyperlegible 400/700, yedek system-ui. Okunabilirlik için seçildi; rakamlar tablo hizalı (`tabular-nums`).

### Hierarchy
- **Display** (800, clamp(2rem, 6vw + 0.9rem, 5.6rem), 0.9, −0.025em): Bölüm başlığı (`.section-title`), sayfa başına bir tane.
- **Title** (800, clamp(1.9rem, 4vw, 2.6rem), 0.98): Yan panel başlığı (`.sheet-title`).
- **Row title** (700, 1.1–1.15rem): Etkinlik ve gönderi satırı başlığı; öne çıkan etkinlikte Anybody 1.45rem.
- **Body** (400, 16px, 1.55): Gövde; uzun metin en çok 62ch (`.prose`).
- **Label** (700, 14px): Form etiketi, çip, panel etiketi. Cümle düzeninde, büyük harf ve harf aralığı yok.
- **Fine** (400, 13–14px, `--ink-2`): Meta, ipucu, sayaç.

### Bilinçli istisnalar
- **Durak panosu** (`.stop-board`, civar.css): `ui-monospace, SFMono-Regular, Consolas` ve LED sarısı `#ffb21a` koyu zeminde; gerçek durak ekranını taklit eder.
- **Bilgi rozeti** (`.cv-badge::before`): eğik Georgia "i" harfi, bilgi simgesi olarak.
- **3B kampüs** (`src/map/campus-3d.js`): bina, toprak ve gökyüzü malzemeleri sahneye özgü renklerdir, arayüz paletine dahil değildir.

## Layout

- Kapsayıcı: `.wrap`, en çok 1360px, yan boşluk `clamp(16px, 3vw, 40px)`.
- Üst çubuk 64px, yapışkan, bulanık kâğıt zemin.
- Kırılma noktaları: 960px (iki sütun teke iner), 860px (masaüstü menü yerine alt sekme çubuğu), 760px (satırlar telefona dizilir), 640px (yan panel alttan açılır), 520px ve 380px (küçük telefon).
- Listeler satır düzenindedir: her satır üstte 1px `--rule` çizgisi; üzerine gelince `--paper-2` zemin ve 12px içeri kayma.
- Ritim: 8, 12, 14, 18, 22px aralıklar; bölümler arasında geniş boşluk.

## Elevation & Depth

Düz kâğıt katmanları; tek gölge vardır ve yalnızca "üstte duran kâğıt" (afiş, yan not, bildirim) için kullanılır.

**Shadow Vocabulary**
- `--shadow`: `0 1px 0 rgba(23,25,30,.06), 0 10px 30px -12px rgba(23,25,30,.28)` (koyu temada `0 10px 30px -12px rgba(0,0,0,.7)`): afiş, yan not kutusu, bildirim, harita kartı.

Etkinlik afişi hafif eğik durur (`rotate(-2deg)`), panoya iğnelenmiş kâğıt gibi.

## Shapes

- 4px: baskı öğeleri (afiş, yan not, eşya çizimi). Bu öğelerde üstte 8–10px ya da solda 4–14px kalın mürekkep şeridi bilinçli bir motiftir: riso baskının kâğıt kenarındaki mürekkep izi.
- 6px: liste satırının üzerine gelme zemini.
- 10–12px: kutu, sekme, form alanı.
- 14px: bildirim.
- 999px: düğme, çip, puan rozeti.
- 50%: mürekkep noktası (`.ink-dot`), onay işareti.

## Components

**Düğme** (`.btn`): Hap biçimi, en az 44px, 1.5px siyah kenarlık, kalın yazı. Üzerine gelince 1px yükselir, basınca 1px iner. Varyantlar: `.btn-ink` (siyah dolgu), `.btn-c` (bölüm mürekkebi dolgu), `.btn-quiet` (soluk kenarlık), `.btn-block`. Devre dışı: %45 opaklık.

**Çip** (`.chip`): Filtre seçimi, 38px, hap, `--rule-strong` kenarlık; seçili (`aria-checked='true'`) siyah dolgu. Telefonda tek satırda yana kayar, kenarda solma.

**Mürekkep noktası** (`.ink-dot`): 9–14px daire, bölümün mürekkebi, `mix-blend-mode` ile basılır. Menü, sekme, bölüm başlığı ve panel etiketinde bölümü işaret eder.

**Yan panel** (`.sheet`): `<dialog>`; masaüstünde sağdan kayar (en çok 720px geniş varyant), telefonda alttan açılır. Etiket, kapat düğmesi, Anybody başlık, tek sütun gövde.

**Kilit** (`.lock`): Kilitli işlemlerde ne gerektiğini liste ve ilerleme çubuğuyla gösterir; karşılanan koşul siyah dolu onay işareti alır.

**Bildirim** (`.toast`): Siyah zemin, kâğıt rengi metin, sağ altta (telefonda sekme çubuğunun üstünde); hata tonu `--danger`.

**Sekme çubuğu** (`.tabbar`, 860px altı): Altta sabit, altı sekme, her biri mürekkep noktası ve 12px etiket; seçili sekme `--sheet` zemin.

**Canlı etiketi** (`.live-tag`): Yalnızca şu an süren etkinlikte, yanıp sönen nokta ile. Gerçek zamanlı duruma bağlıdır, süs değildir.

## Do's and Don'ts

### Do:
- **Do** her rengi ve yazı tipini `main.css` içindeki CSS değişkenleriyle ver (`var(--ink)`, `var(--c)`, `var(--display)`).
- **Do** bölümün mürekkebini `data-ink` özniteliğiyle ver; bileşen `--c` ve `--on-c` kullanır.
- **Do** önce 390px genişlikte tasarla; dokunma hedefi en az 44px.
- **Do** her hareketin `prefers-reduced-motion: reduce` karşılığını yaz; geçişlerde `--ease` (`cubic-bezier(0.2, 0.75, 0, 1)`) kullan.
- **Do** ikincil bilgiyi `--ink-2` ile yaz, renkli mürekkeple değil.

### Don't:
- **Don't** küçük metni pembe, sarı, yeşil ya da turuncu yazma.
- **Don't** satır listelerini gölgeli kart ızgarasına çevirme; kart içinde kart kullanma.
- **Don't** mor-mavi geçişli zemin, cam efekti kart, emoji simge kullanma.
- **Don't** etiketleri büyük harf ve harf aralığıyla yazma; etiketler cümle düzeninde.
- **Don't** `transition: all` yazma; `width`, `height`, `top`, `left` canlandırma.
- **Don't** uydurma istatistik, yorum ya da logo duvarı ekleme (bkz. PRODUCT.md).
