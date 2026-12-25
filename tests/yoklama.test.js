import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fresh, codeFor, sha256 } from './helpers.js';
import { pointsOf } from '../server/core/ledger.js';
import { SqliteStore } from '../server/db/sqlite-store.js';
import { seed } from '../server/seed.js';
import { createService } from '../server/core/service.js';
import { sha256 as browserSha } from '../shared/sha256.js';
import { hmac, qrToken, codeFromScan, CODE_PERIOD, NET_MAX } from '../shared/checkin.js';

/*
 * Örnek veri: Elif (u2) Yazılım Kulübü görevlisidir.
 *   e1  büyük, 40 dk önce başladı, 5 saat sonra bitiyor, konum kontrolü açık
 *   e16 küçük, sürüyor
 */
const MIN = 60000, H = 60 * MIN;
const BIG = 'e1', SMALL = 'e16', OWNER = 'u2';
const at = (svc) => svc.getEvent(null, BIG).loc.at;
const enter = (x, uid, extra = {}, ctx = {}) => x.svc.checkin(uid, BIG, { code: codeFor(x.data, BIG, x.now()), ...extra }, ctx);
const leave = (x, uid, extra = {}, ctx = {}) => x.svc.checkin(uid, BIG, { code: codeFor(x.data, BIG, x.now(), 'cikis'), ...extra }, ctx);
const inside = (x) => ({ location: { at: at(x.svc), accuracy: 20 } });
const outside = (x) => ({ location: { at: [at(x.svc)[0] + 0.01, at(x.svc)[1]], accuracy: 20 } }); // ~1,1 km
const row = (x, uid) => x.data.attendances.find((r) => r.eventId === BIG && r.userId === uid);
const toEnd = (x) => x.advance(x.data.events.find((e) => e.id === BIG).endsAt - x.now() + 16 * MIN);
const toExit = (x) => x.advance(x.data.events.find((e) => e.id === BIG).endsAt - x.now() - 10 * MIN);
const entries = (x, uid, id = BIG) => x.data.ledger.filter((l) => l.userId === uid && l.ref === id);

/* ---------- kişisel QR ---------- */

test('HMAC, node:crypto ile aynı sonucu verir (sunucu ve tarayıcı özeti)', () => {
  for (const key of ['kısa anahtar', 'x'.repeat(100)]) {
    const want = createHmac('sha256', key).update('avlu:ğüş').digest('hex');
    assert.equal(hmac(key, 'avlu:ğüş', sha256), want);
    assert.equal(hmac(key, 'avlu:ğüş', browserSha), want);
  }
});

test('küçük etkinlik: okutulan QR doğrudan onaylı yoklama yazar, puan yazmaz', () => {
  const x = fresh();
  const before = pointsOf(x.data, 'u1');
  const r = x.svc.scanAttendee(OWNER, SMALL, { token: x.svc.myQr('u1').token });
  assert.equal(r.person.name, 'Deniz A.');
  const mine = x.svc.getEvent('u1', SMALL).mine.attendance;
  assert.equal(mine.status, 'approved');
  assert.equal(mine.posted, false);
  assert.equal(pointsOf(x.data, 'u1'), before);
});

test('süresi dolmuş QR reddedilir; tam değişirken okutulan 5 saniye daha geçerli', () => {
  const x = fresh(Math.floor(Date.now() / CODE_PERIOD) * CODE_PERIOD); // dilimin başı
  const { token } = x.svc.myQr('u1');
  x.advance(CODE_PERIOD + 6000);
  assert.throws(() => x.svc.scanAttendee(OWNER, SMALL, { token }), (e) => e.status === 400 && /süresi dolmuş/.test(e.message));
  const t2 = x.svc.myQr('u1').token;
  x.advance(CODE_PERIOD - 6000 + 2000);
  assert.equal(x.svc.scanAttendee(OWNER, SMALL, { token: t2 }).count, 1);
});

