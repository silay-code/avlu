import { h, fill } from '../lib/dom.js';
import { api, PREVIEW } from '../lib/api.js';
import { loginDemo } from '../lib/session.js';
import { href } from '../lib/router.js';
import { sheet, toast, errorToast } from './components.js';

/*
 * Giriş paneli. Tam sayfa bir giriş ekranı değil; ziyaretçi bulunduğu yerden ayrılmadan açılır
 * ve giriş sonrası kaldığı işleme döner (then).
 *
 * Asıl yol okul hesabıyla giriş (OIDC): öğrencinin bilgileri okuldan gelir, ayrıca kayıt olunmaz.
 */

export async function openLogin({ reason, then } = {}) {
  const s = sheet({ title: 'Avlu\'ya gir', label: 'Öğrenci girişi' });
  let providers = [], failed = false;
  try { providers = await api.get('/api/auth/providers'); } catch { failed = true; }

  const done = async (welcome) => {
    s.close('replace');
    await then?.();
    toast(welcome);
  };

  /* ---------- Giriş ---------- */
  function loginPane() {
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

    const ssoNote = !school && demo ? h('div.login-sso',
      h('p', 'Öğrenciler PAÜ öğrenci e-postasıyla girer. Ad, öğrenci numarası, bölüm ve sınıf okuldan gelir; ayrıca kayıt olunmaz.')) : null;
    return h('div.login-pane',
      sso, ssoNote, demoBlock,
      failed ? h('p.fine', 'Giriş seçenekleri yüklenemedi. Sayfayı yenileyip tekrar dene.')
        : !providers.length ? h('p.fine', 'Okul hesabıyla giriş bu ortamda henüz ayarlanmadı.') : null);
  }

  const pane = loginPane();
  fill(s.body,
    reason ? h('p.login-reason', reason) : null,
    h('p.prose', 'Giriş yapmadan da etkinlikleri, duyuruları, ilanları ve yardım taleplerini görebilirsin.'),
    pane,
    h('p.fine.login-kvkk', 'Kişisel verilerinin nasıl işlendiğini ', h('a.text-link', { href: href('/kvkk'), target: '_blank', rel: 'noopener' }, 'aydınlatma metninde'), ' okuyabilirsin.'));
}
