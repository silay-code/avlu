// Veritabanı aracı. Sunucu kapalıyken de açıkken de çalışır (okuma komutları veriyi değiştirmez).
//
//   npm run db                       tablolar ve kayıt sayıları
//   npm run db -- sema               şemanın SQL hâli (CREATE TABLE ...)
//   npm run db -- sorgu "SELECT ..."  salt okunur SQL sorgusu (ör. SELECT * FROM v_user_points)
//   npm run db -- disa-aktar yedek.json   bütün veriyi JSON olarak dışa aktarır
//   npm run db -- ice-aktar yedek.json    veritabanını SİLİP JSON dosyasından yeniden kurar (sunucu kapalıyken)
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { SqliteStore } from '../server/db/sqlite-store.js';
import { schemaSql, TABLES, tableName, RATE_TABLE, META_TABLE } from '../server/db/schema.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.env.AVLU_DB || join(root, 'data', 'avlu.db');
const [cmd = 'bilgi', arg] = process.argv.slice(2);

const need = () => {
  if (!existsSync(file)) { console.error(`Veritabanı yok: ${file}\nÖnce sunucuyu bir kez başlat (npm run dev).`); process.exit(1); }
};
const readonly = () => { need(); return new DatabaseSync(file, { readOnly: true }); };

switch (cmd) {
  case 'bilgi': {
    const db = readonly();
    console.log(`Veritabanı: ${file}\nSQLite ${db.prepare('SELECT sqlite_version() AS v').get().v}, şema sürümü ${db.prepare('PRAGMA user_version').get().user_version}\n`);
    const rows = [...Object.keys(TABLES).map(tableName), RATE_TABLE, META_TABLE]
      .map((t) => [t, Number(db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n)]);
    const w = Math.max(...rows.map(([t]) => t.length));
    for (const [t, n] of rows) console.log(`  ${t.padEnd(w)}  ${String(n).padStart(5)}`);
    console.log('\nGörünümler: v_user_points, v_event_attendance, v_open_reports');
    db.close();
    break;
  }
  case 'sema':
    console.log(schemaSql());
    break;
  case 'sorgu': {
    if (!arg) { console.error('Kullanım: npm run db -- sorgu "SELECT * FROM v_user_points"'); process.exit(1); }
    const db = readonly();
    try { console.table(db.prepare(arg).all().map((r) => ({ ...r }))); }
    catch (e) { console.error('Sorgu çalışmadı:', e.message); process.exitCode = 1; }
    db.close();
    break;
  }
  case 'disa-aktar': {
    need();
    const out = resolve(arg || 'avlu-yedek.json');
    const store = new SqliteStore(file, () => { throw new Error('boş veritabanı'); });
    writeFileSync(out, JSON.stringify(store.data, null, 2));
    store.close();
    console.log('Dışa aktarıldı:', out);
    break;
  }
  case 'ice-aktar': {
    const src = arg && resolve(arg);
    if (!src || !existsSync(src)) { console.error('Kullanım: npm run db -- ice-aktar yedek.json'); process.exit(1); }
    JSON.parse(readFileSync(src, 'utf8')); // önce dosyanın okunabildiğinden emin ol
    for (const f of [file, file + '-journal']) if (existsSync(f)) rmSync(f);
    const store = new SqliteStore(file, () => { throw new Error('içe aktarma başarısız'); }, { importJson: src });
    store.close();
    console.log(`İçe aktarıldı: ${src} -> ${file}`);
    break;
  }
  default:
    console.error(`Bilinmeyen komut: ${cmd}\nKomutlar: bilgi, sema, sorgu, disa-aktar, ice-aktar`);
    process.exit(1);
}
