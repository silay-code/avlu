// Önizlemeye gömülecek gerçek kampüs verisi: sunucunun okuduğu ayar ve dosyalar (civar.config.json, kampusler/).
// Ayar dosyası yoksa null döner ve önizleme örnek (hayali) kampüsle açılır.
import { existsSync, readFileSync } from 'node:fs';
import { loadCivar } from '../server/civar-config.js';
import { normalize, CBS_ATTRIBUTION, NEAR_LINE_M } from '../server/providers/denizli-cbs.js';

export function previewCivar({ cbsFile = 'data/denizli-cbs.json' } = {}) {
  // Ortam değişkenleri bilerek verilmez: belediye API anahtarı paylaşılan dosyaya hiçbir yoldan girmesin.
  const civar = loadCivar({ AVLU_CBS: '0' });
  if (civar.config.dataKind === 'sample') return null;
  const { config, campus, yerleskeler, transit } = civar;
  const places = civar.placesFile ? JSON.parse(readFileSync(civar.placesFile, 'utf8')) : [];
  let cbs = null;
  if (existsSync(cbsFile)) {
    const saved = JSON.parse(readFileSync(cbsFile, 'utf8'));
    const { fetchedAt, stops, lines, topups } = normalize(saved.raw, saved.fetchedAt);
    cbs = { id: 'denizli-cbs', attribution: CBS_ATTRIBUTION, nearMeters: NEAR_LINE_M, data: { fetchedAt, stops, lines, topups } };
  }
  return { config: { ...config, cbs: cbs?.id || null }, campus, yerleskeler, transit, places, cbs };
}

/** Vite eklentisi: src/preview/kampus-verisi.js dosyasının içini gerçek veriyle doldurur. */
export const previewCivarPlugin = () => ({
  name: 'avlu-preview-civar',
  transform: (_, id) => (/[\\/]src[\\/]preview[\\/]kampus-verisi\.js$/.test(id)
    ? { code: `export default JSON.parse(${JSON.stringify(JSON.stringify(previewCivar()))});`, map: null } : null),
});
