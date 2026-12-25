import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { portalStop } from '../shared/portal.js';

const stops = JSON.parse(readFileSync(new URL('../kampusler/denizli/transit.json', import.meta.url), 'utf8')).stops;
const byCode = (c) => stops.find((s) => s.code === c);

test('portal: sayfası olan durak kendi sayfasına gider', () => {
  assert.deepEqual(portalStop(byCode('532')), { url: 'https://ulasim.denizli.bel.tr/akilli-durak/532', exact: true });
});

test('portal: sayfası olmayan ya da numarasız durak 404 yerine en yakın durak sayfasına gider', () => {
  const near = { url: 'https://ulasim.denizli.bel.tr/en-yakin-durak', exact: false };
  assert.deepEqual(portalStop(byCode('129')), near);
  assert.deepEqual(portalStop({ code: null, at: [37.74, 29.09] }), near);
});

test('portal: başka şehirdeki aynı numaralı durak Denizli portalına gönderilmez', () => {
  assert.equal(portalStop({ code: '532', at: [41.01, 28.97] }), null);
});

test('portal: Denizli duraklarının çoğunun kendi sayfası var', () => {
  assert.ok(stops.filter((s) => portalStop(s)?.exact).length > 1300);
});