test('sahte ya da değiştirilmiş QR reddedilir', () => {
  const x = fresh();
  const good = x.svc.myQr('u1').token;
  const [p, , slot, mac] = good.split('.');
  const fakes = [
    `${p}.u4.${slot}.${mac}`,                         // başka kullanıcı, aynı imza
    `${p}.u1.${Number(slot) + 1}.${mac}`,             // ileri tarihli dilim, aynı imza
    good.slice(0, -1) + (good.endsWith('0') ? '1' : '0'),
    qrToken('tahmin-edilen-anahtar', 'u1', x.now(), sha256),
    '', null, { token: good }, 'https://ornek.com',
  ];
  for (const token of fakes) assert.throws(() => x.svc.scanAttendee(OWNER, SMALL, { token }), { status: 400 });
  assert.equal(x.data.attendances.filter((r) => r.eventId === SMALL).length, 0);
  assert.ok(!JSON.stringify([x.svc.me('u1'), x.svc.rules(), x.svc.exportData('u1')]).includes(x.data.qrSecret), 'anahtar sızdı');
});

test('QR yalnızca etkinlik sahibi tarafından ve küçük etkinlikte okutulur', () => {
  const x = fresh();
  const { token } = x.svc.myQr('u1');
  assert.throws(() => x.svc.scanAttendee('u4', SMALL, { token }), { status: 403 });
  assert.throws(() => x.svc.scanAttendee(null, SMALL, { token }), { status: 401 });
  assert.throws(() => x.svc.scanAttendee(OWNER, BIG, { token }), { status: 409 });
  assert.throws(() => x.svc.checkin('u1', SMALL, { code: codeFor(x.data, SMALL, x.now()) }), { status: 409 });
  assert.throws(() => x.svc.myQr(null), { status: 401 });
});

/* ---------- tek yoklama ---------- */

test('aynı öğrenci aynı etkinliğe ikinci kez yoklama veremez', () => {
  const x = fresh();
  x.svc.scanAttendee(OWNER, SMALL, { token: x.svc.myQr('u1').token });
  x.advance(CODE_PERIOD);
  assert.throws(() => x.svc.scanAttendee(OWNER, SMALL, { token: x.svc.myQr('u1').token }), { status: 409 });
  enter(x, 'u1');
  assert.throws(() => enter(x, 'u1'), { status: 409 });
  toExit(x);
  leave(x, 'u1');
  assert.throws(() => leave(x, 'u1'), { status: 409 });
  assert.equal(x.data.attendances.filter((r) => r.eventId === BIG && r.userId === 'u1').length, 1);
});

test('veritabanı da etkinlik ve kişi başına tek yoklamaya izin verir', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'avlu-yoklama-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const s = new SqliteStore(join(dir, 'a.db'), () => seed(Date.now(), sha256));
  s.data.attendances.push({ ...s.data.attendances[0], id: 'kopya' });
  assert.throws(() => s.flush(), /UNIQUE constraint failed: attendances.event_id, attendances.user_id/);
  s.data.attendances.pop();
  s.close();
});

/* ---------- etkinlik sahibi ---------- */

test('etkinlik sahibi kendi etkinliğinden puan alamaz', () => {
  const x = fresh();
  assert.throws(() => enter(x, OWNER), { status: 403 });
  assert.throws(() => x.svc.scanAttendee(OWNER, SMALL, { token: x.svc.myQr(OWNER).token }), { status: 403 });
  // Yoklamadan sonra kulübe görevli olan kişi de kesinleştirmede puan almaz
  enter(x, 'u4', inside(x));
  x.data.users.find((u) => u.id === 'u4').organizes = ['Yazılım Kulübü'];
  toEnd(x);
  x.svc.finalizeAttendance(OWNER, BIG);
  assert.equal(entries(x, 'u4').length, 0);
  assert.equal(row(x, 'u4').status, 'rejected');
});

