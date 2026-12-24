/*
 * Okulun duyurularının anlık kopyasını alır: kampusler/denizli/pau-duyuru.json.
 * Sunucu, internet yoksa ve henüz kendi kopyası (data/pau-duyuru.json) oluşmadıysa bunu gösterir;
 * sunucusuz önizleme de bu dosyayı kullanır. Siteye sırayla ve aralıklı istek gider (~1 dakika sürer).
 *
 *   npm run duyuru            -> en yeni 60 duyuru, ilk 40'ının metni
 *   npm run duyuru -- 30      -> metni alınacak duyuru sayısı
 */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rm } from 'node:fs/promises';
import { createPauDuyuru } from '../server/providers/pau-duyuru.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'kampusler', 'denizli', 'pau-duyuru.json');
const prefetch = Math.max(0, Math.min(60, Number(process.argv[2]) || 40));
await rm(out, { force: true });
const p = createPauDuyuru({ cacheFile: out, prefetch, log: (m) => console.log(m) });
await p.refresh({ force: true });
const st = p.status();
if (st.error) { console.error(`Alınamadı: ${st.error}`); process.exit(1); }
const items = await p.list();
console.log(`${items.length} duyuru, ${items.filter((x) => x.detail).length} tanesinin metni: ${out}`);
const byCat = {};
for (const x of items) byCat[x.category] = (byCat[x.category] || 0) + 1;
console.log(byCat);
