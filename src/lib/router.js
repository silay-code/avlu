/*
 * Basit yönlendirici. Normalde History API kullanır (/etkinlikler).
 * Önizleme sürümünde, adres çubuğuna erişilemeyen ortamlarda da çalışsın diye #/etkinlikler biçimine geçer.
 */
const useHash = import.meta.env.VITE_PREVIEW === '1';
const subs = new Set();

export function currentPath() {
  if (useHash) return (location.hash.replace(/^#/, '') || '/').split('?')[0];
  return location.pathname;
}

export function href(path) { return useHash ? '#' + path : path; }

/** Adresi değiştirir. Geçmişe yeni bir kayıt eklendiyse true döner. */
export function navigate(path, { replace = false } = {}) {
  if (path === currentPath()) return false;
  if (useHash) {
    if (replace) { history.replaceState(null, '', '#' + path); notify(); } else location.hash = path;
    return !replace;
  }
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  notify();
  return !replace;
}

/**
 * Adrese bağlı yan paneller (ör. /takas/l1) için geçmiş yönetimi.
 * Panel listeden açılınca geçmişe kayıt eklenir; panel kapatılınca o kayıt geri alınır.
 * Böylece tarayıcının ve telefonun geri tuşu paneli kapatır, kapatılan panel geçmişte çift kayıt bırakmaz.
 */
export function panelHistory(base) {
  let pushed = false;
  return {
    opened(path, { fromUrl = false } = {}) {
      if (fromUrl) return;
      if (navigate(path)) pushed = true;
    },
    closedByUser() {
      if (pushed) { pushed = false; history.back(); }
      else navigate(base, { replace: true });
    },
    reset() { pushed = false; },
  };
}

export function onRoute(fn) { subs.add(fn); return () => subs.delete(fn); }
function notify() { subs.forEach((fn) => fn(currentPath())); }

window.addEventListener(useHash ? 'hashchange' : 'popstate', notify);

// İç bağlantıları yakala: data-link özniteliği olan <a> öğeleri sayfayı yenilemeden gezinir.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  navigate(a.getAttribute('data-path'));
});

/** Rota eşleştirme: '/takas/:id' */
export function matchRoute(table, path) {
  for (const r of table) {
    const keys = [];
    const re = new RegExp('^' + r.path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    const m = re.exec(path);
    if (!m) continue;
    // Bozuk yüzde kodlaması URIError fırlatır; uygulama çökmesin, "sayfa bulunamadı" gösterilsin.
    try { return { ...r, params: Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) }; }
    catch { return null; }
  }
  return null;
}
