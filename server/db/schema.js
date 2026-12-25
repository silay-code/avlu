/*
 * Avlu veritabanı şeması (SQLite).
 *
 * Her koleksiyon (store.data içindeki dizi) bir tablodur. Alanlar tipli sütunlara yazılır:
 *   text  -> TEXT
 *   int   -> INTEGER        (zaman damgaları milisaniye cinsinden, Unix epoch)
 *   real  -> REAL
 *   bool  -> INTEGER 0/1    (CHECK ile)
 *   json  -> TEXT           (dizi ya da nesne; CHECK json_valid ile)
 *
 * Her tabloda iki ek sütun vardır:
 *   seq    kaydın eklenme sırası (uygulama dizilerin sırasına güvenir; okuma ORDER BY seq ile yapılır)
 *   extra  şemada sütunu olmayan alanlar ve değeri açıkça null olan alanlar (JSON). Böylece kodda yeni bir
 *          alan eklendiğinde veri kaybolmaz; şemaya sütun eklenince bir sonraki yazımda sütuna taşınır.
 *
 * Sütun adları alan adının snake_case hâlidir (firstName -> first_name).
 * Yabancı anahtar (FOREIGN KEY) kullanılmaz: hesap silindiğinde gönderi ve mesajlar konuşmanın anlamı bozulmasın
 * diye kalır ve "Silinmiş hesap" olarak görünür (docs/MIMARI.md bölüm 4, KVKK). İlişki sütunlarına indeks konur.
 */

const t = (pk, cols, extra = {}) => ({ pk, cols: cols.trim().split(/\s+/).map((c) => { const [field, type] = c.split(':'); return { field, type }; }), ...extra });

export const TABLES = {
  users: t(['id'], `
    id:text firstName:text lastName:text email:text studentNo:text dept:text year:int
    verified:bool demo:bool demoNote:text publishesAs:text createdAt:int lastLoginAt:int
    oidcSubject:text
    deptFromSchool:bool yearFromSchool:bool
    roles:json organizes:json interests:json follows:json`,
  { indexes: [['email'], ['studentNo']] }),

  sessions: t(['tokenHash'], `tokenHash:text userId:text createdAt:int expiresAt:int`,
    { indexes: [['userId'], ['expiresAt']] }),

  events: t(['id'], `
    id:text slug:text title:text org:text category:text place:text summary:text
    startsAt:int endsAt:int capacity:int featured:bool removed:bool
    checkinSecret:text size:text checkRadius:int finalizedAt:int finalizedBy:text autoPostedAt:int reviewNotifiedAt:int
    organizerIds:json loc:json art:json`,
  { indexes: [['startsAt']] }),

  rsvps: t(['eventId', 'userId'], `eventId:text userId:text at:int`,
    { indexes: [['userId']] }),

  // Yoklama: etkinlik ve kişi başına tek satır. Koordinat tutulmaz, yalnızca sonuç (loc). Cihaz ve ağ alanları
  // etkinliğe özel özetlerdir ve yoklama kapanınca silinir (core/attendance.js).
  attendances: t(['id'], `
    id:text eventId:text userId:text method:text status:text auto:bool entryAt:int exitAt:int
    loc:text entryLoc:text exitLoc:text entryDevice:text exitDevice:text entryNet:text exitNet:text
    scannedBy:text decidedBy:text decidedAt:int rejectReason:text points:int postedAt:int flags:json`,
  { unique: [['eventId', 'userId']], indexes: [['userId']],
    checks: ["status IN ('pending', 'approved', 'rejected')", "loc IS NULL OR loc IN ('icinde', 'disinda', 'verilmedi')"] }),

  announcements: t(['id'], `
    id:text title:text body:text category:text importance:text source:text
    publishedAt:int until:int`,
  { indexes: [['publishedAt']] }),

  listings: t(['id'], `
    id:text ownerId:text status:text title:text category:text condition:text wants:text desc:text
    createdAt:int reservedOfferId:text removedAt:int removedBy:text art:json photos:json`,
  { indexes: [['ownerId'], ['status']] }),

  offers: t(['id'], `
    id:text listingId:text fromId:text status:text message:text
    createdAt:int acceptedAt:int doneAt:int confirmedBy:json`,
  { indexes: [['listingId'], ['fromId']] }),

  swapMessages: t(['id'], `id:text offerId:text authorId:text body:text createdAt:int removed:bool`,
    { indexes: [['offerId']] }),

  posts: t(['id'], `
    id:text authorId:text type:text status:text course:text title:text body:text meet:text
    createdAt:int resolvedResponseId:text usefulBy:json files:json`,
  { indexes: [['authorId'], ['status']] }),

  responses: t(['id'], `id:text postId:text authorId:text body:text createdAt:int removed:bool`,
    { indexes: [['postId'], ['authorId']] }),

  eventMessages: t(['id'], `
    id:text eventId:text authorId:text kind:text body:text createdAt:int
    replyTo:text replyParent:text removed:bool`,
  { indexes: [['eventId']] }),

  eventProposals: t(['id'], `
    id:text proposedBy:text status:text title:text category:text org:text place:text summary:text
    startsAt:int endsAt:int capacity:int createdAt:int decidedAt:int decidedBy:text decisionNote:text
    size:text checkRadius:int loc:json art:json`,
  { indexes: [['proposedBy'], ['status']] }),

  reports: t(['id'], `
    id:text targetType:text targetId:text ownerId:text reporterId:text reason:text note:text status:text
    createdAt:int resolvedAt:int resolvedBy:text`,
  { indexes: [['targetType', 'targetId'], ['status']] }),

  sanctions: t(['id'], `
    id:text userId:text kind:text reason:text until:int createdAt:int by:text
    targetType:text targetId:text appeal:json`,
  { indexes: [['userId']] }),

  notifications: t(['id'], `id:text userId:text kind:text text:text link:text at:int read:bool`,
    { indexes: [['userId', 'at']] }),

  // Katkı defteri. Bütün kurallar "her kaynak bir kez" (policy.js: once) olduğu için aynı kişiye aynı kural
  // ve kaynak için ikinci kayıt veritabanı düzeyinde de reddedilir.
  ledger: t(['id'], `id:text userId:text rule:text ref:text points:int pairWith:text at:int note:text
    approvedBy:text reason:text eventId:text`,
    { unique: [['userId', 'rule', 'ref']], indexes: [['userId', 'at']] }),

  places: t(['id'], `
    id:text name:text cat:text kind:text address:text desc:text hoursText:text status:text source:text
    checkedAt:int createdAt:int suggestedBy:text sample:bool
    at:json hours:json features:json updates:json`,
  { indexes: [['status'], ['source']] }),

  placeSuggestions: t(['id'], `
    id:text suggestedBy:text status:text name:text cat:text kind:text address:text desc:text hoursText:text
    createdAt:int decidedAt:int decidedBy:text decisionNote:text placeId:text sample:bool at:json`,
  { indexes: [['suggestedBy'], ['status']] }),

  placeTips: t(['id'], `
    id:text targetType:text targetId:text authorId:text text:text recommend:bool status:text
    createdAt:int sample:bool tags:json usefulBy:json`,
  { indexes: [['targetType', 'targetId'], ['authorId']] }),

  placePrices: t(['placeId', 'userId'], `placeId:text userId:text level:int at:int sample:bool`,
    { checks: ['level BETWEEN 1 AND 3'] }),

  placeFixes: t(['id'], `
    id:text placeId:text reporterId:text field:text note:text status:text createdAt:int
    decidedAt:int decidedBy:text sample:bool`,
  { indexes: [['placeId'], ['status']] }),
};

