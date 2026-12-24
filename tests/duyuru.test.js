import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from './helpers.js';

const DAY = 86400000;
const body = (t) => ({ title: 'Kütüphane hafta sonu açık', body: 'Final haftası boyunca merkez kütüphane cumartesi ve pazar 09.00 ile 22.00 arası açık.', category: 'Kütüphane', importance: 'onemli', until: t + 10 * DAY });

test('duyuruyu yalnızca yayıncı rolü yayımlar; birim adıyla görünür, takip edenlere bildirim gider', () => {
  const { svc, now } = fresh();
  assert.throws(() => svc.createAnnouncement('u2', body(now())), { status: 403 });
  assert.throws(() => svc.createAnnouncement(null, body(now())), { status: 401 });
  svc.setFollows('u1', ['Kütüphane', 'Burs']);
  const a = svc.createAnnouncement('u3', body(now()));
  assert.equal(a.source, 'Öğrenci Konseyi');
  assert.equal(a.canManage, true);
  assert.equal(a.publishedBy, undefined);
  assert.ok(svc.listAnnouncements(null).some((x) => x.id === a.id && !x.canManage));
  assert.match(svc.notifications('u1').items[0].text, /Yeni duyuru \(Kütüphane\)/);
  assert.equal(svc.notifications('u3').items.some((n) => n.text.includes(a.title)), false); // yayımlayan kendine bildirim almaz
});

test('duyuru alanları doğrulanır; düzenleme ve kaldırma yalnızca yayımlayan birime açık', () => {
  const { svc, data, now } = fresh();
  const t = now();
  assert.throws(() => svc.createAnnouncement('u3', { ...body(t), importance: 'acil' }), { status: 400 });
  assert.throws(() => svc.createAnnouncement('u3', { ...body(t), until: t - 1000 }), { status: 400 });
  const a = svc.createAnnouncement('u3', body(t));
  // başka birimden bir yayıncı
  Object.assign(data.users.find((u) => u.id === 'u7'), { roles: ['duyuru_yayinci'], publishesAs: 'Kütüphane Daire Başkanlığı' });
  assert.throws(() => svc.updateAnnouncement('u7', a.id, body(t)), { status: 403 });
  assert.throws(() => svc.updateAnnouncement('u3', 'a1', body(t)), { status: 403 }); // Öğrenci İşleri'nin duyurusu
  const e = svc.updateAnnouncement('u3', a.id, { ...body(t), title: 'Kütüphane hafta sonu da açık' });
  assert.equal(e.title, 'Kütüphane hafta sonu da açık');
  svc.removeAnnouncement('u3', a.id);
  assert.ok(!svc.listAnnouncements(null).some((x) => x.id === a.id));
});
