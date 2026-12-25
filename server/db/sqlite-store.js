import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { TABLES, RATE_TABLE, META_TABLE, SCHEMA_VERSION, LEDGER_TRIGGERS, schemaParts, columnSql, snake, tableName } from './schema.js';

/*
 * SQLite deposu.
 *
 * Arayüzü JSON deposuyla aynıdır: `store.data`, `store.save()`, `store.flush()`, `store.replace()`.
 * Alan mantığı (core/service.js) değişmeden çalışır:
 *   - Açılışta bütün tablolar okunup `store.data` içindeki dizilere yerleştirilir (ORDER BY seq).
 *   - `save()` kısa bir gecikmeyle `flush()` çağırır. `flush()` son yazımdan beri değişen, eklenen ve silinen
 *     kayıtları bulur ve TEK BİR TRANSACTION içinde veritabanına yazar. Bir kısıt (ör. defterde aynı kaynak
 *     için ikinci puan) ihlal edilirse işlem bütünüyle geri alınır, yarım yazım olmaz.
 *   - Değişiklik, kaydın JSON hâlinin son yazılan hâliyle karşılaştırılmasıyla bulunur; yalnızca değişen satırlar yazılır.
 *
 * Alan <-> sütun eşlemesi kayıpsızdır: bir alanın tipi sütunla uyuşmazsa, alan şemada yoksa ya da değeri açıkça
 * null ise `extra` sütununa JSON olarak yazılır ve okurken aynen geri gelir (tests/veritabani.test.js).
 */

const q = (id) => `"${id}"`;

/** Bir değer sütunun tipine uyuyor mu? */
function fits(type, v) {
  switch (type) {
    case 'text': return typeof v === 'string';
    case 'int': return Number.isSafeInteger(v);
    case 'real': return typeof v === 'number' && Number.isFinite(v);
    case 'bool': return typeof v === 'boolean';
    case 'json': return typeof v === 'object' && v !== null;
    default: return false;
  }
}
const toSql = (type, v) => (type === 'bool' ? (v ? 1 : 0) : type === 'json' ? JSON.stringify(v) : v);
const fromSql = (type, v) => (type === 'bool' ? v === 1 : type === 'json' ? JSON.parse(v) : typeof v === 'bigint' ? Number(v) : v);

class Table {
  constructor(db, collection, spec) {
    this.collection = collection;
    this.spec = spec;
    this.name = tableName(collection);
    this.known = new Set(spec.cols.map((c) => c.field));
    const cols = spec.cols.map((c) => q(snake(c.field)));
    const all = [...cols, '"seq"', '"extra"'];
    const pkCols = spec.pk.map((f) => q(snake(f)));
    const nonPk = spec.cols.filter((c) => !spec.pk.includes(c.field)).map((c) => q(snake(c.field)));
    this.insert = db.prepare(
      `INSERT INTO ${q(this.name)} (${all.join(', ')}) VALUES (${all.map(() => '?').join(', ')}) ` +
      `ON CONFLICT (${pkCols.join(', ')}) DO UPDATE SET ${[...nonPk, '"extra"'].map((c) => `${c} = excluded.${c}`).join(', ')}`,
    );
    this.remove = db.prepare(`DELETE FROM ${q(this.name)} WHERE ${pkCols.map((c) => `${c} = ?`).join(' AND ')}`);
    this.selectAll = db.prepare(`SELECT ${all.join(', ')} FROM ${q(this.name)} ORDER BY "seq"`);
    this.clear = db.prepare(`DELETE FROM ${q(this.name)}`);
    this.maxSeq = db.prepare(`SELECT COALESCE(MAX("seq"), 0) AS m FROM ${q(this.name)}`);
    /** birincil anahtar -> { json, seq }: veritabanında şu an duran hâl */
    this.written = new Map();
    this.nextSeq = 1;
  }

  key(row) {
    const k = this.spec.pk.map((f) => row[f]);
    if (k.some((v) => typeof v !== 'string' || !v)) return null;
    return k.length === 1 ? k[0] : JSON.stringify(k);
  }

