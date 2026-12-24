import { h, fill, announce } from '../lib/dom.js';
import { icon } from '../ui/map-icons.js';
import { api, ApiErr } from '../lib/api.js';
import { dateShort, time } from '../lib/format.js';
import { routeChip } from './civar-place.js';
import { normName } from '../../shared/civar.js';
import { distance, walkMinutes } from '../../shared/geo.js';

/*
 * Belediyenin CBS servisinden gelen veriler (Ulaşım sekmesi): şehirdeki bütün duraklar, hat güzergâhları ve
 * kart dolum noktaları. Veri sunucuda önbelleklidir; tarayıcı belediyeye doğrudan istek göndermez.
 *
 * Bu serviste sefer saati, canlı otobüs ve varış süresi YOKTUR; burada da gösterilmez ve tahmin edilmez.
 * Hangi hattın hangi duraktan geçtiği belediyenin kaydında yok; sunucu bunu güzergâh çizgisinin durağa
 * uzaklığından çıkarır ve arayüz her yerde "tahmini" diye yazar.
 */
const PORTAL = 'https://ulasim.denizli.bel.tr/';
const PORTAL_NOTE = 'Sefer saatleri, duyurular, canlı otobüs ve varış süreleri yalnızca belediyenin ulaşım portalında. Portalın verisini başka uygulamada göstermek belediyenin iznini (API anahtarı) gerektiriyor; izin olmadan Avlu bu bilgileri göstermez.';

let cache = null; // { promise } ya da { data }
/** Genel bakış bir kez yüklenir; hata olursa bir sonraki çağrı yeniden dener. */
export function loadCbs() {
  if (!cache) {
    const promise = api.get('/api/civar/belediye')
      .then((data) => { cache = { data, promise }; return data; })
      .catch((e) => { cache = null; throw e; });
    cache = { promise };
  }
  return cache.promise;
}
export const cbsNow = () => cache?.data || null;

/** Diziden nesneye: [kimlik, no, ad, enlem, boylam] */
export const stopOf = (row) => ({ id: row[0], code: row[1], name: row[2], at: [row[3], row[4]] });

const lineRef = (no, name) => ({ ink: 'blue', short: no, name: `${no} ${name}` });
const coords = (at) => `${at[0].toFixed(5)}, ${at[1].toFixed(5)}`;
// Yürünebilecek uzaklıkta dakika, değilse kuş uçuşu kilometre.
const howFar = (from, at) => { const d = distance(from, at); return d < 3000 ? `${walkMinutes(from, at)} dk yürüme` : `${(d / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km`; };
const errText = (e) => (e instanceof ApiErr ? e.message : 'Bağlantı kurulamadı. İnternet bağlantını kontrol edip tekrar dene.');

function sourceNote(src, extra) {
  return h('p.cv-tnote', h('b', 'Belediye kaydı. '), `${src.attribution} Alındı: ${dateShort(src.fetchedAt)} ${time(src.fetchedAt)}.`, extra ? ` ${extra}` : '');
}
function staleNote(src) {
  return src.stale ? h('p.cv-tnote.is-warn', `Belediyenin servisine şu an ulaşılamadı; ${dateShort(src.fetchedAt)} tarihli kayıtlı kopya gösteriliyor.`) : null;
}
function portalNote(lead) {
  return h('p.cv-tnote', lead ? h('b', lead) : null, PORTAL_NOTE, ' ', h('a', { href: PORTAL, target: '_blank', rel: 'noopener' }, 'ulasim.denizli.bel.tr'));
}

