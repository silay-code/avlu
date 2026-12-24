import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, onSession, refreshSession, can } from '../lib/session.js';
import { ago } from '../lib/format.js';
import { sectionHead, errorToast, toast, lockPanel, sheet, emptyState, closeSheet, reportBox, confirmAction } from '../ui/components.js';
import { openLogin } from '../ui/login.js';
import { panelHistory } from '../lib/router.js';
import { shrinkPhoto } from '../lib/photo.js';
import { NOTE_FILES_MAX, PDF_MAX_BYTES } from '../../shared/photo.js';

const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** PDF olduğu gibi okunur (en fazla 5 MB), fotoğraf tarayıcıda küçültülür (konum gibi EXIF bilgisi de silinir). */
async function readNoteFile(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdf) return { name: file.name, data: await shrinkPhoto(file) };
  if (file.size > PDF_MAX_BYTES) throw new Error('PDF en fazla 5 MB olabilir.');
  const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Dosya okunamadı.')); r.readAsDataURL(file); });
  return { name: file.name, data, size: file.size };
}

/*
 * Yardımlaşma: rekabet değil iş birliği. Sıralama tablosu yok; topluluğun toplam katkısı görünür.
 * Akış: talep açılır, biri yardım teklif eder, sorunu çözülen kişi yardım edeni seçer ve
 * puan o anda, sunucunun kurallarıyla yardım edene yazılır.
 */
const TYPES = {
  yardim: { label: 'Yardım talepleri', one: 'Yardım talebi', cta: 'Yardım iste', respond: 'Yardım teklif et', respondHint: 'Ne zaman ve nasıl yardım edebileceğini yaz.' },
  soru: { label: 'Sorular', one: 'Soru', cta: 'Soru sor', respond: 'Cevap yaz', respondHint: 'Açıklayıcı bir cevap, kaynak ya da örnek ekle.' },
  not: { label: 'Ders notları', one: 'Ders notu', cta: 'Not paylaş', respond: 'Yorum yaz', respondHint: 'Notla ilgili bir düzeltme ya da ekleme yaz.' },
  calisma: { label: 'Çalışma grupları', one: 'Çalışma grubu', cta: 'Grup kur', respond: 'Katılmak istiyorum', respondHint: 'Kendini kısaca tanıt ve hangi konuda çalışmak istediğini yaz.' },
};

