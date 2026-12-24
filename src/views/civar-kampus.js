import { session } from '../lib/session.js';
import { h, fill } from '../lib/dom.js';
import { distance } from '../../shared/geo.js';
import { BUILDING_KINDS, POINT_TYPES, searchCampus, fold } from '../../shared/kampus.js';
import { placeIcon, buildingIcon, pointIcon } from '../ui/map-icons.js';

/*
 * Kampüs: bina rehberi. "Bilgisayar Mühendisliği hangi binada?", "Yemekhane nerede?" sorularına cevap.
 * Liste her zaman haritayla eş: 2B'de bina tabanları, 3B'de yükseltilmiş binalar aynı seçimi gösterir.
 *
 * Kaynak dürüstçe yazılır: bina tabanı ve adı OpenStreetMap'ten, bölüm ve hizmet listeleri okulun ya da
 * ekibin bilgi dosyasından. Bölüm listesi okulun resmî listesiyle karşılaştırılmadıysa kartta söylenir.
 */

const GROUP_ORDER = ['fakulte', 'yemek', 'saglik', 'idari', 'kultur', 'spor', 'arastirma', 'konaklama', 'ibadet', 'teknik', 'diger'];

export function kindOf(b) { return BUILDING_KINDS[b.kind] || BUILDING_KINDS.diger; }

