import { h, fill, announce } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, onSession } from '../lib/session.js';
import { navigate, panelHistory } from '../lib/router.js';
import { link, errorToast, lockPanel } from '../ui/components.js';
import { openLogin } from '../ui/login.js';
import { createRisoMap } from '../map/riso-map.js';
import { icon, placeIcon, buildingIcon, pointIcon, pinParts } from '../ui/map-icons.js';
import { POINT_TYPES } from '../../shared/kampus.js';
import { walkMinutes, distance } from '../../shared/geo.js';
import { CATS, KINDS, openState, openLabel } from '../../shared/civar.js';
import { renderPlace, renderSuggest } from './civar-place.js';
import { renderTransit, renderStop } from './civar-transit.js';
import { renderCbsLine, renderCbsStop, renderTopup, loadCbs, cbsNow, stopOf } from './civar-belediye.js';
import { renderKampus, renderBuilding, renderPoint, kindOf } from './civar-kampus.js';
import { searchCampus, fold, fenceRuns, homeOf } from '../../shared/kampus.js';
import { createGeocoder } from '../map/geocode.js';
import { createRouter, fmtDistance, fmtMinutes } from '../map/route.js';
import { dayLabel, time, until } from '../lib/format.js';

/*
 * Civar: kampüsün çevresi. Haritanın her zaman merkezde durduğu iki bölüm:
 *  - Keşfet: yemek, kahve ve çalışma, günlük ihtiyaç, kampüs içi noktalar
 *  - Ulaşım: nereden nereye, yakındaki duraklar ve kalkışlar, hatlar; Denizli'de belediyenin CBS servisinden
 *    şehrin bütün durakları, hat güzergâhları ve kart dolum noktaları (civar-belediye.js)
 *  - Etkinlikler: yaklaşan etkinlikler Keşfet haritasında pembe işaretle görünür; etkinlik sayfasındaki
 *    "Haritada göster" /civar/etkinlik/:slug adresine gelir ve haritayı o yere götürür.
 *  - Kampüs: bina rehberi (hangi bina ne, hangi bölüm nerede) ve 3B kampüs görünümü (civar-kampus.js,
 *    map/campus-3d.js). 3B modülü Three.js ile birlikte yalnızca açıldığında indirilir.
 *
 * Masaüstünde panel solda, harita sağda. Telefonda harita tam ekran, panel aşağıdan açılan
 * üç kademeli bir sayfa (göz at / yarım / tam).
 *
 * Konum: yalnızca öğrenci "Konumumu kullan" dediğinde ve açıklamayı onayladığında istenir;
 * bellekte tutulur, kaydedilmez, adres çubuğuna yazılmaz.
 */
let cachedMap = null;
const mobileQ = matchMedia('(max-width: 860px)');
// 3B için WebGL desteği: Three.js indirilmeden bir kez yoklanır.
let webglOk = null;
function webgl() {
  if (webglOk === null) {
    try { const c = document.createElement('canvas'); webglOk = !!(c.getContext('webgl2') || c.getContext('webgl')); }
    catch { webglOk = false; }
  }
  return webglOk;
}