/** Hız sınırı sayaçları (store.data.rate: { "kullanıcı:işlem": [zaman, ...] }). */
export const RATE_TABLE = 'rate_limits';
/** Tekil ayarlar (seededAt, seedVersion ...) ve şemada tablosu olmayan beklenmedik koleksiyonlar. */
export const META_TABLE = 'meta';

export const SCHEMA_VERSION = 2;

/**
 * Puan defterine yalnızca kayıt eklenir: değiştirme her zaman, silme hesap durduğu sürece reddedilir.
 * Tek istisna hesap silme (KVKK): kullanıcı aynı işlemde silindiği için kayıtları da silinebilir.
 */
export const LEDGER_TRIGGERS = {
  ledger_no_update: `CREATE TRIGGER IF NOT EXISTS "ledger_no_update" BEFORE UPDATE ON "ledger"
BEGIN SELECT RAISE(ABORT, 'Puan defterindeki kayıt değiştirilemez; ters kayıt ekle.'); END;`,
  ledger_no_delete: `CREATE TRIGGER IF NOT EXISTS "ledger_no_delete" BEFORE DELETE ON "ledger"
WHEN EXISTS (SELECT 1 FROM "users" u WHERE u."id" = OLD."user_id")
BEGIN SELECT RAISE(ABORT, 'Puan defterindeki kayıt silinemez; ters kayıt ekle.'); END;`,
};

export const snake = (s) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
export const tableName = (collection) => snake(collection);
const q = (id) => `"${id}"`;

const SQL_TYPE = { text: 'TEXT', int: 'INTEGER', real: 'REAL', bool: 'INTEGER', json: 'TEXT' };

