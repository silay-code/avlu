import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventIcs } from '../src/lib/ics.js';

test('takvim dosyası: UTC saatler, kaçış, satır katlama ve hatırlatma', () => {
  const ics = eventIcs({ id: 'e9', title: 'Münazara; Çeyrek Final, 2. tur', place: 'Hukuk Fakültesi, Konferans Salonu', org: 'Münazara Kulübü',
    summary: 'Önerge son anda açıklanacak. '.repeat(5), startsAt: Date.UTC(2026, 11, 4, 15, 0), endsAt: Date.UTC(2026, 11, 4, 18, 0) },
  { url: 'https://avlu.test/etkinlikler/munazara', now: Date.UTC(2026, 10, 26) });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.match(ics, /DTSTART:20261204T150000Z\r\n/);
  assert.match(ics, /DTEND:20261204T180000Z\r\n/);
  assert.ok(ics.includes('SUMMARY:Münazara' + String.fromCharCode(92) + '; Çeyrek Final' + String.fromCharCode(92) + ', 2. tur'));
  assert.match(ics, /TRIGGER:-PT1H/);
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, line);
  assert.ok(ics.includes('\r\n '), 'uzun açıklama katlanmalı');
});