export async function mount(root, params) {
  const el = h('div.civar', { dataset: { ink: 'orange' } });
  root.append(el);
  document.body.classList.add('is-civar');

  let md;
  try { md = cachedMap ||= await api.get('/api/civar/map'); }
  catch (e) {
    errorToast(e);
    fill(el, h('div.wrap', h('div.empty', h('p', 'Civar haritası şu an yüklenemedi. Bağlantını kontrol edip sayfayı yenile.'), h('button.btn.btn-ink', { type: 'button', onClick: () => location.reload() }, 'Yenile'))));
    return { destroy: () => document.body.classList.remove('is-civar') };
  }
  const cfg = md.config;
  const ref = cfg.reference;
  const stopsById = new Map(md.transit.stops.map((s) => [s.id, s]));
  const routesById = new Map(md.transit.routes.map((r) => [r.id, r]));

  /* ---------- durum ---------- */
  const st = {
    mode: 'kesfet',
    places: [],
    loading: true,
    filters: { cat: '', q: '', cheap: false, open: false, fav: false },
    sel: null,               // { type: 'place'|'stop', id }
    hover: null,
    user: null,              // { at, accuracy, label, sample }
    focusRoute: null,
    journey: null,           // seçili yolculuk seçeneği (çizim için)
    endpoints: null,         // { from: {at, name}, to: {at, name} }
    picking: null,           // { onPick, onCancel }
    draft: null,             // eklenen yerin haritada işaretlenen noktası
    sheet: 'half',
    panelOpen: true,         // masaüstü yan paneli
    cbs: { q: '', showTopups: false, line: null, dir: 0 }, // belediye CBS: arama, dolum katmanı, seçili hat
    kampus: { q: '', kind: '' }, // bina rehberi: arama ve tür süzgeci
    view3d: false,
    geo: { q: '', state: 'idle', results: [], error: null }, // adres araması (OpenStreetMap / Photon)
    geoPick: null,           // seçilen adres sonucu
    events: null,            // konumu bulunan yaklaşan etkinlikler (sunucu eşleştirir; bkz. civar.locate)
  };
  // Adres araması yalnızca gerçek şehirde: örnek kampüs hayali bir şehirde.
  const geocoder = cfg.dataKind === 'real' ? createGeocoder({ center: ref.at }) : null;
  // Yürüme rotası (OSRM, OpenStreetMap yaya ağı): yalnızca gerçek şehirde ve kullanıcı isteyince.
  const router = cfg.dataKind === 'real' ? createRouter() : null;
  let walk = null;           // { to, routes, sel } çizilen yürüme rotası
  /*
   * Listelerdeki yürüme süreleri: gerçek şehirde başlangıç noktasından bütün mekânlara ve kampüs binalarına
   * yaya yolu üzerinden (OSRM tablo servisi, tek istek). Gelene kadar ya da servis yanıt vermezse kuş uçuşu tahmin.
   */
  const walkTimes = new Map(); // "enlem,boylam" -> { minutes, meters }
  let walkTimesFrom = null;
  const ptKey = (at) => `${at[0].toFixed(5)},${at[1].toFixed(5)}`;
  const realWalk = (at) => (walkTimesFrom === ptKey(origin().at) ? walkTimes.get(ptKey(at)) : null);
  async function loadWalkTimes() {
    if (!router) return;
    const from = origin().at, key = ptKey(from);
    if (walkTimesFrom !== key) { walkTimes.clear(); walkTimesFrom = key; }
    const pts = [...st.places.map((p) => p.at), ...[...campusAll.values()].flatMap((c) => c.buildings).map((b) => b.at)].filter((at) => !walkTimes.has(ptKey(at)));
    if (!pts.length) return;
    let res;
    try { res = await router.walkTable(from, pts); } catch { return; }
    if (walkTimesFrom !== key) return; // bu arada başlangıç değişti
    res.forEach((r, i) => { if (r) walkTimes.set(ptKey(pts[i]), r); });
    if (st.mode === 'kesfet' && !st.sel) renderList();
    else if (st.mode === 'kampus' && !st.sel) ctx.refreshKampusRows?.();
  }
  const hasCampus = !!cfg.campus3d;
  // Yerleşkeler: ana kampüs ve varsa ayrı yerleşkeler (ör. meslek yüksekokulu). Kampüs bölümünde üstteki seçiciyle geçilir.
  const YER = cfg.yerleskeler?.length ? cfg.yerleskeler : [{ id: 'ana', name: ref.name, short: ref.name, at: ref.at, outline: cfg.outline || null }];
  const yerOf = (id) => YER.find((y) => y.id === id) || YER[0];
  st.yerleske = YER[0].id;
  const MODES = { kesfet: '/civar', ulasim: '/civar/ulasim', ...(hasCampus ? { kampus: '/civar/kampus' } : {}) };
  // Yürüme sürelerinin başlangıcı: konumun paylaşıldıysa orası; Kampüs bölümünde ek bir yerleşke (ör. MYO) seçiliyse
  // o yerleşkenin ortası (yoksa MYO kapıları ana kampüse uzaklıkla "25 dk" görünür); değilse ana kampüs.
  const origin = () => {
    if (st.user) return st.user;
    if (st.mode === 'kampus' && st.yerleske !== YER[0].id) { const y = yerOf(st.yerleske); return { at: y.at, label: `${y.short} (yerleşkenin ortası)` }; }
    return { at: ref.at, label: ref.name };
  };

  /* ---------- iskelet ---------- */
  const body = h('div.cv-body');
  const tabs = h('div.cv-tabs', { role: 'tablist', 'aria-label': 'Civar bölümleri' });
  const grab = h('button.cv-grab', { type: 'button', 'aria-label': 'Paneli büyüt ya da küçült', onClick: () => cycleSheet() }, h('span', { 'aria-hidden': 'true' }));
  const panel = h('section.cv-panel', { id: 'cv-panel', 'aria-labelledby': 'cv-h' },
    grab,
    h('header.cv-head',
      h('div.cv-titles',
        h('p.section-kicker', h('span.ink-dot', { 'aria-hidden': 'true' }), 'Civar'),
        h('h1.cv-title', { id: 'cv-h' }, 'Kampüsün çevresi')),
      tabs),
    body,
    // Gerçek veride kaynaklar yalnızca haritanın köşesindeki atıf satırında yazar (lisans gereği); altlık yalnızca örnek veride çıkar.
    cfg.dataKind === 'sample' ? h('footer.cv-foot', h('p', h('b', 'Örnek veri. '), 'Kampüs, mekânlar, hatlar ve sefer saatleri hayalidir; canlı araç konumu yoktur.')) : null);

  const mapEl = h('div.cv-map', { tabindex: '0', role: 'region', 'aria-label': 'Civar haritası. Ok tuşlarıyla kaydır, artı ve eksi ile yakınlaştır. Haritadaki her yer paneldeki listede de var.' });
  const pickBar = h('div.cv-pick.map-ui', { hidden: true });
  const crosshair = h('div.cv-crosshair', { 'aria-hidden': 'true', hidden: true });
  const dataBadge = cfg.dataKind === 'sample' ? sampleBadge() : null;
  const controls = h('div.cv-controls.map-ui',
    h('button.map-btn.is-zoom', { type: 'button', 'aria-label': 'Yakınlaştır', onClick: () => (c3d ? c3d.zoomBy(1) : map.zoomBy(1)) }, '+'),
    h('button.map-btn.is-zoom', { type: 'button', 'aria-label': 'Uzaklaştır', onClick: () => (c3d ? c3d.zoomBy(-1) : map.zoomBy(-1)) }, '−'),
    h('button.map-btn.is-text', { type: 'button', onClick: () => home(), 'aria-label': 'Kampüse dön' }, h('span.ico-campus', { 'aria-hidden': 'true' })),
    h('button.map-btn.is-text.cv-locate-btn', { type: 'button', onClick: () => askLocation(), 'aria-label': 'Konumumu kullan' }, h('span.ico-locate', { 'aria-hidden': 'true' })));
  // 3B düğmesi: yalnızca Kampüs sekmesinde; kampüs bina verisi varsa ve tarayıcı WebGL destekliyorsa.
  const can3d = hasCampus && webgl();
  const btn3d = can3d ? h('button.map-btn.is-3d', { type: 'button', 'aria-pressed': 'false', 'aria-label': 'Kampüsü 3B göster', title: '3B kampüs', onClick: () => toggle3dFromMap() }, '3B') : null;
  if (btn3d) controls.prepend(btn3d);
  // Masaüstünde yan paneli kapatıp açar; telefonda bu işi alt sayfanın tutamacı görür.
  const sideBtn = h('button.cv-side-btn.map-ui', { type: 'button', 'aria-controls': 'cv-panel', onClick: () => setPanelOpen(!st.panelOpen) }, h('span', { 'aria-hidden': 'true' }));
  const creditOf = (b) => [b?.attribution, cfg.cbs ? 'Denizli Büyükşehir Belediyesi' : null].filter(Boolean).join(' · ');
  const attribution = h('p.cv-attrib.map-ui', creditOf(cfg.basemap));
  mapEl.append(sideBtn, crosshair, pickBar, controls, attribution);
  if (dataBadge) mapEl.append(dataBadge);
  el.append(panel, mapEl);

  const map = createRisoMap(mapEl, {
    drawing: md.drawing, basemap: cfg.basemap, outline: cfg.outline || null, outlines: YER.length > 1 ? YER.map((y) => y.outline) : null, fenced: YER.map((y) => !!y.cit), minZoom: md.drawing ? 12.5 : 11,
    onPin: (id) => onPin(id),
    onHover: (id) => highlightRow(id?.startsWith('n:') || id?.startsWith('p:') ? id.slice(2) : id),
    onShape: (id) => select('building', id),
    onShapeHover: (id) => highlightRow(id),
    onBackground: (at) => { if (st.picking) { map.flyTo(at, Math.max(map.zoom, 17)); return; } if (mobileQ.matches && st.sheet !== 'peek') setSheet('peek'); },
    onMove: () => { if (st.picking) pickMoved = true; },
    // Vektör altlık açılamazsa yedeğe geçilir; atıf yazısı da kullanılan kaynağa göre değişir.
    onBasemap: (s) => {
      if (s.state !== 'error') return;
      attribution.textContent = creditOf(s.basemap);
      notice(s.basemap?.kind === 'xyz' ? 'Harita verisi şu an açılamadı; yedek harita gösteriliyor.' : 'Harita verisi şu an açılamadı. İşaretler ve hatlar yine de gösteriliyor.');
    },
  });
  // Çitli yerleşkeler (ör. MYO): sınır çit olarak, kapıların önü açık.
  const fenceOf = (y) => (y?.cit ? fenceRuns(y.outline, y.gates || []) : []);
  map.setFences(YER.flatMap(fenceOf));
  map.setView(ref.at, 15.6);
  requestAnimationFrame(() => home(true));

  const hist = Object.fromEntries(Object.entries(MODES).map(([m, path]) => [m, panelHistory(path)]));

  /* ---------- ortak bağlam: alt modüller bununla çalışır ---------- */
  const ctx = {
    md, cfg, ref, stopsById, routesById, st, map,
    origin,
    walkFrom: (at) => realWalk(at)?.minutes ?? walkMinutes(origin().at, at),
    refresh: () => loadPlaces(),
    select, deselect,
    back: () => deselect(),
    walkBlock: (to, name) => walkBlock(to, name),
    setMode, setLines: () => drawLines(),
    router,
    setJourney(j, ends) { st.journey = j; st.endpoints = ends || st.endpoints; drawLines(); drawPins(); if (j) { fitJourney(j); snapJourney(j); } },
    focusRoute(id) { st.focusRoute = id; drawLines(); if (id) fitRoute(id); },
    planTo: (to) => { setMode('ulasim'); transit?.planTo(to); },
    planFrom: (from) => { setMode('ulasim'); transit?.planFrom(from); },
    askLocation, startPick, stopPick,
    setDraft: (at) => { st.draft = at; drawPins(); },
    openLogin,
    expand: () => revealPanel(),
    flyTo: (at, z) => map.flyTo(at, z ?? Math.max(map.zoom, 16.4)),
    redraw: () => { drawPins(); drawLines(); },
    cbsAt,
    // Kampüs (bina rehberi ve 3B)
    campus: () => campusData,
    yerleskeler: () => YER,
    yerleske: () => st.yerleske,
    // Öğrenci seçiciyle yerleşke değiştirdiyse bölümüne göre yapılan seçim bir daha uygulanmaz.
    setYerleske: (id) => { st.yerChosen = true; setYerleske(id); },
    home: () => homeNow(),
    walkBetween: (a, b) => walkMinutes(a, b),
    can3d: () => can3d,
    set3d: (on) => set3d(on),
    show3d: (id) => { if (!st.view3d) set3d(true, id); else c3d?.focus(id); },
    redrawCampus: ({ fit = false } = {}) => { drawPins(); drawShapes(); if (fit) fitCampusFiltered(); },
    hoverBuilding: (id) => { map.setHover(id ? `n:${id}` : null); c3dHover(id); },
    hoverPoint: (id) => map.setHover(id ? `p:${id}` : null),
  };
  let transit = null;

  /* ---------- sekmeler ---------- */
  function renderTabs() {
    if (btn3d) btn3d.hidden = st.mode !== 'kampus';
    const list = [['kesfet', 'Keşfet'], ['ulasim', 'Ulaşım'], ...(hasCampus ? [['kampus', 'Kampüs']] : [])];
    fill(tabs, ...list.map(([m, label], i) =>
      link(MODES[m], { role: 'tab', class: 'cv-tab', 'aria-selected': String(st.mode === m), id: `cv-tab-${m}`, 'aria-controls': 'cv-body', tabindex: st.mode === m ? '0' : '-1',
        onKeydown: (e) => {
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          e.preventDefault();
          const next = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length][0];
          navigate(MODES[next]);
          tabs.querySelector('[aria-selected="true"]')?.focus();
        } },
      label)));
    body.id = 'cv-body';
    body.setAttribute('role', 'tabpanel');
    body.setAttribute('aria-labelledby', `cv-tab-${st.mode}`);
  }

  function setMode(m, { push = true } = {}) {
    if (st.mode === m && push) return;
    st.mode = m;
    st.sel = null;
    if (m !== 'ulasim') { st.journey = null; st.endpoints = null; st.focusRoute = null; st.cbs.line = null; }
    if (m !== 'kampus' && st.view3d) set3d(false);
    if (push) navigate(MODES[m]);
    renderTabs();
    renderBody();
    drawLines(); drawPins(); drawShapes();
    if (m === 'kampus') ensureCampus();
    loadWalkTimes();
  }

  /* ---------- veriler ---------- */
  async function loadPlaces() {
    try { st.places = await api.get('/api/civar/places'); }
    catch (e) { errorToast(e); st.loadError = true; }
    st.loading = false;
    drawPins();
    if (st.mode === 'kesfet' && !st.sel) renderList();
    loadWalkTimes();
  }

  /* ---------- Keşfet listesi ---------- */
  const listEl = h('ul.cv-list', { 'aria-label': 'Yerler' });
  const countEl = h('p.cv-count', { 'aria-live': 'polite' });
  let searchInput;

  function filtered() {
    const f = st.filters;
    const q = fold(f.q); // "bim" = "BİM", "corba" = "Çorba"
    const now = Date.now();
    return st.places
      .filter((p) => !f.cat || p.cat === f.cat)
      .filter((p) => !q || fold(`${p.name} ${KINDS[p.kind]?.label || ''} ${p.address || ''} ${p.tips.tags.map((t) => t.label).join(' ')}`).includes(q))
      .filter((p) => !f.cheap || p.price.level === 1)
      .filter((p) => !f.open || openState(p.hours, now).open)
      .filter((p) => !f.fav || p.tips.favorite)
      .map((p) => ({ ...p, walk: ctx.walkFrom(p.at), dist: realWalk(p.at)?.meters ?? distance(origin().at, p.at) }))
      .sort((a, b) => a.dist - b.dist);
  }

  function renderKesfet() {
    searchInput = h('input.input.cv-search', {
      type: 'search', id: 'cv-q', value: st.filters.q, placeholder: 'Ara: çorba, fotokopi, priz…', autocomplete: 'off',
      onInput: (e) => { st.filters.q = e.target.value; renderList(); drawPins(); },
      onKeydown: (e) => { if (e.key === 'Enter' && geocoder && st.filters.q.trim().length >= 3) { e.preventDefault(); runGeo(); } },
    });
    const cats = h('div.chips.cv-cats', { role: 'radiogroup', 'aria-label': 'Kategori' },
      [['', 'Tümü', 'ink'], ...Object.entries(CATS).map(([k, c]) => [k, c.label, c.ink])].map(([k, label, ink]) =>
        h('button.chip', { type: 'button', role: 'radio', 'aria-checked': String(st.filters.cat === k), dataset: { ink },
          onClick: () => { st.filters.cat = k; renderKesfet(); drawPins(); fitFiltered(); } },
        k ? h('span.ink-dot', { 'aria-hidden': 'true' }) : null, label)));
    const toggle = (key, label, hint) => h('button.toggle', { type: 'button', 'aria-pressed': String(st.filters[key]), title: hint,
      onClick: () => { st.filters[key] = !st.filters[key]; renderKesfet(); drawPins(); } }, label);
    const sortLine = h('p.cv-sort',
      h('span', 'Yakınlığa göre · başlangıç: ', h('b', st.user ? st.user.label : ref.name)),
      st.user
        ? h('button.link-btn', { type: 'button', onClick: () => clearUser() }, 'Kampüse göre sırala')
        : h('button.link-btn', { type: 'button', onClick: () => askLocation() }, 'Konumuma göre'));
    fill(body,
      h('div.cv-filters',
        h('label.sr-only', { for: 'cv-q' }, 'Yer ara'), searchInput,
        cats,
        h('div.cv-toggles', { role: 'group', 'aria-label': 'Süzgeçler' },
          toggle('cheap', 'Cebe uygun', 'En az 3 öğrencinin fiyat bildirimine göre'),
          toggle('open', 'Şimdi açık', 'Kayıtlı çalışma saatlerine göre'),
          toggle('fav', 'Öğrenci favorisi', 'En az 3 tavsiye ve %75 olumlu not'))),
      addPlaceBtn(),
      h('div.cv-list-head', countEl, sortLine),
      listEl);
    renderList();
  }

  function placeRow(p) {
    const now = Date.now();
    const os = openState(p.hours, now);
    const k = KINDS[p.kind] || KINDS.diger;
    return h('li', h('button.cv-row', {
      type: 'button', dataset: { id: p.id, ink: CATS[p.cat].ink },
      onClick: () => select('place', p.id),
      onPointerenter: () => { map.setHover(p.id); },
      onPointerleave: () => { map.setHover(null); },
      onFocus: () => map.setHover(p.id),
    },
    h('span.cv-glyph', { 'aria-hidden': 'true', class: p.source === 'ogrenci' ? 'is-community' : '' }, placeIcon(p.kind)),
    h('span.cv-row-main',
      h('span.cv-row-name', p.name),
      h('span.cv-row-meta', `${k.label} · ${p.walk} dk yürüme · `, h('span', { class: os.known ? (os.open ? 'is-open' : 'is-closed') : '' }, openLabel(os)))),
    h('span.cv-row-tags',
      p.price.level ? h('span.mini-tag', { title: `${p.price.n} öğrencinin bildirimine göre` }, '₺'.repeat(p.price.level)) : null,
      p.tips.favorite ? h('span.mini-tag.is-fav', 'Favori') : null,
      p.source === 'ogrenci' ? h('span.mini-tag.is-community', 'Öğrenci ekledi') : null)));
  }

  function renderList() {
    if (st.mode !== 'kesfet' || st.sel) return;
    if (st.loading) { fill(listEl, ...Array.from({ length: 5 }, () => h('li.cv-skel', { 'aria-hidden': 'true' }))); countEl.textContent = 'Yerler yükleniyor…'; return; }
    if (st.loadError && !st.places.length) {
      fill(listEl, h('li', h('div.empty', h('p', 'Yerler yüklenemedi.'), h('button.btn.btn-quiet', { type: 'button', onClick: () => { st.loadError = false; st.loading = true; renderList(); loadPlaces(); } }, 'Tekrar dene'))));
      countEl.textContent = ''; return;
    }
    const items = filtered();
    countEl.textContent = `${items.length} yer`;
    if (!st.places.length) {
      fill(listEl, h('li', h('div.empty', h('p', 'Haritada henüz yer yok. Mekânlar okulun listesinden ya da OpenStreetMap\'ten içe aktarıldığında ve öğrenci önerileri yayımlandığında burada görünür.'))));
      return;
    }
    if (!items.length) {
      fill(listEl, ...geoRows(), h('li', h('div.empty',
        h('p', st.filters.q ? `"${st.filters.q}" için bu süzgeçlerle bir yer bulunamadı.` : 'Bu süzgeçlerle eşleşen yer yok.'),
        h('button.btn.btn-quiet', { type: 'button', onClick: () => { st.filters = { cat: '', q: '', cheap: false, open: false, fav: false }; renderKesfet(); drawPins(); } }, 'Süzgeçleri temizle'))));
      return;
    }
    fill(listEl, ...items.map(placeRow), ...geoRows());
  }

  /* ---------- adres araması ---------- */
  async function runGeo() {
    const q = st.filters.q.trim();
    st.geo = { q, state: 'loading', results: [], error: null };
    renderList();
    try {
      const results = await geocoder.search(q);
      if (st.geo.q !== q) return;
      st.geo = { q, state: 'done', results, error: null };
      announce(results.length ? `${results.length} adres bulundu.` : 'Adres bulunamadı.');
    } catch (e) {
      if (e?.name === 'AbortError' || st.geo.q !== q) return;
      st.geo = { q, state: 'error', results: [], error: e.message || 'Adres servisine ulaşılamadı.' };
    }
    renderList();
  }
  function geoRows() {
    const q = st.filters.q.trim();
    if (!geocoder || q.length < 3) return [];
    const g = st.geo;
    if (g.q !== q || g.state === 'idle') {
      return [h('li.cv-geo', h('button.cv-row.cv-geo-ask', { type: 'button', onClick: () => runGeo() },
        h('span.cv-glyph', { 'aria-hidden': 'true' }, icon('marker')),
        h('span.cv-row-main', h('span.cv-row-name', `“${q}” için sokak ve adreslerde ara`),
          h('span.cv-row-meta', 'Aradığın metin Photon servisine gönderilir.'))))];
    }
    if (g.state === 'loading') return [h('li.cv-geo', h('p.cv-geo-note', { role: 'status' }, 'Adresler aranıyor…'))];
    if (g.state === 'error') return [h('li.cv-geo', h('p.cv-geo-note', g.error, ' ', h('button.link-btn', { type: 'button', onClick: () => runGeo() }, 'Tekrar dene')))];
    return [
      h('li.cv-geo-head', h('h3.cv-sub', 'Sokak ve adresler')),
      ...(g.results.length ? g.results.map((r) => h('li', h('button.cv-row', {
        type: 'button', dataset: { id: 'g:' + r.id, ink: 'blue' }, onClick: () => select('geo', r.id),
      }, h('span.cv-glyph', { 'aria-hidden': 'true' }, icon('marker')),
      h('span.cv-row-main', h('span.cv-row-name', r.name), h('span.cv-row-meta', [r.kind, r.address, `${ctx.walkFrom(r.at)} dk yürüme`].filter(Boolean).join(' · ')))))) : [h('li.cv-geo', h('p.cv-geo-note', `“${g.q}” için şehirde bir adres bulunamadı.`))]),
    ];
  }
  function selectGeo(id) {
    const r = st.geo.results.find((x) => x.id === id) || (st.geoPick?.id === id ? st.geoPick : null);
    if (!r) return;
    if (st.mode !== 'kesfet') { if (st.view3d) set3d(false); st.mode = 'kesfet'; renderTabs(); drawShapes(); }
    st.sel = { type: 'geo', id };
    st.geoPick = r;
    walk = null;
    drawLines();
    drawPins();
    map.flyTo(r.at, Math.max(map.zoom, 17));
    renderGeo(r);
    body.scrollTop = 0;
    revealPanel();
  }
  /** Kartlara eklenen "yürüme rotası" bölümü: servisten gelen gerçek mesafe ve süre, haritada çizgi. */
  function walkBlock(to, name) {
    if (!router) return null;
    const out = h('section.cv-walk', { 'aria-label': 'Yürüme rotası' });
    const from = origin();
    const show = () => {
      if (!walk || walk.to !== to) {
        fill(out, h('button.btn.btn-quiet.cv-walk-btn', { type: 'button', onClick: () => load() }, 'Yürüme rotasını haritada göster'),
          h('p.fine', `Başlangıç: ${from.label}.`));
        return;
      }
      const opts = walk.routes.map((r, i) => h('button.cv-walk-opt', {
        type: 'button', 'aria-pressed': String(i === walk.sel),
        onClick: () => { walk.sel = i; drawLines(); show(); fitWalk(); },
      }, h('b', fmtMinutes(r.duration)), h('span', fmtDistance(r.distance)), i ? h('small', 'alternatif') : h('small', 'önerilen')));
      fill(out, h('h3.cv-walk-title', 'Yürüyerek'), h('div.cv-walk-opts', { role: 'group', 'aria-label': 'Rota seçenekleri' }, opts),
        h('p.fine', `${from.label} → ${name}.`));
    };
    async function load() {
      fill(out, h('p.cv-geo-note', { role: 'status' }, 'Rota hesaplanıyor…'));
      try {
        const routes = await router.walk(from.at, to);
        walk = { to, routes, sel: 0 };
        drawLines(); fitWalk();
        announce(`Yürüme rotası: ${fmtMinutes(routes[0].duration)}, ${fmtDistance(routes[0].distance)}.`);
      } catch (e) {
        fill(out, h('p.cv-geo-note', e.message || 'Rota hesaplanamadı.', ' ', h('button.link-btn', { type: 'button', onClick: () => load() }, 'Tekrar dene')));
        return;
      }
      show();
    }
    show();
    return out;
  }
  function fitWalk() { if (walk) map.fitPoints(walk.routes[walk.sel].path, { maxZ: 17.2 }); }

  function renderGeo(r) {
    fill(body, h('article.cv-card', { dataset: { ink: 'blue' } },
      h('button.cv-back', { type: 'button', onClick: () => ctx.back() }, h('span', { 'aria-hidden': 'true' }, '←'), ' Tüm yerler'),
      h('p.cv-card-kicker', h('span.cv-glyph', { 'aria-hidden': 'true' }, icon('marker')), `Adres · ${r.kind}`),
      h('h2.cv-card-title', { tabindex: '-1' }, r.name),
      r.address ? h('p.cv-addr', r.address) : null,
      h('div.cv-actions',
        h('button.btn.btn-ink', { type: 'button', onClick: () => ctx.planTo({ name: r.name, at: r.at }) }, 'Buraya nasıl giderim?'),
        h('button.btn.btn-quiet', { type: 'button', onClick: () => ctx.flyTo(r.at, 17.6) }, 'Haritada göster')),
      h('dl.cv-facts', h('div', h('dt', 'Yürüme'), h('dd', `yaklaşık ${ctx.walkFrom(r.at)} dk`, h('small', `Başlangıç: ${origin().label}`)))),
      walkBlock(r.at, r.name)));
    body.querySelector('.cv-card-title')?.focus();
  }

  function highlightRow(id) {
    body.querySelectorAll('.cv-row.is-hover').forEach((r) => r.classList.remove('is-hover'));
    if (id) body.querySelector(`.cv-row[data-id="${CSS.escape(id)}"]`)?.classList.add('is-hover');
  }

  /* ---------- yer ekleme: önce haritada nokta, sonra bilgiler; gönderilince hemen yayımlanır ---------- */
  function addPlaceBtn() {
    return h('button.btn.btn-c.cv-add', { type: 'button', dataset: { ink: 'orange' }, onClick: () => openSuggest() }, h('span', { 'aria-hidden': 'true' }, '+'), ' Yer ekle');
  }

  function openSuggest() {
    if (!session.me) { openLogin({ reason: 'Haritaya yer eklemek için giriş yap.' }); return; }
    st.sel = { type: 'suggest' };
    if (session.access['civar.suggest']?.ok) renderSuggest(body, ctx);
    else {
      fill(body, h('article.cv-card',
        h('button.cv-back', { type: 'button', onClick: () => ctx.back() }, h('span', { 'aria-hidden': 'true' }, '←'), ' Tüm yerler'),
        h('h2.cv-card-title', { tabindex: '-1' }, 'Yer ekle'),
        lockPanel('civar.suggest', { compact: true, onLogin: () => openLogin({ reason: 'Haritaya yer eklemek için giriş yap.' }) })));
      body.querySelector('.cv-card-title')?.focus();
      revealPanel();
    }
    body.scrollTop = 0;
  }
  const draftPin = (at) => ({
    id: '__draft', at, kind: 'place', priority: 10, sig: `__draft|${at.join()}`,
    build: () => h('button.pin-place', { type: 'button', tabindex: '-1', dataset: { ink: 'orange' }, 'aria-label': 'Eklediğin yer' }, ...pinParts(icon('marker'), 'Yeni yer')),
  });

  /* ---------- seçim ---------- */
  // Belediye kayıtları (CBS): haritadaki işaret kimliğinin öneki ve adresteki bölüm adı.
  const CBS_TYPES = { bstop: { pin: 'b:', path: 'bdurak' }, topup: { pin: 'k:', path: 'dolum' }, line: { pin: null, path: 'hat' } };
  const pinId = (type, id) => (type === 'event' ? eventPinId(id) : type === 'building' ? `n:${id}` : type === 'kpoint' ? `p:${id}` : type === 'geo' ? `g:${id}` : CBS_TYPES[type]?.pin ? CBS_TYPES[type].pin + id : id);
  function cbsAt(type, id) {
    const o = cbsNow();
    if (!o?.available) return null;
    if (type === 'bstop') { const r = o.stops.find((x) => x[0] === id); return r ? [r[3], r[4]] : null; }
    if (type === 'topup') return o.topups.find((k) => k.id === id)?.at || null;
    return null;
  }

  function select(type, id, { fromUrl = false, fly = true } = {}) {
    if (type === 'event') return selectEvent(id, { fromUrl, fly });
    if (type === 'building') return selectBuilding(id, { fromUrl, fly });
    if (type === 'kpoint') return selectPoint(id, { fromUrl, fly });
    if (type === 'geo') return selectGeo(id);
    if (type === 'place' && st.mode !== 'kesfet') { if (st.view3d) set3d(false); st.mode = 'kesfet'; renderTabs(); drawShapes(); }
    if ((type === 'stop' || type in CBS_TYPES) && st.mode !== 'ulasim') { if (st.view3d) set3d(false); st.mode = 'ulasim'; renderTabs(); transit = null; drawShapes(); }
    // Hat kartından açılan belediye durağı hattı haritada tutar; başka bir seçim hattı bırakır.
    if (type !== 'line' && type !== 'bstop') st.cbs.line = null;
    st.sel = { type, id };
    walk = null;
    map.setSelected(pinId(type, id));
    const path = type === 'place' ? `/civar/yer/${id}` : type === 'stop' ? `/civar/durak/${id}` : `/civar/${CBS_TYPES[type].path}/${encodeURIComponent(id)}`;
    hist[st.mode].opened(path, { fromUrl });
    const at = type === 'place' ? st.places.find((p) => p.id === id)?.at : type === 'stop' ? stopsById.get(id)?.at : cbsAt(type, id);
    if (at && fly) map.flyTo(at, Math.max(map.zoom, 16.6));
    if (type === 'place') renderPlace(body, id, ctx);
    else if (type === 'stop') renderStop(body, id, ctx);
    else renderCbs(type, id);
    body.scrollTop = 0;
    revealPanel();
    drawPins(); drawLines();
  }

  function selectBuilding(id, { fromUrl = false, fly = true } = {}) {
    if (st.mode !== 'kampus') { st.mode = 'kampus'; renderTabs(); drawLines(); }
    // Bina başka yerleşkedeyse (ör. adresten açıldı) önce o yerleşkeye geçilir.
    const yid = yerleskeOfBuilding(id);
    if (yid && yid !== st.yerleske) setYerleske(yid, { fly: false, focusId: id });
    st.sel = { type: 'building', id };
    hist.kampus.opened(`/civar/bina/${encodeURIComponent(id)}`, { fromUrl });
    const b = campusData?.buildings.find((x) => x.id === id);
    if (st.view3d) c3d?.setSelected(id, { fly });
    else if (b && fly) map.flyTo(b.at, Math.max(map.zoom, 17.2));
    renderBuilding(body, id, ctx);
    body.scrollTop = 0;
    revealPanel();
    drawPins(); drawShapes();
    if (b) announce(`${b.name || 'Adsız bina'} seçildi.`);
  }

  /** Kampüs noktası (kapı, güvenlik, acil girişi): kartı açar ve haritada gösterir. */
  function selectPoint(id, { fromUrl = false, fly = true, in3d = false } = {}) {
    // 3B'de noktanın kendisine tıklandıysa 3B'de kal; listeden ya da bağlantıdan geldiyse düz haritada göster.
    if (st.view3d && !in3d) set3d(false);
    if (st.mode !== 'kampus') { st.mode = 'kampus'; renderTabs(); drawLines(); }
    const yid = yerleskeOfPoint(id);
    if (yid && yid !== st.yerleske) setYerleske(yid, { fly: false });
    st.sel = { type: 'kpoint', id };
    walk = null;
    hist.kampus.opened(`/civar/nokta/${encodeURIComponent(id)}`, { fromUrl });
    const pt = campusData?.points?.find((x) => x.id === id);
    if (in3d && c3d) c3d.setSelectedPoint(id);
    else if (pt && fly) map.flyTo(pt.at, Math.max(map.zoom, 17.4));
    renderPoint(body, id, ctx);
    body.scrollTop = 0;
    revealPanel();
    drawPins(); drawShapes();
    if (pt) announce(`${pt.name} seçildi.`);
  }

  function deselect({ fromHistory = false } = {}) {
    const was = st.sel;
    walk = null;
    st.sel = null;
    st.draft = null;
    st.cbs.line = null;
    map.setSelected(null);
    if (was?.type === 'building') c3d?.setSelected(null);
    if (was?.type === 'kpoint') c3d?.setSelectedPoint(null);
    if (was?.type === 'geo') st.geoPick = null;
    if (!fromHistory && was && was.type !== 'suggest' && was.type !== 'geo') hist[st.mode].closedByUser();
    stopPick();
    renderBody();
    drawPins(); drawLines(); drawShapes();
    // Odak listeye, seçili satıra döner
    if (was?.id) requestAnimationFrame(() => body.querySelector(`.cv-row[data-id="${CSS.escape(was.id)}"]`)?.focus());
  }

  function onPin(id) {
    if (st.picking || id === '__from' || id === '__to' || id === '__draft') return;
    if (id.startsWith('e:')) return select('event', id.slice(2));
    if (id.startsWith('n:')) return select('building', id.slice(2));
    if (id.startsWith('p:')) return select('kpoint', id.slice(2));
    if (id.startsWith('g:')) return select('geo', id.slice(2));
    if (id.startsWith('b:')) return select('bstop', id.slice(2));
    if (id.startsWith('k:')) return select('topup', id.slice(2));
    if (stopsById.has(id) && !st.places.some((p) => p.id === id)) select('stop', id);
    else select('place', id);
  }

  function renderCbs(type, id) {
    if (type === 'line') return renderCbsLine(body, id, ctx);
    if (type === 'bstop') return renderCbsStop(body, id, ctx);
    return renderTopup(body, id, ctx);
  }

  function renderBody() {
    if (st.sel?.type === 'event') return renderEvent(st.sel.id);
    if (st.sel?.type === 'building') return renderBuilding(body, st.sel.id, ctx);
    if (st.sel?.type === 'kpoint') return renderPoint(body, st.sel.id, ctx);
    if (st.sel?.type === 'geo' && st.geoPick) return renderGeo(st.geoPick);
    if (st.mode === 'kampus' && !st.sel) return renderKampus(body, ctx);
    if (st.sel?.type === 'place') return renderPlace(body, st.sel.id, ctx);
    if (st.sel?.type === 'stop') return renderStop(body, st.sel.id, ctx);
    if (st.sel && st.sel.type in CBS_TYPES) return renderCbs(st.sel.type, st.sel.id);
    if (st.mode === 'kesfet') return renderKesfet();
    transit = renderTransit(body, ctx);
  }

  /* ---------- etkinlikler ---------- */
  // Aynı binadaki etkinlikler tek işarette toplanır; işaretin kimliği o yerdeki ilk etkinliğin adresi.
  function eventGroups() {
    const groups = new Map();
    for (const ev of st.events || []) {
      const key = ev.loc.at.join(',');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(ev);
    }
    return groups;
  }
  const eventBySlug = (slug) => st.events?.find((e) => e.slug === slug) || null;
  const sameSpot = (ev) => (st.events || []).filter((x) => x.loc.at.join(',') === ev.loc.at.join(','));
  function eventPinId(slug) { const ev = eventBySlug(slug); return ev ? `e:${sameSpot(ev)[0].slug}` : `e:${slug}`; }
  const isLive = (ev, t = Date.now()) => ev.startsAt <= t && ev.endsAt >= t;
  function eventPin(group) {
    const first = group[0];
    const live = group.some((e) => isLive(e));
    const label = group.length > 1 ? `${first.title} +${group.length - 1}` : first.title;
    return {
      id: `e:${first.slug}`, at: first.loc.at, kind: 'place', full: true, priority: live ? 8 : 6,
      sig: `e:${group.map((e) => e.slug).join(',')}|${live}`,
      build: () => h('button.pin-place.pin-event', {
        type: 'button', dataset: { ink: 'pink' }, class: live ? 'is-live' : '',
        'aria-label': group.length > 1
          ? `${first.loc.name}: ${group.length} etkinlik (${group.map((e) => e.title).join(', ')})`
          : `Etkinlik: ${first.title}, ${dayLabel(first.startsAt)} ${time(first.startsAt)}, ${first.loc.name}${live ? ', şu an sürüyor' : ''}`,
      }, ...pinParts(icon('star'), label)),
    };
  }
  async function loadEvents() {
    try { st.events = (await api.get('/api/events')).filter((e) => e.loc); }
    catch { st.events = []; } // etkinlikler yüklenemezse harita yine çalışır
    if (st.mode === 'kesfet') drawPins();
    if (pendingEvent) { const go = pendingEvent; pendingEvent = null; go(); }
  }
  let pendingEvent = null;

  function selectEvent(slug, { fromUrl = false, fly = true } = {}) {
    if (st.mode !== 'kesfet') { if (st.view3d) set3d(false); st.mode = 'kesfet'; renderTabs(); drawShapes(); }
    st.sel = { type: 'event', id: slug };
    walk = null;
    hist.kesfet.opened(`/civar/etkinlik/${encodeURIComponent(slug)}`, { fromUrl });
    const ev = eventBySlug(slug);
    if (ev && fly) map.flyTo(ev.loc.at, Math.max(map.zoom, 17.4));
    renderEvent(slug);
    body.scrollTop = 0;
    revealPanel();
    drawPins(); drawLines();
    if (ev) announce(`${ev.title}: ${ev.loc.name} haritada gösteriliyor.`);
  }

  function renderEvent(slug) {
    const ev = eventBySlug(slug);
    const back = h('button.cv-back', { type: 'button', onClick: () => ctx.back() }, h('span', { 'aria-hidden': 'true' }, '←'), ' Tüm yerler');
    if (!ev) {
      fill(body, h('article.cv-card', { dataset: { ink: 'pink' } }, back,
        h('h2.cv-card-title', { tabindex: '-1' }, st.events ? 'Bu etkinlik haritada yok' : 'Etkinlik yükleniyor…'),
        st.events ? h('p.fine', 'Etkinlik sona ermiş olabilir ya da yeri kampüs haritasındaki bir binayla eşleşmedi.') : null,
        st.events ? link(`/etkinlikler/${slug}`, { class: 'btn btn-quiet' }, 'Etkinlik sayfasına git') : null));
      return;
    }
    const t = Date.now();
    const live = isLive(ev, t);
    const others = sameSpot(ev).filter((x) => x.slug !== ev.slug);
    const guessed = !ev.loc.exact && ev.loc.name !== ev.place;
    fill(body, h('article.cv-card', { dataset: { ink: 'pink' } },
      back,
      h('p.cv-card-kicker', h('span.cv-glyph', { 'aria-hidden': 'true' }, icon('star')), `Etkinlik · ${ev.category}`),
      h('h2.cv-card-title', { tabindex: '-1' }, ev.title),
      h('p.cv-addr', live ? h('span.live-tag', 'Şu an') : null,
        `${dayLabel(ev.startsAt)}, ${time(ev.startsAt)}–${time(ev.endsAt)}`, live ? '' : ` (${ev.endsAt < t ? 'sona erdi' : until(ev.startsAt)})`),
      h('dl.cv-facts',
        h('div', h('dt', 'Nerede'), h('dd', ev.place,
          guessed ? h('small', `Haritada: ${ev.loc.name}`) : null)),
        h('div', h('dt', 'Düzenleyen'), h('dd', ev.org)),
        h('div', h('dt', 'Yürüme'), h('dd', `yaklaşık ${ctx.walkFrom(ev.loc.at)} dk`, h('small', `Başlangıç: ${origin().label}`)))),
      h('div.cv-actions',
        link(`/etkinlikler/${ev.slug}`, { class: 'btn btn-ink' }, 'Ayrıntılar ve katılım'),
        h('button.btn.btn-quiet', { type: 'button', onClick: () => ctx.planTo({ name: ev.loc.name, at: ev.loc.at }) }, 'Buraya nasıl giderim?')),
      walkBlock(ev.loc.at, ev.loc.name),
      others.length ? h('section.cv-event-others', h('h3.cv-sub', 'Aynı yerde'),
        h('ul.cv-event-list', others.map((o) => h('li', h('button.cv-row', { type: 'button', dataset: { id: o.slug, ink: 'pink' }, onClick: () => select('event', o.slug) },
          h('span.cv-glyph', { 'aria-hidden': 'true' }, icon('star')),
          h('span.cv-row-main', h('span.cv-row-name', o.title), h('span.cv-row-meta', `${dayLabel(o.startsAt)} ${time(o.startsAt)} · ${o.place}`))))))) : null));
    body.querySelector('.cv-card-title')?.focus();
  }

  /* ---------- harita: işaretler ve çizgiler ---------- */
  function geoPin(r) {
    return {
      id: 'g:' + r.id, at: r.at, kind: 'place', priority: 9, sig: 'g:' + r.id,
      build: () => h('button.pin-place', { type: 'button', dataset: { ink: 'blue' }, 'aria-label': `${r.name}, ${r.kind} (adres araması)` },
        ...pinParts(icon('marker'), r.name)),
    };
  }
  function placePin(p, visible) {
    const k = KINDS[p.kind] || KINDS.diger;
    const os = openState(p.hours);
    return {
      id: p.id, at: p.at, kind: 'place', minZoom: visible ? 0 : 99,
      priority: (p.cat === 'kampus' ? 1 : 2) + (p.tips.favorite ? 1 : 0) + (st.filters.cat ? 2 : 0),
      sig: `${p.id}|${p.source}|${p.kind}`,
      build: () => h('button.pin-place', {
        type: 'button', dataset: { ink: CATS[p.cat].ink }, class: p.source === 'ogrenci' ? 'is-community' : '',
        'aria-label': `${p.name}, ${k.label}${os.known ? ', ' + openLabel(os) : ''}${p.source === 'ogrenci' ? ', öğrenci ekledi' : ''}`,
      }, ...pinParts(placeIcon(p.kind), p.name)),
    };
  }
  function stopPin(s, strong, minZoom = strong ? 0 : 16.2) {
    const routes = s.routes.map((id) => routesById.get(id)).filter(Boolean);
    return {
      id: s.id, at: s.at, kind: 'stop', minZoom, priority: strong ? (minZoom ? 2 : 3) : 0,
      sig: `${s.id}|${strong}`,
      // Durak tabelası: mavi levhada otobüs simgesi; ulaşım bölümünde altında geçen hatların numaraları.
      // Hat kaydı olmayan duraklar soluk gri levhayla gösterilir.
      build: () => h('button.pin-stop', {
        type: 'button', class: [strong ? '' : 'is-faint', routes.length ? '' : 'no-routes'].filter(Boolean).join(' '),
        'aria-label': `${s.name} durağı${s.code ? `, durak no ${s.code}` : ''}: ${routes.length ? routes.map((r) => r.short).join(', ') : 'hat kaydı yok'}`,
      },
        h('span.pin-sign', { 'aria-hidden': 'true' }),
        strong && routes.length ? h('span.pin-routes', { 'aria-hidden': 'true' }, routes.slice(0, 2).map((r) => h('b', { dataset: { ink: r.ink } }, r.short)), routes.length > 2 ? `+${routes.length - 2}` : null) : null,
        h('span.pin-label', { 'aria-hidden': 'true' }, s.code ? `${s.name} · ${s.code}` : s.name)),
    };
  }
  // Belediye durağı: aynı numaralı OpenStreetMap durağı haritada zaten varsa ikinci kez çizilmez.
  const manyStops = md.transit.stops.length > 300;
  const osmCodes = new Set(md.transit.stops.map((s) => s.code).filter(Boolean));
  function cbsStopPin(s, strong) {
    return {
      id: `b:${s.id}`, at: s.at, kind: 'stop', minZoom: strong ? 0 : 15.8, priority: strong ? 2 : 0, sig: `b:${s.id}|${strong}`,
      build: () => h('button.pin-stop', { type: 'button', class: strong ? 'is-cbs' : 'is-faint is-cbs', 'aria-label': `${s.name} durağı, belediye kaydı${s.code ? `, durak no ${s.code}` : ''}` },
        h('span.pin-sign', { 'aria-hidden': 'true' }), h('span.pin-label', { 'aria-hidden': 'true' }, s.code ? `${s.name} · ${s.code}` : s.name)),
    };
  }
  function topupPin(k) {
    return {
      id: `k:${k.id}`, at: k.at, kind: 'place', priority: 1, sig: `k:${k.id}`,
      build: () => h('button.pin-place', { type: 'button', dataset: { ink: 'green' }, 'aria-label': `${k.name}, kart dolum noktası` },
        ...pinParts(icon('card'), k.name)),
    };
  }
  let cbsRequested = false;
  function cbsPins(list) {
    if (!cfg.cbs) return;
    const o = cbsNow();
    if (!o) {
      if (!cbsRequested) { cbsRequested = true; loadCbs().then(() => { if (st.mode === 'ulasim') drawPins(); }, () => { cbsRequested = false; }); }
      return;
    }
    if (!o.available) return;
    const line = st.cbs.line;
    const onLine = new Set(line ? line.dirs.filter((d) => !st.cbs.dir || d.dir === st.cbs.dir).flatMap((d) => d.stops) : []);
    for (const r of o.stops) {
      const s = stopOf(r);
      const strong = onLine.has(s.id) || (st.sel?.type === 'bstop' && st.sel.id === s.id);
      if (!strong && s.code && osmCodes.has(s.code)) continue;
      list.push(cbsStopPin(s, strong));
    }
    if (st.cbs.showTopups || st.sel?.type === 'topup') for (const k of o.topups) if (st.cbs.showTopups || st.sel.id === k.id) list.push(topupPin(k));
  }

  function endPin(id, at, label, name) {
    return { id, at, kind: 'end', priority: 9, sig: `${id}|${at.join()}|${name}`,
      build: () => h('button.pin-end', { type: 'button', tabindex: '-1', 'aria-label': `${label}: ${name}` }, h('span', { 'aria-hidden': 'true' }, label === 'Başlangıç' ? 'A' : 'B')) };
  }

  /* ---------- kampüs: bina tabanları, bina işaretleri, 3B ---------- */
  let campusData = null, campusReq = null;
  const campusAll = new Map();   // yerleşke kimliği -> bina verisi (hepsi birlikte yüklenir; ek yerleşkeler küçük)
  function ensureCampus() {
    if (!hasCampus || campusData) return Promise.resolve(campusData);
    const url = (y) => (YER.length > 1 ? `/api/civar/kampus?y=${encodeURIComponent(y.id)}` : '/api/civar/kampus');
    return (campusReq ||= Promise.all(YER.map((y) => api.get(url(y)).then((c) => campusAll.set(y.id, c)))).then(() => {
      campusData = campusAll.get(st.yerleske) || campusAll.get(YER[0].id);
      applyHome();
      const c = campusData;
      if (st.mode === 'kampus') { renderBody(); drawPins(); drawShapes(); }
      loadWalkTimes();
      pendingBuilding?.(); pendingBuilding = null;
      return c;
    }, (e) => { campusReq = null; errorToast(e); if (st.mode === 'kampus' && !st.sel) fill(body, h('div.empty', h('p', 'Bina bilgisi yüklenemedi.'), h('button.btn.btn-quiet', { type: 'button', onClick: () => ensureCampus() }, 'Tekrar dene'))); }));
  }
  let pendingBuilding = null;
  /*
   * Öğrencinin yerleşkesi ve binası: bölümü (okul hesabından gelir) binaların bölüm listelerinde ya da
   * yerleşkelerin program listelerinde aranır. Kampüs bölümü ilk açılışta o yerleşkeyle gelir.
   */
  function homeNow() {
    if (!session.me?.dept || !campusAll.size) return null;
    return homeOf(YER.filter((y) => campusAll.has(y.id)).map((y) => ({ id: y.id, ...campusAll.get(y.id) })), session.me.dept);
  }
  function applyHome() {
    const hm = homeNow();
    if (!hm || st.yerChosen || hm.yerleske === st.yerleske) return;
    setYerleske(hm.yerleske, { fly: st.mode === 'kampus' && !st.sel });
  }
  function yerleskeOfPoint(id) {
    for (const [yid, c] of campusAll) if (c.points?.some((p) => p.id === id)) return yid;
    return null;
  }
  function yerleskeOfBuilding(id) {
    for (const [yid, c] of campusAll) if (c.buildings.some((b) => b.id === id)) return yid;
    return null;
  }
  /** Kampüs bölümünde yerleşke değiştirir: liste, bina tabanları, işaretler ve (açıksa) 3B görünüm o yerleşkeye geçer. */
  function setYerleske(id, { fly = true, focusId = null } = {}) {
    if (id === st.yerleske || !campusAll.has(id)) return;
    st.yerleske = id;
    campusData = campusAll.get(id);
    st.kampus.q = ''; st.kampus.kind = '';
    if (st.view3d) { set3d(false); set3d(true, focusId); }
    else if (fly) home();
    if (st.mode === 'kampus' && !st.sel) renderBody();
    drawPins(); drawShapes();
    loadWalkTimes();
    announce(`${yerOf(id).name} gösteriliyor.`);
  }

  // Arama ve tür süzgecine uyan binalar; süzgeç yoksa null (hepsi).
  function campusMatches() {
    if (!campusData) return null;
    const f = st.kampus;
    if (!f.q.trim() && !f.kind) return null;
    const list = f.q.trim() ? searchCampus(campusData.buildings, f.q).map((r) => r.building) : campusData.buildings.filter((b) => b.name);
    return new Set(list.filter((b) => !f.kind || b.kind === f.kind).map((b) => b.id));
  }
  function drawShapes() {
    if (st.mode !== 'kampus' || !campusData) { map.setShapes([]); return; }
    const m = campusMatches();
    const selId = st.sel?.type === 'building' ? st.sel.id : null;
    map.setShapes(campusData.buildings.map((b) => ({
      id: b.id, poly: b.poly, ink: b.name ? kindOf(b).ink : 'ink',
      state: b.id === selId ? 'selected' : m && !m.has(b.id) ? 'dim' : 'normal',
    })));
    c3d?.setFilter(m ? [...m] : null);
  }
  function buildingPins(list) {
    if (!campusData) return;
    const m = campusMatches();
    const selId = st.sel?.type === 'building' ? st.sel.id : null;
    // Kapı, güvenlik ve acil girişi: süzgeç yokken her zaman, bina işaretlerinden önce.
    const tied = new Set();
    for (const pt of campusData.points || []) {
      if (pt.building) tied.add(pt.building);
      if (m && st.sel?.id !== pt.id) continue;
      const t = POINT_TYPES[pt.type];
      list.push({
        id: `p:${pt.id}`, at: pt.at, kind: 'place', priority: 5, sig: `p:${pt.id}|${pt.name}`,
        build: () => h('button.pin-place.pin-point', { type: 'button', dataset: { ink: t.ink }, 'aria-label': `${pt.name}, ${t.label}` },
          ...pinParts(pointIcon(pt.type), pt.name)),
      });
    }
    for (const b of campusData.buildings) {
      if (!b.name || (m && !m.has(b.id) && b.id !== selId)) continue;
      if (tied.has(b.id) && b.id !== selId) continue;   // binanın yerinde zaten nokta işareti var
      const k = kindOf(b);
      list.push({
        id: `n:${b.id}`, at: b.at, kind: 'place', priority: (b.kind === 'fakulte' ? 3 : 2) + (m ? 2 : 0), minZoom: m ? 0 : 15.4,
        sig: `n:${b.id}|${b.short}`,
        build: () => h('button.pin-place.pin-building', { type: 'button', dataset: { ink: k.ink }, 'aria-label': `${b.name}, ${k.short}` },
          ...pinParts(buildingIcon(b.kind), b.short || b.name)),
      });
    }
  }
  function fitCampusFiltered() {
    const m = campusMatches();
    if (!m || !m.size || !campusData) return;
    const pts = campusData.buildings.filter((b) => m.has(b.id)).flatMap((b) => b.poly);
    if (st.view3d) c3d?.fitIds([...m]);
    else map.fitPoints(pts, { maxZ: 17.4 });
  }

  // 3B görünüm: modül ve Three.js ilk açılışta indirilir.
  let c3d = null, c3dUi = null, c3dLoading = false;
  const c3dHover = (id) => c3d?.hover(id);
  function toggle3dFromMap() {
    if (st.view3d) return set3d(false);
    set3d(true);
  }
  async function set3d(on, focusId = null) {
    if (!can3d || on === st.view3d || c3dLoading) return;
    if (!on) {
      st.view3d = false;
      c3d?.destroy(); c3d = null; c3dUi?.remove(); c3dUi = null;
      el.classList.remove('is-3d');
      btn3d?.setAttribute('aria-pressed', 'false');
      btn3d?.setAttribute('aria-label', 'Kampüsü 3B göster');
      if (st.mode === 'kampus' && !st.sel) renderBody();
      if (st.sel?.type === 'building') renderBuilding(body, st.sel.id, ctx);
      announce('Düz haritaya dönüldü.');
      return;
    }
    c3dLoading = true;
    el.classList.add('is-3d-loading');
    try {
      const [mod] = await Promise.all([import('../map/campus-3d.js'), ensureCampus()]);
      if (!campusData) throw new Error('Bina bilgisi yok.');
      if (st.mode !== 'kampus') return;
      c3d = mod.createCampus3D(mapEl, {
        campus: campusData, outline: yerOf(st.yerleske).outline || cfg.outline || (md.drawing ? md.drawing.campus : null),
        fence: fenceOf(yerOf(st.yerleske)),
        onPick: (id) => { if (id) select('building', id, { fly: false }); else if (st.sel?.type === 'building' || st.sel?.type === 'kpoint') deselect(); },
        onPickPoint: (id) => selectPoint(id, { in3d: true }),
        onHover: (id) => highlightRow(id),
        look: savedLook(),
      });
      st.view3d = true;
      el.classList.add('is-3d');
      btn3d?.setAttribute('aria-pressed', 'true');
      btn3d?.setAttribute('aria-label', 'Düz haritaya dön');
      c3dUi = build3dUi();
      mapEl.append(c3dUi);
      c3d.onCamera = () => updateCompass();
      setSheet(st.sheet, { animate: false });
      drawShapes();
      const selId = focusId || (st.sel?.type === 'building' ? st.sel.id : null);
      if (focusId && st.sel?.id !== focusId) select('building', focusId, { fly: false });
      if (selId) c3d.setSelected(selId);
      else if (campusMatches()) fitCampusFiltered();
      if (st.mode === 'kampus' && !st.sel) renderBody();
      if (st.sel?.type === 'building') renderBuilding(body, st.sel.id, ctx);
      announce('3B kampüs görünümü açıldı. Sürükleyerek kaydır, sağ tuşla ya da iki parmakla döndür. Bina adları düğme olarak gezilebilir.');
    } catch (e) {
      console.error(e);
      mapEl.querySelector('.c3d')?.remove();
      notice('3B görünüm bu cihazda açılamadı. Düz harita kullanılmaya devam ediyor.');
    } finally {
      c3dLoading = false;
      el.classList.remove('is-3d-loading');
    }
  }
  let compassNeedle = null;
  // Görünüm tercihi yalnızca bu tarayıcıda hatırlanır; okunamazsa gerçekçi görünüm.
  function savedLook() { try { return localStorage.getItem('avlu.kampus3d.look') === 'riso' ? 'riso' : 'real'; } catch { return 'real'; } }
  function build3dUi() {
    compassNeedle = h('span.c3d-needle', { 'aria-hidden': 'true' });
    const lookBtn = h('button.map-btn.c3d-look', {
      type: 'button', 'aria-pressed': String(c3d?.look === 'real'), title: 'Gerçekçi görünüm ile çizim arasında geç',
      onClick: () => {
        if (!c3d) return;
        const next = c3d.look === 'real' ? 'riso' : 'real';
        c3d.setLook(next);
        try { localStorage.setItem('avlu.kampus3d.look', next); } catch { /* gizli pencere */ }
        lookBtn.setAttribute('aria-pressed', String(next === 'real'));
        announce(next === 'real' ? 'Gerçekçi görünüm.' : 'Çizim görünümü.');
      },
    }, 'Gerçekçi');
    return h('div.c3d-ui.map-ui', { role: 'group', 'aria-label': '3B görünüm denetimleri' },
      h('button.map-btn', { type: 'button', 'aria-label': 'Sola döndür', title: 'Sola döndür (Q)', onClick: () => c3d?.rotateBy(-1) }, '↺'),
      h('button.map-btn.c3d-compass', { type: 'button', 'aria-label': 'Kuzeyi yukarı al', title: 'Kuzey', onClick: () => c3d?.north() }, compassNeedle),
      h('button.map-btn', { type: 'button', 'aria-label': 'Sağa döndür', title: 'Sağa döndür (E)', onClick: () => c3d?.rotateBy(1) }, '↻'),
      h('button.map-btn.is-text', { type: 'button', 'aria-label': 'Üstten ya da eğik bak', title: 'Üstten / eğik', onClick: () => c3d?.toggleTilt() }, h('span.ico-tilt', { 'aria-hidden': 'true' })),
      lookBtn);
  }
  function updateCompass() {
    if (compassNeedle && c3d) compassNeedle.style.transform = `rotate(${(-c3d.heading * 180) / Math.PI}deg)`;
  }

  function drawPins() {
    const list = [];
    if (st.mode === 'kampus') {
      buildingPins(list);
      for (const s of md.transit.stops) list.push(stopPin(s, false));
    } else if (st.mode === 'kesfet') {
      const vis = new Set(filtered().map((p) => p.id));
      for (const p of st.places) if (vis.has(p.id) || st.sel?.id === p.id) list.push(placePin(p, true));
      for (const s of md.transit.stops) list.push(stopPin(s, false));
      if (st.geoPick) list.push(geoPin(st.geoPick));
      if (st.draft) list.push(draftPin(st.draft));
      for (const g of eventGroups().values()) list.push(eventPin(g));
    } else {
      // Şehrin bütün durakları yüklüyse yalnızca yakındakiler ve seçili rotanın durakları her yakınlıkta belirgin;
      // gerisi yakınlaşınca soluk görünür.
      const onTrip = new Set((st.journey?.legs || []).flatMap((l) => [l.from?.id, l.to?.id]).filter(Boolean));
      const here = origin().at;
      for (const s of md.transit.stops) {
        if (!manyStops || onTrip.has(s.id)) list.push(stopPin(s, true));
        else list.push(stopPin(s, true, distance(here, s.at) < 1200 ? 15.2 : 16.2));
      }
      cbsPins(list);
      if (st.endpoints?.from) list.push(endPin('__from', st.endpoints.from.at, 'Başlangıç', st.endpoints.from.name));
      if (st.endpoints?.to) list.push(endPin('__to', st.endpoints.to.at, 'Varış', st.endpoints.to.name));
    }
    map.setPins(list);
    map.setSelected(st.sel ? pinId(st.sel.type, st.sel.id) : null);
    map.setUser(st.user && !st.user.hidden ? st.user : null);
  }

  function drawLines() {
    const out = [];
    const j = st.mode === 'ulasim' ? st.journey : null;
    const focus = st.mode === 'ulasim' ? st.focusRoute : null;
    const stopRoutes = st.sel?.type === 'stop' ? new Set(stopsById.get(st.sel.id)?.routes || []) : null;
    const cbsLine = st.mode === 'ulasim' ? st.cbs.line : null;
    for (const p of md.transit.patterns) {
      if (!p.shape) continue; // hat çoksa sunucu çizgileri göndermez
      const r = routesById.get(p.routeId);
      let alpha = st.mode === 'kesfet' ? 0.22 : 0.75, width = st.mode === 'kesfet' ? 3 : 4;
      if (j || cbsLine || (focus && focus !== p.routeId) || (stopRoutes && !stopRoutes.has(p.routeId))) { alpha = 0.14; width = 3; }
      if (focus === p.routeId || stopRoutes?.has(p.routeId)) { alpha = 1; width = 6; }
      out.push({ id: p.id, path: p.shape, ink: r.ink, width, alpha, dash: r.mode === 'ferry' ? [10, 8] : null });
    }
    // Belediye güzergâhı: 1. yön mavi, 2. yön pembe; üst üste binen yerlerde mürekkepler karışır.
    if (cbsLine) {
      for (const d of cbsLine.dirs) {
        if (st.cbs.dir && d.dir !== st.cbs.dir) continue;
        for (const [i, path] of d.paths.entries()) out.push({ id: `cbs-${d.dir}-${i}`, path, ink: d.dir === 2 ? 'pink' : 'blue', width: 6, alpha: 0.95, casing: true });
      }
    }
    // Yürüme rotası: alternatifler soluk, seçilen kenarlı ve koyu
    if (walk && st.mode === 'kesfet') {
      walk.routes.forEach((r, i) => { if (i !== walk.sel) out.push({ id: `walk-${i}`, path: r.path, ink: 'blue', width: 4, alpha: 0.35, dash: [2, 7] }); });
      out.push({ id: 'walk', path: walk.routes[walk.sel].path, ink: 'blue', width: 6, alpha: 1, casing: true });
    }
    if (j) {
      for (const l of j.legs) {
        if (l.kind === 'walk') out.push({ id: 'w', path: l.path, ink: 'ink', width: 3.5, dash: [1.5, 7], alpha: 0.9 });
        else out.push({ id: 'r', path: l.path, ink: l.ink, color: l.color, width: 7, alpha: 1, casing: true, dash: l.mode === 'ferry' ? [12, 8] : null });
      }
    }
    map.setLines(out);
  }

  /*
   * Tarifedeki çizgiler kuş uçuşu: yürüme bacağı iki nokta, otobüs bacağı duraktan durağa düz çizgi.
   * Gerçek şehirde her bacak OSRM ile yol ağına oturtulur (yürüme yaya yollarından, araç bacağı
   * duraklardan geçen araç yolundan); servis yanıt vermezse düz çizgi kalır.
   */
  function snapJourney(j) {
    if (!router) return;
    for (const l of j.legs) {
      if (l.snapped || l.path.length < 2) continue;
      const pts = l.path;
      const job = l.kind === 'walk'
        ? (pts.length === 2 ? router.walk(pts[0], pts[1]).then((r) => r[0].path) : null)
        // Şekil yalnızca durak noktalarıysa (her durak bir köşe) araç yoluna oturt; gerçek güzergâh çizgisi varsa dokunma.
        : (l.mode !== 'ferry' && pts.length <= (l.stops ?? 0) + 1 ? router.drive(pts).then((r) => r.path) : null);
      if (!job) continue;
      l.snapped = true;
      job.then((path) => {
        l.path = [pts[0], ...path, pts[pts.length - 1]];
        if (st.journey === j) drawLines();
      }, () => { l.snapped = false; });
    }
  }
  function fitJourney(j) {
    const pts = j.legs.flatMap((l) => l.path);
    map.fitPoints(pts, { maxZ: 17 });
  }
  function fitRoute(id) {
    const pts = md.transit.patterns.filter((p) => p.routeId === id).flatMap((p) => p.shape || []);
    if (pts.length) map.fitPoints(pts, { maxZ: 16.5 });
  }
  function fitFiltered() {
    const items = filtered();
    if (items.length && items.length < st.places.length) map.fitPoints(items.map((p) => p.at), { maxZ: 16.8 });
  }
  function home(instant = false) {
    if (c3d && !instant) { c3d.home(); return; }
    if (st.mode === 'kampus' && campusData && !instant) {
      // Yerleşkenin sınırı varsa ona göre sığdır: MYO gibi küçük yerleşkeler de yakından görünsün.
      const outline = yerOf(st.yerleske).outline;
      map.fitPoints(outline?.length ? outline : campusData.buildings.flatMap((b) => b.poly), { maxZ: 18, padding: 40 });
      return;
    }
    const ext = md.drawing ? md.drawing.campus : cfg.outline || [ref.at];
    if (instant) { map.setView(ref.at, 15.6); }
    // Gerçek kampüste sınırın çevresi de görünsün diye geniş kenar payı.
    map.fitPoints([...ext, ...(md.drawing ? [[ref.at[0] - 0.008, ref.at[1]]] : [])], { maxZ: 16, padding: md.drawing ? 56 : 120 });
  }

  /* ---------- telefonda alt sayfa ---------- */
  const SHEET_H = { peek: 112, half: 0.52, full: 1 };
  function sheetPx(state) {
    const total = el.clientHeight;
    const v = SHEET_H[state];
    return v > 1 ? v : Math.round(total * v) - (state === 'full' ? 8 : 0);
  }
  function setSheet(state, { animate = true } = {}) {
    st.sheet = state;
    if (!mobileQ.matches) { panel.style.removeProperty('--sheet-y'); mapEl.style.removeProperty('--pad-b'); map.setPadding({ bottom: 0, left: 0 }); c3d?.setPadding({ bottom: 0 }); return; }
    const total = el.clientHeight;
    const vis = sheetPx(state);
    panel.classList.toggle('no-anim', !animate);
    panel.style.setProperty('--sheet-y', `${total - vis}px`);
    panel.dataset.sheet = state;
    grab.setAttribute('aria-label', state === 'full' ? 'Paneli küçült' : 'Paneli büyüt');
    const padB = Math.round(Math.min(vis, total * 0.55));
    mapEl.style.setProperty('--pad-b', `${padB}px`);
    map.setPadding({ bottom: padB, left: 0 });
    c3d?.setPadding({ bottom: padB });
  }
  function setPanelOpen(open) {
    st.panelOpen = open;
    el.classList.toggle('is-panel-closed', !open);
    const label = open ? 'Yan paneli kapat' : 'Yan paneli aç';
    sideBtn.setAttribute('aria-expanded', String(open));
    sideBtn.setAttribute('aria-label', label);
    sideBtn.title = label;
  }
  /** Bir yer seçilince kartı görünsün: telefonda alt sayfa yarım, masaüstünde kapalıysa yan panel açılır. */
  function revealPanel() {
    if (mobileQ.matches) setSheet('half');
    else if (!st.panelOpen) setPanelOpen(true);
  }
  function cycleSheet() { setSheet(st.sheet === 'peek' ? 'half' : st.sheet === 'half' ? 'full' : 'peek'); }
  // Tutamaçtan sürükleme
  {
    let startY = 0, startT = 0, base = 0, dragging = false;
    const head = panel.querySelector('.cv-head');
    const down = (e) => {
      if (!mobileQ.matches || e.target.closest('a, button:not(.cv-grab), input')) return;
      dragging = true; startY = e.clientY; startT = performance.now();
      base = el.clientHeight - sheetPx(st.sheet);
      panel.classList.add('no-anim');
      e.currentTarget.setPointerCapture?.(e.pointerId);
    };
    const move = (e) => {
      if (!dragging) return;
      const y = Math.max(el.clientHeight - sheetPx('full'), Math.min(el.clientHeight - SHEET_H.peek, base + (e.clientY - startY)));
      panel.style.setProperty('--sheet-y', `${y}px`);
    };
    const up = (e) => {
      if (!dragging) return;
      dragging = false;
      const dy = e.clientY - startY, v = dy / Math.max(1, performance.now() - startT);
      if (Math.abs(dy) < 6) return setSheet(st.sheet);
      const y = base + dy, total = el.clientHeight;
      const states = ['full', 'half', 'peek'];
      let target = states.reduce((a, s) => (Math.abs(total - sheetPx(s) - y) < Math.abs(total - sheetPx(a) - y) ? s : a), 'half');
      if (v > 0.6) target = st.sheet === 'full' ? 'half' : 'peek';
      if (v < -0.6) target = st.sheet === 'peek' ? 'half' : 'full';
      setSheet(target);
    };
    for (const t of [grab, head]) { t.addEventListener('pointerdown', down); t.addEventListener('pointermove', move); t.addEventListener('pointerup', up); t.addEventListener('pointercancel', up); }
  }
  const onMQ = () => setSheet(st.sheet, { animate: false });
  mobileQ.addEventListener('change', onMQ);
  const onResize = () => setSheet(st.sheet, { animate: false });
  addEventListener('resize', onResize);

  /* ---------- konum ---------- */
  let locBox = null;
  function askLocation() {
    if (st.user && !st.user.sample) { map.flyTo(st.user.at, Math.max(map.zoom, 16)); return; }
    // Tarayıcı izni istenmeden önce ne için kullanılacağını söyle.
    locBox?.remove();
    locBox = h('div.cv-locbox.map-ui', { role: 'dialog', 'aria-label': 'Konum izni' },
      h('p', h('b', 'Konumunu kullanalım mı? '), 'Yakındaki yerleri sıralamak ve rota hesaplamak için. Konumun yalnızca bu oturumda kullanılır; kaydedilmez, kimseyle paylaşılmaz.'),
      h('div.cv-locbox-actions',
        h('button.btn.btn-ink', { type: 'button', onClick: () => { locBox.remove(); requestLocation(); } }, 'Konumumu kullan'),
        cfg.dataKind === 'sample' ? h('button.btn.btn-quiet', { type: 'button', onClick: () => { locBox.remove(); useSampleLocation(); } }, 'Örnek konumla dene') : null,
        h('button.btn.btn-quiet', { type: 'button', onClick: () => locBox.remove() }, 'Vazgeç')));
    mapEl.append(locBox);
    locBox.querySelector('button')?.focus();
  }
  function requestLocation() {
    if (!('geolocation' in navigator)) { notice(`Tarayıcın konum özelliğini desteklemiyor. Başlangıç noktası: ${ref.name}.`); return; }
    notice('Konum alınıyor…');
    navigator.geolocation.getCurrentPosition((pos) => {
      const at = [pos.coords.latitude, pos.coords.longitude];
      if (distance(at, ref.at) > 25000) {
        notice(cfg.dataKind === 'sample'
          ? 'Konumun bu örnek kampüsün çevresinde değil; örnek kampüs hayali ve okyanusun ortasında (0°, 0°). Denemek için örnek bir konum kullanabilirsin.'
          : `Konumun kampüs haritasının dışında görünüyor. Başlangıç noktası yine ${ref.name}.`,
        cfg.dataKind === 'sample' ? { label: 'Örnek konumla dene', run: useSampleLocation } : null);
        return;
      }
      setUser({ at, accuracy: pos.coords.accuracy, label: 'Konumum', sample: false });
    }, (err) => {
      notice(err.code === 1 ? `Konum izni verilmedi. Sorun değil: başlangıç noktası ${ref.name}; istersen rotada haritadan bir nokta seçebilirsin.` : 'Konum alınamadı. Biraz sonra tekrar deneyebilirsin.');
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }
  function useSampleLocation() {
    // Örnek veride Çarşı'daki bir nokta; açıkça "örnek konum" diye gösterilir.
    const at = md.drawing ? md.transit.stops.find((s) => s.id === 'frn')?.at.map((v, i) => v + (i ? 0.0012 : -0.0019)) : ref.at;
    setUser({ at, accuracy: 25, label: 'Örnek konum', sample: true });
  }
  function setUser(u) {
    st.user = u;
    notice(null);
    map.setUser(u);
    map.flyTo(u.at, Math.max(map.zoom, 16));
    announce(`${u.label} kullanılıyor. Yerler bu noktaya yakınlığa göre sıralandı.`);
    if (!st.sel) renderBody();
    loadWalkTimes();
  }
  function clearUser() { st.user = null; map.setUser(null); renderBody(); loadWalkTimes(); }

  const noticeEl = h('div.cv-notice.map-ui', { role: 'status', hidden: true });
  mapEl.append(noticeEl);
  function notice(text, action) {
    if (!text) { noticeEl.hidden = true; return; }
    fill(noticeEl, h('p', text), action ? h('button.btn.btn-quiet', { type: 'button', onClick: () => { action.run(); } }, action.label) : null,
      h('button.notice-x', { type: 'button', 'aria-label': 'Kapat', onClick: () => (noticeEl.hidden = true) }, '×'));
    noticeEl.hidden = false;
  }

  /* ---------- haritadan nokta seçme ---------- */
  let pickMoved = false;
  function startPick({ title, confirm, onPick, onCancel, at }) {
    st.picking = { onPick, onCancel };
    pickMoved = false;
    if (at) map.flyTo(at, Math.max(map.zoom, 16.8));
    crosshair.hidden = false;
    fill(pickBar,
      h('p', h('b', title), ' Haritada yerine dokun ya da haritayı kaydırıp nişangâhı üstüne getir.'),
      h('div.cv-pick-actions',
        h('button.btn.btn-ink', { type: 'button', onClick: () => { const c = map.center(); stopPick(); onPick(c); } }, confirm || 'Bu noktayı seç'),
        h('button.btn.btn-quiet', { type: 'button', onClick: () => { const c = st.picking?.onCancel; stopPick(); c?.(); } }, 'Vazgeç')));
    pickBar.hidden = false;
    el.classList.add('is-picking');
    if (mobileQ.matches) setSheet('peek');
  }
  function stopPick() {
    if (!st.picking) return;
    st.picking = null;
    crosshair.hidden = true; pickBar.hidden = true;
    el.classList.remove('is-picking');
    if (mobileQ.matches) setSheet('half');
  }

  /* ---------- örnek veri rozeti ---------- */
  function sampleBadge() {
    const pop = h('div.cv-badge-pop', { id: 'cv-sample-pop', hidden: true },
      h('p', h('b', 'Bu harita bir örnek. '), cfg.dataNote),
      h('p', 'Örnek kampüs bilerek okyanusun ortasına, 0° enlem ve 0° boylama yerleştirildi; gerçek bir sokakla karıştırılmasın diye. Sefer saatleri örnek bir tarifeden hesaplanıyor.'),
      h('p', 'Gerçek kampüste mekânlar okulun listesinden ve OpenStreetMap\'ten, saatler belediyenin GTFS tarifesinden gelir.'));
    const btn = h('button.cv-badge', { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'cv-sample-pop',
      onClick: () => { const open = pop.hidden; pop.hidden = !open; btn.setAttribute('aria-expanded', String(open)); } }, 'Örnek veri');
    return h('div.cv-badge-wrap.map-ui', btn, pop);
  }

  /* ---------- yönlendirme ---------- */
  function applyParams(p, first = false) {
    const sub = p.sub || '';
    // Panelden yapılan seçim adresi değiştirir; aynı seçimi ikinci kez kurmaya gerek yok.
    const subType = { etkinlik: 'event', yer: 'place', durak: 'stop', bdurak: 'bstop', hat: 'line', dolum: 'topup', bina: 'building', nokta: 'kpoint' }[sub];
    if (!first && p.id && st.sel?.id === p.id && st.sel.type === subType) return;
    if (sub === 'etkinlik' && p.id) {
      st.mode = 'kesfet'; renderTabs(); hist.kesfet.reset();
      const go = () => select('event', p.id, { fromUrl: true });
      if (st.events) go(); else { pendingEvent = go; st.sel = { type: 'event', id: p.id }; renderBody(); }
      return;
    }
    if (sub === 'yer' && p.id) { st.mode = 'kesfet'; renderTabs(); hist.kesfet.reset(); const go = () => select('place', p.id, { fromUrl: true }); if (st.loading) pendingSel = go; else go(); return; }
    if (sub === 'durak' && p.id) { st.mode = 'ulasim'; renderTabs(); hist.ulasim.reset(); select('stop', p.id, { fromUrl: true }); return; }
    if (sub === 'nokta' && p.id && hasCampus) {
      st.mode = 'kampus'; renderTabs(); hist.kampus.reset();
      const go = () => select('kpoint', p.id, { fromUrl: true });
      if (campusData) go(); else { pendingBuilding = go; st.sel = { type: 'kpoint', id: p.id }; renderBody(); ensureCampus(); }
      return;
    }
    if (sub === 'bina' && p.id && hasCampus) {
      st.mode = 'kampus'; renderTabs(); hist.kampus.reset();
      const go = () => select('building', p.id, { fromUrl: true });
      if (campusData) go(); else { pendingBuilding = go; st.sel = { type: 'building', id: p.id }; renderBody(); ensureCampus(); }
      return;
    }
    if (subType in CBS_TYPES && p.id) { st.mode = 'ulasim'; renderTabs(); hist.ulasim.reset(); select(subType, p.id, { fromUrl: true }); drawPins(); return; }
    const mode = sub === 'ulasim' ? 'ulasim' : sub === 'kampus' && hasCampus ? 'kampus' : 'kesfet';
    const modeChanged = mode !== st.mode;
    st.mode = mode;
    if (modeChanged && mode !== 'kampus' && st.view3d) set3d(false);
    if (modeChanged && mode !== 'ulasim') { st.journey = null; st.endpoints = null; st.focusRoute = null; }
    if (st.sel && !first) { deselect({ fromHistory: true }); if (modeChanged) renderTabs(); }
    else if (modeChanged || first) { st.sel = null; renderTabs(); renderBody(); drawPins(); drawLines(); drawShapes(); }
    if (mode === 'kampus') ensureCampus();
    hist[mode].reset();
  }
  let pendingSel = null;

  // Esc: açık olan yüzen öğeyi kapatır (haritadan seçim, konum sorusu, örnek veri açıklaması).
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (st.picking) { stopPick(); e.stopPropagation(); return; }
    if (locBox?.isConnected) { locBox.remove(); mapEl.focus(); return; }
    const pop = el.querySelector('.cv-badge-pop:not([hidden])');
    if (pop) { pop.hidden = true; el.querySelector('.cv-badge')?.setAttribute('aria-expanded', 'false'); }
  });

  setPanelOpen(true);
  renderTabs();
  applyParams(params, true);
  setSheet(mobileQ.matches ? (params.id ? 'half' : 'half') : 'half', { animate: false });
  loadEvents();
  await loadPlaces();
  if (pendingSel) { pendingSel(); pendingSel = null; }

  const offSession = onSession(() => { applyHome(); if (!st.sel) renderBody(); else if (st.sel.type === 'place') renderPlace(body, st.sel.id, ctx); else if (st.sel.type === 'stop') renderStop(body, st.sel.id, ctx); });
  const tick = setInterval(() => { if (st.mode === 'kesfet' && !st.sel) renderList(); }, 60000);

  return {
    update(p) { applyParams(p); },
    destroy() {
      offSession(); clearInterval(tick); c3d?.destroy(); map.destroy();
      mobileQ.removeEventListener('change', onMQ); removeEventListener('resize', onResize);
      document.body.classList.remove('is-civar');
    },
  };
}