/** Liste: arama, tür süzgeci, türlere göre gruplu binalar. */
export function renderKampus(body, ctx) {
  const { st } = ctx;
  const c = ctx.campus();
  if (!c) {
    fill(body, h('div.cv-filters', h('div.cv-skel', { 'aria-hidden': 'true' })), h('ul.cv-list', ...Array.from({ length: 5 }, () => h('li.cv-skel', { 'aria-hidden': 'true' }))));
    return;
  }
  const f = st.kampus;
  const named = c.buildings.filter((b) => b.name);
  const listEl = h('ul.cv-list.kp-list', { 'aria-label': 'Binalar' });
  const countEl = h('p.cv-count', { 'aria-live': 'polite' });

  const input = h('input.input.cv-search', {
    type: 'search', id: 'kp-q', value: f.q, placeholder: 'Bina ya da bölüm: bilgisayar, yemekhane…', autocomplete: 'off',
    onInput: (e) => { f.q = e.target.value; renderRows(); ctx.redrawCampus(); },
    onKeydown: (e) => { if (e.key === 'Enter') { const first = listEl.querySelector('.cv-row'); if (first) first.click(); } },
  });
  const kindsPresent = GROUP_ORDER.filter((k) => named.some((b) => b.kind === k));
  const chips = h('div.chips.cv-cats', { role: 'radiogroup', 'aria-label': 'Bina türü' },
    [['', 'Tümü', 'ink'], ...kindsPresent.map((k) => [k, BUILDING_KINDS[k].short, BUILDING_KINDS[k].ink])].map(([k, label, ink]) =>
      h('button.chip', { type: 'button', role: 'radio', 'aria-checked': String(f.kind === k), dataset: { ink },
        onClick: () => { f.kind = k; renderKampus(body, ctx); ctx.redrawCampus({ fit: true }); } },
      k ? h('span.ink-dot', { 'aria-hidden': 'true' }) : null, label)));

  const view3d = ctx.can3d()
    ? h('button.kp-3d', { type: 'button', 'aria-pressed': String(st.view3d), onClick: () => ctx.set3d(!st.view3d) },
      h('span.kp-3d-cube', { 'aria-hidden': 'true' }),
      h('span', h('b', st.view3d ? '3B görünüm açık' : 'Kampüsü 3B gez'), h('small', st.view3d ? 'Düz haritaya dönmek için dokun.' : 'Binalar kat sayısına göre yükseltilir.')))
    : null;

  const points = c.points || [];
  function renderRows() {
    const q = f.q.trim();
    if (q) {
      const res = searchCampus(c.buildings, q).filter((r) => !f.kind || r.building.kind === f.kind);
      const ws = fold(q).split(' ').filter(Boolean);
      const pts = f.kind ? [] : points.filter((pt) => { const t = fold(`${pt.name} ${POINT_TYPES[pt.type].label} ${pt.desc || ''}`); return ws.every((w) => t.includes(w)); });
      countEl.textContent = res.length + pts.length ? `${res.length + pts.length} sonuç` : '';
      if (!res.length && !pts.length) {
        fill(listEl, h('li', h('div.empty',
          h('p', `"${q}" için bina ya da bölüm bulunamadı.`),
          h('p.fine', 'Bölüm adının bir kısmını yazmayı dene (ör. "bilgisayar", "hemşire"). Bazı binaların bölüm listesi henüz girilmedi.'))));
        return;
      }
      fill(listEl, ...pts.map((pt) => pointRow(pt, ctx)), ...res.map((r) => buildingRow(r.building, ctx, r.field === 'name' ? null : { label: r.field === 'unit' ? 'Bölüm' : 'Hizmet', text: r.match, q })));
      return;
    }
    const list = named.filter((b) => !f.kind || b.kind === f.kind);
    countEl.textContent = `${list.length} bina`;
    const groups = GROUP_ORDER.map((k) => [k, list.filter((b) => b.kind === k).sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }))]).filter(([, l]) => l.length);
    fill(listEl,
      ...(!f.kind && points.length ? [h('li.kp-group', { 'aria-hidden': 'true' }, 'Giriş ve güvenlik'), ...points.map((pt) => pointRow(pt, ctx))] : []),
      ...groups.flatMap(([k, l]) => [
      f.kind ? null : h('li.kp-group', { 'aria-hidden': 'true' }, BUILDING_KINDS[k].label),
      ...l.map((b) => buildingRow(b, ctx)),
    ]));
  }

  // Yerleşke seçici: ana kampüs ve ayrı yerleşkeler (ör. meslek yüksekokulu).
  const ys = ctx.yerleskeler();
  const switcher = ys.length > 1
    ? h('div.kp-yer', { role: 'radiogroup', 'aria-label': 'Yerleşke' }, ys.map((y, i) => h('button.kp-yer-btn', {
      type: 'button', role: 'radio', 'aria-checked': String(ctx.yerleske() === y.id), tabindex: ctx.yerleske() === y.id ? '0' : '-1', title: y.name,
      onClick: () => ctx.setYerleske(y.id),
      onKeydown: (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        ctx.setYerleske(ys[(i + (e.key === 'ArrowRight' ? 1 : ys.length - 1)) % ys.length].id);
        body.querySelector('.kp-yer-btn[aria-checked="true"]')?.focus();
      },
    }, y.short)))
    : null;

  // Öğrencinin yerleşkesi ve binası (bölümünden): yerleşkesine geçme ya da binasına gitme kısayolu.
  const me = session.me;
  const hm = me ? ctx.home() : null;
  const here = hm && hm.yerleske === ctx.yerleske();
  const homeYer = hm ? ys.find((y) => y.id === hm.yerleske) : null;
  const homeCard = hm ? h('div.kp-home', { dataset: { ink: 'orange' } },
    h('span.kp-home-k', here ? 'Senin yerleşken' : 'Senin yerleşken başka'),
    h('p.kp-home-t', h('b', hm.unit), h('span', [hm.building ? hm.building.name : hm.school, !here && homeYer ? homeYer.name : null].filter((x, i, a) => x && a.indexOf(x) === i).join(' · '))),
    !here && homeYer ? h('button.btn.btn-c.kp-home-btn', { type: 'button', dataset: { ink: 'orange' }, onClick: () => ctx.setYerleske(hm.yerleske) }, 'Yerleşkene geç')
      : hm.building ? h('button.btn.btn-quiet.kp-home-btn', { type: 'button', onClick: () => ctx.select('building', hm.building.id) }, 'Binana git')
        : h('p.kp-home-note', 'Binası haritada henüz işaretli değil.'))
    : me?.dept && me.year && ys.length > 1 ? h('p.kp-home-miss.fine', `"${me.dept}" için yerleşke bilgisi bulunamadı; ana kampüs gösteriliyor.`) : null;

  const unnamed = c.buildings.length - named.length;
  fill(body,
    switcher,
    homeCard,
    view3d,
    h('div.cv-filters', h('label.sr-only', { for: 'kp-q' }, 'Bina ya da bölüm ara'), input, chips),
    h('div.cv-list-head', countEl, h('span', 'Haritada da seçebilirsin')),
    listEl,
    h('section.cv-sec.kp-about',
      h('h2.cv-sub', 'Bu rehber nereden geliyor?'),
      c.note ? h('p.fine', c.note) : null,
      h('p.fine', `Haritada ${c.buildings.length} bina var; ${unnamed ? `${unnamed} tanesinin adı henüz kayıtlı değil. ` : ''}Kat sayısı kaynakta yoksa türüne göre tahmin edildi.`),
      c.source?.attribution ? h('p.fine', `Bina tabanları: ${c.source.attribution}${c.source.license ? ` (${c.source.license})` : ''}.`) : null));
  renderRows();
  // Yürüme süreleri sonradan gelince yalnızca satırlar yenilenir (arama kutusundaki odak ve yazı korunur).
  ctx.refreshKampusRows = renderRows;
}

