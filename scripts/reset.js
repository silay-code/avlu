// Örnek verileri sıfırlar: veritabanını (ve varsa eski JSON veri dosyasını) siler;
// sunucu bir sonraki açılışta örnek verileri bugüne göre yeniden oluşturur.
import { rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const db = process.env.AVLU_DB || join(dataDir, 'avlu.db');
const json = process.env.AVLU_DATA || join(dataDir, 'avlu.json');
// Eski JSON dosyası da silinir; yoksa veritabanı boş bulununca veriler yeniden oradan aktarılırdı.
const files = [db, db + '-journal', db + '-wal', db + '-shm', json];
let n = 0;
for (const f of files) if (existsSync(f)) { rmSync(f); console.log('Silindi:', f); n++; }
if (!n) console.log('Silinecek veri yok:', db);
console.log('Sunucuyu yeniden başlattığında örnek veriler bugüne göre oluşturulur.');
