import { h, fill } from '../lib/dom.js';
import { placeIcon } from '../ui/map-icons.js';
import { api } from '../lib/api.js';
import { session, refreshSession } from '../lib/session.js';
import { ago, dateShort } from '../lib/format.js';
import { toast, errorToast, lockPanel, reportBox, confirmAction } from '../ui/components.js';
import { CATS, KINDS, TIP_TAGS, FIX_FIELDS, PRICE_LABEL, PRICE_MIN_REPORTS, openState, openLabel, hoursText, dayName, kindsOf } from '../../shared/civar.js';

/*
 * Mekân kartı: haritada seçilen yerin ayrıntıları.
 * Bilginin kaynağı her zaman yazılır: ekip ya da okul bilgisi, OpenStreetMap ya da öğrenci önerisi.
 * Öğrencilerin bildirimleri (fiyat, etiketler) sayılarıyla gösterilir; tek bir kişinin bildirimi
 * kesin bilgi gibi sunulmaz.
 */

export function sourceInfo(p, cfg) {
  if (p.source === 'ogrenci') return { badge: 'Öğrenci önerisi', tone: 'community', text: 'Bir öğrenci önerdi, moderatör yayımladı. Bilgiler yerinde doğrulanmadı.' };
  if (p.source === 'osm') return { badge: 'OpenStreetMap', tone: 'osm', text: 'Kaynak: OpenStreetMap katkıcıları (ODbL lisansı).' };
  return { badge: cfg.dataKind === 'sample' ? 'Örnek veri' : 'Ekip bilgisi', tone: 'team', text: cfg.dataKind === 'sample' ? 'Avlu örnek verisi: bu yer ve bilgileri hayalidir.' : 'Bilgiler Avlu ekibi ve okul birimlerinden.' };
}

export async function renderPlace(body, id, ctx) {
  const lite = ctx.st.places.find((p) => p.id === id);
  const back = h('button.cv-back', { type: 'button', onClick: () => ctx.back() }, h('span', { 'aria-hidden': 'true' }, '←'), ' Tüm yerler');
  fill(body, h('article.cv-card', back,
    h('h2.cv-card-title', lite?.name || 'Yükleniyor…'),
    h('div.cv-skel-block', { 'aria-hidden': 'true' })));
  let p;
  try { p = await api.get(`/api/civar/places/${id}`); }
  catch (e) {
    if (ctx.st.sel?.id !== id) return;
    fill(body, h('article.cv-card', back, h('div.empty', h('p', e.message || 'Bu yer yüklenemedi.'), h('button.btn.btn-quiet', { type: 'button', onClick: () => ctx.back() }, 'Listeye dön'))));
    return;
  }
  if (ctx.st.sel?.id !== id) return; // bu arada başka bir yer seçildi
  const k = KINDS[p.kind] || KINDS.diger;
  const cat = CATS[p.cat];
  const src = sourceInfo(p, ctx.cfg);
  const os = openState(p.hours);
  const walk = ctx.walkFrom(p.at);
  const today = new Date().getDay();
  const rerender = () => renderPlace(body, id, ctx);

  const card = h('article.cv-card', { dataset: { ink: cat.ink } },
    back,
    h('p.cv-card-kicker', h('span.cv-glyph', { 'aria-hidden': 'true', class: p.source === 'ogrenci' ? 'is-community' : '' }, placeIcon(p.kind)), `${cat.label} · ${k.label}`,
      h('span.src-badge', { dataset: { tone: src.tone } }, src.badge)),
    h('h2.cv-card-title', { tabindex: '-1' }, p.name),
    h('p.cv-open', { class: os.known ? (os.open ? 'is-open' : 'is-closed') : '' }, h('span.open-dot', { 'aria-hidden': 'true' }), openLabel(os)),
    h('p.cv-addr', p.address),
    p.desc ? h('p.cv-desc', p.desc) : null,
    h('div.cv-actions',
      h('button.btn.btn-ink', { type: 'button', onClick: () => ctx.planTo({ placeId: p.id, name: p.name, at: p.at }) }, 'Buraya nasıl giderim?'),
      h('button.btn.btn-quiet', { type: 'button', onClick: () => ctx.flyTo(p.at, 17.4) }, 'Haritada göster')),
    h('dl.cv-facts',
      h('div', h('dt', 'Yürüme'), h('dd', `yaklaşık ${walk} dk`, h('small', `Başlangıç: ${ctx.origin().label}. ${ctx.walkNote(p.at)}`))),
      p.nearestStops.length ? h('div', h('dt', 'En yakın durak'), h('dd', `${p.nearestStops[0].name}, ${p.nearestStops[0].min} dk`,
        h('span.route-chips', p.nearestStops[0].routes.map((rid) => routeChip(ctx.routesById.get(rid)))))) : null),
    ctx.walkBlock?.(p.at, p.name),
    p.updates.length ? h('section.cv-updates', { 'aria-label': 'Güncellemeler' }, p.updates.slice().reverse().map((u) => h('p', h('b', `Güncelleme, ${ago(u.at)}: `), u.text))) : null,
    hoursBlock(p, today, src),
    priceBlock(p, rerender, ctx),
    p.features.length ? h('section.cv-sec', h('h3.cv-sec-title', 'Bilgiler'), h('ul.cv-features', p.features.map((f) => h('li', f))), h('p.fine', src.text)) : null,
    tipsBlock(p, 'place', rerender, ctx),
    fixBlock(p, rerender, ctx),
    h('p.cv-source', src.text, p.checkedAt ? ` Son kontrol: ${dateShort(p.checkedAt)}.` : ' Henüz yerinde kontrol edilmedi.'),
  );
  fill(body, card);
}