export async function mount(root, params) {
  const el = h('div.help-view');
  root.append(el);
  let all = [];
  let type = '';
  let openId = null;
  let pulse = null;
  const hist = panelHistory('/yardim');

  const list = h('ol.posts');
  const tabs = h('div.seg', { role: 'tablist', 'aria-label': 'Gönderi türü' });
  const compose = h('div.compose');
  const community = h('div.community');

  el.append(
    h('div.wrap', sectionHead({ domain: 'yardim', title: 'Yardımlaşma', lead: 'Soru sor, ders notu paylaş, çalışma arkadaşı bul. Burada amaç yarışmak değil, bir sorunu birlikte çözmek.' })),
    h('div.wrap.help-layout',
      h('div.help-main', h('div.help-bar', tabs, compose), list),
      h('aside.help-aside', { 'aria-label': 'Nasıl işler' },
        h('h2.aside-title', 'Nasıl işler'),
        h('ol.flow',
          h('li', h('b', 'Talebini yaz.'), ' Dersini ve takıldığın yeri anlat.'),
          h('li', h('b', 'Biri yardım teklif eder.'), ' Yüz yüze, mesajla ya da bir notla.'),
          h('li', h('b', 'Sorunun çözülünce yardım edeni seç.'), ' Talebi kapatırsın, ona 30 puan yazılır.')),
        h('p.fine', 'Kendi talebine puan alamazsın. Aynı iki kişi arasında 30 günde en fazla iki yardım puana dönüşür; sonrası kartta görünür ama puan eklemez.'),
        community)));

  const renderTabs = () => {
    const opts = [['', 'Tümü'], ...Object.entries(TYPES).map(([k, v]) => [k, v.label])];
    fill(tabs, ...opts.map(([k, label]) => h('button.seg-btn', {
      type: 'button', role: 'tab', 'aria-selected': String(type === k),
      onClick: () => { type = k; renderTabs(); renderList(); renderCompose(); },
    }, label)));
  };

  function renderCompose() {
    const t = type || 'yardim';
    const feature = t === 'calisma' ? 'help.studygroup' : 'help.post';
    const ok = can(feature);
    const needsLogin = session.access[feature]?.needsLogin;
    fill(compose, h('button.btn', {
      type: 'button', class: ok || needsLogin ? 'btn-c' : 'btn-quiet', dataset: { ink: 'green' },
      onClick: () => (ok ? openCompose(t) : lockSheet(feature)),
    }, ok || needsLogin ? TYPES[t].cta : `${TYPES[t].cta}: koşulları gör`));
  }

  function lockSheet(feature) {
    if (session.access[feature]?.needsLogin) return openLogin({ reason: 'Soru sormak ve yardım istemek için giriş yap.', then: () => { renderCompose(); if (can(feature)) openCompose(type || 'yardim'); } });
    const s = sheet({ title: session.access[feature].label, ink: 'green', label: 'Kilitli özellik' });
    s.body.append(lockPanel(feature));
  }

  function renderCommunity() {
    if (!pulse) return;
    fill(community, h('div.community-card', { dataset: { ink: 'green' } },
      h('p.community-big', String(pulse.helpers30d)),
      h('p', 'öğrenci son 30 günde birine yardım etti.'),
      h('p.fine', `${pulse.resolved30d} talep çözüldü. Sıralama yok; her yardım avluya eklenir.`)));
  }

  async function load() {
    try { [all, pulse] = await Promise.all([api.get('/api/posts'), api.get('/api/pulse')]); } catch (e) { errorToast(e); }
    renderList(); renderCommunity(); renderCompose();
  }

  function renderList() {
    const items = all.filter((p) => !type || p.type === type);
    fill(list, ...items.map((p) => h('li.post', { dataset: { type: p.type, status: p.status } },
      h('button.post-btn', { type: 'button', onClick: () => open(p.id) },
        h('span.post-top',
          h('span.post-type', TYPES[p.type].one),
          h('span.post-course', p.course),
          p.status === 'resolved' ? h('span.tag.tag-ink', 'Çözüldü') : null),
        h('span.post-title', p.title),
        h('span.post-meta',
          `${p.author.name}, ${p.author.dept}, ${ago(p.createdAt)}`,
          p.type === 'not' ? `. ${p.useful} kişiye yaradı` : p.responseCount ? `. ${p.responseCount} yanıt` : '. Henüz yanıt yok',
          p.resolvedWith ? `. ${p.resolvedWith.name} yardım etti` : '')))));
    if (!items.length) list.append(h('li', emptyState('Burada henüz gönderi yok. İlk soruyu sen sorabilirsin.')));
  }

  async function open(id, { fromUrl = false } = {}) {
    openId = id;
    const s = sheet({ title: 'Gönderi', ink: 'green', label: 'Yardımlaşma', onClose: () => { openId = null; hist.closedByUser(); } });
    hist.opened(`/yardim/${id}`, { fromUrl });
    let p;
    try { p = await api.get(`/api/posts/${id}`); } catch (e) { errorToast(e); s.close(); return; }

    let editing = false;
    const render = () => {
      const T = TYPES[p.type];
      s.setTitle(p.title);
      if (editing) { fill(s.body, editForm()); return; }
      const canChoose = p.isMine && p.status === 'open' && (p.type === 'yardim' || p.type === 'soru');
      fill(s.body, 
        h('p.post-sheet-meta', h('span.tag', T.one), h('span.tag', p.course), p.status === 'resolved' ? h('span.tag.tag-ink', 'Çözüldü') : null),
        h('p.post-author', `${p.author.name}, ${p.author.dept}. ${ago(p.createdAt)}.`, p.editedAt ? ` Düzenlendi: ${ago(p.editedAt)}.` : ''),
        p.body ? h('p.prose.post-body', p.body) : null,
        p.meet ? h('p.meet', h('b', 'Buluşma: '), p.meet) : null,
        p.files?.length ? h('ul.note-files', { 'aria-label': 'Ekler' }, p.files.map((f) => h('li',
          h('a.note-file', { href: f.url, download: f.name, target: f.mime === 'application/pdf' ? null : '_blank', rel: 'noopener' },
            h('span.note-file-kind', f.mime === 'application/pdf' ? 'PDF' : 'Foto'), h('span', f.name), h('span.fine', kb(f.size)))))) : null,
        p.type === 'not' ? usefulBox() : null,
        h('section.responses', { 'aria-label': 'Yanıtlar' },
          h('h3.sub-title', p.responses.length ? `${p.responses.length} yanıt` : 'Henüz yanıt yok'),
          h('ol.response-list', p.responses.map((r) => h('li.response', { class: r.chosen ? 'is-chosen' : '' },
            h('p.response-author', `${r.author.name}, ${r.author.dept}`, h('span', ago(r.createdAt)), r.chosen ? h('b.tag.tag-c', { dataset: { ink: 'green' } }, p.type === 'soru' ? 'Kabul edilen cevap' : 'Sorunu çözdü') : null),
            h('p.response-body', r.body),
            canChoose && !r.isMine ? h('button.btn.btn-c', {
              type: 'button', dataset: { ink: 'green' },
              onClick: () => resolve(r.id),
            }, p.type === 'soru' ? 'Bu cevabı kabul et' : 'Sorunumu çözdü') : null,
            session.me && !r.isMine ? reportBox('response', r.id, { corner: true }) : null,
            r.canDelete ? confirmAction({
              label: 'Yanıtımı sil', question: 'Yanıtın gönderinin altından kalkar. Bu geri alınamaz.', confirmLabel: 'Evet, sil',
              onConfirm: async () => { try { p = await api.post(`/api/responses/${r.id}/delete`); toast('Yanıtın silindi.'); render(); load(); } catch (e) { errorToast(e); render(); } },
            }) : null)))),
        // Geri alınamaz: kapatılan talebe yanıt yazılamaz ve sonradan kimse seçilemez.
        canChoose ? h('div.close-plain', confirmAction({
          label: 'Kimseyi seçmeden kapat',
          question: p.responses.length
            ? 'Talep kapanır; yanıt yazanlardan kimseye puan verilmez ve sonradan seçemezsin. Sorununu çözen biri varsa yukarıdan onu seç.'
            : 'Talep kapanır ve artık yanıt alamaz. Bu geri alınamaz.',
          confirmLabel: 'Evet, kapat',
          onConfirm: () => resolve(null),
        })) : null,
        respondBox(),
        ownerTools(),
        session.me && !p.isMine ? reportBox('post', p.id) : null,
      );
    };

    /* Yazarın araçları: açık gönderiyi düzenler ya da siler. */
    const ownerTools = () => (p.canEdit ? h('div.owner-tools',
      h('button.btn.btn-quiet', { type: 'button', onClick: () => { editing = true; render(); s.body.querySelector('input')?.focus(); } }, 'Düzenle'),
      confirmAction({
        label: 'Gönderiyi sil', question: 'Gönderi, altındaki yanıtlarla birlikte listeden kalkar. Bu geri alınamaz.', confirmLabel: 'Evet, sil',
        onConfirm: async () => { try { await api.post(`/api/posts/${id}/delete`); toast('Gönderin silindi.'); s.close(); load(); } catch (e) { errorToast(e); render(); } },
      })) : null);

    const editForm = () => {
      const err = h('p.form-error', { role: 'alert' });
      const send = h('button.btn.btn-ink', { type: 'submit' }, 'Kaydet');
      const title = h('input.input', { id: 'e-title', name: 'title', required: true, minlength: '6', maxlength: '110', value: p.title });
      const course = h('input.input', { id: 'e-course', name: 'course', required: true, maxlength: '40', value: p.course });
      const meet = p.type === 'calisma' ? h('input.input', { id: 'e-meet', name: 'meet', required: true, maxlength: '80', value: p.meet || '' }) : null;
      const body = h('textarea.textarea', { id: 'e-body', name: 'body', maxlength: '1500', rows: '6' });
      body.value = p.body || '';
      return h('form.form', {
        onSubmit: async (e) => {
          e.preventDefault(); err.textContent = '';
          if (send.disabled) return;
          send.disabled = true;
          try {
            p = await api.put(`/api/posts/${id}`, { title: title.value, course: course.value, body: body.value, meet: meet?.value });
            editing = false; toast('Gönderin güncellendi.'); render(); load();
          } catch (ex) { err.textContent = ex.message; send.disabled = false; }
        },
        onKeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editing = false; render(); } },
      },
        h('div.field', h('label', { for: 'e-title' }, 'Başlık'), title),
        h('div.field', h('label', { for: 'e-course' }, 'Ders'), course),
        meet ? h('div.field', h('label', { for: 'e-meet' }, 'Ne zaman, nerede?'), meet) : null,
        h('div.field', h('label', { for: 'e-body' }, 'Ayrıntı'), body),
        err,
        h('div.confirm-actions', send, h('button.btn.btn-quiet', { type: 'button', onClick: () => { editing = false; render(); } }, 'Vazgeç')));
    };

    const resolve = async (responseId) => {
      try {
        const r = await api.post(`/api/posts/${id}/resolve`, { responseId });
        p = r.post;
        if (r.helperAwarded) toast(r.helperAwarded.points > 0 ? `Teşekkürün iletildi. Yardım edene ${r.helperAwarded.points} puan yazıldı.` : 'Teşekkürün iletildi. Bu yardım karta işlendi; aynı kişiyle olan sınır nedeniyle puan eklenmedi.');
        else toast('Gönderiyi kapattın.');
        render(); load();
      } catch (e) { errorToast(e); }
    };

    // Sayı ve açıklama solda, düğme sağda; dar ekranda düğme alta iner.
    const usefulBox = () => h('div.useful',
      h('div.useful-text',
        h('p', h('b', String(p.useful)), ' kişi bu notun işine yaradığını söyledi.'),
        h('p.fine', 'Üç farklı kişi işaretlediğinde not sahibine 8 puan yazılır.')),
      !session.me ? null : p.isMine ? h('p.fine.useful-state', 'Bu senin notun.') :
        h('button.useful-btn', {
          type: 'button', 'aria-pressed': String(p.markedUseful), disabled: p.markedUseful,
          onClick: async (e) => {
            const btn = e.currentTarget; // await'ten sonra e.currentTarget null olur
            btn.disabled = true;
            try { p = await api.post(`/api/posts/${id}/useful`); toast('Not sahibine teşekkürün iletildi.'); render(); load(); } catch (err) { errorToast(err); btn.disabled = false; }
          },
        }, p.markedUseful ? 'İşime yaradı ✓' : 'İşime yaradı'));

    const respondBox = () => {
      if (p.status !== 'open') return null;
      if (!can('help.respond')) return lockPanel('help.respond', { onLogin: () => openLogin({ reason: 'Yanıt yazmak için giriş yap.', then: () => open(id) }) });
      if (p.isMine && p.type !== 'not') return h('p.fine', 'Gelen yanıtlardan sorununu çözeni seçerek talebini kapatabilirsin.');
      const T = TYPES[p.type];
      const ta = h('textarea.textarea', { id: 'resp', required: true, maxlength: '1000' });
      const err = h('p.form-error', { role: 'alert' });
      const send = h('button.btn.btn-ink', { type: 'submit' }, 'Gönder');
      return h('form.form.respond', {
        onSubmit: async (e) => {
          e.preventDefault(); err.textContent = '';
          if (send.disabled) return; // çift tıklamada aynı yanıt iki kez gitmesin
          send.disabled = true;
          try { p = await api.post(`/api/posts/${id}/responses`, { body: ta.value }); toast('Yanıtın gönderildi.'); render(); load(); }
          catch (ex) { err.textContent = ex.message; send.disabled = false; }
        },
      }, h('div.field', h('label', { for: 'resp' }, T.respond), h('p.hint', T.respondHint), ta), err, send);
    };
    render();
  }

  function openCompose(t) {
    const T = TYPES[t];
    const s = sheet({ title: T.cta, ink: 'green', label: 'Yardımlaşma' });
    const err = h('p.form-error', { role: 'alert' });
    const send = h('button.btn.btn-ink', { type: 'submit' }, 'Yayınla');
    // Ders notu ekleri (en fazla 2): PDF ya da fotoğraf.
    let files = [];
    let reading = 0;
    const fileErr = h('p.form-error', { role: 'alert' });
    const fileList = h('ul.note-files');
    const pick = h('label.btn.btn-quiet', { for: 'c-files' }, 'Dosya seç');
    const renderFiles = () => {
      fill(fileList, files.map((f, i) => h('li', h('span.note-file',
        h('span.note-file-kind', /^data:application\/pdf/.test(f.data) ? 'PDF' : 'Foto'), h('span', f.name),
        h('button.photo-remove', { type: 'button', 'aria-label': `${f.name} dosyasını kaldır`, onClick: () => { files.splice(i, 1); renderFiles(); } }, '×')))));
      pick.hidden = files.length >= NOTE_FILES_MAX;
      pick.textContent = reading ? 'Hazırlanıyor…' : 'Dosya seç';
      send.disabled = reading > 0;
    };
    const fileInput = h('input.sr-only', {
      id: 'c-files', type: 'file', multiple: true, accept: 'application/pdf,.pdf,image/jpeg,image/png,image/webp,image/heic,image/*',
      onChange: async (e) => {
        const input = e.currentTarget;
        const chosen = [...input.files]; input.value = ''; fileErr.textContent = '';
        const room = NOTE_FILES_MAX - files.length;
        if (chosen.length > room) fileErr.textContent = `En fazla ${NOTE_FILES_MAX} dosya ekleyebilirsin.`;
        reading += 1; renderFiles();
        for (const f of chosen.slice(0, Math.max(0, room))) {
          try { files.push(await readNoteFile(f)); } catch (ex) { fileErr.textContent = `${f.name}: ${ex.message}`; }
          renderFiles();
        }
        reading -= 1; renderFiles();
      },
    });
    renderFiles();
    s.body.append(h('form.form', {
      onSubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        if (send.disabled) return; // çift tıklamada aynı gönderi iki kez açılmasın
        const body = Object.fromEntries(new FormData(e.currentTarget));
        delete body.files;
        body.type = t;
        if (files.length) body.files = files.map(({ name, data }) => ({ name, data }));
        send.disabled = true;
        try { const p = await api.post('/api/posts', body); s.close('replace'); toast('Gönderin yayında.'); await load(); open(p.id); await refreshSession(); }
        catch (ex) { err.textContent = ex.message; send.disabled = false; }
      },
    },
      h('div.field', h('label', { for: 'c-title' }, t === 'not' ? 'Notun başlığı' : t === 'calisma' ? 'Grubun konusu' : 'Kısaca ne lazım?'),
        h('input.input', { id: 'c-title', name: 'title', required: true, minlength: '6', maxlength: '110' })),
      h('div.field', h('label', { for: 'c-course' }, 'Ders'), h('input.input', { id: 'c-course', name: 'course', required: true, maxlength: '40', placeholder: 'Ör. Lineer Cebir' })),
      t === 'calisma' ? h('div.field', h('label', { for: 'c-meet' }, 'Ne zaman, nerede?'), h('input.input', { id: 'c-meet', name: 'meet', required: true, maxlength: '80', placeholder: 'Ör. Salı 19.00, kütüphane grup odası 2' })) : null,
      h('div.field', h('label', { for: 'c-body' }, t === 'not' ? 'Notun içeriği' : 'Ayrıntı'),
        h('p.hint', t === 'not' ? 'Notun özetini yaz; istersen aşağıdan PDF ya da fotoğraf ekle.' : 'Nerede takıldığını ve ne denediğini yazarsan yardım etmek kolaylaşır.'),
        h('textarea.textarea', { id: 'c-body', name: 'body', maxlength: '1500' })),
      t === 'not' ? h('div.field', h('span.label', 'Dosyalar'),
        h('p.hint', `İsteğe bağlı, en fazla ${NOTE_FILES_MAX}: PDF (en fazla 5 MB) ya da fotoğraf. Başkasının telif hakkıyla korunan kitabını ya da sınav sorularını paylaşma.`),
        fileList, fileInput, pick, fileErr) : null,
      err,
      send));
  }

  renderTabs();
  await load();
  const off = onSession(() => { renderCompose(); load(); });
  const maybeOpen = (pr) => {
    if (!pr.id) { if (openId) { openId = null; hist.reset(); closeSheet(); } return; }
    if (openId !== pr.id) open(pr.id, { fromUrl: true });
  };
  maybeOpen(params);
  return { update(pr) { params = pr; maybeOpen(pr); }, destroy: off };
}
