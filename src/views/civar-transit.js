import { h, fill, announce } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { time } from '../lib/format.js';
import { errorToast } from '../ui/components.js';
import { MODE_LABEL, DAY_LABEL, fmtMin } from '../../shared/transit.js';
import { fold } from '../../shared/kampus.js';
import { tipsBlock, routeChip } from './civar-place.js';
import { cbsSection } from './civar-belediye.js';

/*
 * Ulaşım: nereden nereye, yakındaki duraklar, hatlar ve durak kartı.
 * Sefer saatleri yüklenen tarifeden (örnek ya da GTFS) hesaplanır; canlı araç konumu yoktur ve
 * bu her sonuçta yazılır.
 */
// Tarife kaynağının kısa etiketi: örnek, planlanan (GTFS) ya da saatsiz (OpenStreetMap).
const srcLabel = (src) => (src.kind === 'sample' ? 'Örnek tarife. ' : src.live ? 'Belediye servisi. ' : src.hasTimes === false ? 'Sefer saatleri yok. ' : 'Planlanan saatler. ');
const km = (m) => (m >= 1000 ? `${(m / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km` : `${Math.round(m / 10) * 10} m`);

export function renderTransit(body, ctx) {
  const { st, md } = ctx;
  st.plan ||= { from: { kind: 'ref', name: ctx.ref.name, at: ctx.ref.at }, to: null, when: 'now', clock: '', result: null, active: 0 };
  const plan = st.plan;
  // Konum izni beklenirken seçilmiş "Konumum" girişini uygula
  if (plan.wantUser && st.user) { plan[plan.wantUser] = userEndpoint(st.user); plan.wantUser = null; }

  const results = h('div.cv-results', { 'aria-live': 'polite' });
  const below = h('div.cv-below');
  const fromBox = combo('from', 'Nereden', plan.from);
  const toBox = combo('to', 'Nereye', plan.to);
  const swap = h('button.cv-swap', { type: 'button', 'aria-label': 'Başlangıç ile varışı değiştir', onClick: () => { [plan.from, plan.to] = [plan.to, plan.from]; plan.result = null; rerender(); } }, h('span', { 'aria-hidden': 'true' }, '⇅'));
  const clock = h('input.input.cv-clock', { type: 'time', value: plan.clock || nowClock(), 'aria-label': 'Kalkış saati', hidden: plan.when !== 'at', onChange: (e) => { plan.clock = e.target.value; run(); } });
  const whenSel = h('select.select.cv-when', { 'aria-label': 'Ne zaman', onChange: (e) => { plan.when = e.target.value; clock.hidden = plan.when !== 'at'; if (!plan.clock) plan.clock = clock.value; run(); } },
    h('option', { value: 'now', selected: plan.when === 'now' }, 'Şimdi çık'),
    h('option', { value: 'at', selected: plan.when === 'at' }, 'Bugün şu saatte çık'));

  function rerender() { renderTransit(body, ctx); }

  fill(body,
    h('form.cv-plan', { onSubmit: (e) => { e.preventDefault(); run(); }, 'aria-label': 'Rota bul' },
      h('div.cv-ends', fromBox.el, swap, toBox.el),
      h('div.cv-whenrow', whenSel, clock)),
    results, below);

  /* ---------- açılır seçim kutusu ---------- */
  function combo(key, label, value) {
    const id = `cv-${key}`;
    const input = h('input.input', {
      id, type: 'text', role: 'combobox', autocomplete: 'off', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': `${id}-list`,
      placeholder: key === 'from' ? 'Başlangıç' : 'Mekân, durak ya da konumun', value: value?.name || '',
    });
    const list = h('ul.cv-options', { id: `${id}-list`, role: 'listbox', 'aria-label': label, hidden: true });
    let opts = [], idx = -1;
    const options = (q) => {
      const n = fold(q); // büyük/küçük harf ve şapka farkı önemsiz: "merkez" = "MERKEZ", "carsi" = "Çarşı"
      const special = [
        { kind: 'user', name: st.user ? st.user.label : 'Konumum', hint: st.user ? 'Kullanılıyor' : 'Konum izni istenir' },
        { kind: 'ref', name: ctx.ref.name, at: ctx.ref.at, hint: 'Kampüs girişi' },
        { kind: 'pick', name: 'Haritadan bir nokta seç', hint: '' },
      ].filter((o) => !n || fold(o.name).includes(n) || o.kind === 'pick');
      const places = st.places.filter((p) => !n || fold(p.name).includes(n)).slice(0, n ? 6 : 3)
        .map((p) => ({ kind: 'place', id: p.id, name: p.name, at: p.at, hint: 'Mekân' }));
      const stops = md.transit.stops.filter((s) => !n || fold(s.name).includes(n)).slice(0, n ? 6 : 3)
        .map((s) => ({ kind: 'stop', id: s.id, name: s.name, at: s.at, hint: 'Durak' }));
      if (!n) return [...special, ...places, ...stops];
      // Yazı varken önce adı yazılanla başlayan yerler, "haritadan seç" en sonda.
      const rank = (o) => (fold(o.name).startsWith(n) ? 0 : 1);
      const found = [...stops, ...places].sort((a, b) => rank(a) - rank(b));
      return [...found, ...special.filter((o) => o.kind !== 'pick'), ...special.filter((o) => o.kind === 'pick')];
    };
    const show = () => {
      opts = options(input.value === value?.name ? '' : input.value);
      idx = -1;
      fill(list, ...opts.map((o, i) => h('li', { role: 'option', id: `${id}-o${i}`, 'aria-selected': 'false', dataset: { kind: o.kind },
        onPointerdown: (e) => { e.preventDefault(); choose(o); } }, h('span', o.name), o.hint ? h('small', o.hint) : null)));
      list.hidden = !opts.length; input.setAttribute('aria-expanded', String(!list.hidden));
    };
    const hide = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
    const mark = () => {
      [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === idx)));
      if (idx >= 0) { input.setAttribute('aria-activedescendant', `${id}-o${idx}`); list.children[idx].scrollIntoView({ block: 'nearest' }); }
    };
    function choose(o) {
      hide();
      if (o.kind === 'user') {
        if (st.user) { setEnd(key, userEndpoint(st.user)); return; }
        plan.wantUser = key; ctx.askLocation(); return;
      }
      if (o.kind === 'pick') {
        ctx.startPick({ title: key === 'from' ? 'Nereden çıkıyorsun?' : 'Nereye gidiyorsun?', confirm: 'Bu nokta', onPick: (at) => { setEnd(key, { kind: 'point', name: 'Haritada seçtiğin nokta', at }); ctx.expand(); } });
        return;
      }
      setEnd(key, o);
    }
    input.addEventListener('focus', () => { input.select(); show(); });
    input.addEventListener('input', show);
    input.addEventListener('blur', () => setTimeout(() => { hide(); if (value && input.value !== value.name) input.value = value?.name || ''; }, 120));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) show(); idx = Math.min(opts.length - 1, idx + 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); mark(); }
      else if (e.key === 'Enter') { if (!list.hidden && idx >= 0) { e.preventDefault(); choose(opts[idx]); } else if (!list.hidden && opts.length && input.value) { e.preventDefault(); choose(opts.find((o) => o.kind === 'place' || o.kind === 'stop') || opts[0]); } }
      else if (e.key === 'Escape') { hide(); }
    });
    return { el: h('div.field.cv-end', { dataset: { end: key } }, h('label', { for: id }, label), h('div.cv-combo', input, list)) };
  }

  // Yeniden çizim, rota hesabını kendisi başlatır (plan.result boşken).
  function setEnd(key, e) { plan[key] = e; plan.result = null; rerender(); }

  /* ---------- rota ---------- */
  async function run() {
    if (!plan.from || !plan.to) { ctx.setJourney(null, { from: plan.from, to: plan.to }); renderBelow(); fill(results); return; }
    fill(results, h('div.cv-loading', h('span.spinner', { 'aria-hidden': 'true' }), 'Rota hesaplanıyor…'));
    let at;
    if (plan.when === 'at' && plan.clock) { const [hh, mm] = plan.clock.split(':').map(Number); const d = new Date(); d.setHours(hh, mm, 0, 0); at = d.getTime(); }
    try {
      const res = await api.post('/api/civar/plan', { from: apiEnd(plan.from), to: apiEnd(plan.to), at });
      if (!results.isConnected) return; // bu arada form yeniden çizildi
      plan.result = res;
      plan.active = 0;
      plan.justRan = true;
      renderResults();
    } catch (e) {
      if (!results.isConnected) return;
      fill(results, h('div.empty', h('p', e.message)));
      ctx.setJourney(null, { from: plan.from, to: plan.to });
    }
  }

  /*
   * Sunucunun yürüme süreleri kuş uçuşu tahmin. Gerçek şehirde (OSRM varsa) doğrudan yürüyüş ve her yürüme
   * bacağı yaya yolu rotasıyla bir kez yeniden hesaplanır: mesafe, süre ve haritadaki çizgi. Saatsiz
   * (tahmini) seçeneklerin toplamı buna göre güncellenir; tarifeli seçeneklerde saatler değişmez.
   */
  async function refine(r) {
    if (!ctx.router || r.refined) return;
    r.refined = true;
    const legs = r.options.flatMap((o) => o.legs.filter((l) => l.kind === 'walk' && l.path.length === 2));
    const [direct, ...walks] = await Promise.allSettled([r.from.at, ...legs.map((l) => l.path[0])].map((a, i) =>
      ctx.router.walk(a, i ? legs[i - 1].path[1] : r.to.at)));
    if (plan.result !== r) return;
    const min = (w) => Math.max(1, Math.round(w.duration / 60));
    if (direct.status === 'fulfilled') {
      const w = direct.value[0];
      r.walk = { minutes: min(w), meters: Math.round(w.distance), real: true };
      r.walkLeg = { kind: 'walk', path: [r.from.at, ...w.path, r.to.at], minutes: r.walk.minutes, snapped: true };
    }
    legs.forEach((l, i) => {
      if (walks[i].status !== 'fulfilled') return;
      const w = walks[i].value[0];
      l.meters = Math.round(w.distance);
      l.path = [l.path[0], ...w.path, l.path[1]];
      l.snapped = true;
      l.real = true;
      if (r.options.find((o) => o.legs.includes(l))?.estimated) l.minutes = min(w);
    });
    for (const o of r.options) {
      if (!o.estimated) continue;
      o.walkMinutes = o.legs.filter((l) => l.kind === 'walk').reduce((a, l) => a + l.minutes, 0);
      o.minutes = o.legs.reduce((a, l) => a + l.minutes, 0);
    }
    r.options.sort((a, b) => (a.estimated && b.estimated ? a.minutes - b.minutes : 0));
    plan.active = 0;
    renderResults({ quiet: true });
  }

  function renderResults({ quiet = false } = {}) {
    const r = plan.result;
    if (!r) return;
    fill(below);
    refine(r);
    const ends = { from: { at: r.from.at, name: r.from.name }, to: { at: r.to.at, name: r.to.name } };
    const walkLine = h('p.cv-walkline', h('span.leg-walk', { 'aria-hidden': 'true' }), `Yürüyerek yaklaşık ${r.walk.minutes} dk · ${km(r.walk.meters)}`, h('small', r.walk.real ? ' Yaya yollarından (OSRM)' : ' Kuş uçuşu uzaklıktan tahmin'));
    // Saatsiz seçeneklerden yürümekten yavaş olanlar gösterilmez (sunucu gerçek şehirde geniş bir aday listesi yollar).
    const options = r.options.filter((o) => !o.estimated || o.minutes < r.walk.minutes).slice(0, 3);
    const note = h('p.cv-tnote', h('b', srcLabel(r.source)), r.source.note);
    const noTimes = r.source.hasTimes === false;
    if (r.outside) {
      fill(results, h('div.empty', h('p', ctx.md.transit.stops.length ? 'Başlangıç ya da varış, yüklenen duraklara çok uzak. Bu harita kampüs çevresini kapsıyor.' : 'Bu kampüs için henüz durak ve hat verisi yüklenmedi.')), note);
      ctx.setJourney(null, ends); return;
    }
    if (!options.length) {
      const fast = r.walk.minutes <= 25;
      fill(results,
        h('div.cv-nooption',
          h('p.cv-nooption-title', fast ? 'Yürümek daha hızlı.' : noTimes ? 'Aktarmasız giden bir hat bulunamadı.' : `${DAY_LABEL[r.dayType]} bu saatten sonra uygun sefer yok.`),
          !fast && noTimes ? h('p', 'Sefer saatleri olmadığı için aktarmalı rota hesaplanmıyor. Haritadaki duraklara dokunarak geçen hatlara bakabilirsin.') : null,
          fast ? h('p', `${r.to.name} yürüyerek yaklaşık ${r.walk.minutes} dk.`) : null,
          !fast && r.nextMorning ? h('p', `Yarın sabahki ilk seçenek: ${time(r.nextMorning.departAt)}'de yola çık, ${time(r.nextMorning.arriveAt)}'de var.`) : null),
        walkLine, note);
      revealResults();
      ctx.setJourney(fast ? { legs: [r.walkLeg ||= { kind: 'walk', path: [r.from.at, r.to.at], minutes: r.walk.minutes }] } : null, ends);
      if (!quiet) announce(fast ? 'Yürümek daha hızlı.' : 'Bu saatten sonra uygun sefer yok.');
      return;
    }
    const cards = options.map((o, i) => optionCard(o, i, r));
    fill(results, h('h2.cv-sub', `${r.from.name} → ${r.to.name}`),
      r.notice ? h('p.cv-tnote.is-warn', r.notice) : null,
      noTimes ? h('p.fine', 'Sefer saatleri yok: süreler durak arası uzaklıktan tahmin edildi, bekleme süresi dahil değil.') : null,
      h('ol.cv-options-list', cards), walkLine, note);
    revealResults();
    ctx.setJourney(options[plan.active] || options[0], ends);
    if (!quiet) announce(`${options.length} seçenek bulundu. En hızlısı ${options[0].minutes} dakika.`);
  }

  // Sonuçlar formun altında kalıp görünmüyorsa panel sonuçlara kayar (özellikle telefonda).
  function revealResults() {
    if (!plan.justRan) return;
    plan.justRan = false;
    const top = results.offsetTop - body.offsetTop;
    if (top > body.scrollTop + body.clientHeight * 0.5) body.scrollTo({ top: top - 12, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  function optionCard(o, i, r) {
    const active = i === plan.active;
    const waitMin = Math.max(0, Math.round((o.departAt - r.at) / 60000));
    const chips = o.legs.map((l, k) => [
      k ? h('span.leg-sep', { 'aria-hidden': 'true' }, '›') : null,
      l.kind === 'walk' ? h('span.leg-walk', { title: `${l.minutes} dk yürü` }, h('span.sr-only', 'Yürü '), String(l.minutes)) : routeChip({ ink: l.ink, short: l.short, name: `${MODE_LABEL[l.mode]} ${l.short}` }),
    ]);
    const li = h('li.cv-option', { class: active ? 'is-active' : '' },
      h('button.cv-option-head', { type: 'button', 'aria-expanded': String(active), onClick: () => { plan.active = i; renderResults(); } },
        o.estimated
          ? h('span.cv-option-time', h('b', `~${o.minutes} dk`), ' tahmini, bekleme hariç')
          : h('span.cv-option-time', h('b', `${o.minutes} dk`), ` ${time(o.departAt)} – ${time(o.arriveAt)}`),
        h('span.cv-legs', chips),
        h('span.cv-option-meta', o.estimated ? 'Saat bilgisi yok' : waitMin <= 0 ? 'Hemen çık' : `${waitMin} dk sonra yola çık`, ' · ', o.transfers ? `${o.transfers} aktarma` : 'Aktarmasız', ` · ${o.walkMinutes} dk yürüme`)),
      active ? steps(o) : null);
    return li;
  }

  function steps(o) {
    return h('ol.cv-steps', o.legs.map((l) => l.kind === 'walk'
      ? h('li.step-walk', h('span.step-time', l.startAt ? time(l.startAt) : ''), h('span.step-body', h('b', l.transfer ? 'Aktarma için yürü' : 'Yürü'), ` ${l.minutes} dk, ${l.real ? '' : 'yaklaşık '}${km(l.meters)}`, h('small', `${l.from.name} → ${l.to.name}`)))
      : h('li.step-ride', { dataset: { ink: l.ink } }, h('span.step-time', l.startAt ? time(l.startAt) : ''),
        h('span.step-body', routeChip({ ink: l.ink, short: l.short, name: '' }), h('b', ` ${l.headsign} yönü`),
          h('small', `${l.from.name} durağından bin, ${l.stops} durak sonra ${l.to.name} durağında in (${o.estimated ? 'yaklaşık ' : ''}${l.minutes} dk). ${MODE_LABEL[l.mode]}.`),
          l.via.length ? h('details.step-via', h('summary', 'Ara duraklar'), h('p', l.via.join(', '))) : null,
          l.endAt ? h('small.step-end', `${time(l.endAt)} varış`) : null))));
  }

  /* ---------- rota yokken: yakındaki duraklar ve hatlar ---------- */
  async function renderBelow() {
    const o = ctx.origin();
    const nearWrap = h('section.cv-sec', h('h2.cv-sub', `Yakındaki duraklar`), h('p.fine', ctx.md.transit.source.hasTimes === false ? `Başlangıç: ${o.label}. Duraktan geçen hatlar; sefer saatleri yok.` : `Başlangıç: ${o.label}. Sıradaki kalkışlar tarifeye göre.`), h('div.cv-skel-block', { 'aria-hidden': 'true' }));
    // Belediyenin CBS servisi bağlıysa OpenStreetMap'teki hat listesinin yerine belediyenin bütün hatları ve durakları.
    const cbs = ctx.cfg.cbs ? cbsSection(ctx) : null;
    const routesWrap = cbs || h('section.cv-sec', h('h2.cv-sub', 'Hatlar'), h('div.cv-skel-block', { 'aria-hidden': 'true' }));
    fill(below, nearWrap, routesWrap);
    try {
      const [near, routes] = await Promise.all([
        api.post('/api/civar/nearby', { lat: o.at[0], lng: o.at[1] }),
        cbs ? null : api.get('/api/civar/routes'),
      ]);
      if (!below.isConnected || plan.result) return;
      nearWrap.lastChild.replaceWith(near.stops.length
        ? h('ul.cv-stops', near.stops.map((s) => h('li', h('button.cv-stoprow', { type: 'button', onClick: () => ctx.select('stop', s.id) },
          h('span.cv-stoprow-head', h('b', s.name), h('small', `${s.min} dk yürüme`)),
          h('span.cv-deps', s.departures.filter((d) => d.next.length).slice(0, 3).map((d) => h('span.cv-dep', routeChip(d), ` ${d.headsign} `, h('b', d.next.map((n) => (n.inMin <= 0 ? 'şimdi' : `${n.inMin} dk`)).join(', ')), d.live ? h('span.live-mark', 'canlı') : null)),
            near.hasTimes === false
              ? h('span.route-chips', (s.routes || []).map(routeChip), (s.routes || []).length ? null : h('small', 'Bu durağa bağlı hat kaydı yok'))
              : s.departures.every((d) => !d.next.length) ? h('small', 'Önümüzdeki 90 dakikada sefer yok') : null)))))
        : h('p.fine', 'Yürüme mesafesinde durak yok.'));
      if (!cbs) routesWrap.lastChild.replaceWith(routeList(routes));
    } catch (e) { errorToast(e); }
  }

  function routeList(info) {
    return h('ul.cv-routes', info.routes.map((r) => {
      const open = st.focusRoute === r.id;
      const p0 = r.patterns[0];
      return h('li.cv-route', { class: open ? 'is-open' : '', dataset: { id: r.id } },
        h('button.cv-route-head', { type: 'button', 'aria-expanded': String(open), onClick: async () => {
          ctx.focusRoute(open ? null : r.id);
          await renderBelow();
          body.querySelector(`.cv-route[data-id="${r.id}"] .cv-route-head`)?.focus({ preventScroll: true });
          body.querySelector(`.cv-route[data-id="${r.id}"]`)?.scrollIntoView({ block: 'nearest' });
        } },
          routeChip(r), h('span', h('b', r.name), h('small', `${MODE_LABEL[r.mode]} · ${r.agency}`))),
        open ? h('div.cv-route-body',
          h('p.fine', info.source?.hasTimes === false ? 'Durak sırası OpenStreetMap\'teki hat kaydından.' : `${DAY_LABEL[info.dayType]} tarifesi`),
          r.patterns.map((p) => h('div.cv-pattern',
            h('p', h('b', `${p.headsign} yönü`), p.first != null ? ` · ilk ${fmtMin(p.first)}, son ${fmtMin(p.last)}` : info.source?.hasTimes === false ? ' · sefer saatleri yok' : ' · bugün sefer yok', info.source?.hasTimes === false ? '' : ` · ${p.minutes} dk`),
            info.source?.hasTimes === false ? null : h('p.fine', p.every.filter((b) => b.every).map((b) => `${b.label} ${b.every} dk`).join(' · ') || 'Sefer aralığı hesaplanamadı'),
            p === p0 ? h('p.cv-pattern-stops', p.stops.join(' → ')) : null))) : null);
    }));
  }

  if (plan.result) renderResults(); else run();

  return {
    planTo(to) { plan.to = endOf(to); plan.result = null; rerender(); },
    planFrom(from) { plan.from = endOf(from); plan.result = null; rerender(); },
  };
}

const nowClock = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const userEndpoint = (u) => ({ kind: 'user', name: u.label, at: u.at });
// Mekân ya da durak kimliği yoksa (ör. belediye kaydındaki durak) uç nokta yalnızca koordinattır.
const endOf = (e) => (e.placeId || e.stopId ? { kind: e.placeId ? 'place' : 'stop', id: e.placeId || e.stopId, name: e.name, at: e.at } : { kind: 'point', name: e.name, at: e.at });
function apiEnd(e) {
  if (e.kind === 'ref') return { ref: true };
  if (e.kind === 'place') return { placeId: e.id };
  if (e.kind === 'stop') return { stopId: e.id };
  return { at: e.at, name: e.name };
}

/* ---------- durak kartı ---------- */
// Duraklardaki "akıllı durak" ekranına benzeyen kalkış panosu. Dakikalar yalnızca gerçek bir kaynaktan
// (belediye servisi ya da yüklenmiş tarife) gelir; saat yoksa pano geçen hatları ve yönlerini gösterir,
// dakika uydurmaz.
const REFRESH_LIVE = 30000;

export async function renderStop(body, id, ctx) {
  const back = h('button.cv-back', { type: 'button', onClick: () => ctx.back() }, h('span', { 'aria-hidden': 'true' }, '←'), ' Ulaşım');
  const s0 = ctx.stopsById.get(id);
  fill(body, h('article.cv-card', back, h('h2.cv-card-title', s0?.name || 'Durak'), h('div.cv-skel-block', { 'aria-hidden': 'true' })));
  let s;
  try { s = await api.get(`/api/civar/stops/${id}`); }
  catch (e) { fill(body, h('article.cv-card', back, h('div.empty', h('p', e.message)))); return; }
  if (ctx.st.sel?.id !== id) return;
  const rerender = () => renderStop(body, id, ctx);
  const board = h('section.stop-board', { 'aria-labelledby': 'sb-title' });
  fill(body, h('article.cv-card',
    back,
    h('header.stop-head',
      h('span.stop-sign', { 'aria-hidden': 'true' }),
      h('div',
        h('p.cv-card-kicker', s.minibus ? 'Minibüs durağı' : 'Otobüs durağı', s.code ? h('span.stop-no', `Durak no ${s.code}`) : null),
        h('h2.cv-card-title', s.name))),
    s.note ? h('p.cv-desc', s.note) : null,
    s.routes.length ? h('p.route-chips.is-big', s.routes.map(routeChip)) : null,
    h('div.cv-actions',
      h('button.btn.btn-ink', { type: 'button', onClick: () => { ctx.back(); ctx.planTo({ stopId: s.id, name: s.name, at: s.at }); } }, 'Buraya git'),
      h('button.btn.btn-quiet', { type: 'button', onClick: () => { ctx.back(); ctx.planFrom({ stopId: s.id, name: s.name, at: s.at }); } }, 'Buradan başla')),
    s.notice ? h('p.cv-tnote.is-warn', s.notice) : null,
    board,
    h('p.cv-tnote', h('b', srcLabel(s.source)), s.live ? s.source.note : s.source.hasTimes === false ? s.source.note : 'Canlı araç konumu yok; trafik ve hava koşulları saatleri değiştirebilir.'),
    tipsBlock(s, 'stop', rerender, ctx)));
  drawBoard(board, s);

  // Saat ve kalan dakikalar her 15 saniyede tazelenir; canlı veride 30 saniyede bir yeniden sorulur
  // (belediye servisi bir durağın en sık 10 saniyede bir sorgulanmasına izin veriyor).
  let lastFetch = Date.now();
  const timer = setInterval(async () => {
    if (!board.isConnected || ctx.st.sel?.id !== id) { clearInterval(timer); return; }
    if (s.live && Date.now() - lastFetch >= REFRESH_LIVE) {
      lastFetch = Date.now();
      try { const fresh = await api.get(`/api/civar/stops/${id}`); if (board.isConnected) s = { ...s, departures: fresh.departures, live: fresh.live, source: fresh.source }; } catch { /* bir sonraki turda yeniden denenir */ }
    }
    if (board.isConnected) drawBoard(board, s);
  }, 15000);
}

function drawBoard(board, s) {
  const now = Date.now();
  // Tarifeden gelen dakikalar sayfa açıkken de geri sayar; geçmiş seferler düşer.
  const deps = s.departures
    .map((d) => ({ ...d, next: d.next.map((n) => ({ ...n, inMin: s.live ? n.inMin : Math.round((n.at - now) / 60000) })).filter((n) => n.inMin >= 0) }))
    .filter((d) => d.next.length)
    .sort((a, b) => a.next[0].inMin - b.next[0].inMin);
  const noTimes = s.source.hasTimes === false && !s.live;
  const status = s.live ? ['is-live', 'Canlı'] : noTimes ? ['is-off', 'Saat bilgisi yok'] : ['is-plan', 'Tarifeye göre'];
  const eta = (n) => (n.inMin <= 0 ? 'Geliyor' : `${n.inMin} dk`);

  let rows;
  if (deps.length) {
    rows = deps.slice(0, 6).map((d) => h('tr',
      h('td.sb-line', h('span.sb-no', { dataset: { ink: d.ink || 'blue' } }, d.short)),
      h('td.sb-dir', d.headsign || '—', d.next[0].stopsAway ? h('small', `${d.next[0].stopsAway} durak uzakta`) : null),
      h('td.sb-eta', h('b', { class: d.next[0].inMin <= 1 ? 'is-now' : '' }, eta(d.next[0])),
        d.next[1] ? h('small', `sonra ${d.next[1].inMin} dk`) : h('small', time(d.next[0].at)))));
  } else if (s.lines?.length) {
    rows = s.lines.map((l) => h('tr',
      h('td.sb-line', h('span.sb-no', { dataset: { ink: l.ink || 'blue' } }, l.short)),
      h('td.sb-dir', l.headsign, h('small', `${l.left} durak sonra son durak`)),
      h('td.sb-eta', h('b.is-dim', noTimes ? '--' : 'Sefer yok'))));
  } else {
    rows = [h('tr', h('td.sb-empty', { colspan: '3' }, 'Bu duraktan geçen hat kaydı yok'))];
  }

  const ticker = noTimes
    ? `Bu durak için sefer saati bilgisi yok. Kalkış dakikaları belediyenin ulaşım servisi bağlandığında burada görünecek.`
    : s.live ? 'Süreler otobüslerin canlı konumundan hesaplanıyor; trafik nedeniyle değişebilir.'
      : `${DAY_LABEL[s.dayType]} tarifesi. Canlı araç konumu yok; saatler trafik ve hava koşullarına göre değişebilir.`;

  fill(board,
    h('div.sb-top',
      h('h3.sb-title', { id: 'sb-title' }, s.code ? `Durak ${s.code}` : 'Kalkışlar'),
      h('span.sb-status', { class: status[0] }, status[1]),
      h('time.sb-clock', { datetime: new Date(now).toISOString() }, time(now))),
    h('table.sb-table',
      h('caption.sr-only', `${s.name} durağı kalkış panosu. ${status[1]}.`),
      h('thead', h('tr', h('th', { scope: 'col' }, 'Hat'), h('th', { scope: 'col' }, 'Yön'), h('th', { scope: 'col' }, 'Kalan'))),
      h('tbody', rows)),
    h('p.sb-ticker', h('span', ticker)));
}