  rowValues(row, seq) {
    const vals = [];
    let extra = null;
    for (const c of this.spec.cols) {
      const v = row[c.field];
      if (v === undefined) { vals.push(null); continue; }
      if (fits(c.type, v)) { vals.push(toSql(c.type, v)); continue; }
      vals.push(null);
      (extra ||= {})[c.field] = v; // null ya da tipi uymayan değer kaybolmasın
    }
    for (const [f, v] of Object.entries(row)) {
      if (!this.known.has(f) && v !== undefined) (extra ||= {})[f] = v;
    }
    vals.push(seq, extra ? JSON.stringify(extra) : null);
    return vals;
  }

  load() {
    const rows = [];
    this.written.clear();
    for (const r of this.selectAll.all()) {
      const o = {};
      for (const c of this.spec.cols) {
        const v = r[snake(c.field)];
        if (v !== null) o[c.field] = fromSql(c.type, v);
      }
      if (r.extra) Object.assign(o, JSON.parse(r.extra));
      rows.push(o);
      this.written.set(this.key(o), { json: JSON.stringify(o), seq: Number(r.seq) });
    }
    this.nextSeq = Number(this.maxSeq.get().m) + 1;
    return rows;
  }

  /** Bellekteki diziyle veritabanını eşitler. Yazılacak işleri döndürür; `commit` ancak transaction bitince çağrılır. */
  diff(rows) {
    const seen = new Map();
    const upserts = [];
    let seq = this.nextSeq;
    for (const row of rows || []) {
      const k = this.key(row);
      if (k === null) throw new Error(`${this.collection}: birincil anahtarı (${this.spec.pk.join(', ')}) olmayan kayıt yazılamaz: ${JSON.stringify(row).slice(0, 120)}`);
      if (seen.has(k)) throw new Error(`${this.collection}: aynı birincil anahtarla iki kayıt var (${k}).`);
      const json = JSON.stringify(row);
      const prev = this.written.get(k);
      const s = prev ? prev.seq : seq++;
      seen.set(k, { json, seq: s });
      if (!prev || prev.json !== json) upserts.push(this.rowValues(row, s));
    }
    const deletes = [];
    for (const k of this.written.keys()) if (!seen.has(k)) deletes.push(this.spec.pk.length === 1 ? [k] : JSON.parse(k));
    return {
      count: upserts.length + deletes.length,
      run: () => { for (const d of deletes) this.remove.run(...d); for (const u of upserts) this.insert.run(...u); },
      commit: () => { this.written = seen; this.nextSeq = seq; },
    };
  }
}

export class SqliteStore {
  /**
   * @param {string} file veritabanı dosyası (':memory:' da olabilir)
   * @param {() => object} initial veritabanı boşsa başlangıç verisi
   * @param {{ importJson?: string }} [opts] veritabanı boşsa ve bu JSON dosyası varsa veri oradan alınır (eski depodan geçiş)
   */
  constructor(file, initial, { importJson } = {}) {
    this.file = file;
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 3000;');
    this.migrate();
    this.tables = Object.fromEntries(Object.entries(TABLES).map(([k, spec]) => [k, new Table(this.db, k, spec)]));
    this.timer = null;
    this.closed = false;
    this.importedFrom = null;
    this.putRate = this.db.prepare(`INSERT INTO ${q(RATE_TABLE)} ("key", "hits") VALUES (?, ?) ON CONFLICT ("key") DO UPDATE SET "hits" = excluded."hits"`);
    this.delRate = this.db.prepare(`DELETE FROM ${q(RATE_TABLE)} WHERE "key" = ?`);
    this.putMeta = this.db.prepare(`INSERT INTO ${q(META_TABLE)} ("key", "value") VALUES (?, ?) ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value"`);
    this.delMeta = this.db.prepare(`DELETE FROM ${q(META_TABLE)} WHERE "key" = ?`);
    this.writtenRate = new Map();
    this.writtenMeta = new Map();

    this.initialized = !!this.db.prepare(`SELECT 1 FROM ${q(META_TABLE)} WHERE "key" = '__initialized'`).get();
    if (!this.initialized) {
      if (importJson && existsSync(importJson)) {
        this.data = JSON.parse(readFileSync(importJson, 'utf8'));
        this.importedFrom = importJson;
      } else {
        this.data = initial();
      }
      this.flush();
    } else {
      this.data = this.load();
    }
  }