/* ---------- Ulaşım sekmesindeki bölüm: arama, dolum noktaları, bütün hatlar ---------- */
export function cbsSection(ctx) {
  const { st } = ctx;
  const sec = h('section.cv-sec.cbs-sec', { 'aria-labelledby': 'cbs-h' },
    h('h2.cv-sub', { id: 'cbs-h' }, 'Belediye hatları ve durakları'),
    h('div.cv-skel-block', { 'aria-hidden': 'true' }));

  const show = (o) => {
    st.cbs.data = o;
    if (!o.available) { sec.remove(); return; }
    const input = h('input.input.cv-search', {
      type: 'search', id: 'cbs-q', value: st.cbs.q || '', autocomplete: 'off', placeholder: 'Hat no, durak adı ya da no',
      onInput: (e) => { st.cbs.q = e.target.value; results(); },
    });
    const out = h('div.cbs-results', { 'aria-live': 'polite' });
    const stops = o.stops.map(stopOf);
    function results() {
      const q = normName(st.cbs.q || '');
      if (!q) { fill(out); return; }
      const lines = o.lines.filter((l) => l.no.startsWith(q) || normName(l.name).includes(q)).slice(0, 6);
      const digits = /^\d+$/.test(q);
      const from = ctx.origin().at;
      const found = stops.filter((s) => (digits && s.code === q) || normName(s.name).includes(q) || (digits && s.code?.startsWith(q)))
        .map((s) => ({ ...s, exact: s.code === q, d: distance(from, s.at) }))
        .sort((a, b) => b.exact - a.exact || a.d - b.d).slice(0, 8);
      if (!lines.length && !found.length) {
        fill(out, h('div.empty', h('p', `"${st.cbs.q}" için belediyenin kaydında hat ya da durak bulunamadı.`), h('p.fine', 'Hat numarasını (ör. 110) ya da durak adının bir kısmını yazmayı dene.')));
        return;
      }
      fill(out,
        lines.length ? h('ul.cv-routes', { 'aria-label': 'Bulunan hatlar' }, lines.map((l) => lineRow(l))) : null,
        found.length ? h('ul.cv-stops', { 'aria-label': 'Bulunan duraklar' }, found.map((s) => h('li', h('button.cv-stoprow', { type: 'button', onClick: () => ctx.select('bstop', s.id) },
          h('span.cv-stoprow-head', h('b', s.name), h('small', `${howFar(from, s.at)} · Durak no ${s.code || '—'}`)))))) : null);
    }
    const lineRow = (l) => h('li.cv-route', h('button.cv-route-head', { type: 'button', onClick: () => ctx.select('line', l.no) },
      routeChip(lineRef(l.no, l.name)), h('span', h('b', l.name || `Hat ${l.no}`), h('small', l.dirs.length > 1 ? 'İki yön güzergâhı' : 'Tek yön güzergâhı'))));

    const topupToggle = h('button.toggle', { type: 'button', 'aria-pressed': String(!!st.cbs.showTopups),
      onClick: () => { st.cbs.showTopups = !st.cbs.showTopups; topupToggle.setAttribute('aria-pressed', String(st.cbs.showTopups)); ctx.redraw(); if (st.cbs.showTopups) { ctx.map.fitPoints(o.topups.map((k) => k.at), { maxZ: 15 }); announce(`${o.topups.length} kart dolum noktası haritada.`); } } },
    `Kart dolum noktaları (${o.topups.length})`);

    fill(sec,
      h('h2.cv-sub', { id: 'cbs-h' }, 'Belediye hatları ve durakları'),
      h('p.fine', `Denizli'deki ${o.stops.length} durak ve ${o.lines.length} hattın güzergâhı belediyenin CBS servisinden. Haritayı yakınlaştırınca bütün duraklar görünür.`),
      staleNote(o.source),
      h('label.sr-only', { for: 'cbs-q' }, 'Belediye hattı ya da durağı ara'), input,
      out,
      h('div.cv-toggles', topupToggle),
      h('details.cbs-all', h('summary', `Bütün hatlar (${o.lines.length})`), h('ul.cv-routes', o.lines.map(lineRow))),
      portalNote(),
      sourceNote(o.source));
    results();
  };

  const fail = (e) => {
    fill(sec, h('h2.cv-sub', { id: 'cbs-h' }, 'Belediye hatları ve durakları'),
      h('div.empty', h('p', errText(e)), h('button.btn.btn-quiet', { type: 'button', onClick: () => { fill(sec, sec.firstChild, h('div.cv-skel-block', { 'aria-hidden': 'true' })); loadCbs().then(show, fail).then(() => ctx.redraw()); } }, 'Tekrar dene')));
  };
  const ready = cbsNow();
  if (ready) show(ready); else loadCbs().then((o) => { if (sec.isConnected || !o.available) show(o); ctx.redraw(); }, (e) => { if (sec.isConnected) fail(e); });
  return sec;
}

