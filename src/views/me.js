import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, onSession, refreshSession, logout } from '../lib/session.js';
import { dateShort, dayLabel, time } from '../lib/format.js';
import { sectionHead, toast, errorToast, progress, lockIcon, link, RULE_INK, pointsLabel } from '../ui/components.js';
import { openLogin } from '../ui/login.js';
import { openEvent } from './event-sheet.js';
import { YEARS, yearLabel } from '../../shared/sinif.js';

/*
 * Katkı kartı: puanın yanında, puanı oluşturan her katkı damga olarak görünür.
 * Öğrenci, kampüse ne kattığını sayılardan çok yaptığı işlerle görür.
 */
// Telefonda kart tek uzun sayfa yerine sekmelerle gezilir; masaüstünde bütün bölümler görünür.
const TABS = [['ozet', 'Özet'], ['damga', 'Damgalar'], ['erisim', 'Erişim'], ['hesap', 'Hesap']];
const TAB_KEY = 'avlu-ben-sekme';
const initials = (me) => `${me.firstName?.[0] || ''}${me.lastName?.[0] || ''}`.toLocaleUpperCase('tr-TR');

export async function mount(root) {
  const el = h('div.me-view');
  root.append(el);
  let tab = 'ozet';
  try { tab = sessionStorage.getItem(TAB_KEY) || 'ozet'; } catch { /* gizli sekme */ }
  if (!TABS.some(([k]) => k === tab)) tab = 'ozet';
  el.dataset.tab = tab;
  const render = () => {
    fill(el, );
    if (!session.me) return renderGuest();
    renderMe();
  };

  function renderGuest() {
    el.append(h('div.wrap',
      sectionHead({ domain: 'avlu', title: 'Katkı kartı', lead: 'Etkinliğe katıldığında, birine yardım ettiğinde ya da bir takası tamamladığında kartına damga basılır. Kartını görmek için giriş yap.' }),
      h('button.btn.btn-ink', { type: 'button', onClick: () => openLogin() }, 'Öğrenci hesabınla gir'),
      rulesBlock()));
  }

  function renderMe() {
    const me = session.me;
    const counts = {};
    for (const s of me.stamps) counts[s.rule] = (counts[s.rule] || 0) + 1;
    const sentence = [
      counts.event_checkin && `${counts.event_checkin} etkinliğe katıldın`,
      counts.help_resolved && `${counts.help_resolved} öğrencinin sorununu çözdün`,
      counts.answer_accepted && `${counts.answer_accepted} cevabın kabul edildi`,
      counts.note_useful && `${counts.note_useful} notun başkalarının işine yaradı`,
      counts.swap_completed && `${counts.swap_completed} takas tamamladın`,
      counts.place_published && `Civar'a ${counts.place_published} yer kazandırdın`,
      counts.tip_useful && `${counts.tip_useful} Civar notun işe yaradı`,
      counts.place_fix && `${counts.place_fix} bilgi düzeltmen kabul edildi`,
    ].filter(Boolean);

    const next = me.nextLevel;
    const header = h('section.card-hero', { dataset: { ink: 'pink' } },
      h('div.card-id',
        h('div.card-who',
          h('span.card-avatar', { 'aria-hidden': 'true' }, initials(me)),
          h('div.card-who-text',
            h('p.card-kicker', 'Katkı kartı'),
            h('h1.card-name.display', `${me.firstName} ${me.lastName}`))),
        h('p.card-dept', [me.dept, yearLabel(me.year)].filter(Boolean).join(', ') || 'Bölümünü profilinden ekleyebilirsin', me.verified ? h('span.verified', me.admin && !me.year ? 'Hesap doğrulandı' : 'Öğrenci kimliği doğrulandı') : h('span.unverified', 'Öğrenci kimliği doğrulanmadı')),
        me.admin || me.moderator || me.organizes?.length ? h('p.card-roles',
          me.admin ? link('/yonetim', { class: 'tag tag-ink' }, 'Yetkili: kayıtları onayla, görev ver') : null,
          me.moderator ? link('/moderasyon', { class: 'tag tag-ink' }, 'Moderatör: şikâyetleri incele') : null,
          me.organizes.map((o) => h('span.tag', `${o} görevlisi`))) : null),
      h('div.card-points',
        h('div.card-score', h('p.card-big', String(me.points)), h('p.card-unit', 'katkı puanı')),
        h('div.card-progress',
          h('p.card-level', h('b', me.level.name), h('span.card-level-note', `: ${me.level.note}`)),
          next ? h('div.card-next', h('p', `${next.name} seviyesine ${next.min - me.points} puan`), progress(me.points, next.min)) : h('p', 'En üst seviyedesin.'),
          h('p.fine', `Bugün ${me.todayPoints} / ${me.dailyCap} puan.`))));

    const stamps = h('section.stamps', { 'aria-labelledby': 'st-h', dataset: { panel: 'damga' } },
      h('h2.block-title', { id: 'st-h' }, 'Damgalar'),
      h('p.block-lead', sentence.length ? sentence.join(', ') + '.' : 'Henüz damgan yok. İlk damga için bir etkinliğe katılabilir ya da açık bir soruyu cevaplayabilirsin.'),
      h('ol.stamp-wall', me.stamps.map((s, i) => h('li.stamp-card', { dataset: { ink: RULE_INK[s.rule] || 'ink' }, style: { '--r': `${((i * 41) % 13) - 6}deg` } },
        h('span.stamp-ring', { 'aria-hidden': 'true' }, pointsLabel(s.points)),
        h('span.stamp-label', s.label),
        s.ref ? h('span.stamp-ref', s.ref) : null,
        h('span.stamp-date', dateShort(s.at)),
        s.note ? h('span.stamp-note', s.note) : null))));

    const access = h('section.access', { 'aria-labelledby': 'ac-h', dataset: { panel: 'erisim' } },
      h('h2.block-title', { id: 'ac-h' }, 'Erişebildiklerin'),
      h('p.block-lead', 'Bu liste sunucunun verdiği karara göre oluşur. Kilitli özellikler koşullar sağlandığında kendiliğinden açılır.'),
      // Görevle verilen yetkiler (moderatörlük) yalnızca sahibine listelenir; puanla açılmadıkları için herkese "kilitli" göstermek yanıltıcı olur.
      h('ul.access-list', Object.entries(session.access).filter(([, a]) => a.access !== 'public' && (a.access !== 'role' || a.ok)).map(([id, a]) => h('li.access-item', { class: a.ok ? 'is-open' : 'is-locked' },
        h('span.access-state', a.ok ? h('span.gate-dot', { 'aria-hidden': 'true' }) : lockIcon(), a.ok ? 'Açık' : 'Kilitli'),
        h('span.access-label', a.label),
        !a.ok ? h('ul.access-checks', a.checks.map((c) => h('li', { class: c.met ? 'is-met' : '' }, c.met ? '✓ ' : '', c.label, c.key === 'points' && !c.met ? ` (${c.current}/${c.needed})` : ''))) : null))));

    const tasks = h('section.tasks', { 'aria-labelledby': 'tk-h', dataset: { panel: 'ozet' } },
      h('h2.block-title', { id: 'tk-h' }, 'Başlangıç görevleri'),
      h('ul.task-list', me.tasks.map((t) => h('li', { class: t.done ? 'is-done' : '' },
        h('span.check-mark', { 'aria-hidden': 'true' }, t.done ? '✓' : ''), h('span', t.label, h('span.sr-only', t.done ? ' (tamamlandı)' : '')), h('span.task-pts', `+${t.points}`)))));

    const myEvents = h('section.my-events', { 'aria-labelledby': 'me-h', dataset: { panel: 'ozet' } },
      h('h2.block-title', { id: 'me-h' }, 'Katılacağın etkinlikler'),
      me.rsvps.filter((e) => e.endsAt > Date.now()).length
        ? h('ul.my-ev-list', me.rsvps.filter((e) => e.endsAt > Date.now()).map((e) => h('li', h('button.my-ev', { type: 'button', dataset: { ink: e.art?.ink || 'pink' }, onClick: () => openEvent(e, { onChange: () => refreshSession() }) },
          h('span.ink-dot', { 'aria-hidden': 'true' }), h('span', h('b', e.title), h('span.my-ev-when', `${dayLabel(e.startsAt)} ${time(e.startsAt)}, ${e.place}`))))))
        : h('p.fine', 'Henüz katılacağını bildirdiğin bir etkinlik yok. ', link('/etkinlikler', { class: 'text-link' }, 'Etkinliklere göz at'), '.'));

    // Okul hesabından gelen bölüm ve sınıf kilitli: her girişte okuldan güncellenir.
    const dept = h('input.input', { id: 'p-dept', value: me.dept || '', maxlength: '80', readonly: me.deptFromSchool, 'aria-describedby': me.deptFromSchool ? 'p-school' : null });
    const year = h('select.select', { id: 'p-year', disabled: me.yearFromSchool, 'aria-describedby': me.yearFromSchool ? 'p-school' : null },
      h('option', { value: '', selected: me.year == null }, 'Seçilmedi'),
      YEARS.map(([v, l]) => h('option', { value: String(v), selected: me.year === v }, l)));
    const fromSchool = me.deptFromSchool || me.yearFromSchool;
    const ints = h('input.input', { id: 'p-int', value: (me.interests || []).join(', '), placeholder: 'Ör. Fotoğraf, Münazara, Bisiklet' });
    const profile = h('section.profile', { 'aria-labelledby': 'pf-h', dataset: { panel: 'hesap' } },
      h('h2.block-title', { id: 'pf-h' }, 'Profil'),
      h('form.form', {
        onSubmit: async (e) => {
          e.preventDefault();
          const btn = e.currentTarget.querySelector('button[type="submit"]');
          if (btn.disabled) return;
          btn.disabled = true;
          try {
            const r = await api.put('/api/me/profile', {
              ...(me.deptFromSchool ? {} : { dept: dept.value }),
              ...(me.yearFromSchool ? {} : { year: year.value === '' ? null : Number(year.value) }),
              interests: ints.value.split(',').map((s) => s.trim()).filter(Boolean),
            });
            await refreshSession();
            toast('Profilin güncellendi.', { award: r.award || undefined });
          } catch (ex) { errorToast(ex); }
          btn.disabled = false;
        },
      },
        fromSchool ? h('p.school-note', { id: 'p-school' }, h('span.school-badge', 'Okul hesabından'),
          `${me.deptFromSchool && me.yearFromSchool ? 'Bölümün ve sınıfın' : me.deptFromSchool ? 'Bölümün' : 'Sınıfın'} okulun sisteminden gelir ve her girişte güncellenir. Yanlışsa öğrenci işlerine başvur.`) : null,
        h('div.form-row',
          h('div.field', h('label', { for: 'p-dept' }, 'Bölüm'), dept),
          h('div.field', h('label', { for: 'p-year' }, 'Sınıf'), year)),
        h('div.field', h('label', { for: 'p-int' }, 'İlgi alanları'), h('p.hint', 'Virgülle ayır, en fazla 8.'), ints),
        h('div.profile-actions',
          h('button.btn.btn-ink', { type: 'submit' }, 'Kaydet'),
          h('button.btn.btn-quiet', { type: 'button', onClick: async () => { await logout(); toast('Çıkış yaptın.'); } }, 'Çıkış yap'))));

    // Kendi kaydını yapan öğrenci: yetkili onayına kadar kimliği doğrulanmamış sayılır.
    const approvalBanner = me.approval === 'pending' ? h('section.approval-banner', { role: 'status' },
      h('p.approval-kicker', 'Kaydın onay bekliyor'),
      h('p', 'Hesabın açık. Öğrenci kimliğini Öğrenci İşleri\'ndeki bir yetkili onaylayınca kartında "doğrulandı" yazar ve sana bildirim gelir.'),
      h('ul.approval-now',
        h('li', h('b', 'Şimdi yapabileceklerin: '), 'etkinliklere katılım bildirmek, yoklama koduyla puan kazanmak, soru sormak ve cevap yazmak, Civar\'a not eklemek.'),
        h('li', h('b', 'Onaydan sonra açılacaklar: '), 'takas teklifi ve ilan, etkinlik önerisi, yeni mekân önerisi (puan koşullarıyla birlikte).'),
        h('li', h('b', 'İlk adım: '), 'aşağıdaki başlangıç görevleri sana ilk puanlarını kazandırır.')))
      : me.approval === 'rejected' ? h('p.swap-banner.suspend-banner', { role: 'status' }, h('b', 'Kaydın onaylanmadı. '), me.approvalNote || '') : null;

    const upcoming = me.rsvps.filter((e) => e.endsAt > Date.now()).length;
    const lockedN = Object.values(session.access).filter((a) => a.access !== 'public' && a.access !== 'role' && !a.ok).length;
    const badge = { damga: me.stamps.length, ozet: upcoming || null, erisim: lockedN || null };
    // Sekmeler yalnızca telefonda görünür (CSS); her sekme kendi bölümlerini gösterir.
    const tabs = h('nav.me-tabs', { 'aria-label': 'Kart bölümleri' },
      h('div.me-tabs-inner', TABS.map(([k, label]) => h('button.me-tab', {
        type: 'button', 'aria-pressed': String(tab === k),
        onClick: () => {
          if (tab === k) return;
          tab = k; el.dataset.tab = k;
          try { sessionStorage.setItem(TAB_KEY, k); } catch { /* gizli sekme */ }
          tabs.querySelectorAll('.me-tab').forEach((b, i) => b.setAttribute('aria-pressed', String(TABS[i][0] === k)));
          // Sekme değişince içerik sekmelerin hemen altından başlar.
          const top = tabs.getBoundingClientRect().top + scrollY - 8;
          if (scrollY > top) scrollTo({ top, behavior: 'instant' });
        },
      }, label, badge[k] != null && badge[k] !== 0 ? h('span.me-tab-n', String(badge[k])) : null))));

    const sanctions = me.sanctions?.length ? sanctionsBlock(me) : null;
    sanctions?.setAttribute('data-panel', 'ozet');
    const account = accountBlock(me);
    account.dataset.panel = 'hesap';
    const rules = rulesBlock();
    rules.dataset.panel = 'erisim';

    el.append(h('div.wrap.me-wrap', approvalBanner, me.suspendedUntil ? h('p.swap-banner.suspend-banner', { role: 'status' },
      h('b', 'Hesabın askıda. '), `${dayLabel(me.suspendedUntil)} ${time(me.suspendedUntil)} tarihine kadar yeni içerik ve teklif açamazsın. Ayrıntı ve itiraz aşağıda.`) : null,
    header, tabs, stamps, sanctions, h('div.me-cols', h('div', access, tasks), h('div', myEvents, profile, account)), rules));
  }

  /* Moderasyon kararları ve itiraz. */
  function sanctionsBlock(me) {
    const STATUS = { open: 'İtirazın inceleniyor', accepted: 'İtirazın kabul edildi', rejected: 'İtirazın reddedildi' };
    return h('section.sanctions', { 'aria-labelledby': 'sn-h' },
      h('h2.block-title', { id: 'sn-h' }, 'Moderasyon kararları'),
      h('p.block-lead', 'Topluluk kurallarına aykırı bulunan bir içerik nedeniyle verilen kararlar. Karar veren moderatör itiraza bakmaz; başka bir moderatör değerlendirir.'),
      h('ul.sanction-list', me.sanctions.map((x) => {
        const box = h('div');
        const form = () => {
          const ta = h('textarea.textarea', { rows: '3', maxlength: '600', 'aria-label': 'İtirazın' , placeholder: 'Neden haksız olduğunu düşünüyorsun? Kısaca anlat.' });
          const err = h('p.form-error', { role: 'alert' });
          const send = h('button.btn.btn-ink', { type: 'submit' }, 'İtirazı gönder');
          fill(box, h('form.form', {
            onSubmit: async (e) => {
              e.preventDefault(); err.textContent = ''; send.disabled = true;
              try { await api.post(`/api/me/sanctions/${x.id}/appeal`, { text: ta.value }); toast('İtirazın moderatörlere iletildi.'); await refreshSession(); }
              catch (ex) { err.textContent = ex.message; send.disabled = false; }
            },
          }, ta, err, h('div.confirm-actions', send, h('button.btn.btn-quiet', { type: 'button', onClick: () => fill(box, trigger) }, 'Vazgeç'))));
          ta.focus();
        };
        const trigger = x.canAppeal ? h('button.btn.btn-quiet', { type: 'button', onClick: form }, 'İtiraz et') : null;
        fill(box, trigger);
        return h('li.sanction', { class: x.active ? 'is-active' : '' },
          h('p.sanction-head', h('b', x.kind === 'warning' ? 'Uyarı' : x.active ? 'Askı (sürüyor)' : 'Askı'), h('span', dateShort(x.createdAt)),
            x.until ? h('span', `bitiş: ${dayLabel(x.until)} ${time(x.until)}`) : null, x.liftedAt ? h('span', 'kaldırıldı') : null),
          h('p', x.reason),
          x.appeal ? h('p.fine', `${STATUS[x.appeal.status]}${x.appeal.note ? `: ${x.appeal.note}` : '.'}`) : null,
          box);
      })));
  }

  /* KVKK: verileri indirme ve hesabı silme. */
  function accountBlock(me) {
    const download = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const d = await api.get('/api/me/export');
        const url = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
        const a = h('a', { href: url, download: `avlu-verilerim-${new Date().toISOString().slice(0, 10)}.json` });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('Verilerin indirildi.');
      } catch (ex) { errorToast(ex); }
      btn.disabled = false;
    };
    const del = h('div.delete-box');
    const askDelete = () => {
      const input = h('input.input', { id: 'del-confirm', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'del-hint' });
      const err = h('p.form-error', { role: 'alert' });
      const yes = h('button.btn.btn-danger', { type: 'submit' }, 'Hesabımı kalıcı olarak sil');
      fill(del, h('form.form.confirm-box', {
        onSubmit: async (e) => {
          e.preventDefault(); err.textContent = '';
          yes.disabled = true;
          try {
            await api.post('/api/me/delete', { confirm: input.value.trim().toLocaleUpperCase('tr-TR') });
            await refreshSession();
            toast('Hesabın silindi. Avlu\'yu kullandığın için teşekkürler.');
          } catch (ex) { err.textContent = ex.message; yes.disabled = false; }
        },
      },
        h('p', h('b', 'Bu işlem geri alınamaz. '), 'Profilin, puanların ve damgaların, katılım bildirimlerin, bildirimlerin ve fiyat bildirimlerin silinir; açık ilanların kaldırılır, açık tekliflerin geri çekilir, kabul edilmiş takasların iptal olur. Yazdığın gönderi, yanıt ve mesajlar konuşmalar bozulmasın diye kalır ama "Silinmiş hesap" adıyla görünür.'),
        h('div.field', h('label', { for: 'del-confirm' }, 'Onaylamak için SİL yaz'), h('p.hint', { id: 'del-hint' }, 'İstersen önce verilerini indir.'), input),
        err,
        h('div.confirm-actions', yes, h('button.btn.btn-quiet', { type: 'button', onClick: () => fill(del, trigger) }, 'Vazgeç'))));
      input.focus();
    };
    const trigger = me.demo
      ? h('p.fine', 'Demo hesapları silinemez.')
      : h('button.btn.btn-quiet', { type: 'button', onClick: askDelete }, 'Hesabımı sil');
    fill(del, trigger);
    return h('section.account-data', { 'aria-labelledby': 'kv-h' },
      h('h2.block-title', { id: 'kv-h' }, 'Hesabın ve verilerin'),
      h('p.block-lead', 'Avlu yalnızca gereken bilgileri tutar: adın, okul e-postan, öğrenci numaran, bölümün, sınıfın ve buradaki katkıların. Konumun hiçbir zaman kaydedilmez.'),
      h('div.profile-actions', h('button.btn.btn-quiet', { type: 'button', onClick: download }, 'Verilerimi indir (JSON)')),
      del);
  }

  function rulesBlock() {
    const R = session.rules;
    return h('section.rules-block', { 'aria-labelledby': 'rb-h' },
      h('h2.block-title', { id: 'rb-h' }, 'Katkı kuralları'),
      h('dl.rule-defs', // Ana sayfadaki kurallar tablosuyla aynı liste: Civar katkıları da puan kazandırır.
      ['event_checkin', 'help_resolved', 'answer_accepted', 'note_useful', 'swap_completed', 'place_published', 'tip_useful', 'place_fix'].map((k) => {
        const r = R.rules[k];
        return h('div', { dataset: { ink: RULE_INK[k] } }, h('dt', h('span.ink-dot', { 'aria-hidden': 'true' }), `${r.label}: +${r.points}`), h('dd', r.how, ' ', r.limits));
      })),
      h('p.fine', `Günlük toplam sınır ${R.dailyCap} puan. Kötüye kullanım tespit edilirse ilgili katkı defterden geri alınır.`));
  }

  render();
  const off = onSession(render);
  if (session.me) refreshSession().catch(() => {});
  return { destroy: off };
}
