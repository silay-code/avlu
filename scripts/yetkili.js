// İlk yetkiliyi atar. Üretimde demo girişi kapalı olduğu için yetkili görevi arayüzden ilk kez verilemez:
// kişi önce normal yoldan kayıt olur, sonra bu komutla yetkili yapılır (kaydı da onaylanır).
// Sonraki yetkilileri bir yetkili Yönetim sayfasından atayabilir.
//
//   npm run yetkili -- ogrenci.isleri@okul.edu.tr     yetkili yap
//   npm run yetkili -- ogrenci.isleri@okul.edu.tr --kaldir   yetkili görevini kaldır
//   npm run yetkili                                   yetkilileri listele
//
// Sunucu açıkken çalıştırılırsa değişikliği görmesi için sunucu yeniden başlatılmalı; yoksa sunucu
// bellekteki eski hâli bir sonraki yazımda veritabanına geri yazabilir. En güvenlisi sunucu kapalıyken çalıştırmak.
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqliteStore } from '../server/db/sqlite-store.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.env.AVLU_DB || join(root, 'data', 'avlu.db');
const args = process.argv.slice(2);
const email = args.find((a) => !a.startsWith('--'))?.trim().toLowerCase();
const remove = args.includes('--kaldir');

if (!existsSync(file)) { console.error(`Veritabanı yok: ${file}\nÖnce sunucuyu bir kez başlat.`); process.exit(1); }
const store = new SqliteStore(file, () => { throw new Error('boş veritabanı'); });
const users = store.data.users;
const label = (u) => `${u.firstName} ${u.lastName || ''} <${u.email || 'e-posta yok'}>`;

if (!email) {
  const list = users.filter((u) => u.roles?.includes('yetkili'));
  console.log(list.length ? 'Yetkililer:\n' + list.map((u) => '  ' + label(u) + (u.demo ? ' (demo)' : '')).join('\n') : 'Henüz yetkili yok.');
  console.log('\nKullanım: npm run yetkili -- <e-posta> [--kaldir]');
  store.close();
  process.exit(0);
}

const u = users.find((x) => (x.email || '').toLowerCase() === email);
if (!u) {
  console.error(`Bu e-postayla hesap yok: ${email}\nKişi önce Avlu'da "Kayıt ol" ile hesap açmalı.`);
  store.close();
  process.exit(1);
}
u.roles ||= [];
if (remove) {
  u.roles = u.roles.filter((r) => r !== 'yetkili');
  console.log(`Yetkili görevi kaldırıldı: ${label(u)}`);
} else {
  if (!u.roles.includes('yetkili')) u.roles.push('yetkili');
  Object.assign(u, { verified: true, approval: 'approved', approvedAt: Date.now() });
  delete u.approvalNote;
  console.log(`Yetkili yapıldı ve kaydı onaylandı: ${label(u)}`);
}
store.close();
console.log('Sunucu açıksa yeniden başlat.');
