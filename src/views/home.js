import { h, clear, reduced, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, onSession } from '../lib/session.js';
import { dayLabel, time, ago, until, shortDay, dayNum, sameDay } from '../lib/format.js';
import { link, errorToast, progress, RULE_INK, pointsLabel } from '../ui/components.js';
import { itemArt } from '../ui/item-art.js';
import { createRibbon } from '../gl/ribbon.js';
import { openEvent } from './event-sheet.js';

/*
 * Ana sayfa: giriş duvarı yok. Ziyaretçi ilk olarak avluya gerilmiş ipteki bu haftanın afişlerini görür;
 * aşağı indikçe dört bölümün canlı içeriğiyle ve katkı kurallarıyla karşılaşır.
 */
export async function mount(root, params, ctx) {
  const el = h('div.home');
  root.append(el);
  let pulse;
  try { pulse = await api.get('/api/pulse'); }
  catch (e) { errorToast(e); el.append(h('div.wrap', h('p.empty', 'Avlu şu an yüklenemedi. Biraz sonra tekrar dene.'))); return {}; }

  const cleanups = [];

  /* ---------- Karşılama ---------- */
  const greet = h('div.hero-side');
  const renderGreet = () => {
    const me = session.me;
    const live = pulse.liveCount;
    const liveLine = h('p.live-line', h('span.pulse', { 'aria-hidden': 'true' }),
      live ? `Şu an ${live} etkinlik sürüyor. ` : 'Şu an süren etkinlik yok. ',
      pulse.openHelp ? `${pulse.openHelp} öğrenci yardım bekliyor.` : '');
    if (me) {
      const mine = me.rsvps.filter((e) => e.endsAt > Date.now());
      fill(greet, 
        h('p.hero-lead', `Tekrar hoş geldin ${me.firstName}. `,
          mine.length ? `Katılacağını söylediğin ${mine.length} etkinlik var; ilki ${dayLabel(mine[0].startsAt).toLocaleLowerCase('tr-TR')} ${time(mine[0].startsAt)}.` : 'Bu hafta neye katılacağına ipten bakabilirsin.'),
        liveLine,
        h('div.hero-actions', link('/ben', { class: 'btn btn-ink' }, `Katkı kartın: ${me.points} puan`), link('/yardim', { class: 'btn btn-quiet' }, 'Yardım taleplerine bak')));
    } else {
      fill(greet, 
        h('p.hero-lead', 'Etkinlikleri keşfet, birine yardım et, kullanmadığın eşyayı takasla. Giriş yapmadan da gezebilirsin.'),
        liveLine,
        h('div.hero-actions',
          link('/etkinlikler', { class: 'btn btn-ink' }, 'Bu haftanın etkinlikleri'),
          h('button.btn.btn-quiet', { type: 'button', onClick: () => ctx.openLogin() }, 'Öğrenci hesabınla gir')));
    }
  };
  renderGreet();
  cleanups.push(onSession(() => { renderGreet(); renderJoin(); }));

  const hero = h('section.hero', { 'aria-labelledby': 'hero-title' },
    h('div.wrap.hero-top',
      h('h1.hero-title.display', { id: 'hero-title' }, 'Kampüsün ortak avlusu.'),
      greet));
  el.append(hero);

  /* ---------- Afiş ipi ---------- */
  const events = pulse.events;
  const ribbonEl = h('div.ribbon', { role: 'region', 'aria-label': 'Yaklaşan etkinlik afişleri. Afişler arasında aşağıdaki zaman cetvelindeki düğmelerle gezinebilirsin.' });
  const caption = h('div.ribbon-caption', { 'aria-live': 'polite' });
  const ruler = h('div.ruler');
  const needle = h('span.ruler-needle', { 'aria-hidden': 'true' });
  hero.append(ribbonEl, h('div.wrap.ribbon-foot', ruler, caption));

  const openEv = (ev) => openEvent(ev, {});
  const ticks = [];
  {
    // Cetvel: her afiş eşit bir dilim; günler dilimlerin üstünde etiketlenir.
    const N = events.length;
    const days = [];
    events.forEach((ev, i) => {
      const last = days[days.length - 1];
      if (last && sameDay(last.t, ev.startsAt)) last.n++;
      else days.push({ t: ev.startsAt, start: i, n: 1 });
    });
    const dayRow = h('div.ruler-days', { 'aria-hidden': 'true' }, days.map((d) => h('span.ruler-day', { style: { left: `${(d.start / N) * 100}%`, width: `${(d.n / N) * 100}%` } },
      h('b', dayLabel(d.t) === 'Bugün' || dayLabel(d.t) === 'Yarın' ? dayLabel(d.t) : `${shortDay(d.t)} ${dayNum(d.t)}`))));
    const tickRow = h('div.ruler-ticks', events.map((ev, i) => {
      const b = h('button.ruler-tick', {
        type: 'button', dataset: { ink: ev.art?.ink || 'pink' }, style: { left: `${((i + 0.5) / N) * 100}%` },
        'aria-label': `${ev.title}, ${dayLabel(ev.startsAt)} ${time(ev.startsAt)}`,
        onClick: () => { if (ribbon?.index === i) openEv(ev); else ribbon?.goTo(i); },
        onFocus: () => ribbon?.goTo(i),
      });
      ticks.push(b);
      return b;
    }));
    ruler.append(dayRow, h('div.ruler-track', tickRow, needle));
  }

  const renderCaption = (i) => {
    const ev = events[i];
    if (!ev) return;
    const now = Date.now();
    const live = ev.startsAt <= now && ev.endsAt >= now;
    ticks.forEach((t, k) => t.setAttribute('aria-current', k === i ? 'true' : 'false'));
    const node = h('div.caption-inner', { dataset: { ink: ev.art?.ink || 'pink' } },
      h('p.caption-when', live ? h('span.live-tag', 'Şu an') : null, `${dayLabel(ev.startsAt)} ${time(ev.startsAt)}`, h('span.caption-rel', live ? '' : ev.endsAt < now ? ', sona erdi' : `, ${until(ev.startsAt)}`)),
      h('p.caption-title', ev.title),
      h('p.caption-meta', `${ev.place}. ${ev.org}.`),
      h('button.btn.btn-ink.caption-btn', { type: 'button', onClick: () => openEv(ev) }, 'Ayrıntılar ve katılım'));
    fill(caption, node);
  };

  let ribbon = null;
  if (events.length) {
    ribbon = createRibbon(ribbonEl, events, { onOpen: openEv, onChange: renderCaption });
    renderCaption(0);
    let raf;
    const follow = () => {
      if (ribbon) needle.style.left = `${((ribbon.progress + 0.5) / events.length) * 100}%`;
      raf = requestAnimationFrame(follow);
    };
    follow();
    cleanups.push(() => cancelAnimationFrame(raf));
  } else {
    ribbonEl.append(h('p.empty', 'Bu hafta için henüz etkinlik eklenmedi.'));
  }
  hero.append(h('div.wrap.ribbon-hint', { 'aria-hidden': 'true' }, h('span', 'İpi yana sürükle'), h('span', 'Afişe dokun, ayrıntıları aç')));

  /* ---------- Şu an avluda ---------- */
  const now = h('section.wrap.now', { 'aria-labelledby': 'now-h' },
    h('div.now-head',
      h('h2.block-title', { id: 'now-h' }, 'Şu an avluda'),
      h('p.block-lead', 'Okul duyuruları, öğrencilerin birbirine yardımı, takas rafı ve kampüsün çevresi aynı yerde.')));
  el.append(now);

  const grid = h('div.now-grid');
  now.append(grid);

  // Duyurular: resmi pano
  const anns = pulse.announcements;
  grid.append(h('article.piece.piece-notice', { dataset: { ink: 'blue' } },
    h('header.piece-head', h('span.piece-kicker', h('span.ink-dot'), 'Duyurular'), link('/duyurular', { class: 'piece-more' }, 'Tümü')),
    h('ol.notice-list', anns.map((a) => h('li', { class: a.importance !== 'bilgi' ? 'is-key' : '' },
      link(`/duyurular/${a.id}`, { class: 'notice-link' },
        h('span.notice-meta', a.importance === 'kritik' ? h('b.badge', 'Önemli') : null, `${a.category}, ${ago(a.publishedAt)}`),
        h('span.notice-title', a.title)))))));

  // Yardımlaşma: yapışkan notlar
  grid.append(h('article.piece.piece-help', { dataset: { ink: 'green' } },
    h('header.piece-head', h('span.piece-kicker', h('span.ink-dot'), 'Yardımlaşma'), link('/yardim', { class: 'piece-more' }, 'Tümü')),
    h('p.piece-stat', h('b', String(pulse.openHelp)), ' açık talep ve soru. Son 30 günde ', h('b', String(pulse.helpers30d)), ' öğrenci birine yardım etti.'),
    h('ul.notes', pulse.posts.slice(0, 3).map((p, i) => h('li.note', { style: { '--r': `${[-1.6, 1.2, -0.6][i]}deg` } },
      link(`/yardim/${p.id}`, { class: 'note-link' },
        h('span.note-type', TYPE_LABEL[p.type]),
        h('span.note-title', p.title),
        h('span.note-meta', `${p.course}, ${ago(p.createdAt)}`, p.responseCount ? `, ${p.responseCount} cevap` : ''))))),
    link('/yardim', { class: 'btn btn-c' }, 'Birine yardım et')));

  // Takas: yırtılabilir fişler
  grid.append(h('article.piece.piece-swap', { dataset: { ink: 'yellow' } },
    h('header.piece-head', h('span.piece-kicker', h('span.ink-dot'), 'Takas'), link('/takas', { class: 'piece-more' }, 'Tümü')),
    h('p.piece-stat', h('b', String(pulse.listingCount)), ' ilan rafta. Para yok; eşya, emek ya da bir çay karşılığında.'),
    h('ul.tabs-strip', pulse.listings.slice(0, 6).map((l) => h('li',
      link(`/takas/${l.id}`, { class: 'tab', 'aria-label': `${l.title}, karşılığında ${l.wants}` },
        itemArt(l.art?.icon),
        h('span.tab-title', l.title),
        h('span.tab-wants', `↔ ${l.wants}`)))))));

  // Katkı: damga kartı
  const stampsPiece = h('article.piece.piece-stamps', { dataset: { ink: 'ink' } });
  grid.append(stampsPiece);
  const renderStamps = () => {
    const me = session.me;
    const sample = [['pink', 'Etkinlik'], ['green', 'Yardım'], ['green', 'Cevap'], ['yellow', 'Takas'], ['pink', 'Etkinlik'], ['green', 'Not']];
    fill(stampsPiece, 
      h('header.piece-head', h('span.piece-kicker', h('span.ink-dot'), me ? 'Katkı kartın' : 'Katkı kartı')),
      h('div.stamp-grid', { 'aria-hidden': 'true' }, Array.from({ length: 8 }, (_, i) => {
        const s = me ? me.stamps[i] : sample[i];
        const ink = me ? s && RULE_INK[s.rule] : s?.[0];
        return h('span.stamp-slot', { dataset: { ink: ink || 'ink' }, class: s ? 'is-stamped' : '', style: { '--r': `${(i * 37) % 17 - 8}deg` } },
          s ? (me ? pointsLabel(s.points) : s[1]) : '');
      })),
      me
        ? h('p.piece-text', `${me.points} puan, ${me.level.name}. `, me.nextLevel ? `${me.nextLevel.min - me.points} puan sonra ${me.nextLevel.name}.` : 'En üst seviyedesin.')
        : h('p.piece-text', 'Etkinliğe katıldığında, birinin sorununu çözdüğünde ya da bir takası tamamladığında kartına damga basılır. Damgalar puana, puanlar yeni özelliklere dönüşür.'),
      link(me ? '/ben' : '#katki', { class: 'btn btn-quiet', 'data-path': me ? '/ben' : '/', onClick: me ? null : (e) => { e.preventDefault(); document.getElementById('katki')?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth' }); } }, me ? 'Kartını aç' : 'Nasıl çalışır?'));
  };
  renderStamps();
  cleanups.push(onSession(renderStamps));

  // Civar: kampüsün çevresi. Ana girişten sıradaki seferler, tarife tabelası gibi.
  const cv = pulse.civar;
  if (cv) {
    const deps = (cv.gate?.departures || []).filter((d) => d.next.length);
    grid.append(h('article.piece.piece-civar', { dataset: { ink: 'orange' } },
      h('header.piece-head', h('span.piece-kicker', h('span.ink-dot'), 'Civar'), link('/civar', { class: 'piece-more' }, 'Haritayı aç')),
      h('div.civar-intro',
        cv.cheapCount
          ? h('p.piece-stat', h('b', String(cv.placeCount)), ' yer haritada; öğrencilerin bildirimine göre ', h('b', String(cv.cheapCount)), ' tanesi cebe uygun.')
          : h('p.piece-stat', h('b', String(cv.placeCount)), ' yer haritada. Öğrenciler fiyat bildirdikçe "Cebe uygun" süzgeci dolacak.'),
        h('p.piece-text', 'Nerede yenir, nerede çalışılır, kampüse nasıl gelinir: harita, mekân notları ve otobüs saatleri tek yerde.'),
        h('div.hero-actions', link('/civar', { class: 'btn btn-c' }, 'Civarı keşfet'), link('/civar/ulasim', { class: 'btn btn-quiet' }, 'Rota bul'))),
      cv.gate ? h('div.civar-board', { role: 'group', 'aria-label': `${cv.gate.name} durağından sıradaki seferler` },
        h('p.civar-board-head', h('span', `${cv.gate.name} durağı`), h('span', cv.dataKind === 'sample' ? 'örnek tarife' : cv.hasTimes === false ? 'sefer saatleri yok' : 'planlanan saatler')),
        cv.hasTimes === false
          ? [h('p.civar-board-row', h('span', 'Bu duraktan geçen hatlar'), h('span'), h('span')),
            h('p.civar-board-row.is-chips', (cv.gate.routes || []).map((r) => h('span.route-chip', { dataset: { ink: r.ink } }, r.short)))]
          : deps.length
            ? deps.map((d) => h('p.civar-board-row', h('span.route-chip', { dataset: { ink: d.ink } }, d.short), h('span', d.headsign), h('b', d.next[0].inMin <= 0 ? 'şimdi' : `${d.next[0].inMin} dk`)))
            : h('p.civar-board-row', h('span', 'Önümüzdeki 90 dakikada sefer yok.'))) : null));
  }

  // Kâğıtlar kaydırıldıkça yerine oturur
  if (!reduced() && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-settled'); io.unobserve(e.target); } }), { threshold: 0.25 });
    grid.querySelectorAll('.piece').forEach((p) => { p.classList.add('will-settle'); io.observe(p); });
    cleanups.push(() => io.disconnect());
  }

  /* ---------- Katkı kuralları ---------- */
  const R = session.rules;
  const how = h('section.wrap.how', { id: 'katki', 'aria-labelledby': 'how-h' },
    h('div.how-head',
      h('h2.block-title', { id: 'how-h' }, 'Katkın görünür olur'),
      h('p.block-lead', 'Puan, başka birinin doğruladığı katkıdan gelir: etkinlik sahibinin aldığı yoklama, sorunu çözülen öğrencinin seçimi, takasın iki tarafının onayı. Tıklamak, beğenmek ya da sadece katılacağını söylemek puan kazandırmaz.')),
    h('div.how-grid',
      h('table.rules-table',
        h('caption.sr-only', 'Puan kazandıran katkılar ve sınırları'),
        h('thead', h('tr', h('th', { scope: 'col' }, 'Katkı'), h('th', { scope: 'col' }, 'Puan'), h('th', { scope: 'col' }, 'Nasıl doğrulanır, sınırı ne'))),
        h('tbody', ['event_checkin', 'event_full', 'help_resolved', 'answer_accepted', 'note_useful', 'swap_completed', 'tip_useful', 'place_fix'].map((k) => {
          const r = R.rules[k];
          return h('tr', { dataset: { ink: RULE_INK[k] } },
            h('th', { scope: 'row' }, h('span.ink-dot', { 'aria-hidden': 'true' }), r.label),
            h('td.pts-cell', `+${r.points}`),
            h('td', r.how, h('span.rule-limit', r.limits)));
        }))),
      h('div.ladder',
        h('h3.ladder-title', 'Seviyeler ve açtıkları'),
        h('ol.ladder-list', R.levels.map((lv) => h('li', { dataset: { level: lv.id } },
          h('span.ladder-pts', `${lv.min}+`),
          h('span.ladder-name', lv.name),
          h('span.ladder-unlocks', unlocksFor(lv, R).join(', ') || 'Etkinliklere katılım, soru sorma, yardım teklifi')))),
        h('p.fine', `Etkinlikler dışında günde en fazla ${R.dailyCap} puan kazanılabilir. Sınıra takılan katkılar kartında yine görünür.`))));
  el.append(how);

  /* ---------- Katıl ---------- */
  const join = h('section.wrap.join');
  el.append(join);
  function renderJoin() {
    const me = session.me;
    if (me) {
      const nextUnlock = Object.entries(session.access).find(([, a]) => !a.ok && a.access === 'earned');
      fill(join, h('div.join-card', { dataset: { ink: 'pink' } },
        h('h2.join-title.display', nextUnlock ? `Sıradaki: ${nextUnlock[1].label.toLocaleLowerCase('tr-TR')}` : 'Avlunun tüm köşeleri sana açık.'),
        nextUnlock ? h('div.join-progress', nextUnlock[1].checks.filter((c) => c.key === 'points').map((c) => progress(c.current, c.needed))) : null,
        h('p', nextUnlock ? 'Bir sonraki özelliği açmak için en hızlı yol, Yardımlaşma\'da açık bir talebe destek olmak.' : 'Yeni gelenlere yardım ederek avluyu canlı tutabilirsin.'),
        link('/yardim', { class: 'btn btn-ink' }, 'Açık taleplere bak')));
    } else {
      fill(join, h('div.join-card', { dataset: { ink: 'pink' } },
        h('h2.join-title.display', 'Avluda yerin hazır.'),
        h('p', 'Öğrenci hesabınla gir; katılacağın etkinlikleri işaretle, takip ettiğin duyuruları seç, ilk yardımını yap.'),
        h('button.btn.btn-ink', { type: 'button', onClick: () => ctx.openLogin() }, 'Öğrenci hesabınla gir')));
    }
  }
  renderJoin();

  return {
    destroy() { ribbon?.destroy(); cleanups.forEach((f) => f()); },
  };
}

export const TYPE_LABEL = { yardim: 'Yardım talebi', soru: 'Soru', not: 'Ders notu', calisma: 'Çalışma grubu' };

function unlocksFor(lv, R) {
  const next = R.levels.find((l) => l.min > lv.min);
  return Object.values(R.features)
    .filter((f) => f.access === 'earned' && f.req.points >= lv.min && (!next || f.req.points < next.min))
    .map((f) => f.label);
}