test('sonuçları yalnızca etkinlik sahibi görür ve yönetir', () => {
  const x = fresh();
  enter(x, 'u1');
  toEnd(x);
  const id = row(x, 'u1').id;
  for (const who of ['u1', 'u3', 'u9']) {
    assert.throws(() => x.svc.attendance(who, BIG), { status: 403 });
    assert.throws(() => x.svc.decideAttendance(who, BIG, id, { action: 'approve' }), { status: 403 });
    assert.throws(() => x.svc.approveRestAttendance(who, BIG), { status: 403 });
    assert.throws(() => x.svc.finalizeAttendance(who, BIG), { status: 403 });
  }
  // Başka bir etkinliğin satırına kendi etkinliği üzerinden ulaşılamaz
  assert.throws(() => x.svc.decideAttendance(OWNER, SMALL, id, { action: 'approve' }), { status: 404 });
  assert.throws(() => x.svc.decideAttendance(OWNER, 'e17', id, { action: 'approve' }), { status: 404 });
});

/* ---------- giriş ve çıkış ---------- */

test('çıkış kodu son 20 dakikada açılır; öncesinde yanıtta yer almaz ve kabul edilmez', () => {
  const x = fresh();
  enter(x, 'u1');
  const c = x.svc.eventCode(OWNER, BIG);
  assert.ok(c.entry.code);
  assert.equal(c.exit.code, null);
  assert.throws(() => leave(x, 'u1'), { status: 400 });
  toExit(x);
  const c2 = x.svc.eventCode(OWNER, BIG);
  assert.notEqual(c2.exit.code, c2.entry.code);
  assert.equal(leave(x, 'u1').kind, 'cikis');
});

test('giriş yoklaması olmadan çıkış yoklaması verilemez', () => {
  const x = fresh();
  toExit(x);
  assert.throws(() => leave(x, 'u1'), { status: 409 });
});

test('yansıtılan QR adresinden kod okunur', () => {
  assert.equal(codeFromScan('https://avlu.example/etkinlikler/gece-kodlama?kod=7KQ2MX'), '7KQ2MX');
  assert.equal(codeFromScan('7kq 2mx'), '7KQ2MX');
  assert.equal(codeFromScan('https://ornek.com/baska'), null);
});

test('tam katılım bonusu yalnızca giriş ve çıkışın ikisi de varsa verilir', () => {
  const x = fresh();
  enter(x, 'u1', inside(x)); enter(x, 'u4', inside(x));
  toExit(x);
  leave(x, 'u1', inside(x));
  toEnd(x);
  x.svc.finalizeAttendance(OWNER, BIG);
  assert.deepEqual(entries(x, 'u1').map((l) => [l.rule, l.points]), [['event_checkin', 10], ['event_full', 5]]);
  assert.deepEqual(entries(x, 'u4').map((l) => [l.rule, l.points]), [['event_checkin', 10]]);
});

/* ---------- konum ---------- */

test('konum: içeride otomatik onay, verilmemiş ya da dışarıda onay bekler; koordinat saklanmaz', () => {
  const x = fresh();
  enter(x, 'u1', inside(x)); enter(x, 'u4'); enter(x, 'u5', outside(x));
  assert.deepEqual(['u1', 'u4', 'u5'].map((u) => [row(x, u).status, row(x, u).loc]), [['approved', 'icinde'], ['pending', 'verilmedi'], ['pending', 'disinda']]);
  assert.deepEqual(row(x, 'u5').flags, ['alan_disi']);
  assert.deepEqual(row(x, 'u4').flags, [], 'konum vermemek şüpheli sayılmaz');
  const dump = JSON.stringify([x.data.attendances, x.data.rate, x.data.notifications, x.data.ledger]);
  for (const v of [...inside(x).location.at, ...outside(x).location.at]) assert.ok(!dump.includes(String(v)), `koordinat saklandı: ${v}`);
  assert.throws(() => enter(x, 'u6', { location: { at: ['37', 29] } }), { status: 400 });
  // Belirsizliği alandan büyük bir konumla sonuç çıkarılmaz
  enter(x, 'u7', { location: { at: outside(x).location.at, accuracy: 3000 } });
  assert.equal(row(x, 'u7').loc, 'verilmedi');
});