// Hat rengi kaynaktan geliyorsa (belediye servisi) o renk, yoksa bölümün mürekkeplerinden biri kullanılır.
const onColor = (hex) => { const n = parseInt(hex, 16); const l = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255); return l > 150 ? '#17191e' : '#f6f7f4'; };
export const routeChip = (r) => (r ? h('span.route-chip', {
  dataset: { ink: r.ink || 'blue' }, title: r.name,
  style: r.color ? { '--c': `#${r.color}`, '--on-c': onColor(r.color) } : null,
}, r.short) : null);

function hoursBlock(p, today, src) {
  if (!p.hours) {
    return h('section.cv-sec', h('h3.cv-sec-title', 'Çalışma saatleri'),
      p.hoursText ? h('p', h('b', p.source === 'ogrenci' ? 'Öneren öğrenciye göre: ' : 'Kaynakta yazan: '), p.hoursText) : h('p.fine', 'Saat bilgisi yok. Biliyorsan aşağıdan bildirebilirsin.'));
  }
  const order = [1, 2, 3, 4, 5, 6, 0];
  return h('section.cv-sec', h('h3.cv-sec-title', 'Çalışma saatleri'),
    h('table.cv-hours', h('caption.sr-only', 'Haftalık çalışma saatleri'),
      h('tbody', order.map((d) => h('tr', { class: d === today ? 'is-today' : '' },
        h('th', { scope: 'row' }, dayName(d), d === today ? h('span.sr-only', ' (bugün)') : null),
        h('td', hoursText(p.hours[d])))))),
    h('p.fine', src.tone === 'team' && p.source !== 'osm' ? 'Saatler değişmiş olabilir; tatillerde farklı olabilir.' : 'Saatler kaynağındaki bilgiye göre; değişmiş olabilir.'));
}

function priceBlock(p, rerender, ctx) {
  if (p.cat === 'kampus' && p.kind !== 'yemekhane') return null;
  const s = p.price;
  const summary = s.level
    ? h('p.cv-price', h('span.price-mark', { dataset: { level: s.level } }, '₺'.repeat(s.level)), h('span', h('b', PRICE_LABEL[s.level]), ` · ${s.n} öğrencinin bildirimine göre, en son ${ago(s.lastAt)}`))
    : h('p.fine', s.n ? `Henüz yeterli bildirim yok (${s.n}/${PRICE_MIN_REPORTS}). Fiyat seviyesi en az ${PRICE_MIN_REPORTS} öğrenci bildirince görünür.` : `Fiyat bildirimi yok. Seviye en az ${PRICE_MIN_REPORTS} öğrenci bildirince görünür.`);
  let control;
  if (!session.me) control = h('button.link-btn', { type: 'button', onClick: () => ctx.openLogin({ reason: 'Fiyat bildirmek için giriş yap.' }) }, 'Fiyat bildirmek için giriş yap');
  else control = h('div.price-pick', { role: 'group', 'aria-label': 'Fiyat seviyesi bildir' },
    h('span.fine', p.myPrice ? 'Bildirimin:' : 'Sence nasıl?'),
    [1, 2, 3].map((lv) => h('button.chip', {
      type: 'button', 'aria-pressed': String(p.myPrice === lv),
      onClick: async (e) => {
        const btn = e.currentTarget; // await'ten sonra e.currentTarget null olur
        btn.disabled = true;
        try { await api.post(`/api/civar/places/${p.id}/price`, { level: lv }); toast('Fiyat bildirimin kaydedildi. Teşekkürler.'); ctx.refresh(); rerender(); }
        catch (err) { errorToast(err); btn.disabled = false; }
      },
    }, `${'₺'.repeat(lv)} ${PRICE_LABEL[lv]}`)));
  return h('section.cv-sec', h('h3.cv-sec-title', 'Fiyat'), summary, control,
    h('p.fine', 'Fiyatlar ve öğrenci indirimleri doğrulanmadığı için tutar gösterilmez; yalnızca öğrencilerin bildirdiği seviye.'));
}