  /** Şemayı kurar; sonradan şemaya eklenen sütunları mevcut tablolara ekler. */
  migrate() {
    this.db.exec('BEGIN');
    try {
      const { tables, rest } = schemaParts();
      for (const sql of tables) this.db.exec(sql);
      for (const [name, spec] of Object.entries(TABLES)) {
        const have = new Set(this.db.prepare(`PRAGMA table_info(${q(tableName(name))})`).all().map((c) => c.name));
        for (const c of spec.cols) {
          if (!have.has(snake(c.field))) this.db.exec(`ALTER TABLE ${q(tableName(name))} ADD COLUMN ${columnSql(c, false)}`);
        }
      }
      for (const sql of rest) this.db.exec(sql);
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  load() {
    const data = {};
    for (const { key, value } of this.db.prepare(`SELECT "key", "value" FROM ${q(META_TABLE)} WHERE "key" <> '__initialized'`).all()) {
      data[key] = value === null ? null : JSON.parse(value);
    }
    for (const [k, t] of Object.entries(this.tables)) data[k] = t.load();
    data.rate = {};
    for (const r of this.db.prepare(`SELECT "key", "hits" FROM ${q(RATE_TABLE)}`).all()) data.rate[r.key] = JSON.parse(r.hits);
    this.writtenRate = new Map(Object.entries(data.rate).map(([k, v]) => [k, JSON.stringify(v)]));
    this.writtenMeta = new Map(Object.entries(data).filter(([k]) => !this.tables[k] && k !== 'rate').map(([k, v]) => [k, JSON.stringify(v)]));
    return data;
  }

  /** Tüm veriyi değiştirir (ör. eskiyen demo verisini yenilemek için) ve hemen yazar. */
  replace(next) {
    this.data = next;
    // Defter korumaları (yalnızca ekleme) veriyi bütünüyle yenilerken geçici olarak kalkar.
    for (const name of Object.keys(LEDGER_TRIGGERS)) this.db.exec(`DROP TRIGGER IF EXISTS "${name}"`);
    try { this.flush(); } finally { for (const sql of Object.values(LEDGER_TRIGGERS)) this.db.exec(sql); }
  }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      try { this.flush(); } catch (e) { console.error('Veritabanına yazılamadı:', e.message); }
    }, 150);
  }

  /** Bekleyen değişiklikleri hemen yazar. Bütün yazım tek bir transaction'dır. */
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const data = this.data;
    const jobs = Object.entries(this.tables).map(([k, t]) => t.diff(data[k]));

    const rate = data.rate && typeof data.rate === 'object' ? data.rate : {};
    const rateNow = new Map(Object.entries(rate).map(([k, v]) => [k, JSON.stringify(v)]));
    const prevRate = this.writtenRate;
    const metaNow = new Map(Object.entries(data).filter(([k, v]) => !this.tables[k] && k !== 'rate' && v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const prevMeta = this.writtenMeta;
    const { putRate, delRate, putMeta, delMeta } = this;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const j of jobs) j.run();
      for (const [k, v] of rateNow) if (prevRate.get(k) !== v) putRate.run(k, v);
      for (const k of prevRate.keys()) if (!rateNow.has(k)) delRate.run(k);
      for (const [k, v] of metaNow) if (prevMeta.get(k) !== v) putMeta.run(k, v);
      for (const k of prevMeta.keys()) if (!metaNow.has(k)) delMeta.run(k);
      if (!this.initialized) putMeta.run('__initialized', JSON.stringify(Date.now()));
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    for (const j of jobs) j.commit();
    this.writtenRate = rateNow;
    this.writtenMeta = metaNow;
    this.initialized = true;
  }

  /** Son durumu yazar ve bağlantıyı kapatır. */
  close() {
    if (this.closed) return;
    this.closed = true;
    // save() çağrılmamış değişiklikler de dahil, son durum yazılır (yalnızca değişen satırlar).
    try { this.flush(); } catch (e) { console.error('Veritabanına yazılamadı:', e.message); }
    this.db.close();
  }
}