test('istemcinin gönderdiği sonuç, puan ya da işaret alanları dikkate alınmaz', () => {
  const x = fresh();
  enter(x, 'u1', { status: 'approved', loc: 'icinde', auto: true, points: 500, flags: [], entryAt: 1, userId: 'u4' });
  const r = row(x, 'u1');
  assert.equal(r.status, 'pending'); assert.equal(r.loc, 'verilmedi'); assert.equal(r.points, undefined); assert.equal(r.entryAt, x.now());
  assert.equal(row(x, 'u4'), undefined);
});

test('konum vermeyen öğrenci onaylandığında aynı puanı alır', () => {
  const x = fresh();
  enter(x, 'u4', inside(x)); enter(x, 'u5');
  toExit(x);
  leave(x, 'u4', inside(x)); leave(x, 'u5');
  toEnd(x);
  x.svc.approveRestAttendance(OWNER, BIG);
  x.svc.finalizeAttendance(OWNER, BIG);
  const sum = (u) => entries(x, u).reduce((a, l) => a + l.points, 0);
  assert.equal(sum('u4'), 15);
  assert.equal(sum('u5'), sum('u4'));
});

/* ---------- şüpheli durumlar ---------- */

test('aynı cihazdan iki hesap: ikisi de işaretlenir, otomatik onay geri alınır', () => {
  const x = fresh();
  enter(x, 'u1', inside(x), { device: 'telefon-1' });
  assert.equal(row(x, 'u1').status, 'approved');
  enter(x, 'u4', inside(x), { device: 'telefon-1' });
  enter(x, 'u5', inside(x), { device: 'telefon-2' });
  for (const u of ['u1', 'u4']) { assert.deepEqual(row(x, u).flags, ['ayni_cihaz']); assert.equal(row(x, u).status, 'pending'); }
  assert.equal(row(x, 'u5').status, 'approved');
  assert.ok(!JSON.stringify(x.data.attendances).includes('telefon-1'), 'cihaz kimliği açık saklanmaz');
});

test('aynı ağdan kısa sürede çok yoklama işaretlenir; zamana yayılırsa işaretlenmez', () => {
  const run = (gap) => {
    const x = fresh();
    for (let i = 0; i < NET_MAX; i++) {
      x.data.users.push({ ...x.data.users[0], id: `k${i}`, demo: false });
      enter(x, `k${i}`, inside(x), { net: '193.140.1.1', device: `d${i}` });
      x.advance(gap);
    }
    return x.data.attendances.filter((r) => r.userId.startsWith('k') && r.flags.includes('ayni_ag')).length;
  };
  assert.equal(run(5000), NET_MAX);
  assert.equal(run(30000), 0);
});

test('giriş ile çıkış arası 5 dakikadan kısaysa işaretlenir', () => {
  const x = fresh();
  toExit(x);
  enter(x, 'u1', inside(x));
  x.advance(4 * MIN);
  leave(x, 'u1', inside(x));
  assert.deepEqual(row(x, 'u1').flags, ['kisa_sure']);
  assert.equal(row(x, 'u1').status, 'pending');
});

test('cihaz ve ağ izleri yoklama kapanınca silinir, işaretler kalır', () => {
  const x = fresh();
  enter(x, 'u1', {}, { device: 'a', net: '10.0.0.1' }); enter(x, 'u4', {}, { device: 'a', net: '10.0.0.1' });
  assert.ok(row(x, 'u1').entryDevice);
  toEnd(x);
  x.svc.settleAttendance();
  assert.equal(row(x, 'u1').entryDevice, undefined);
  assert.equal(row(x, 'u1').entryNet, undefined);
  assert.deepEqual(row(x, 'u1').flags, ['ayni_cihaz']);
});