/* ---------- hat kartı ---------- */
export async function renderCbsLine(body, no, ctx) {
  const { st } = ctx;
  const back = h('button.cv-back', { type: 'button', onClick: () => ctx.back() }, h('span', { 'aria-hidden': 'true' }, '←'), ' Ulaşım');
  fill(body, h('article.cv-card', back, h('h2.cv-card-title', `Hat ${no}`), h('div.cv-skel-block', { 'aria-hidden': 'true' })));
  let l, o;
  try { [l, o] = await Promise.all([api.get(`/api/civar/belediye/hat/${encodeURIComponent(no)}`), loadCbs()]); }
  catch (e) { if (st.sel?.id === no) fill(body, h('article.cv-card', back, h('div.empty', h('p', errText(e))))); return; }
  if (st.sel?.type !== 'line' || st.sel.id !== no) return;
  st.cbs.data = o;
  st.cbs.line = l;
  st.cbs.dir ??= 0;
  if (!l.dirs.some((d) => d.dir === st.cbs.dir)) st.cbs.dir = 0;
  const byId = new Map(o.stops.map((r) => [r[0], stopOf(r)]));
  const ends = (d) => { const s = d.stops.map((id) => byId.get(id)).filter(Boolean); return s.length > 1 ? `${s[0].name} → ${s[s.length - 1].name}` : null; };

  const list = h('div.cbs-dirstops');
  const dirChips = h('div.chips', { role: 'radiogroup', 'aria-label': 'Yön' });
  function draw() {
    fill(dirChips, [[0, 'İki yön'], ...l.dirs.map((d) => [d.dir, `${d.dir}. yön`])].map(([k, label]) =>
      h('button.chip', { type: 'button', role: 'radio', 'aria-checked': String(st.cbs.dir === k), onClick: () => { st.cbs.dir = k; draw(); ctx.redraw(); fit(); } }, label)));
    const dirs = l.dirs.filter((d) => !st.cbs.dir || d.dir === st.cbs.dir);
    fill(list, dirs.map((d) => h('section.cbs-dir', { dataset: { dir: String(d.dir) } },
      h('h3.cv-sec-title', h('span.cbs-dirkey', { 'aria-hidden': 'true' }), `${d.dir}. yön`, ends(d) ? h('small', ` · ${ends(d)}`) : null),
      d.stops.length
        ? h('ol.cbs-stoplist', d.stops.map((id) => byId.get(id)).filter(Boolean).map((s) => h('li', h('button.link-btn', { type: 'button', onClick: () => ctx.select('bstop', s.id) }, s.name), s.code ? h('small', ` ${s.code}`) : null)))
        : h('p.fine', 'Bu güzergâhın yakınında kayıtlı durak bulunamadı.'))));
  }
  const fit = () => ctx.map.fitPoints(l.dirs.filter((d) => !st.cbs.dir || d.dir === st.cbs.dir).flatMap((d) => d.paths.flat()), { maxZ: 16 });

  fill(body, h('article.cv-card',
    back,
    h('p.cv-card-kicker', 'Belediye hattı', routeChip(lineRef(l.no, l.name))),
    h('h2.cv-card-title', l.name || `Hat ${l.no}`),
    staleNote(l.source),
    h('p.cv-tnote.is-warn', h('b', 'Sefer saati yok. '), 'Belediyenin CBS servisi yalnızca güzergâh çizgisini veriyor; kalkış saatleri ve otobüsün nerede olduğu bu kayıtta yok.'),
    dirChips,
    h('p.fine', 'Belediyenin kaydı yönlere ad vermiyor. Yön başı ve sonu, güzergâh boyunca yakından geçilen duraklardan yazıldı.'),
    h('section.cv-sec', h('h3.cv-sec-title', 'Güzergâh boyunca duraklar (tahmini)'), h('p.fine', l.inferredNote), list),
    portalNote(),
    sourceNote(l.source)));
  draw();
  ctx.redraw();
  fit();
  body.querySelector('.cv-card-title')?.focus?.();
}

