import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RULES, Game } from '../js/engine.js';
import { botAnnounce, botPflicht, botPlay } from '../js/bot.js';
import { leereStatistik, rundeZaehlen, statistikPruefen, zaehlenderPlatz } from '../js/statistik.js';

function seeded(seed) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 2 ** 32;
  };
}

// Fertige Ansicht mit frei gesetztem Ergebnis.
function fertig({ winner = 0, declarerTeam = 0, seat = 0, game = 'muck', points = [70, 50], tricks = [4, 2], wer = [], over = {}, rules = {} } = {}) {
  return {
    phase: 'fertig',
    rules: { ...structuredClone(DEFAULT_RULES), ...rules },
    contract: { seat, game, level: 0 },
    kontra: { stufe: wer.length, wer },
    result: {
      winner, declarerTeam, declarerWins: winner === declarerTeam, game, level: 0, points, tricks,
      ungewertet: false, bobblEnded: false, haengerEnded: false, ...over,
    },
  };
}

test('Gewonnene eigene Ansage mit Schneider und Kontra', () => {
  const s = rundeZaehlen(leereStatistik(), fertig({ points: [95, 25], wer: [1, 2] }), 2);
  assert.equal(s.runden, 1);
  assert.equal(s.gewonnen, 1);
  assert.equal(s.verloren, 0);
  assert.deepEqual(s.spiele.muck, { gespielt: 0, gewonnen: 0 }, 'Partner hat angesagt, nicht Platz 2');
  assert.deepEqual(s.schneider, { gewonnen: 1, verloren: 0 });
  assert.deepEqual(s.kontra, { gesagt: 1, gewonnen: 1 });
  const selbst = rundeZaehlen(leereStatistik(), fertig({ points: [95, 25] }), 0);
  assert.deepEqual(selbst.spiele.muck, { gespielt: 1, gewonnen: 1 });
});

test('Verlorenes Spiel aus Sicht der Gegner, Schwarz und Bobbl', () => {
  const v = fertig({ winner: 1, declarerTeam: 1, seat: 1, game: 'wenz', points: [0, 120], tricks: [0, 6], over: { bobblEnded: true } });
  const s = rundeZaehlen(leereStatistik(), v, 0);
  assert.equal(s.verloren, 1);
  assert.deepEqual(s.schwarz, { gewonnen: 0, verloren: 1 });
  assert.deepEqual(s.schneider, { gewonnen: 0, verloren: 0 }, 'Schwarz zählt nicht zusätzlich als Schneider');
  assert.deepEqual(s.bobbl, { gewonnen: 0, verloren: 1 });
  assert.deepEqual(s.spiele.wenz, { gespielt: 0, gewonnen: 0 });
  // Schwarz ohne Hausregel: dann Schneider, ohne beide nichts.
  const ohne = rundeZaehlen(leereStatistik(), { ...v, rules: { ...v.rules, schwarz: { enabled: false } } }, 0);
  assert.deepEqual(ohne.schneider, { gewonnen: 0, verloren: 1 });
});

test('Geld nur bei „um Geld“ und nur beim entschiedenen Bobbl bzw. Hänger', () => {
  const geld = { geld: { art: 'bobbl', cent: 50 } };
  let s = rundeZaehlen(leereStatistik(), fertig({ rules: geld }), 0);
  assert.equal(s.geldCent, 0);
  assert.equal(s.geldRunden, 1);
  s = rundeZaehlen(s, fertig({ rules: geld, over: { bobblEnded: true } }), 1);
  assert.equal(s.geldCent, -50);
  s = rundeZaehlen(s, fertig({ rules: { haenger: true, geld: { art: 'haenger', cent: 200 } }, over: { bobblEnded: true, haengerEnded: true } }), 0);
  assert.equal(s.geldCent, 150);
  assert.deepEqual(s.haenger, { gewonnen: 1, verloren: 0 });
  const ohne = rundeZaehlen(leereStatistik(), fertig({ over: { bobblEnded: true } }), 0);
  assert.equal(ohne.geldRunden, 0);
});

test('60:60 beim Pflichtspiel zählt nur als nicht gewertete Runde', () => {
  const s = rundeZaehlen(leereStatistik(), fertig({ points: [60, 60], wer: [1], over: { ungewertet: true, pflicht: true } }), 0);
  assert.equal(s.runden, 1);
  assert.equal(s.ungewertet, 1);
  assert.equal(s.gewonnen + s.verloren, 0);
  assert.equal(s.kontra.gesagt, 0);
});