/** Tek bir sütunun tanımı (CREATE TABLE ve ALTER TABLE ADD COLUMN için). */
export function columnSql(def, isPk) {
  const c = snake(def.field);
  let s = `${q(c)} ${SQL_TYPE[def.type]}`;
  if (isPk) s += ' NOT NULL';
  if (def.type === 'bool') s += ` CHECK (${q(c)} IN (0, 1))`;
  if (def.type === 'json') s += ` CHECK (${q(c)} IS NULL OR json_valid(${q(c)}))`;
  return s;
}

/** Bütün şemayı kuran SQL (yalnızca yoksa oluşturur). */
export function schemaSql() {
  const { tables, rest } = schemaParts();
  return [...tables, ...rest].join('\n\n');
}

/**
 * Şema iki parça: önce tablolar, sonra indeksler ve görünümler. Eski bir veritabanında yeni sütunlar
 * (ALTER TABLE ile) tablolardan sonra, indekslerden önce eklenmeli; yoksa yeni sütundaki indeks kurulamaz.
 */
export function schemaParts() {
  const tables = [];
  const out = [];
  for (const [name, spec] of Object.entries(TABLES)) {
    const tn = tableName(name);
    const lines = spec.cols.map((d) => '  ' + columnSql(d, spec.pk.includes(d.field)));
    lines.push('  "seq" INTEGER NOT NULL');
    lines.push('  "extra" TEXT CHECK ("extra" IS NULL OR json_valid("extra"))');
    lines.push(`  PRIMARY KEY (${spec.pk.map((f) => q(snake(f))).join(', ')})`);
    for (const u of spec.unique || []) lines.push(`  UNIQUE (${u.map((f) => q(snake(f))).join(', ')})`);
    for (const c of spec.checks || []) lines.push(`  CHECK (${c})`);
    tables.push(`CREATE TABLE IF NOT EXISTS ${q(tn)} (\n${lines.join(',\n')}\n) STRICT;`);
    out.push(`CREATE INDEX IF NOT EXISTS ${q(`${tn}_seq`)} ON ${q(tn)} ("seq");`);
    for (const ix of spec.indexes || []) {
      const cols = ix.map(snake);
      out.push(`CREATE INDEX IF NOT EXISTS ${q(`${tn}_${cols.join('_')}`)} ON ${q(tn)} (${cols.map(q).join(', ')});`);
    }
  }
  tables.push(`CREATE TABLE IF NOT EXISTS ${q(RATE_TABLE)} (\n  "key" TEXT NOT NULL PRIMARY KEY,\n  "hits" TEXT NOT NULL CHECK (json_valid("hits"))\n) STRICT;`);
  tables.push(`CREATE TABLE IF NOT EXISTS ${q(META_TABLE)} (\n  "key" TEXT NOT NULL PRIMARY KEY,\n  "value" TEXT CHECK ("value" IS NULL OR json_valid("value"))\n) STRICT;`);

  // Rapor ve sunum için hazır görünümler. Uygulama bunları kullanmaz; puan her zaman defterden hesaplanır.
  out.push(`CREATE VIEW IF NOT EXISTS "v_user_points" AS
  SELECT u."id" AS user_id, u."first_name" || ' ' || u."last_name" AS name, u."dept",
         MAX(0, COALESCE(SUM(l."points"), 0)) AS points, COUNT(l."id") AS ledger_entries
  FROM "users" u LEFT JOIN "ledger" l ON l."user_id" = u."id"
  GROUP BY u."id";`);
  // Tanımı değiştiği için eski veritabanlarında yeniden kurulur. Eski etkinliklerin yoklaması yalnızca defterdedir.
  out.push('DROP VIEW IF EXISTS "v_event_attendance";');
  out.push(`CREATE VIEW "v_event_attendance" AS
  SELECT e."id" AS event_id, e."title", e."org", datetime(e."starts_at" / 1000, 'unixepoch', 'localtime') AS starts,
         e."capacity", (SELECT COUNT(*) FROM "rsvps" r WHERE r."event_id" = e."id") AS going,
         (SELECT COUNT(*) FROM (
            SELECT a."user_id" FROM "attendances" a WHERE a."event_id" = e."id" AND a."status" <> 'rejected'
            UNION SELECT l."user_id" FROM "ledger" l WHERE l."rule" = 'event_checkin' AND l."ref" = e."id")) AS checked_in
  FROM "events" e WHERE COALESCE(e."removed", 0) = 0;`);
  out.push(`CREATE VIEW IF NOT EXISTS "v_open_reports" AS
  SELECT r."target_type", r."target_id", COUNT(*) AS reports, MIN(datetime(r."created_at" / 1000, 'unixepoch', 'localtime')) AS first_report
  FROM "reports" r WHERE r."status" = 'open'
  GROUP BY r."target_type", r."target_id";`);
  out.push(...Object.values(LEDGER_TRIGGERS));
  return { tables, rest: out };
}