/* ---------- kesinleştirme ---------- */

test('puanlar ancak kesinleştirmeden sonra, kimin neden onayladığıyla deftere işlenir', () => {
  const x = fresh();
  enter(x, 'u1', inside(x)); enter(x, 'u4');
  const n = x.data.ledger.length;
  assert.throws(() => x.svc.decideAttendance(OWNER, BIG, row(x, 'u4').id, { action: 'approve' }), { status: 409 }, 'etkinlik sürerken karar verilmez');
  toEnd(x);
  assert.throws(() => x.svc.finalizeAttendance(OWNER, BIG), { status: 409 }, 'bekleyen varken kesinleşmez');
  x.svc.decideAttendance(OWNER, BIG, row(x, 'u4').id, { action: 'approve' });
  assert.equal(x.data.ledger.length, n, 'onay tek başına puan yazmaz');
  const r = x.svc.finalizeAttendance(OWNER, BIG);
  assert.ok(r.finalizedAt);
  const [l1] = entries(x, 'u1'), [l4] = entries(x, 'u4');
  assert.equal(l1.approvedBy, OWNER); assert.equal(l1.eventId, BIG); assert.match(l1.reason, /otomatik/);
  assert.match(l4.reason, /Etkinlik sahibi yoklamayı onayladı/);
  // Ekran kilitlenir
  const size = x.data.ledger.length;
  assert.throws(() => x.svc.finalizeAttendance(OWNER, BIG), { status: 409 });
  assert.throws(() => x.svc.decideAttendance(OWNER, BIG, row(x, 'u4').id, { action: 'reject' }), { status: 409 });
  assert.throws(() => x.svc.approveRestAttendance(OWNER, BIG), { status: 409 });
  assert.equal(x.data.ledger.length, size);
});

test('reddedilen yoklama puan almaz; öğrenci sebebi görür, işaretleri görmez', () => {
  const x = fresh();
  enter(x, 'u1', outside(x));
  toEnd(x);
  x.svc.decideAttendance(OWNER, BIG, row(x, 'u1').id, { action: 'reject', reason: 'Salonda görmedim.' });
  x.svc.finalizeAttendance(OWNER, BIG);
  assert.equal(entries(x, 'u1').length, 0);
  assert.ok(!x.data.ledger.some((l) => l.userId === 'u1' && l.ref === 'first_event'));
  const mine = x.svc.getEvent('u1', BIG).mine;
  assert.equal(mine.attendance.status, 'rejected');
  assert.equal(mine.attendance.reason, 'Salonda görmedim.');
  assert.equal(mine.checkedIn, false);
  assert.ok(!JSON.stringify(x.svc.getEvent('u1', BIG)).includes('alan_disi'));
});

test('48 saatte kesinleştirilmezse yalnızca otomatik onaylılar işlenir, bekleyenler beklemede kalır', () => {
  const x = fresh();
  enter(x, 'u1', inside(x)); enter(x, 'u4'); enter(x, 'u5');
  toEnd(x);
  x.svc.settleAttendance();
  assert.ok(x.data.notifications.some((n) => n.userId === OWNER && n.link === '/yoklama/gece-kodlama'));
  x.svc.decideAttendance(OWNER, BIG, row(x, 'u5').id, { action: 'approve' });
  assert.equal(entries(x, 'u1').length, 0);
  x.advance(48 * H);
  x.svc.settleAttendance(); x.svc.settleAttendance();
  assert.equal(entries(x, 'u1').length, 1);
  assert.equal(entries(x, 'u1')[0].approvedBy, 'sistem');
  assert.equal(entries(x, 'u4').length, 0);
  assert.equal(entries(x, 'u5').length, 0, 'elle onaylanan, kesinleştirmeyi bekler');
  assert.equal(row(x, 'u4').status, 'pending');
  // İşlenmiş satır değiştirilemez; kalanlar sonradan kesinleştirilebilir, puan iki kez yazılmaz
  assert.throws(() => x.svc.decideAttendance(OWNER, BIG, row(x, 'u1').id, { action: 'reject' }), { status: 409 });
  x.svc.approveRestAttendance(OWNER, BIG);
  x.svc.finalizeAttendance(OWNER, BIG);
  for (const u of ['u1', 'u4', 'u5']) assert.equal(entries(x, u).length, 1);
});

