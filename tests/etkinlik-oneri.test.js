import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, codeFor } from './helpers.js';
import { pointsOf } from '../server/core/ledger.js';

const H = 3600000;
const valid = (t) => ({
  title: 'Kampüs Kitap Değiş Tokuşu', category: 'Kültür', place: 'Kütüphane önü', org: 'Okuma Grubu',
  summary: 'Okuduğun bir kitabı getir, başka bir kitapla değiştir. Çay bizden.', startsAt: t + 26 * H, endsAt: t + 28 * H,
  capacity: 30, size: 'buyuk', art: { ink: 'green', shape: 'wave', word: 'kitap' },
});

test('etkinlik önermek 120 puan ister; giriş yoksa 401', () => {
  const { svc, now } = fresh();
  assert.throws(() => svc.proposeEvent(null, valid(now())), { status: 401 });
  assert.throws(() => svc.proposeEvent('u2', valid(now())), { status: 403 }); // Elif 80 puan
  const p = svc.proposeEvent('u3', valid(now()));
  assert.equal(p.status, 'pending');
  assert.equal(p.art.word, 'KİTAP');
  assert.equal(svc.myEventProposals('u3').length, 1);
});

test('öneri alanları doğrulanır', () => {
  const { svc, now } = fresh();
  const t = now();
  assert.throws(() => svc.proposeEvent('u3', { ...valid(t), startsAt: t + 10 * 60000, endsAt: t + H }), { status: 400 }); // çok yakın
  assert.throws(() => svc.proposeEvent('u3', { ...valid(t), endsAt: t + 25 * H }), { status: 400 }); // bitiş önce
  assert.throws(() => svc.proposeEvent('u3', { ...valid(t), endsAt: t + 40 * H }), { status: 400 }); // 12 saatten uzun
  assert.throws(() => svc.proposeEvent('u3', { ...valid(t), category: 'Parti' }), { status: 400 });
  assert.throws(() => svc.proposeEvent('u3', { ...valid(t), summary: 'Ayrıntı: www.ornek.com adresinde.' }), { status: 400 });
  assert.throws(() => svc.proposeEvent('u3', { ...valid(t), capacity: 1 }), { status: 400 });
  // hatalı denemeler günlük hakkı tüketmez
  svc.proposeEvent('u3', valid(t));
});

test('öneri takvimde görünmez; moderatör yayımlayınca görünür, kendi önerisine karar veremez', () => {
  const { svc, data, now } = fresh();
  const p = svc.proposeEvent('u3', valid(now()));
  assert.ok(!svc.listEvents(null).some((e) => e.title === p.title));
  assert.throws(() => svc.decideEventProposal('u3', p.id, { action: 'publish' }), { status: 403 }); // Mert kendi önerisi
  assert.throws(() => svc.decideEventProposal('u2', p.id, { action: 'publish' }), { status: 403 }); // moderatör değil
  // ikinci bir moderatör
  data.users.find((u) => u.id === 'u7').roles = ['moderator'];
  assert.ok(svc.modEvents('u7').some((x) => x.id === p.id && !x.isMine));
  assert.ok(svc.modEvents('u7').some((x) => x.id === 'ep1' && x.isMine)); // örnek veride Emre'nin önerisi
  const r = svc.decideEventProposal('u7', p.id, { action: 'publish' });
  const ev = svc.listEvents(null).find((e) => e.slug === r.eventSlug);
  assert.ok(ev);
  assert.equal(ev.proposed, true);
  assert.equal(ev.proposer.name, 'Mert D.');
  assert.equal(ev.organizerIds, undefined);
  assert.equal(ev.checkinSecret, undefined);
  assert.equal(svc.getEvent('u3', ev.id).canManage, true);
  assert.equal(svc.myEventProposals('u3')[0].eventSlug, ev.slug);
  assert.throws(() => svc.decideEventProposal('u7', p.id, { action: 'reject', note: 'Tekrar' }), { status: 409 });
});

test('ret nedeni zorunlu ve öneren görür', () => {
  const { svc, data, now } = fresh();
  data.users.find((u) => u.id === 'u7').roles = ['moderator'];
  const p = svc.proposeEvent('u3', valid(now()));
  assert.throws(() => svc.decideEventProposal('u7', p.id, { action: 'reject' }), { status: 400 });
  svc.decideEventProposal('u7', p.id, { action: 'reject', note: 'Yer ve saat belirsiz.' });
  const mine = svc.myEventProposals('u3')[0];
  assert.equal(mine.status, 'rejected');
  assert.equal(mine.decisionNote, 'Yer ve saat belirsiz.');
});

test('öneren kodu görür ama kendi etkinliğinden puan alamaz; kaldırılan etkinliğin yoklama puanları geri alınır', () => {
  const { svc, data, now, advance } = fresh();
  data.users.find((u) => u.id === 'u7').roles = ['moderator'];
  const p = svc.proposeEvent('u3', valid(now()));
  const { eventSlug } = svc.decideEventProposal('u7', p.id, { action: 'publish' });
  const id = data.events.find((e) => e.slug === eventSlug).id;
  advance(26 * H + 5 * 60000); // etkinlik başladı
  assert.ok(svc.eventCode('u3', id).entry.code);
  assert.throws(() => svc.eventCode('u2', id), { status: 403 });
  const code = codeFor(data, id, now());
  assert.throws(() => svc.checkin('u3', id, { code }), { status: 403 });
  const before = pointsOf(data, 'u1');
  svc.checkin('u1', id, { code });
  advance(2 * H);
  svc.approveRestAttendance('u3', id);
  svc.finalizeAttendance('u3', id);
  assert.equal(pointsOf(data, 'u1'), before + 10 + 10); // katılım ve ilk etkinlik görevi
  // şikâyet ve kaldırma
  svc.createReport('u2', { targetType: 'event', targetId: id, reason: 'yaniltici' });
  const q = svc.modQueue('u7').queue.find((x) => x.targetType === 'event');
  assert.equal(q.atStake.length, 1); // u1'in yoklama puanı (görev puanı içerikten değil)
  svc.modResolve('u7', 'event', id, 'remove');
  assert.equal(pointsOf(data, 'u1'), before + 10); // yalnızca ilk etkinlik görevi kalır
  assert.ok(!svc.listEvents(null).some((e) => e.id === id));
  assert.throws(() => svc.getEvent(null, eventSlug), { status: 404 });
  assert.throws(() => svc.rsvp('u2', id), { status: 404 });
});

test('kulüp etkinliği şikâyetle kaldırılamaz', () => {
  const { svc } = fresh();
  assert.throws(() => svc.createReport('u1', { targetType: 'event', targetId: 'e1', reason: 'diger' }), { status: 404 });
});

test('aynı anda en fazla 3 bekleyen öneri', () => {
  const { svc, now } = fresh();
  for (let i = 0; i < 3; i++) svc.proposeEvent('u3', { ...valid(now()), title: `Kitap Değiş Tokuşu ${i + 1}` });
  assert.throws(() => svc.proposeEvent('u3', valid(now())), { status: 409 });
});