function pointRow(pt, ctx) {
  const t = POINT_TYPES[pt.type];
  return h('li', h('button.cv-row', {
    type: 'button', dataset: { id: pt.id, ink: t.ink },
    onClick: () => ctx.select('kpoint', pt.id),
    onPointerenter: () => ctx.hoverPoint(pt.id),
    onPointerleave: () => ctx.hoverPoint(null),
    onFocus: () => ctx.hoverPoint(pt.id),
    onBlur: () => ctx.hoverPoint(null),
  },
  h('span.cv-glyph', { 'aria-hidden': 'true' }, pointIcon(pt.type)),
  h('span.cv-row-main', h('span.cv-row-name', pt.name), h('span.cv-row-meta', [t.label, `${ctx.walkFrom(pt.at)} dk yürüme`].join(' · ')))));
}

/** Kapı, güvenlik ya da acil girişi kartı. */
export function renderPoint(body, id, ctx) {
  const c = ctx.campus();
  const back = h('button.cv-back', { type: 'button', onClick: () => ctx.back() }, h('span', { 'aria-hidden': 'true' }, '←'), ' Kampüs');
  if (!c) { fill(body, h('article.cv-card', back, h('div.cv-skel-block', { 'aria-hidden': 'true' }))); return; }
  const pt = (c.points || []).find((x) => x.id === id);
  if (!pt) { fill(body, h('article.cv-card', back, h('div.empty', h('p', 'Bu nokta bulunamadı.'), h('button.btn.btn-quiet', { type: 'button', onClick: () => ctx.back() }, 'Listeye dön')))); return; }
  const t = POINT_TYPES[pt.type];
  const stop = nearestStop(pt.at, ctx);
  const b = pt.building ? c.buildings.find((x) => x.id === pt.building) : null;
  fill(body, h('article.cv-card', { dataset: { ink: t.ink } },
    back,
    h('p.cv-card-kicker', h('span.cv-glyph', { 'aria-hidden': 'true' }, pointIcon(pt.type)), t.label,
      h('span.src-badge', { dataset: { tone: pt.source === 'osm' ? 'osm' : 'team' } }, pt.source === 'osm' ? 'OpenStreetMap' : 'Okul bilgisi')),
    h('h2.cv-card-title', { tabindex: '-1' }, pt.name),
    pt.desc ? h('p.cv-desc', pt.desc) : null,
    h('div.cv-actions',
      h('button.btn.btn-ink', { type: 'button', onClick: () => ctx.planTo({ name: pt.name, at: pt.at }) }, 'Buraya nasıl giderim?'),
      b ? h('button.btn.btn-quiet', { type: 'button', onClick: () => ctx.select('building', b.id) }, 'Binayı aç')
        : h('button.btn.btn-quiet', { type: 'button', onClick: () => ctx.flyTo(pt.at, 18) }, 'Haritada göster')),
    h('dl.cv-facts',
      pt.hours ? h('div', h('dt', 'Saat'), h('dd', pt.hours)) : null,
      h('div', h('dt', 'Yürüme'), h('dd', `yaklaşık ${ctx.walkFrom(pt.at)} dk`, h('small', `Başlangıç: ${ctx.origin().label}. ${ctx.walkNote(pt.at)}`))),
      stop ? h('div', h('dt', 'En yakın durak'), h('dd', stop.name, h('small', `${stop.min} dk yürüme`))) : null),
    h('p.cv-source', pt.source === 'osm'
      ? `Konum: OpenStreetMap katkıcıları${pt.osm ? ` (${pt.osm})` : ''}. Kapının açık olduğu saatler kaynakta yok.`
      : 'Konum ve açıklama: okulun ya da Avlu ekibinin bilgisi.')));
  body.querySelector('.cv-card-title')?.focus();
}