test('özet sayıları ve satırlar', () => {
  const { svc } = fresh();
  const r = svc.attendance(OWNER, 'e17');
  assert.deepEqual(r.counts, { total: 7, auto: 2, pending: 5, flagged: 4, full: 4 });
  const zeynep = r.rows.find((y) => y.person.name === 'Zeynep A.');
  assert.equal(zeynep.method, 'giris_cikis'); assert.equal(zeynep.points, 15);
  assert.ok(!/"(u\d+|entryDevice|entryNet)"/.test(JSON.stringify(r)), 'kullanıcı kimliği ya da iz sızdı');
});

/* ---------- defter ---------- */

test('puan defterinde kayıt değiştirilemez ve silinemez; hesap silme ve demo yenileme çalışır', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'avlu-defter-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const s = new SqliteStore(join(dir, 'a.db'), () => seed(Date.now(), sha256));
  assert.throws(() => s.db.exec(`UPDATE ledger SET points = 999 WHERE user_id = 'u3'`), /değiştirilemez/);
  assert.throws(() => s.db.exec(`DELETE FROM ledger WHERE user_id = 'u3'`), /silinemez/);
  const svc = createService(s, { sha256 });
  s.data.users.find((u) => u.id === 'u3').demo = false;
  svc.deleteAccount('u3', { confirm: 'SİL' });
  s.flush();
  assert.equal(s.db.prepare(`SELECT COUNT(*) AS n FROM ledger WHERE user_id = 'u3'`).get().n, 0);
  s.replace(seed(Date.now() + 1000, sha256));
  assert.ok(s.db.prepare(`SELECT COUNT(*) AS n FROM ledger WHERE user_id = 'u3'`).get().n > 0);
  assert.throws(() => s.db.exec(`DELETE FROM ledger WHERE user_id = 'u3'`), /silinemez/);
  s.close();
});

/* ---------- oluşturma ---------- */

test('etkinlik önerisi: boyut zorunlu, yer ve yarıçap sunucuda denetlenir', () => {
  const x = fresh();
  const base = { title: 'Kampüs Kitap Değiş Tokuşu', category: 'Kültür', place: 'Kütüphane önü', summary: 'Okuduğun bir kitabı getir, başka bir kitapla değiştir.', startsAt: x.now() + 26 * H, endsAt: x.now() + 28 * H };
  const near = at(x.svc);
  assert.throws(() => x.svc.proposeEvent('u3', base), { status: 400 });
  assert.throws(() => x.svc.proposeEvent('u3', { ...base, size: 'kucuk', capacity: 80 }), { status: 400 });
  assert.throws(() => x.svc.proposeEvent('u3', { ...base, size: 'buyuk', loc: { at: [41, 29] } }), { status: 400 });
  assert.throws(() => x.svc.proposeEvent('u3', { ...base, size: 'buyuk', loc: { at: near }, radius: 99999 }), { status: 400 });
  const small = x.svc.proposeEvent('u3', { ...base, size: 'kucuk' });
  assert.equal(small.capacity, 40);
  const big = x.svc.proposeEvent('u3', { ...base, size: 'buyuk', loc: { at: near } });
  assert.equal(big.checkRadius, 150);
  x.data.users.find((u) => u.id === 'u7').roles = ['moderator'];
  const { eventSlug } = x.svc.decideEventProposal('u7', big.id, { action: 'publish' });
  const ev = x.svc.getEvent('u1', eventSlug);
  assert.equal(ev.attendance.size, 'buyuk'); assert.equal(ev.attendance.asksLocation, true); assert.equal(ev.loc.exact, true);
});
