import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, onSession, refreshSession } from '../lib/session.js';
import { ago } from '../lib/format.js';
import { sectionHead, errorToast, toast, emptyState, link } from '../ui/components.js';
import { openLogin } from '../ui/login.js';
import { yearLabel } from '../../shared/sinif.js';

/*
 * Yönetim: okulun görevlendirdiği yetkililer için (roles: ['yetkili'], ör. Öğrenci İşleri).
 *  - Kendi kaydını yapan öğrencilerin onayı: bilgiler doğruysa onayla (öğrenci kimliği doğrulanır),
 *    değilse gerekçeyle reddet (hesap girişe kapanır, gerekçe öğrenciye gösterilir).
 *  - Görevlendirme: moderatör, duyuru yayıncısı (birim adıyla), kulüp görevlisi, yetkili.
 * Erişimi sunucu kontrol eder (admin.users); bu sayfa yalnızca sunucunun döndürdüğünü gösterir.
 */
const APPROVAL = { pending: 'Onay bekliyor', approved: 'Onaylı', rejected: 'Reddedildi' };
const YEAR = yearLabel;

export async function mount(root) {
  const el = h('div.admin-view');
  root.append(el);
  const statsEl = h('div.admin-stats');
  const pendingEl = h('div.admin-pending');
  const usersEl = h('div.admin-users');
  let query = '';
  let data = null;

  const search = h('input.input', {
    type: 'search', placeholder: 'Ad, e-posta, öğrenci numarası ya da bölüm', 'aria-label': 'Kullanıcı ara',
    onInput: (() => { let t; return (e) => { clearTimeout(t); t = setTimeout(() => { query = e.target.value; reload(); }, 250); }; })(),
  });

  async function load() {
    if (!session.me) {
      fill(el, h('div.wrap', sectionHead({ domain: 'avlu', title: 'Yönetim', lead: 'Bu sayfa okulun yetkilileri içindir.' }),
        h('button.btn.btn-ink', { type: 'button', onClick: () => openLogin() }, 'Giriş yap')));
      return;
    }
    if (!session.access['admin.users']?.ok) {
      fill(el, h('div.wrap', sectionHead({ domain: 'avlu', title: 'Yönetim', lead: 'Kayıt onayı ve görevlendirme okulun yetkililerindedir. Hesabında bu görev yok.' }),
        link('/', { class: 'btn btn-quiet' }, 'Ana sayfaya dön')));
      return;
    }
    fill(el, h('div.wrap',
      sectionHead({ domain: 'avlu', title: 'Yönetim', lead: 'Kendi kaydını yapan öğrencileri onayla ve görev ver. Onaylanan öğrencinin kimliği doğrulanmış sayılır; puanla açılan özellikler yine puan koşullarına bağlıdır.' }),
      statsEl,
      h('h2.block-title', 'Onay bekleyen kayıtlar'),
      h('p.block-lead', 'Ad, öğrenci numarası ve bölümü öğrenci bilgi sistemiyle karşılaştır. Okul e-postası kayıtta denetlenir.'),
      pendingEl,
      h('h2.block-title.admin-users-title', 'Kullanıcılar ve görevler'),
      h('div.admin-search', search),
      usersEl));
    await reload();
  }

  async function reload() {
    try {
      data = await api.get('/api/admin/users' + (query ? `?q=${encodeURIComponent(query)}` : ''));
      renderStats();
      renderPending();
      renderUsers();
    } catch (e) { errorToast(e); }
  }

  function renderStats() {
    const c = data.counts;
    fill(statsEl, h('dl.admin-stat-row',
      stat('Toplam hesap', c.total), stat('Onaylı', c.approved), stat('Onay bekleyen', c.pending, c.pending > 0), stat('Reddedilen', c.rejected)));
  }
  const stat = (label, n, hot = false) => h('div.admin-stat', { class: hot ? 'is-hot' : '' }, h('dt', label), h('dd', String(n)));

  const who = (u) => [
    h('p.admin-name', `${u.firstName} ${u.lastName}`, u.demo ? h('span.tag', 'demo') : null),
    h('p.admin-meta', [u.dept, YEAR(u.year), u.studentNo ? `No: ${u.studentNo}` : null].filter(Boolean).join(' · ')),
    u.email ? h('p.admin-meta', u.email) : null,
  ];

  function renderPending() {
    if (!data.pending.length) { fill(pendingEl, emptyState('Onay bekleyen kayıt yok.')); return; }
    fill(pendingEl, h('ol.admin-list', data.pending.map((u) => {
      const note = h('input.input', { maxlength: '300', placeholder: 'Ör. Öğrenci numarası bilgi sisteminde bulunamadı.', 'aria-label': 'Ret gerekçesi' });
      const rejectBox = h('div.admin-reject', { hidden: true },
        h('label.label', 'Ret gerekçesi (öğrenciye gösterilir)'), note,
        h('div.confirm-actions',
          h('button.btn.btn-danger', { type: 'button', onClick: (e) => decide(u, 'reject', note.value, e.currentTarget) }, 'Kaydı reddet'),
          h('button.btn.btn-quiet', { type: 'button', onClick: () => { rejectBox.hidden = true; } }, 'Vazgeç')));
      return h('li.admin-item',
        h('div.admin-who', who(u), h('p.fine', `Kayıt: ${ago(u.createdAt)}`)),
        h('div.offer-actions',
          h('button.btn.btn-ink', { type: 'button', onClick: (e) => decide(u, 'approve', null, e.currentTarget) }, 'Onayla'),
          h('button.btn.btn-quiet', { type: 'button', onClick: () => { rejectBox.hidden = false; note.focus(); } }, 'Reddet')),
        rejectBox);
    })));
  }

  async function decide(u, decision, note, btn) {
    btn.disabled = true;
    try {
      await api.post(`/api/admin/users/${encodeURIComponent(u.id)}/decision`, { decision, note });
      toast(decision === 'approve' ? `${u.firstName} ${u.lastName} onaylandı; öğrenciye bildirim gitti.` : `${u.firstName} ${u.lastName} kaydı reddedildi.`);
      await reload();
    } catch (e) { errorToast(e); btn.disabled = false; }
  }

  function renderUsers() {
    if (!data.users.length) { fill(usersEl, emptyState('Aramaya uyan kullanıcı yok.')); return; }
    fill(usersEl,
      h('ul.admin-list', data.users.map((u) => userRow(u))),
      data.more ? h('p.fine', `${data.more} kişi daha var; aramayı daralt.`) : null);
  }

  function userRow(u) {
    const roles = [...u.roles.map((r) => data.roles[r]), ...u.organizes.map((o) => `${o} görevlisi`)];
    const editBox = h('div.admin-roles', { hidden: true });
    const editBtn = h('button.btn.btn-quiet', { type: 'button', onClick: () => { editBox.hidden = !editBox.hidden; if (!editBox.hidden) fill(editBox, roleForm(u)); } }, 'Görevler');
    return h('li.admin-item',
      h('div.admin-who', who(u),
        h('p.admin-tags',
          h('span.admin-status', { dataset: { status: u.approval } }, APPROVAL[u.approval]),
          roles.map((r) => h('span.tag.tag-ink', r)),
          h('span.fine', `${u.points} puan`)),
        u.approval === 'rejected' && u.approvalNote ? h('p.fine', `Ret gerekçesi: ${u.approvalNote}`) : null),
      u.id === data.me ? h('p.fine', 'Sensin') : h('div.offer-actions',
        u.approval === 'approved' ? editBtn : null,
        u.approval !== 'approved' ? h('button.btn.btn-quiet', { type: 'button', onClick: (e) => decide(u, 'approve', null, e.currentTarget) }, 'Onayla') : null),
      editBox);
  }

  function roleForm(u) {
    const boxes = Object.entries(data.roles).map(([id, label]) => {
      const cb = h('input', { type: 'checkbox', value: id, checked: u.roles.includes(id) });
      return { id, cb, el: h('label.check', cb, h('span', label)) };
    });
    const publishes = h('input.input', { value: u.publishesAs || '', maxlength: '60', placeholder: 'Ör. Öğrenci Konseyi, Kütüphane' });
    const clubs = h('input.input', { value: u.organizes.join(', '), placeholder: 'Ör. Yazılım Kulübü, Satranç Kulübü' });
    const err = h('p.form-error', { role: 'alert' });
    return h('form.form', {
      onSubmit: async (e) => {
        e.preventDefault();
        err.textContent = '';
        const btn = e.currentTarget.querySelector('button[type="submit"]');
        btn.disabled = true;
        try {
          await api.post(`/api/admin/users/${encodeURIComponent(u.id)}/roles`, {
            roles: boxes.filter((b) => b.cb.checked).map((b) => b.id),
            publishesAs: publishes.value,
            organizes: clubs.value.split(',').map((x) => x.trim()).filter(Boolean),
          });
          toast(`${u.firstName} ${u.lastName}: görevler kaydedildi.`);
          await reload();
          if (u.id === session.me?.id) await refreshSession();
        } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
      },
    },
      h('fieldset.admin-role-boxes', h('legend.label', 'Görevler'), boxes.map((b) => b.el)),
      h('div.form-row',
        h('div.field', h('label', 'Duyuruları hangi birim adına yayımlar?'), h('p.hint', 'Yalnızca duyuru yayıncısı için.'), publishes),
        h('div.field', h('label', 'Görevlisi olduğu kulüpler'), h('p.hint', 'Virgülle ayır. Kulübün etkinliklerinde yoklama kodunu görür.'), clubs)),
      err,
      h('button.btn.btn-ink', { type: 'submit' }, 'Kaydet'));
  }

  await load();
  const off = onSession(() => load());
  return { destroy: off };
}