function buildingRow(b, ctx, sub) {
  const k = kindOf(b);
  return h('li', h('button.cv-row', {
    type: 'button', dataset: { id: b.id, ink: k.ink },
    onClick: () => ctx.select('building', b.id),
    onPointerenter: () => ctx.hoverBuilding(b.id),
    onPointerleave: () => ctx.hoverBuilding(null),
    onFocus: () => ctx.hoverBuilding(b.id),
    onBlur: () => ctx.hoverBuilding(null),
  },
  h('span.cv-glyph', { 'aria-hidden': 'true' }, buildingIcon(b.kind)),
  h('span.cv-row-main',
    h('span.cv-row-name', b.name),
    sub
      ? h('span.cv-row-meta', `${sub.label}: `, mark(sub.text, sub.q))
      : h('span.cv-row-meta', [k.short, b.units.length ? `${b.units.length} bölüm` : null, `${ctx.walkFrom(b.at)} dk yürüme`].filter(Boolean).join(' · '))),
  h('span.cv-row-tags', h('span.mini-tag', { title: b.levelsEstimated ? 'Tahmini kat sayısı' : 'Kat sayısı' }, `${b.levels}${b.levelsEstimated ? '~' : ''} kat`))));
}

// Aranan sözcüğü vurgular (Türkçe harf farkını gözetmeden). Metin her zaman textContent olarak yazılır.
function mark(text, q) {
  const f = fold(text), w = fold(q).split(' ').filter(Boolean)[0];
  const i = w ? f.indexOf(w) : -1;
  if (i < 0 || fold(text).length !== text.length) return text;
  return [text.slice(0, i), h('mark', text.slice(i, i + w.length)), text.slice(i + w.length)];
}

