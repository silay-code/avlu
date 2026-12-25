/* Şehir etkinliklerinin anlık kopyasını yeniler (internet yoksa ve sunucusuz önizlemede kullanılır): npm run sehir-etkinlik */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSehirEtkinlik } from '../server/providers/sehir-etkinlik.js';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'kampusler', 'denizli', 'sehir-etkinlik.json');
const p = createSehirEtkinlik({ cacheFile: out, log: (m) => console.log(m) });
await p.refresh({ force: true });
const { sources, failed } = await p.list();
for (const [name, s] of Object.entries(sources)) console.log(`${name}: ${s.items.length} etkinlik`);
if (failed.length) process.exit(1);
