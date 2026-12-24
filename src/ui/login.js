import { h, fill } from '../lib/dom.js';
import { api, PREVIEW } from '../lib/api.js';
import { loginDemo, loginWith } from '../lib/session.js';
import { navigate, href } from '../lib/router.js';
import { sheet, toast, errorToast } from './components.js';
import { YEARS } from '../../shared/sinif.js';

/*
 * Giriş paneli. Tam sayfa bir giriş ekranı değil; ziyaretçi bulunduğu yerden ayrılmadan açılır
 * ve giriş sonrası kaldığı işleme döner (then).
 *
 * Asıl yol okul hesabıyla giriş (OIDC): öğrencinin bilgileri okuldan gelir, ayrıca kayıt olunmaz.
 * "Kayıt ol" sekmesi yalnızca sunucuda kendi kaydı açıksa (AVLU_KAYIT=acik) görünür: okulla entegrasyon
 * yoksa öğrenci okul e-postasıyla kayıt olur, kimliği bir yetkili onaylayana kadar doğrulanmamış sayılır.
 * Şifreyle giriş formu, şifresi olan hesap varsa görünür.
 */

export async function openLogin({ reason, then, tab = 'login' } = {}) {
  const s = sheet({ title: 'Avlu\'ya gir', label: 'Öğrenci girişi' });
  let providers = [], failed = false;
  try { providers = await api.get('/api/auth/providers'); } catch { failed = true; }
  const pw = providers.find((p) => p.id === 'password');
  // Kendi kaydını yapma yalnızca sunucuda açıksa (AVLU_KAYIT=acik) görünür; normalde öğrenci okul hesabıyla gelir.
  const canRegister = !!pw?.register;
  const domainText = pw?.domains?.length ? pw.domains.map((d) => '…@' + d.replace(/^@/, '')).join(', ') : 'okul e-postan';

  const done = async (welcome) => {
    s.close('replace');
    await then?.();
    toast(welcome);
  };

  /* ---------- Giriş ---------- */
  function loginPane() {
    const email = h('input.input', { id: 'lg-email', type: 'email', name: 'email', autocomplete: 'username', required: true, placeholder: 'ogrenci.no@…edu.tr' });
    const password = h('input.input', { id: 'lg-pw', type: 'password', name: 'password', autocomplete: 'current-password', required: true });
    const err = h('p.form-error', { role: 'alert' });
    const send = h('button.btn.btn-ink.btn-block', { type: 'submit' }, 'Giriş yap');
    const form = h('form.login-form', {
      onSubmit: async (e) => {
        e.preventDefault();
        err.textContent = '';
        send.disabled = true;
        try {
          await loginWith('login', { email: email.value, password: password.value });
          await done('Tekrar hoş geldin.');
        } catch (ex) { err.textContent = ex.message; send.disabled = false; password.select(); }
      },
    },
      h('div.field', h('label', { for: 'lg-email' }, 'Okul e-postan'), email),
      h('div.field', h('label', { for: 'lg-pw' }, 'Şifren'), password),
      err, send,
      canRegister ? h('p.fine', 'Hesabın yok mu? ', h('button.text-link', { type: 'button', onClick: () => show('register') }, 'Kayıt ol')) : null);

    // Okul hesabıyla giriş sunucuda ayarlıysa (AVLU_OIDC_*) düğme sağlayıcıya götürür.
    const school = providers.find((p) => p.id === 'oidc');
    const sso = school ? h('div.login-sso',
      h('a.btn.btn-quiet.btn-block', { href: school.url }, school.label),
      h('p.fine', 'Okulunun giriş sayfasına yönlendirilirsin. Avlu şifreni görmez.')) : null;

    const demo = providers.find((p) => p.id === 'demo');
    const demoBlock = demo ? h('section.demo', { 'aria-labelledby': 'demo-h' },
      h('h3.demo-title', { id: 'demo-h' }, 'Demo hesaplarla dene'),
      h('p.fine', PREVIEW
        ? 'Örnek kişilerden biri olarak gir. Bu önizlemede veriler yalnızca tarayıcında tutulur ve sayfa yenilenince sıfırlanır.'
        : 'Örnek kişilerden biri olarak gir. Demo girişi üretim ortamında kapalıdır.'),
      h('ul.demo-accounts', demo.accounts.map((a) => h('li',
        h('button.demo-account', {
          type: 'button',
          onClick: async (e) => {
            // await'ten sonra e.currentTarget null olur; düğme önceden alınır.
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              await loginDemo(a.id);
              await done(`Hoş geldin ${a.name.split(' ')[0]}.`);
            } catch (ex) { errorToast(ex); btn.disabled = false; }
          },
        },
          h('span.demo-name', a.name),
          h('span.demo-dept', a.dept),
          a.note ? h('span.demo-note', a.note) : null))))) : null;

    // Okul girişi ayarlı değilse (ör. demo) nasıl çalışacağı söylenir: ayrı kayıt yok, bilgiler okuldan gelir.
    const ssoNote = !school && !pw && demo ? h('div.login-sso',
      h('p.fine', 'Gerçek kullanımda öğrenciler okul hesabıyla girer; ad, e-posta, öğrenci numarası ve bölüm okuldan gelir, ayrıca kayıt olunmaz. Bu ortamda okul girişi ayarlı değil.')) : null;
    return h('div.login-pane',
      sso, ssoNote, pw ? form : null, demoBlock,
      failed ? h('p.fine', 'Giriş seçenekleri yüklenemedi. Sayfayı yenileyip tekrar dene.')
        : !providers.length ? h('p.fine', 'Okul hesabıyla giriş bu ortamda henüz ayarlanmadı.') : null);
  }

  /* ---------- Kayıt ---------- */
  function registerPane() {
    if (!canRegister) return h('p.fine', 'Bu ortamda kayıt kapalı; okul hesabınla giriş yap.');
    const id = (k) => 'rg-' + k;
    const input = (k, attrs) => h('input.input', { id: id(k), name: k, required: true, ...attrs });
    const f = {
      firstName: input('firstName', { autocomplete: 'given-name', maxlength: '40' }),
      lastName: input('lastName', { autocomplete: 'family-name', maxlength: '40' }),
      email: input('email', { type: 'email', autocomplete: 'email', maxlength: '120', placeholder: domainText }),
      studentNo: input('studentNo', { inputmode: 'numeric', pattern: '[0-9]{5,12}', maxlength: '12', autocomplete: 'off' }),
      dept: input('dept', { maxlength: '80', placeholder: 'Ör. Bilgisayar Mühendisliği' }),
      year: h('select.select', { id: id('year'), name: 'year' }, YEARS.map(([v, l]) => h('option', { value: String(v), selected: v === 1 }, l))),
      password: input('password', { type: 'password', autocomplete: 'new-password', minlength: '8', maxlength: '128' }),
      password2: input('password2', { type: 'password', autocomplete: 'new-password' }),
      kvkk: h('input', { id: id('kvkk'), type: 'checkbox', required: true }),
    };
    const err = h('p.form-error', { role: 'alert' });
    const send = h('button.btn.btn-ink.btn-block', { type: 'submit' }, 'Hesabımı aç');
    const form = h('form.login-form', {
      onSubmit: async (e) => {
        e.preventDefault();
        err.textContent = '';
        if (f.password.value !== f.password2.value) { err.textContent = 'Şifreler aynı değil.'; f.password2.focus(); return; }
        send.disabled = true;
        try {
          await loginWith('register', {
            firstName: f.firstName.value, lastName: f.lastName.value, email: f.email.value, studentNo: f.studentNo.value,
            dept: f.dept.value, year: Number(f.year.value), password: f.password.value, kvkk: f.kvkk.checked,
          });
          s.close('replace');
          navigate('/ben');
          toast('Hesabın açıldı. Kaydın yetkili onayını bekliyor; bu arada etkinliklere katılabilirsin.');
        } catch (ex) {
          err.textContent = ex.message;
          send.disabled = false;
          const bad = ex.body?.field && f[ex.body.field];
          if (bad) bad.focus();
        }
      },
    },
      h('div.form-row',
        h('div.field', h('label', { for: id('firstName') }, 'Ad'), f.firstName),
        h('div.field', h('label', { for: id('lastName') }, 'Soyad'), f.lastName)),
      h('div.field', h('label', { for: id('email') }, 'Okul e-postan'), h('p.hint', `Yalnızca okul e-postasıyla kayıt olunur (${domainText}). Başka öğrencilere gösterilmez.`), f.email),
      h('div.form-row',
        h('div.field', h('label', { for: id('studentNo') }, 'Öğrenci numaran'), f.studentNo),
        h('div.field', h('label', { for: id('year') }, 'Sınıf'), f.year)),
      h('div.field', h('label', { for: id('dept') }, 'Bölümün'), f.dept),
      h('div.form-row',
        h('div.field', h('label', { for: id('password') }, 'Şifre'), h('p.hint', 'En az 8 karakter, harf ve rakam.'), f.password),
        h('div.field', h('label', { for: id('password2') }, 'Şifre (tekrar)'), h('p.hint', ' '), f.password2)),
      h('label.check', { for: id('kvkk') }, f.kvkk,
        h('span', 'Adımın, okul e-postamın, öğrenci numaramın ve bölümümün Avlu\'da saklanmasını ve kaydımı onaylaması için okul yetkilisine gösterilmesini kabul ediyorum. ',
          // Yeni sekmede: form doldurulurken metne bakılırsa yazılanlar kaybolmasın.
          h('a.text-link', { href: href('/kvkk'), target: '_blank', rel: 'noopener' }, 'Aydınlatma metnini oku'))),
      h('div.register-steps',
        h('p.label', 'Kayıttan sonra'),
        h('ol',
          h('li', h('b', 'Hemen: '), 'etkinliklere katılım bildirir, yoklama koduyla puan kazanır, soru sorar ve cevap yazarsın.'),
          h('li', h('b', 'Yetkili onaylayınca: '), 'öğrenci kimliğin doğrulanır. Takas, ilan ve etkinlik önerisi puan koşulları sağlanınca açılır.'),
          h('li', h('b', 'Bilgilerin yanlışsa: '), 'kayıt reddedilir ve nedeni sana söylenir.'))),
      err, send,
      h('p.fine', 'Zaten hesabın var mı? ', h('button.text-link', { type: 'button', onClick: () => show('login') }, 'Giriş yap')));
    return h('div.login-pane', form);
  }

  /* ---------- Sekmeler ---------- */
  const tabs = h('div.seg.login-tabs', { role: 'tablist', 'aria-label': 'Giriş ya da kayıt' });
  const pane = h('div', { role: 'tabpanel' });
  function show(which) {
    s.setTitle(which === 'register' ? 'Avlu\'ya kayıt ol' : 'Avlu\'ya gir');
    if (canRegister) fill(tabs,
      h('button.seg-btn', { type: 'button', role: 'tab', 'aria-selected': String(which === 'login'), onClick: () => show('login') }, 'Giriş yap'),
      h('button.seg-btn', { type: 'button', role: 'tab', 'aria-selected': String(which === 'register'), onClick: () => show('register') }, 'Kayıt ol'));
    fill(pane, which === 'register' ? registerPane() : loginPane());
    pane.querySelector('input')?.focus();
  }

  fill(s.body,
    reason ? h('p.login-reason', reason) : null,
    h('p.prose', 'Giriş yapmadan da etkinlikleri, duyuruları, ilanları ve yardım taleplerini görebilirsin.'),
    canRegister ? tabs : null, pane,
    h('p.fine.login-kvkk', 'Kişisel verilerinin nasıl işlendiğini ', h('a.text-link', { href: href('/kvkk'), target: '_blank', rel: 'noopener' }, 'aydınlatma metninde'), ' okuyabilirsin.'));
  show(tab === 'register' && canRegister ? 'register' : 'login');
}