/** Öğrenci notları: hem mekânlar hem duraklar için. */
export function tipsBlock(p, targetType, rerender, ctx) {
  const list = p.tipList;
  const s = p.tips;
  const head = targetType === 'place' && s && (s.yes + s.no)
    ? h('p.cv-rec', h('b', `${s.yes + s.no} öğrenciden ${s.yes} kişi tavsiye ediyor.`), s.favorite ? h('span.mini-tag.is-fav', 'Öğrenci favorisi') : null)
    : null;
  const tags = targetType === 'place' && s?.tags.length
    ? h('ul.cv-tagcounts', { 'aria-label': 'Öğrencilerin işaretlediği etiketler' }, s.tags.map((t) => h('li', `${t.label} `, h('b', `${t.n}`))))
    : null;
  const items = list.length
    ? h('ul.cv-tips', list.map((t) => h('li.cv-tip',
      h('p.cv-tip-meta', h('b', t.author.name), ` · ${t.author.level} · ${ago(t.createdAt)}`,
        t.recommend === true ? h('span.mini-tag.is-yes', 'Tavsiye ediyor') : t.recommend === false ? h('span.mini-tag.is-no', 'Tavsiye etmiyor') : null),
      h('p.cv-tip-text', t.text),
      // Alt satır: etiketler solda, "İşe yaradı" sağda.
      h('div.cv-tip-foot',
      t.tags.length ? h('p.cv-tip-tags', t.tags.map((g) => h('span.mini-tag', g.label))) : null,
      h('div.cv-tip-actions',
        t.isMine
          ? confirmAction({ label: 'Notumu sil', question: 'Not silinir; bu nottan kazandığın puan kalır.', confirmLabel: 'Evet, sil',
            onConfirm: async () => { try { await api.post(`/api/civar/tips/${t.id}/delete`); toast('Notun silindi.'); ctx.refresh(); rerender(); } catch (e) { errorToast(e); } } })
          : h('button.useful-btn', {
            type: 'button', 'aria-pressed': String(t.markedUseful), disabled: t.markedUseful,
            onClick: async (e) => {
              if (!session.me) return ctx.openLogin({ reason: 'Notları işaretlemek için giriş yap.' });
              const btn = e.currentTarget; // await'ten sonra e.currentTarget null olur
              btn.disabled = true;
              try { await api.post(`/api/civar/tips/${t.id}/useful`); toast('Teşekkürler. Üç öğrenci işaretleyince notu yazan 5 puan kazanır.'); rerender(); }
              catch (err) { errorToast(err); btn.disabled = false; }
            },
          }, t.markedUseful ? 'İşe yaradı ✓' : 'İşe yaradı', h('span.useful-n', ` ${t.useful}`)))),
      !t.isMine && session.me ? reportBox('tip', t.id, { corner: true }) : null)))
    : h('p.fine', targetType === 'place' ? 'Henüz not yok. İlk notu sen yaz: neyi önerirsin, nelere dikkat etmeli?' : 'Bu durak için henüz ipucu yok.');

  return h('section.cv-sec', h('h3.cv-sec-title', targetType === 'place' ? 'Öğrencilerin notları' : 'Öğrencilerin ipuçları'),
    h('p.fine', 'Notlar öğrencilerin kişisel deneyimidir; ekip tarafından doğrulanmaz.'),
    head, tags, items, tipForm(p, targetType, rerender, ctx));
}