test('Nicht fertige Runden, Zuschauer und ungültige Plätze zählen nicht', () => {
  const leer = leereStatistik();
  assert.deepEqual(rundeZaehlen(leer, { ...fertig(), phase: 'spiel' }, 0), leer);
  assert.deepEqual(rundeZaehlen(leer, fertig(), null), leer);
  assert.deepEqual(rundeZaehlen(leer, fertig(), 4), leer);
  assert.deepEqual(rundeZaehlen(leer, null, 0), leer);
});

test('Wer zählt: allein am Gerät, Gastgeber, Gast – nicht bei mehreren Menschen oder Zuschauern', () => {
  assert.equal(zaehlenderPlatz('local', ['human', 'bot', 'bot', 'bot'], null), 0);
  assert.equal(zaehlenderPlatz('local', ['bot', 'bot', 'human', 'bot'], null), 2);
  assert.equal(zaehlenderPlatz('local', ['human', 'human', 'bot', 'bot'], null), null);
  assert.equal(zaehlenderPlatz('host', ['human', 'human', 'bot', 'bot'], 0), 0);
  assert.equal(zaehlenderPlatz('host', null, 2), 2);
  assert.equal(zaehlenderPlatz('host', null, null), null);
  assert.equal(zaehlenderPlatz('guest', null, 3), 3);
  assert.equal(zaehlenderPlatz('guest', null, null), null);
});

test('Kaputte oder alte Daten führen zu einer gültigen Statistik', () => {
  for (const roh of [null, 'x', 42, [], { v: 0, runden: 5 }, { v: 2, runden: 5 }]) {
    assert.deepEqual(statistikPruefen(roh), leereStatistik());
  }
  const s = statistikPruefen({
    v: 1, runden: -3, gewonnen: 2.5, verloren: '7', geldCent: -120,
    spiele: { muck: { gespielt: 2, gewonnen: 9 }, wenz: null }, kontra: { gesagt: 1, gewonnen: 4 }, bobbl: 'kaputt',
  });
  assert.equal(s.runden, 0);
  assert.equal(s.gewonnen, 0);
  assert.equal(s.verloren, 0);
  assert.equal(s.geldCent, -120);
  assert.deepEqual(s.spiele.muck, { gespielt: 2, gewonnen: 2 });
  assert.deepEqual(s.spiele.wenz, { gespielt: 0, gewonnen: 0 });
  assert.deepEqual(s.kontra, { gesagt: 1, gewonnen: 1 });
  assert.deepEqual(s.bobbl, { gewonnen: 0, verloren: 0 });
  // Die Eingabe bleibt unverändert (reine Funktion).
  const roh = { v: 1, runden: 1 };
  rundeZaehlen(roh, fertig(), 0);
  assert.equal(roh.runden, 1);
});

test('Echte Runden: Summen passen, jede Runde zählt einmal', () => {
  let s = leereStatistik();
  let n = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const g = new Game(DEFAULT_RULES, ['A', 'B', 'C', 'D'], { dealer: seed % 4, rng: seeded(seed * 7919) });
    for (let guard = 0; g.phase !== 'fertig' && guard < 200; guard++) {
      const seat = g.turnSeat;
      if (g.phase === 'ansage') {
        const a = g.pflichtWahl === seat ? botPflicht(g, seat) : botAnnounce(g, seat);
        g.announce(seat, a ? a.game : null, a ? a.level : 0);
      } else if (g.kontra.frage) g.kontraGut(seat);
      else g.play(seat, botPlay(g, seat));
    }
    if (g.phase !== 'fertig') continue; // eingeworfen bis zur Grenze: keine fertige Runde
    s = rundeZaehlen(s, JSON.parse(JSON.stringify(g.view(seed % 4))), seed % 4);
    n++;
  }
  assert.ok(n > 20);
  assert.equal(s.runden, n);
  assert.equal(s.gewonnen + s.verloren + s.ungewertet, n);
  const eigene = Object.values(s.spiele).reduce((a, sp) => a + sp.gespielt, 0);
  assert.ok(eigene > 0 && eigene < n);
});
