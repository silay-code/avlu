import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SqliteStore } from '../server/db/sqlite-store.js';
import { TABLES } from '../server/db/schema.js';
import { seed } from '../server/seed.js';
import { createService } from '../server/core/service.js';
import { pointsOf } from '../server/core/ledger.js';
import { sha256, codeFor } from './helpers.js';

const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'avlu-db-'));
  return { file: join(dir, 'avlu.db'), dir, done: () => rmSync(dir, { recursive: true, force: true }) };
};
const noInit = () => { throw new Error('başlangıç verisi beklenmiyordu'); };

test('örnek veri veritabanına yazılıp aynen geri okunur', (t) => {
  const d = tmp(); t.after(d.done);
  const start = Date.now();
  const a = new SqliteStore(d.file, () => seed(start, sha256));
  const expected = structuredClone(a.data);
  a.close();
  // Örnek veride henüz olmayan koleksiyonlar (ör. sanctions) veritabanından boş tablo olarak gelir
  for (const k of Object.keys(TABLES)) expected[k] ||= [];
  const b = new SqliteStore(d.file, noInit);
  assert.deepEqual(b.data, expected);
  b.close();
});

test('servis üzerinden yapılan işlemler yeniden açılışta kalıcıdır', (t) => {
  const d = tmp(); t.after(d.done);
  const start = Date.now();
  const s1 = new SqliteStore(d.file, () => seed(start, sha256));
  const svc = createService(s1, { sha256, now: () => start });
  // e1 sürüyor; Deniz (u1) yoklama koduyla katılır ve puan kazanır
  const before = pointsOf(s1.data, 'u1');
  const r = svc.checkin('u1', 'e1', codeFor(s1.data, 'e1', start));
  assert.ok(r.award.points > 0);
  s1.close(); // bekleyen yazım kapanışta tamamlanır

  const s2 = new SqliteStore(d.file, noInit);
  assert.equal(pointsOf(s2.data, 'u1'), pointsOf(s1.data, 'u1'));
  assert.ok(pointsOf(s2.data, 'u1') > before);
  assert.ok(s2.data.rsvps.some((x) => x.eventId === 'e1' && x.userId === 'u1'));
  s2.close();

  // Aynı sonuç doğrudan SQL ile de görülür
  const db = new DatabaseSync(d.file, { readOnly: true });
  const row = db.prepare('SELECT points FROM v_user_points WHERE user_id = ?').get('u1');
  assert.equal(row.points, pointsOf(s1.data, 'u1'));
  db.close();
});

test('silme, güncelleme ve sıra korunur', (t) => {
  const d = tmp(); t.after(d.done);
  const s1 = new SqliteStore(d.file, () => seed(Date.now(), sha256));
  const ids = s1.data.events.map((e) => e.id);
  s1.data.events.splice(1, 1);
  s1.data.events[0].title = 'Yeni başlık';
  s1.data.events.push({ ...s1.data.events[0], id: 'yeni', title: 'Sona eklenen' });
  s1.data.sessions = [];
  s1.flush();
  s1.close();
  const s2 = new SqliteStore(d.file, noInit);
  assert.deepEqual(s2.data.events.map((e) => e.id), [...ids.filter((_, i) => i !== 1), 'yeni']);
  assert.equal(s2.data.events[0].title, 'Yeni başlık');
  assert.equal(s2.data.sessions.length, 0);
  s2.close();
});

test('null, tipi uymayan ve şemada olmayan alanlar kaybolmaz', (t) => {
  const d = tmp(); t.after(d.done);
  const s1 = new SqliteStore(d.file, () => ({ users: [], events: [] }));
  const ev = { id: 'x', title: 'Deneme', capacity: null, startsAt: 1.5, featured: 'evet', yeniAlan: { a: [1, 2] } };
  s1.data.events.push(ev);
  s1.flush();
  s1.close();
  const s2 = new SqliteStore(d.file, noInit);
  assert.deepEqual(s2.data.events[0], ev);
  s2.close();
});