/** Bina kartı. */
export function renderBuilding(body, id, ctx) {
  const c = ctx.campus();
  const back = h('button.cv-back', { type: 'button', onClick: () => ctx.back() }, h('span', { 'aria-hidden': 'true' }, '←'), ' Tüm binalar');
  if (!c) { fill(body, h('article.cv-card', back, h('div.cv-skel-block', { 'aria-hidden': 'true' }))); return; }
  const b = c.buildings.find((x) => x.id === id);
  if (!b) { fill(body, h('article.cv-card', back, h('div.empty', h('p', 'Bu bina bulunamadı.'), h('button.btn.btn-quiet', { type: 'button', onClick: () => ctx.back() }, 'Listeye dön')))); return; }
  const k = kindOf(b);
  const name = b.name || 'Adı kayıtlı olmayan bina';
  const stop = nearestStop(b.at, ctx);
  const near = c.buildings.filter((x) => x.name && x.id !== b.id).map((x) => ({ x, d: distance(b.at, x.at) })).sort((a, z) => a.d - z.d).slice(0, 3);

  fill(body, h('article.cv-card.kp-card', { dataset: { ink: k.ink } },
    back,
    h('p.cv-card-kicker', h('span.cv-glyph', { 'aria-hidden': 'true' }, buildingIcon(b.kind)), k.label,
      h('span.src-badge', { dataset: { tone: b.source === 'info' ? 'team' : 'osm' } }, b.source === 'info' ? (ctx.cfg.dataKind === 'sample' ? 'Örnek veri' : 'Okul bilgisi') : 'OpenStreetMap')),
    h('h2.cv-card-title', { tabindex: '-1' }, name),
    b.desc ? h('p.cv-desc', b.desc) : null,
    !b.name ? h('p.cv-desc', 'Bu binanın adı ne OpenStreetMap\'te ne de okulun bilgi dosyasında var. Biliyorsan Avlu ekibine yazabilirsin.') : null,
    h('div.cv-actions',
      h('button.btn.btn-ink', { type: 'button', onClick: () => ctx.planTo({ name, at: b.at }) }, 'Buraya nasıl giderim?'),
      ctx.can3d()
        ? h('button.btn.btn-quiet', { type: 'button', onClick: () => ctx.show3d(b.id) }, ctx.st.view3d ? '3B\'de yaklaş' : '3B\'de göster')
        : h('button.btn.btn-quiet', { type: 'button', onClick: () => ctx.flyTo(b.at, 17.6) }, 'Haritada göster')),
    h('dl.cv-facts',
      h('div', h('dt', 'Kat'), h('dd', `${b.levels} kat`, h('small', b.levelsEstimated ? 'Tahmini: kaynakta kat sayısı yok.' : 'Kaynakta yazan kat sayısı.'))),
      h('div', h('dt', 'Yürüme'), h('dd', `yaklaşık ${ctx.walkFrom(b.at)} dk`, h('small', `Başlangıç: ${ctx.origin().label}. ${ctx.walkNote(b.at)}`))),
      stop ? h('div', h('dt', 'En yakın durak'), h('dd', stop.name, h('small', `${stop.min} dk yürüme`))) : null),
    b.units.length ? h('section.cv-sec',
      h('h3.cv-sec-title', `Bölümler ve birimler (${b.units.length})`),
      h('ul.kp-units', b.units.map((u) => h('li', u))),
      c.unitsVerified ? null : h('p.cv-tnote', 'Bu liste okulun resmî bölüm listesiyle henüz karşılaştırılmadı. Bir bölüm başka binaya taşındıysa ya da eksikse bize bildir.')) : null,
    b.services.length ? h('section.cv-sec', h('h3.cv-sec-title', 'Binada neler var?'), h('ul.cv-features', b.services.map((s) => h('li', s)))) : null,
    b.places?.length ? h('section.cv-sec', h('h3.cv-sec-title', 'Bu binadaki yerler'),
      h('ul.kp-chips', b.places.map((p) => h('li', h('button.chip', { type: 'button', onClick: () => ctx.select('place', p.id) }, placeIcon(p.kind), ` ${p.name}`))))) : null,
    near.length ? h('section.cv-sec', h('h3.cv-sec-title', 'Yakındaki binalar'),
      h('ul.kp-near', near.map(({ x, d }) => h('li', h('button.link-btn', { type: 'button', onClick: () => ctx.select('building', x.id) }, x.short || x.name), h('small', ` ${Math.round(d / 10) * 10} m`))))) : null,
    h('p.cv-source', b.source === 'info' ? 'Ad, bölümler ve hizmetler: okulun bilgi dosyası. ' : 'Ad: OpenStreetMap. ',
      `Bina tabanı: ${c.source?.attribution || 'OpenStreetMap katkıcıları'}.`)));
}

function nearestStop(at, ctx) {
  let best = null;
  for (const s of ctx.md.transit.stops) {
    const d = distance(at, s.at);
    if (!best || d < best.d) best = { d, s };
  }
  return best && best.d < 1500 ? { name: best.s.name, min: ctx.walkBetween(at, best.s.at) } : null;
}
