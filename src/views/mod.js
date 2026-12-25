import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, onSession, refreshSession } from '../lib/session.js';
import { ago, dayLabel, time } from '../lib/format.js';
import { sectionHead, errorToast, toast, emptyState, confirmAction, link } from '../ui/components.js';
import { openLogin } from '../ui/login.js';

/*
 * Moderasyon: Öğrenci Konseyi'nin görevlendirdiği moderatörler için.
 * Erişimi sunucu kontrol eder (mod.review); bu sayfa yalnızca sunucunun döndürdüğünü gösterir.
 *
 * Kararlar içerik başınadır: aynı içerik hakkındaki tüm açık şikâyetler birlikte sonuçlanır.
 * "Kaldır" kararından önce, o içerikten kazanılmış ve geri alınacak puanlar gösterilir.
 */
const STATUS = { upheld: 'Kaldırıldı', dismissed: 'Şikâyet reddedildi' };

export async function mount(root) {
  const el = h('div.mod-view');
  root.append(el);
  const queueEl = h('div.mod-queue');
  const auditEl = h('div.mod-audit');
  const recentEl = h('div.mod-recent');
  const civarEl = h('div.mod-civar');
  const eventsEl = h('div.mod-events');
  const appealsEl = h('div.mod-appeals');

  async function load() {
    if (!session.me) {
      fill(el, h('div.wrap', sectionHead({ domain: 'avlu', title: 'Moderasyon', lead: 'Bu sayfa moderatörler içindir.' }),
        h('button.btn.btn-ink', { type: 'button', onClick: () => openLogin() }, 'Giriş yap')));
      return;
    }
    if (!session.access['mod.review']?.ok) {
      fill(el, h('div.wrap', sectionHead({ domain: 'avlu', title: 'Moderasyon', lead: 'Şikâyetleri Öğrenci Konseyi\'nin görevlendirdiği moderatörler inceler. Hesabında bu görev yok.' }),
        link('/', { class: 'btn btn-quiet' }, 'Ana sayfaya dön')));
      return;
    }
    fill(el, h('div.wrap',
      sectionHead({ domain: 'avlu', title: 'Moderasyon', lead: 'Şikâyet edilen içerikler. Karar içerik başınadır; aynı içerik hakkındaki bütün açık şikâyetler birlikte sonuçlanır. Kendi içeriğin hakkındaki şikâyete karar veremezsin.' }),
      h('div.mod-layout', h('div', h('h2.block-title', 'Açık şikâyetler'), queueEl, h('h2.block-title.mod-civar-title', 'İtirazlar'), appealsEl, h('h2.block-title.mod-civar-title', 'Etkinlik önerileri'), eventsEl, h('h2.block-title.mod-civar-title', 'Civar'), civarEl), h('aside', h('h2.block-title', 'Defter denetimi'), auditEl, h('h3.sub-title.mod-recent-title', 'Son kararlar'), recentEl))));
    try {
      const [q, audit, cv, evs] = await Promise.all([api.get('/api/mod/reports'), api.get('/api/mod/audit'), api.get('/api/mod/civar'), api.get('/api/mod/events')]);
      renderQueue(q.queue);
      renderAppeals(q.appeals || []);
      renderCivar(cv);
      renderEvents(evs);
      renderRecent(q.recent);
      renderAudit(audit);
    } catch (e) { errorToast(e); }
  }

  function renderQueue(queue) {
    if (!queue.length) { fill(queueEl, emptyState('Açık şikâyet yok.')); return; }
    fill(queueEl, h('ol.mod-list', queue.map((q) => h('li.mod-item',
      h('p.mod-kind', h('span', q.kind), h('span', `${q.count} şikâyet, ilki ${ago(q.firstAt)}`)),
      h('p.mod-title', q.title),
      q.text ? h('p.mod-text', q.text) : null,
      q.owner ? h('p.fine', `Sahibi: ${q.owner.name}, ${q.owner.dept.replace(/\.$/, '')}. Hakkında toplam ${q.owner.openReports} açık şikâyet var.`,
        q.owner.priorSanctions ? ` Son 90 günde ${q.owner.priorSanctions} uyarı ya da askı aldı.` : '',
        q.owner.suspendedUntil ? ` Hesabı ${dayLabel(q.owner.suspendedUntil).toLocaleLowerCase('tr-TR')} ${time(q.owner.suspendedUntil)} tarihine kadar askıda.` : '') : null,
      h('ul.mod-reasons', q.reasons.map((r) => h('li', `${r.label}`, r.count > 1 ? h('b', ` ×${r.count}`) : null))),
      q.notes.length ? h('ul.mod-notes', q.notes.map((n) => h('li', `“${n}”`))) : null,
      q.atStake.length
        ? h('div.mod-stake', h('p', h('b', 'Kaldırırsan geri alınacak puanlar:')), h('ul', q.atStake.map((a) => h('li', `${a.person}: ${a.label}, ${a.points} puan`))))
        : h('p.fine', 'Bu içerikten kazanılmış puan yok.'),
      q.link ? link(q.link, { class: 'text-link' }, 'İçeriği yerinde aç') : null,
      q.mine ? h('p.fine', 'Bu içerik senin ya da şikâyet edenlerden biri sensin; başka bir moderatör karar vermeli.') : h('div.offer-actions',
        confirmAction({
          label: 'İçeriği kaldır',
          question: `İçerik kaldırılır${q.atStake.length ? ', yukarıdaki puanlar geri alınır' : ''} ve ${q.count} şikâyet "kaldırıldı" olarak sonuçlanır.`,
          confirmLabel: 'Evet, kaldır',
          onConfirm: () => decide(q, 'remove'),
        }),
        confirmAction({
          label: 'Şikâyeti reddet',
          question: `İçerik yerinde kalır ve ${q.count} şikâyet reddedilir. Sahibinin açık şikâyet sayısı düşer.`,
          confirmLabel: 'Evet, reddet',
          onConfirm: () => decide(q, 'dismiss'),
        })),
      q.owner?.canSanction && !q.mine ? sanctionForm(q) : null))));
  }

  /* İçerik sahibine uyarı ya da geçici askı. Kişi içerik üzerinden seçilir; kimlik arayüze gelmez. */
  function sanctionForm(q) {
    const name = `sk-${q.targetType}-${q.targetId}`;
    const reason = h('textarea.textarea', { rows: '2', maxlength: '300', placeholder: 'Gerekçe (öğrenci görür). Ör. Takasta ücretli hizmet yasak.' });
    const days = h('select.select', { 'aria-label': 'Askı süresi' }, [1, 3, 7, 30].map((d) => h('option', { value: d, selected: d === 3 }, `${d} gün`)));
    const err = h('p.form-error', { role: 'alert' });
    const send = h('button.btn.btn-danger', { type: 'submit' }, 'Kararı uygula');
    const form = h('form.form.sanction-form', {
      onSubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        const kind = form.querySelector(`input[name="${name}"]:checked`)?.value;
        if (!kind) { err.textContent = 'Uyarı mı, askı mı seç.'; return; }
        send.disabled = true;
        try {
          await api.post('/api/mod/sanctions', { targetType: q.targetType, targetId: q.targetId, kind, reason: reason.value, days: Number(days.value) });
          toast(kind === 'warning' ? 'Uyarı verildi; öğrenciye bildirildi.' : 'Hesap askıya alındı; öğrenciye bildirildi.');
          load();
        } catch (ex) { err.textContent = ex.message; send.disabled = false; }
      },
    },
      h('fieldset.report-reasons', h('legend.label', 'Karar'),
        h('label.check', h('input', { type: 'radio', name, value: 'warning' }), h('span', 'Uyarı ver')),
        h('label.check', h('input', { type: 'radio', name, value: 'suspension' }), h('span', 'Geçici olarak askıya al: '), days)),
      reason, err, send,
      h('p.fine', 'Askıdaki hesap yeni içerik ve teklif açamaz. Öğrenci 14 gün içinde itiraz edebilir; itiraza başka bir moderatör bakar.'));
    return h('details.mod-reject.mod-sanction', h('summary', `${q.owner.name} için uyarı ya da askı`), form);
  }

  function renderAppeals(list) {
    if (!list.length) { fill(appealsEl, h('p.fine', 'Bekleyen itiraz yok.')); return; }
    fill(appealsEl, h('ol.mod-list', list.map((a) => {
      const note = h('textarea.textarea', { rows: '2', maxlength: '300', placeholder: 'Reddetme gerekçesi (öğrenci görür).' });
      const err = h('p.form-error', { role: 'alert' });
      return h('li.mod-item',
        h('p.mod-kind', h('span', a.kind === 'warning' ? 'Uyarıya itiraz' : 'Askıya itiraz'), h('span', `${a.person.name}, ${ago(a.appealAt)}`)),
        h('p.fine', `Karar: ${a.reason}${a.until ? ` (askı ${dayLabel(a.until).toLocaleLowerCase('tr-TR')} ${time(a.until)} tarihine kadar)` : ''}`),
        h('p.mod-text', `“${a.appeal}”`),
        a.mine ? h('p.fine', 'Bu kararı sen verdin; itiraza başka bir moderatör bakmalı.') : h('div.offer-actions',
          confirmAction({ label: 'İtirazı kabul et', question: 'Karar kaldırılır ve öğrenciye bildirilir.', confirmLabel: 'Evet, kaldır',
            onConfirm: () => decideCivar(`/api/mod/appeals/${a.id}`, { action: 'accept' }, 'İtiraz kabul edildi.') }),
          h('details.mod-reject', h('summary', 'Reddet'), note, err,
            h('button.btn.btn-danger', { type: 'button', onClick: async () => { err.textContent = ''; const r = await decideCivar(`/api/mod/appeals/${a.id}`, { action: 'reject', note: note.value }, 'İtiraz reddedildi; gerekçe öğrenciye gösterilecek.'); if (r?.error) err.textContent = r.error; } }, 'Reddet'))));
    })));
  }

  async function decide(q, action) {
    try {
      const r = await api.post(`/api/mod/reports/${q.targetType}/${q.targetId}`, { action });
      toast(action === 'remove'
        ? `İçerik kaldırıldı. ${r.resolved} şikâyet sonuçlandı${r.reversed.length ? `, ${r.reversed.length} puan kaydı geri alındı` : ''}.`
        : `Şikâyet reddedildi. ${r.resolved} şikâyet sonuçlandı.`);
      await refreshSession();
    } catch (e) { errorToast(e); }
    load();
  }

  /* ---------- Öğrenci etkinliği önerileri ---------- */
  function renderEvents(list) {
    if (!list.length) { fill(eventsEl, emptyState('Bekleyen etkinlik önerisi yok.')); return; }
    fill(eventsEl, h('p.fine', 'Yayımlanan etkinlik takvime girer ve yoklamayı öneren öğrenci alır. Yer, saat ve açıklamanın gerçekçi olduğuna bak; sahte etkinlikle puan dağıtılabilir.'),
      h('ol.mod-list', list.map((p) => {
        const note = h('textarea.textarea', { rows: '2', maxlength: '200', placeholder: 'Ret nedeni (öneren öğrenci görür). Ör. Saat ve yer belirsiz.' });
        const err = h('p.form-error', { role: 'alert' });
        return h('li.mod-item',
          h('p.mod-kind', h('span', `Etkinlik önerisi · ${p.category}`), h('span', `${p.by.name}, ${ago(p.createdAt)}`)),
          h('p.mod-title', p.title),
          h('p.fine', `${dayLabel(p.startsAt)} ${time(p.startsAt)}–${time(p.endsAt)} · ${p.place} · ${p.org}${p.capacity ? ` · ${p.capacity} kişi` : ''}`),
          p.size ? h('p.fine', `Beklenen: ${session.rules.catalog.EVENT_SIZES[p.size]}${p.checkRadius ? ` · Konum kontrolü: ${p.checkRadius} m` : ''}`) : null,
          h('p.mod-text', p.summary),
          h('p.fine', p.loc ? `Haritada: ${p.loc.name}` : 'Yer haritadaki bir binayla eşleşmedi; etkinlikte "haritada göster" olmaz.'),
          p.isMine ? h('p.fine', 'Bu öneri senin; başka bir moderatör karar vermeli.') : h('div.offer-actions',
            confirmAction({ label: 'Yayımla', question: 'Etkinlik takvime girer; yoklamayı öneren öğrenci alır.', confirmLabel: 'Evet, yayımla',
              onConfirm: () => decideCivar(`/api/mod/event-proposals/${p.id}`, { action: 'publish' }, 'Etkinlik takvimde.') }),
            h('details.mod-reject', h('summary', 'Yayımlama'), note, err,
              h('button.btn.btn-danger', { type: 'button', onClick: async () => { err.textContent = ''; const r = await decideCivar(`/api/mod/event-proposals/${p.id}`, { action: 'reject', note: note.value }, 'Öneri yayımlanmadı; öğrenciye nedeni gösterilecek.'); if (r?.error) err.textContent = r.error; } }, 'Reddet'))));
      })));
  }

  /* ---------- Civar: mekân önerileri ve bilgi düzeltmeleri ---------- */
  let mapData = null;
  async function miniMap(box, at) {
    try {
      mapData ||= await api.get('/api/civar/map');
      const { createRisoMap } = await import('../map/riso-map.js');
      const m = createRisoMap(box, { drawing: mapData.drawing, basemap: mapData.config.basemap });
      m.setView(at, 17);
      m.setPins([{ id: 'x', at, kind: 'place', priority: 1, sig: 'x', build: () => h('button.pin-place', { type: 'button', tabindex: '-1', dataset: { ink: 'orange' }, 'aria-label': 'Önerilen konum' }, h('span.pin-stamp', { 'aria-hidden': 'true' }, '?')) }]);
      box.append(h('p.cv-attrib.map-ui', mapData.config.basemap.attribution || ''));
    } catch { box.append(h('p.fine', 'Harita yüklenemedi.')); }
  }

  function renderCivar(cv) {
    const sug = cv.suggestions.map((sg) => {
      const box = h('div.mod-minimap', { role: 'img', 'aria-label': `${sg.name} için önerilen konum` });
      const note = h('textarea.textarea', { rows: '2', maxlength: '200', placeholder: 'Ret nedeni (öneren öğrenci görür). Ör. Konum belirsiz.' });
      const err = h('p.form-error', { role: 'alert' });
      const li = h('li.mod-item',
        h('p.mod-kind', h('span', `Mekân önerisi · ${sg.catLabel}${sg.kindLabel ? ' · ' + sg.kindLabel : ''}`), h('span', `${sg.by.name}, ${ago(sg.createdAt)}`)),
        h('p.mod-title', sg.name),
        h('p.mod-text', sg.desc),
        h('p.fine', [sg.address && `Adres tarifi: ${sg.address}`, sg.hoursText && `Saatler: ${sg.hoursText}`].filter(Boolean).join(' · ') || 'Adres ve saat bilgisi yok.'),
        box,
        sg.isMine ? h('p.fine', 'Bu öneri senin; başka bir moderatör karar vermeli.') : h('div.offer-actions',
          confirmAction({ label: 'Yayımla', question: 'Mekân haritada görünür, öneren öğrenci 10 puan kazanır.', confirmLabel: 'Evet, yayımla',
            onConfirm: () => decideCivar(`/api/mod/suggestions/${sg.id}`, { action: 'publish' }, 'Öneri yayımlandı.') }),
          h('details.mod-reject', h('summary', 'Yayımlama'), note, err,
            h('button.btn.btn-danger', { type: 'button', onClick: async () => { err.textContent = ''; const r = await decideCivar(`/api/mod/suggestions/${sg.id}`, { action: 'reject', note: note.value }, 'Öneri yayımlanmadı; öğrenciye nedeni gösterilecek.'); if (r?.error) err.textContent = r.error; } }, 'Reddet'))));
      requestAnimationFrame(() => miniMap(box, sg.at));
      return li;
    });
    const fixes = cv.fixes.map((f) => {
      const note = h('textarea.textarea', { rows: '2', maxlength: '200' }, f.field === 'closed' ? '' : f.note);
      const err = h('p.form-error', { role: 'alert' });
      return h('li.mod-item',
        h('p.mod-kind', h('span', `Bilgi düzeltmesi · ${f.fieldLabel}`), h('span', `${f.by.name}, ${ago(f.createdAt)}`)),
        h('p.mod-title', link(`/civar/yer/${f.placeId}`, { class: 'text-link' }, f.placeName)),
        h('p.mod-text', `“${f.note}”`),
        f.isMine ? h('p.fine', 'Bu bildirim senin; başka bir moderatör karar vermeli.') : h('div.mod-fix-actions',
          f.field === 'closed' ? h('p.fine', 'Kabul edersen mekân haritadan kaldırılır.') : h('div.field', h('span.label', 'Karta eklenecek güncel bilgi'), note),
          err,
          h('div.offer-actions',
            h('button.btn.btn-ink', { type: 'button', onClick: async () => { err.textContent = ''; const r = await decideCivar(`/api/mod/fixes/${f.id}`, { action: 'accept', note: note.value }, 'Düzeltme kabul edildi; bildiren öğrenci 5 puan kazandı.'); if (r?.error) err.textContent = r.error; } }, 'Kabul et'),
            confirmAction({ label: 'Geçersiz say', question: 'Kart değişmez; bildirim kapanır.', confirmLabel: 'Evet, kapat', onConfirm: () => decideCivar(`/api/mod/fixes/${f.id}`, { action: 'dismiss' }, 'Bildirim kapatıldı.') }))));
    });
    fill(civarEl,
      h('p.fine', 'Yanlış bilgi bildirimleri. Öğrencilerin eklediği yerler onay beklemez; şikâyet edilirse şikâyetler arasında görünür.'),
      sug.length || fixes.length ? h('ol.mod-list', sug, fixes) : emptyState('Bekleyen bildirim yok.'));
  }

  async function decideCivar(url, body, okText) {
    try {
      await api.post(url, body);
      toast(okText);
      await refreshSession();
      load();
      return null;
    } catch (e) {
      if (e.status === 400) return { error: e.message };
      errorToast(e); load();
      return null;
    }
  }

  function renderAudit(a) {
    fill(auditEl,
      h('p.fine', `Son ${a.windowDays} gün. Bunlar kural ihlali kanıtı değil; bakılması gereken örüntüler.`),
      h('h3.sub-title', 'Birbirine sık puan verenler'),
      a.mutual.length
        ? h('ul.audit-list', a.mutual.map((m) => h('li', h('b', `${m.a} ve ${m.b}`), h('span', `${m.a} → ${m.b}: ${m.aToB} kez, ${m.b} → ${m.a}: ${m.bToA} kez`))))
        : h('p.fine', 'Dikkat çeken bir örüntü yok.'),
      h('h3.sub-title', 'Sınıra sık takılanlar'),
      a.capped.length
        ? h('ul.audit-list', a.capped.map((c) => h('li', h('b', c.person), h('span', `${c.count} katkı sınıra takıldı`))))
        : h('p.fine', 'Sınıra birden çok kez takılan yok.'));
  }

  function renderRecent(recent) {
    fill(recentEl, recent.length
      ? h('ul.audit-list', recent.map((r) => h('li', h('b', r.title || r.kind), h('span', `${STATUS[r.status]}, ${ago(r.resolvedAt)}`))))
      : h('p.fine', 'Henüz karar yok.'));
  }

  await load();
  const off = onSession(() => load());
  return { destroy: off };
}