test('defter: aynı kişi, kural ve kaynak için ikinci kayıt veritabanında reddedilir ve hiçbir şey yazılmaz', (t) => {
  const d = tmp(); t.after(d.done);
  const s = new SqliteStore(d.file, () => seed(Date.now(), sha256));
  const n = s.data.ledger.length;
  s.data.users[0].firstName = 'Yazılmamalı';
  s.data.ledger.push({ ...s.data.ledger[0], id: 'kopya' });
  assert.throws(() => s.flush(), /UNIQUE/);
  // transaction geri alındı: aynı yazımdaki ad değişikliği de veritabanına geçmedi
  const db = new DatabaseSync(d.file, { readOnly: true });
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM ledger').get().n), n);
  assert.notEqual(db.prepare('SELECT first_name FROM users WHERE id = ?').get(s.data.users[0].id).first_name, 'Yazılmamalı');
  db.close();
  // hatalı kayıt çıkarılınca yazım devam eder
  s.data.ledger.pop();
  s.flush();
  s.close();
});

test('eski JSON veri dosyası boş veritabanına bir kez aktarılır', (t) => {
  const d = tmp(); t.after(d.done);
  const json = join(d.dir, 'avlu.json');
  const old = seed(Date.now(), sha256);
  writeFileSync(json, JSON.stringify(old));
  const s1 = new SqliteStore(d.file, noInit, { importJson: json });
  assert.equal(s1.importedFrom, json);
  assert.deepEqual(s1.data, old);
  s1.data.users[0].dept = 'Değişti'; // save() çağrılmasa da kapanışta yazılır
  s1.close();
  const s2 = new SqliteStore(d.file, noInit, { importJson: json });
  assert.equal(s2.importedFrom, null, 'dolu veritabanı JSON dosyasıyla ezilmemeli');
  assert.equal(s2.data.users[0].dept, 'Değişti');
  s2.close();
});

test('şema kısıtları: bool ve JSON sütunlarına geçersiz değer yazılamaz', (t) => {
  const d = tmp(); t.after(d.done);
  new SqliteStore(d.file, () => ({ users: [] })).close();
  const db = new DatabaseSync(d.file);
  assert.throws(() => db.prepare(`INSERT INTO users (id, verified, seq) VALUES ('a', 5, 1)`).run(), /CHECK/);
  assert.throws(() => db.prepare(`INSERT INTO users (id, roles, seq) VALUES ('b', '{bozuk', 1)`).run(), /CHECK/);
  assert.throws(() => db.prepare(`INSERT INTO place_prices (place_id, user_id, level, seq) VALUES ('p', 'u', 7, 1)`).run(), /CHECK/);
  assert.throws(() => db.prepare(`INSERT INTO users (id, year, seq) VALUES ('c', 'ikinci', 1)`).run(), /cannot store TEXT value in INTEGER column/);
  db.close();
});

test('eski bir veritabanı açılınca şemaya sonradan eklenen sütunlar ve indeksleri eklenir', (t) => {
  const d = tmp(); t.after(d.done);
  new SqliteStore(d.file, () => ({ users: [{ id: 'a', firstName: 'Eski', studentNo: '2020001' }] })).close();
  // Eski sürümü taklit et: student_no sütununu ve indeksini kaldır
  const raw = new DatabaseSync(d.file);
  raw.exec('DROP INDEX users_student_no; ALTER TABLE users DROP COLUMN student_no;');
  raw.close();
  const s = new SqliteStore(d.file, noInit);
  assert.equal(s.data.users[0].firstName, 'Eski');
  s.data.users[0].studentNo = '2020002';
  s.close();
  const db = new DatabaseSync(d.file, { readOnly: true });
  assert.equal(db.prepare('SELECT student_no FROM users').get().student_no, '2020002');
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'users_student_no'").get());
  db.close();
});
