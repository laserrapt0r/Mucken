// Reserve-Stand für den Gastgeberwechsel: nur mit der richtigen Kiste lesbar, Stücke setzen sich zusammen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ReserveSammler, neueKiste, reserveLesen, reservePacken, stuecke, STUECK } from '../js/reserve.js';

test('Reserve: packen, stückeln, sammeln, lesen', async () => {
  const kiste = neueKiste();
  const stand = { v: 1, text: 'x'.repeat(50000), zufall: [...crypto.getRandomValues(new Uint8Array(20000))] };
  const text = await reservePacken(stand, kiste);
  const teile = stuecke(text);
  assert.ok(teile.every((t) => t.length <= STUECK));
  const s = new ReserveSammler();
  let fertig = null;
  // Reihenfolge egal, doppelte Stücke stören nicht
  for (const i of [...teile.keys()].reverse()) fertig = s.nimm({ id: 7, i, n: teile.length, teil: teile[i] }) ?? fertig;
  assert.equal(fertig, text);
  assert.deepEqual(await reserveLesen(fertig, kiste), stand);
});

test('Reserve: falsche Kiste oder veränderter Text scheitern', async () => {
  const kiste = neueKiste();
  const text = await reservePacken({ hand: ['EO', 'GU'] }, kiste);
  await assert.rejects(reserveLesen(text, neueKiste()));
  const kaputt = text.slice(0, 20) + (text[20] === 'A' ? 'B' : 'A') + text.slice(21);
  await assert.rejects(reserveLesen(kaputt, kiste));
  await assert.rejects(reserveLesen(text, 'kurz'));
});

test('Reserve: Sammler prüft die Stücke', () => {
  const s = new ReserveSammler();
  assert.equal(s.nimm({ id: 1, i: 0, n: 0, teil: 'z' }), null);
  assert.equal(s.nimm({ id: 1, i: 2, n: 2, teil: 'z' }), null);
  assert.equal(s.nimm({ id: 1, i: 0, n: 99, teil: 'z' }), null);
  assert.equal(s.nimm({ id: 1, i: 0, n: 1, teil: 'z<b>' }), null);
  assert.equal(s.nimm({ id: 1, i: 0, n: 1, teil: 'zAbC' }), 'zAbC');
});