function tipForm(p, targetType, rerender, ctx) {
  if (!session.me) return lockPanel('civar.tip', { compact: true, onLogin: () => ctx.openLogin({ reason: 'Not yazmak için giriş yap.' }) });
  if (p.myTip) return h('p.fine', 'Bu yer için notun var. Yeni bir not yazmak için önce eskisini sil.');
  const wrap = h('div.cv-tipform');
  const open = () => {
    const err = h('p.form-error', { role: 'alert' });
    const text = h('textarea.textarea', { id: 'tip-text', maxlength: '400', rows: '3', required: true, placeholder: targetType === 'place' ? 'Ör. Öğlen 12.30\'dan sonra sıra kalmıyor, arka masada priz var.' : 'Ör. Sabah 8\'de dolu geliyor, bir önceki duraktan binmek daha kolay.' });
    let rec = null;
    const recGroup = targetType === 'place' ? h('fieldset.cv-rec-pick', h('legend.label', 'Tavsiye eder misin?'),
      ...[[true, 'Ederim'], [false, 'Etmem'], [null, 'Belirtmeden']].map(([v, l]) => h('label.check', h('input', { type: 'radio', name: 'tip-rec', checked: v === null, onChange: () => (rec = v) }), h('span', l)))) : null;
    const tags = new Set();
    const tagGroup = targetType === 'place' ? h('fieldset.cv-tag-pick', h('legend.label', 'Etiketler (isteğe bağlı)'),
      Object.entries(TIP_TAGS).map(([key, label]) => h('label.check', h('input', { type: 'checkbox', onChange: (e) => (e.target.checked ? tags.add(key) : tags.delete(key)) }), h('span', label)))) : null;
    const send = h('button.btn.btn-ink', { type: 'submit' }, 'Notu paylaş');
    const form = h('form.form', {
      onSubmit: async (e) => {
        e.preventDefault(); err.textContent = ''; send.disabled = true;
        try {
          await api.post('/api/civar/tips', { targetType, targetId: p.id, text: text.value, recommend: rec, tags: [...tags] });
          toast('Notun paylaşıldı. Üç öğrenci "işe yaradı" derse 5 puan kazanırsın.');
          await refreshSession();
          ctx.refresh();
          rerender();
        } catch (ex) { err.textContent = ex.message; send.disabled = false; }
      },
    },
    h('div.field', h('label', { for: 'tip-text' }, targetType === 'place' ? 'Notun' : 'İpucun'), text, h('p.hint', 'Bağlantı ve telefon numarası paylaşılamaz. En fazla 400 karakter.')),
    recGroup, tagGroup, err,
    h('div.confirm-actions', send, h('button.btn.btn-quiet', { type: 'button', onClick: () => fill(wrap, trigger) }, 'Vazgeç')));
    fill(wrap, form);
    text.focus();
  };
  const trigger = h('button.btn.btn-quiet', { type: 'button', onClick: open }, targetType === 'place' ? 'Not yaz' : 'İpucu yaz');
  fill(wrap, trigger);
  return wrap;
}

function fixBlock(p, rerender, ctx) {
  const wrap = h('details.cv-fix');
  wrap.append(h('summary', 'Bilgi yanlış ya da eskimiş mi?'));
  if (!session.me) { wrap.append(lockPanel('civar.fix', { compact: true, onLogin: () => ctx.openLogin({ reason: 'Yanlış bilgiyi bildirmek için giriş yap.' }) })); return wrap; }
  if (p.myOpenFix) { wrap.append(h('p.fine', 'Bu yer için bildirimin moderatörlerde. Kabul edilirse 5 puan kazanırsın.')); return wrap; }
  const err = h('p.form-error', { role: 'alert' });
  const note = h('textarea.textarea', { id: 'fix-note', rows: '2', maxlength: '300', placeholder: 'Doğrusu ne? Ör. Pazar günleri kapalı.' });
  const send = h('button.btn.btn-ink', { type: 'submit' }, 'Bildir');
  const form = h('form.form', {
    onSubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const field = form.querySelector('input[name="fix-field"]:checked')?.value;
      if (!field) { err.textContent = 'Neyin yanlış olduğunu seç.'; return; }
      send.disabled = true;
      try { await api.post(`/api/civar/places/${p.id}/fix`, { field, note: note.value }); toast('Bildirimin moderatörlere iletildi. Kabul edilirse 5 puan kazanırsın.'); rerender(); }
      catch (ex) { err.textContent = ex.message; send.disabled = false; }
    },
  },
  h('fieldset', h('legend.label', 'Ne yanlış?'), Object.entries(FIX_FIELDS).map(([k, v]) => h('label.check', h('input', { type: 'radio', name: 'fix-field', value: k }), h('span', v)))),
  h('div.field', h('label', { for: 'fix-note' }, 'Açıklama'), note),
  err, send);
  wrap.append(h('p.fine', 'Bildirimler moderatöre gider; doğrulanınca karttaki bilgi güncellenir.'), form);
  return wrap;
}