/* ---------- belediye durak kartı ---------- */
export async function renderCbsStop(body, id, ctx) {
  const { st } = ctx;
  // Hat kartından gelindiyse geri tuşu hatta döner.
  const fromLine = st.cbs.line?.no;
  const back = h('button.cv-back', { type: 'button', onClick: () => (fromLine ? ctx.select('line', fromLine) : ctx.back()) }, h('span', { 'aria-hidden': 'true' }, '←'), fromLine ? ` Hat ${fromLine}` : ' Ulaşım');
  fill(body, h('article.cv-card', back, h('h2.cv-card-title', 'Durak'), h('div.cv-skel-block', { 'aria-hidden': 'true' })));
  let s;
  try { s = await api.get(`/api/civar/belediye/durak/${encodeURIComponent(id)}`); }
  catch (e) { if (st.sel?.id === id) fill(body, h('article.cv-card', back, h('div.empty', h('p', errText(e))))); return; }
  if (st.sel?.type !== 'bstop' || st.sel.id !== id) return;
  if (!ctx.cbsAt('bstop', id)) ctx.flyTo(s.at);

  const deps = s.live ? s.departures.filter((d) => d.next.length) : [];
  fill(body, h('article.cv-card',
    back,
    h('header.stop-head',
      h('span.stop-sign', { 'aria-hidden': 'true' }),
      h('div',
        h('p.cv-card-kicker', 'Otobüs durağı · belediye kaydı', s.code ? h('span.stop-no', `Durak no ${s.code}`) : null),
        h('h2.cv-card-title', s.name))),
    staleNote(s.source),
    h('dl.cbs-facts',
      h('dt', 'Durak no'), h('dd', s.code || 'Kayıtta yok'),
      h('dt', 'Koordinat'), h('dd', h('span', coords(s.at)), ' ', h('small', '(WGS84)')),
      h('dt', 'Kampüse'), h('dd', `${howFar(ctx.ref.at, s.at)} (kuş uçuşundan tahmin)`)),
    h('div.cv-actions',
      h('button.btn.btn-ink', { type: 'button', onClick: () => { ctx.back(); ctx.planTo({ name: s.name, at: s.at }); } }, 'Buraya git'),
      h('button.btn.btn-quiet', { type: 'button', onClick: () => { ctx.back(); ctx.planFrom({ name: s.name, at: s.at }); } }, 'Buradan başla')),
    s.osmStopId ? h('p.fine', 'Bu durak Avlu haritasında da kayıtlı: ', h('button.link-btn', { type: 'button', onClick: () => ctx.select('stop', s.osmStopId) }, 'öğrenci notları ve durak panosu'), '.') : null,
    h('section.cv-sec',
      h('h3.cv-sec-title', 'Yakından geçen hatlar (tahmini)'),
      s.lines.length
        ? h('ul.cv-routes', s.lines.map((l) => h('li.cv-route', h('button.cv-route-head', { type: 'button', onClick: () => ctx.select('line', l.no) },
          routeChip(lineRef(l.no, l.name)), h('span', h('b', l.name || `Hat ${l.no}`), h('small', l.dirs.length > 1 ? 'Güzergâhın iki yönü de yakından geçiyor' : `Güzergâhın ${l.dirs[0]}. yönü yakından geçiyor`))))))
        : h('p.fine', 'Hiçbir hattın güzergâhı bu durağın yakınından geçmiyor.'),
      h('p.fine', s.inferredNote)),
    h('section.cv-sec',
      h('h3.cv-sec-title', 'Varış süreleri'),
      s.live
        ? (deps.length
          ? h('ul.cbs-live', deps.map((d) => h('li', routeChip(d), ` ${d.headsign || ''} `, h('b', d.next.map((n) => (n.inMin <= 0 ? 'geliyor' : `${n.inMin} dk`)).join(', ')), h('span.live-mark', 'canlı'))))
          : h('p.fine', 'Belediyenin ulaşım servisine göre şu an bu durağa yaklaşan otobüs yok.'))
        : h('p.fine', s.notice ? `${s.notice} ` : '', 'Bu durak için canlı varış süresi yok.'),
      s.live ? h('p.cv-tnote', h('b', 'Canlı. '), s.liveSource?.note || '') : portalNote()),
    sourceNote(s.source)));
}

/* ---------- kart dolum noktası ---------- */
export async function renderTopup(body, id, ctx) {
  const back = h('button.cv-back', { type: 'button', onClick: () => ctx.back() }, h('span', { 'aria-hidden': 'true' }, '←'), ' Ulaşım');
  fill(body, h('article.cv-card', back, h('h2.cv-card-title', 'Kart dolum noktası'), h('div.cv-skel-block', { 'aria-hidden': 'true' })));
  let o;
  try { o = await loadCbs(); }
  catch (e) { fill(body, h('article.cv-card', back, h('div.empty', h('p', errText(e))))); return; }
  if (ctx.st.sel?.type !== 'topup' || ctx.st.sel.id !== id) return;
  const k = o.available ? o.topups.find((x) => x.id === id) : null;
  if (!k) { fill(body, h('article.cv-card', back, h('div.empty', h('p', 'Bu dolum noktası belediyenin kaydında artık yok.')))); return; }
  ctx.redraw();
  if (!ctx.cbsAt('topup', id)) ctx.flyTo(k.at);
  fill(body, h('article.cv-card',
    back,
    h('p.cv-card-kicker', h('span.cv-glyph', { 'aria-hidden': 'true', dataset: { ink: 'green' } }, icon('card')), 'Kart dolum noktası'),
    h('h2.cv-card-title', k.name),
    staleNote(o.source),
    h('dl.cbs-facts',
      k.type ? [h('dt', 'Tür'), h('dd', k.type)] : null,
      h('dt', 'Adres'), h('dd', k.address || 'Kayıtta yok'),
      k.note ? [h('dt', 'Açıklama'), h('dd', k.note)] : null,
      h('dt', 'Koordinat'), h('dd', coords(k.at)),
      h('dt', 'Kampüse'), h('dd', `${howFar(ctx.ref.at, k.at)} (kuş uçuşundan tahmin)`)),
    h('div.cv-actions', h('button.btn.btn-ink', { type: 'button', onClick: () => { ctx.back(); ctx.planTo({ name: k.name, at: k.at }); } }, 'Buraya git')),
    h('p.fine', 'Çalışma saatleri belediyenin kaydında yok.'),
    sourceNote(o.source, 'Aynı liste açık lisansla (KML/SHP) acikveri.denizli.bel.tr adresinde de yayımlanıyor.')));
}
