import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';

/*
 * Haritadan yer seçme: harita kaydırılır, ortadaki nişangâh seçilen noktayı gösterir. Seçim ancak
 * "Yer burası" ile kesinleşir; formu dolduran kişi haritayı yanlışlıkla kaydırınca yer değişmez.
 * onChange: ([enlem, boylam] | null)
 */
export function placePicker({ onChange }) {
  const box = h('div.place-pick');
  let at = null;
  const set = (v) => { at = v; onChange?.(v); };

  const closed = () => {
    const open = h('button.btn.btn-quiet', { type: 'button', onClick: openMap }, at ? 'Yeri değiştir' : 'Haritadan seç');
    fill(box, at ? h('p.place-pick-done', '✓ Yer seçildi') : null,
      h('div.offer-actions', open, at ? h('button.btn.btn-quiet', { type: 'button', onClick: () => { set(null); closed(); } }, 'Kaldır') : null));
  };

  async function openMap() {
    const el = h('div.place-pick-map', { tabindex: '0', role: 'application', 'aria-label': 'Etkinlik yeri haritası. Kaydırarak yeri nişangâhın altına getir.' }, h('div.cv-crosshair', { 'aria-hidden': 'true' }));
    const zoom = (d, label, text) => h('button.map-btn', { type: 'button', 'aria-label': label, onClick: () => map?.zoomBy(d) }, text);
    let map = null;
    const ok = h('button.btn.btn-ink', { type: 'button', disabled: true, onClick: () => { set(map.center()); map.destroy(); closed(); } }, 'Yer burası');
    fill(box, el, h('div.offer-actions', ok, zoom(1, 'Yakınlaştır', '+'), zoom(-1, 'Uzaklaştır', '−'),
      h('button.btn.btn-quiet', { type: 'button', onClick: () => { map?.destroy(); closed(); } }, 'Vazgeç')));
    try {
      const [md, { createRisoMap }] = await Promise.all([api.get('/api/civar/map'), import('../map/riso-map.js')]);
      if (!el.isConnected) return;
      map = createRisoMap(el, {
        drawing: md.drawing, basemap: md.config.basemap, outline: md.config.outline || null, minZoom: md.drawing ? 12.5 : 11,
        onBackground: (p) => map.flyTo(p, Math.max(map.zoom, 17)),
      });
      map.setView(at || md.config.reference.at, at ? 17.5 : 16);
      el.append(h('p.cv-attrib.map-ui', md.config.basemap.attribution || ''));
      ok.disabled = false;
    } catch { fill(box, h('p.fine', 'Harita yüklenemedi. Yeri haritadan seçmeden de gönderebilirsin.')); }
  }
  closed();
  return { el: box, value: () => at };
}