/* ---------- yeni yer önerisi ---------- */
export function renderSuggest(body, ctx) {
  let at = null;
  const err = h('p.form-error', { role: 'alert' });
  const where = h('p.cv-where');
  const name = h('input.input', { id: 'sg-name', maxlength: '60', required: true, autocomplete: 'off' });
  const cat = h('select.select', { id: 'sg-cat' }, Object.entries(CATS).filter(([k]) => k !== 'kampus').map(([k, c]) => h('option', { value: k }, c.label)));
  const kind = h('select.select', { id: 'sg-kind' });
  // "Diğer" türü Günlük ihtiyaç kategorisinde zaten var; iki kez listelenmesin.
  const fillKinds = () => {
    const ks = kindsOf(cat.value);
    fill(kind, ...ks.map((x) => h('option', { value: x.id }, x.label)), ks.some((x) => x.id === 'diger') ? null : h('option', { value: 'diger' }, 'Diğer'));
  };
  cat.addEventListener('change', fillKinds);
  fillKinds();
  const address = h('input.input', { id: 'sg-addr', maxlength: '100', placeholder: 'Ör. Fırın Sokak girişi, eczanenin yanı' });
  const hours = h('input.input', { id: 'sg-hours', maxlength: '80', placeholder: 'Ör. Hafta içi 08.00 ile 20.00 arası' });
  const desc = h('textarea.textarea', { id: 'sg-desc', rows: '3', maxlength: '300', placeholder: 'Neden öneriyorsun? Öğrenciler için neden faydalı?' });
  const send = h('button.btn.btn-c', { type: 'submit' }, 'Öneriyi gönder');
  const renderWhere = () => fill(where, at
    ? h('span', h('b', 'Yeri işaretlendi. '), h('button.link-btn', { type: 'button', onClick: pick }, 'Yeniden işaretle'))
    : h('span', 'Yer henüz işaretlenmedi. ', h('button.btn.btn-quiet', { type: 'button', onClick: pick }, 'Haritada işaretle')));
  function pick() {
    ctx.startPick({ title: 'Önerdiğin yer nerede?', confirm: 'Yer burası', at: at || ctx.map.center(), onPick: (c) => { at = c; renderWhere(); ctx.expand(); name.focus(); } });
  }
  renderWhere();
  const form = h('form.form', {
    onSubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (!at) { err.textContent = 'Önce yeri haritada işaretle.'; return; }
      send.disabled = true;
      try {
        await api.post('/api/civar/suggestions', { name: name.value, cat: cat.value, kind: kind.value, at, address: address.value, hoursText: hours.value, desc: desc.value });
        toast('Önerin moderatörlere iletildi. Yayımlanırsa 10 puan kazanırsın.');
        renderMine();
        form.reset(); at = null; renderWhere(); fillKinds(); send.disabled = false;
      } catch (ex) { err.textContent = ex.message; send.disabled = false; }
    },
  },
  h('div.field', h('span.label', 'Konum'), where),
  h('div.field', h('label', { for: 'sg-name' }, 'Yerin adı'), name),
  h('div.form-row', h('div.field', h('label', { for: 'sg-cat' }, 'Kategori'), cat), h('div.field', h('label', { for: 'sg-kind' }, 'Türü'), kind)),
  h('div.field', h('label', { for: 'sg-addr' }, 'Adres tarifi'), address),
  h('div.field', h('label', { for: 'sg-hours' }, 'Çalışma saatleri (biliyorsan)'), hours),
  h('div.field', h('label', { for: 'sg-desc' }, 'Açıklama'), desc, h('p.hint', 'Reklam, bağlantı ve telefon numarası içeren öneriler yayımlanmaz.')),
  err, send);
  const mine = h('div.cv-mine');
  async function renderMine() {
    try {
      const list = await api.get('/api/civar/suggestions/mine');
      const S = { pending: 'Moderatör kontrolünde', published: 'Yayımlandı', rejected: 'Yayımlanmadı' };
      fill(mine, list.length ? [h('h3.cv-sec-title', 'Önerilerim'), h('ul.cv-mine-list', list.map((s) => h('li', h('b', s.name), h('span', { dataset: { status: s.status } }, S[s.status]), s.decisionNote ? h('span.fine', `Neden: ${s.decisionNote}`) : null)))] : null);
    } catch { /* öneri listesi yüklenemezse form yine çalışır */ }
  }
  fill(body, h('article.cv-card',
    h('button.cv-back', { type: 'button', onClick: () => { ctx.stopPick(); ctx.back(); } }, h('span', { 'aria-hidden': 'true' }, '←'), ' Tüm yerler'),
    h('h2.cv-card-title', 'Yeni yer öner'),
    h('p.fine', 'Önerin moderatör kontrolünden sonra haritada "öğrenci önerisi" olarak görünür. Bilgiler yerinde doğrulanmadığı için kartında bu açıkça yazar.'),
    form, mine));
  renderMine();
  pick();
}
