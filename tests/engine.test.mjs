import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RULES, Game, announceRank, cardId, cardPoints, checkView, fullDeck, sinnvolleRangfolge, isTrump, legalCards,
  parseCard, sortHand, strength, trickWinner, validateRules, orderOptions,
} from '../js/engine.js';
import { botAnnounce, botPflicht, botPlay, botDouble } from '../js/bot.js';

const rules = (over = {}) => structuredClone({ ...DEFAULT_RULES, ...over });
const c = (id) => parseCard(id);

// Deterministischer Zufall für reproduzierbare Tests.
function seeded(seed) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 2 ** 32;
  };
}

// Setzt Hände fest, damit Szenarien exakt prüfbar sind.
function gameWithHands(hands, over = {}, dealer = 3) {
  const g = new Game(rules(over), ['A', 'B', 'C', 'D'], { dealer, rng: seeded(7) });
  g.hands = hands.map((h) => h.slice()); // Karten sind bereits Objekte aus c()
  return g;
}

// Werte-Tabelle in der Reihenfolge der Quelle: normal gew./Schn./Schw., Schneider Schn./Schw., Schwarz Schw.
const werte = (n0, n1, n2, s1, s2, w2) => ({ normal: [n0, n1, n2], schneider: [s1, s2], schwarz: [w2] });
// Spielt eine Runde mit festem Ausgang ab: Ansage, Augen und Stiche je Paar (Ansager auf Platz 0).
function ausgang({ over = {}, game = 'muck', level = 0, points, tricks, kontra = 0, einwuerfe = 0, pflicht = false }) {
  const g = gameWithHands([[c('EO')], [c('E9')], [c('GO')], [c('G9')]], over);
  g.einwuerfe = einwuerfe;
  g.contract = { seat: 0, game, level, ...(pflicht ? { pflicht: true } : {}) };
  g.phase = 'spiel';
  g.kontra = { stufe: kontra, wer: [1, 0, 3, 2].slice(0, kontra), frage: null };
  g.points = points;
  g.tricks = tricks;
  g.finish();
  return g;
}

test('Deck: 24 Karten, 120 Augen insgesamt', () => {
  const deck = fullDeck();
  assert.equal(deck.length, 24);
  assert.equal(new Set(deck.map(cardId)).size, 24);
  assert.equal(cardPoints(deck), 120);
});

test('Muck: Ober, Unter und alle Herz-Karten sind Trümpfe', () => {
  const trumps = fullDeck().filter((x) => isTrump(x, 'muck'));
  assert.equal(trumps.length, 12);
  assert.ok(isTrump(c('HA'), 'muck'));
  assert.ok(isTrump(c('H9'), 'muck'));
  assert.ok(!isTrump(c('EA'), 'muck'));
  assert.ok(!isTrump(c('E9'), 'muck'));
});

test('Wenz: nur Unter sind Trümpfe, Herz ist normale Farbe', () => {
  const trumps = fullDeck().filter((x) => isTrump(x, 'wenz'));
  assert.deepEqual(trumps.map(cardId).sort(), ['EU', 'GU', 'HU', 'SU']);
  assert.ok(!isTrump(c('HA'), 'wenz'));
});

test('Geier: nur Ober sind Trümpfe', () => {
  const trumps = fullDeck().filter((x) => isTrump(x, 'geier'));
  assert.deepEqual(trumps.map(cardId).sort(), ['EO', 'GO', 'HO', 'SO']);
});

test('Trumpfrangfolge im Muck: Eichel-Ober oben, Herz-9 unten', () => {
  assert.ok(strength(c('EO'), 'muck') > strength(c('GO'), 'muck'));
  assert.ok(strength(c('SU'), 'muck') > strength(c('HA'), 'muck'));
  assert.ok(strength(c('HA'), 'muck') > strength(c('H9'), 'muck'));
});

test('Stich: höchster Trumpf gewinnt, sonst höchste Karte der angespielten Farbe', () => {
  const plays = [
    { seat: 0, card: c('EA') },
    { seat: 1, card: c('E9') },
    { seat: 2, card: c('SA') }, // Fremdfarbe, zählt nicht
    { seat: 3, card: c('EK') },
  ];
  // Angespielt Eichel-Ass: EA (Seat 0) ist die höchste Eichel, Seat 3 hat nur EK.
  assert.equal(trickWinner(plays, 'wenz'), 0);
  const withTrump = [...plays.slice(0, 2), { seat: 2, card: c('SU') }, { seat: 3, card: c('EA') }];
  assert.equal(trickWinner(withTrump, 'wenz'), 2);
});

test('Bedienpflicht: angespielte Trumpffarbe muss bedient werden', () => {
  const hand = [c('EO'), c('E9'), c('SA')];
  // Muck: Eichel-Ober ist Trumpf, angespielt Trumpf -> nur Trümpfe erlaubt
  assert.deepEqual(legalCards(hand, c('GO'), 'muck').map(cardId), ['EO']);
  // Muck: angespielt Eichel-Ass (Nicht-Trumpf) -> Eichel bedienen (E9 ist Eichel, EO aber Trumpf)
  assert.deepEqual(legalCards(hand, c('EA'), 'muck').map(cardId), ['E9']);
  // Keine Eichel-Karte mehr: frei
  assert.equal(legalCards([c('SA')], c('EA'), 'muck').length, 1);
});

test('Wenz: Eichel-Ober ist normale Eichel-Karte und muss bei Eichel bedient werden', () => {
  const hand = [c('EO'), c('EU'), c('H9')];
  assert.deepEqual(legalCards(hand, c('EA'), 'wenz').map(cardId).sort(), ['EO']);
});

test('Partie: 4 Spieler je 6 Karten, Vorhand ist links vom Geber', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 0, rng: seeded(1) });
  assert.deepEqual(g.hands.map((h) => h.length), [6, 6, 6, 6]);
  assert.equal(g.vorhand, 1);
  assert.equal(g.turnSeat, 1);
});

test('Ansage: Vorhand beginnt, nur höhere Ansagen gültig', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 0, rng: seeded(2) });
  g.announce(1, 'wenz');
  assert.throws(() => g.announce(2, 'wenz'), /über/);
  g.announce(2, 'muck');
  g.announce(3, null);
  g.announce(0, null);
  // Überboten: neue Ansagerunde ab der Vorhand
  assert.equal(g.phase, 'ansage');
  assert.equal(g.turnSeat, 1);
  g.announce(1, null); // dritter „weiter“ nach Muck: Platz 2 wird nicht noch einmal gefragt
  assert.equal(g.phase, 'spiel');
  assert.equal(g.contract.game, 'muck');
  assert.equal(g.contract.seat, 2);
});

test('Ansage: Wer die höchste Ansage hält, wird nach drei „weiter“ nicht noch einmal gefragt', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(3) });
  g.announce(0, 'wenz');
  g.announce(1, null);
  g.announce(2, null);
  g.announce(3, 'muck'); // überbietet am Ende der Runde → neue Runde ab der Vorhand
  assert.equal(g.phase, 'ansage');
  assert.equal(g.turnSeat, 0);
  g.announce(0, null);
  g.announce(1, null);
  g.announce(2, null);
  assert.equal(g.phase, 'spiel', 'nach drei „weiter“ steht die Ansage sofort');
  assert.deepEqual({ seat: g.contract.seat, game: g.contract.game }, { seat: 3, game: 'muck' });
});

test('Ansage ohne Überbieten: nach einer Runde steht die Ansage', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 0, rng: seeded(12) });
  g.announce(1, 'muck');
  g.announce(2, null);
  g.announce(3, null);
  g.announce(0, null);
  assert.equal(g.phase, 'spiel');
  assert.equal(g.contract.seat, 1);
});

test('Ansage: Schneider/Schwarz nur wenn aktiviert', () => {
  const g = new Game(rules({ schneider: { enabled: false } }), ['A', 'B', 'C', 'D'], { dealer: 0, rng: seeded(3) });
  assert.throws(() => g.announce(1, 'muck', 1), /Schneider/);
});

test('Ansage-Rang: Stufe vor Spiel – Schneider-Wenz über normalem Muck', () => {
  const r = rules({ order: ['wenz', 'muck'] });
  const g = new Game(r, ['A', 'B', 'C', 'D'], { dealer: 0, rng: seeded(4) });
  g.announce(1, 'wenz', 0);
  g.announce(2, 'wenz', 1); // Schneider-Wenz über Wenz
  assert.throws(() => g.announce(3, 'wenz', 0), /über/);
  assert.throws(() => g.announce(3, 'muck', 0), /über/); // normaler Muck unter Schneider-Wenz
  g.announce(3, 'muck', 1); // Schneider-Muck über Schneider-Wenz
  g.announce(0, null);
  // überboten -> neue Runde; nach drei „weiter“ (0, 1, 2) gilt Schneider-Muck, Platz 3 wird nicht gefragt
  for (const s of [1, 2]) g.announce(s, null);
  assert.equal(g.phase, 'spiel');
  assert.equal(g.contract.game, 'muck');
  assert.equal(g.contract.level, 1);
});

test('Ansagerang: Schwarz-Wenz über Schneider-Muck', () => {
  const r = rules({ order: ['wenz', 'muck'] });
  assert.ok(announceRank(r, 'wenz', 2) > announceRank(r, 'muck', 1));
  assert.ok(announceRank(r, 'muck', 0) > announceRank(r, 'wenz', 0));
});

test('Einwurf verdoppelt den Wert, höchstens 16-fach', () => {
  const g = gameWithHands([[c('EO')], [c('E9')], [c('GO')], [c('G9')]], { einwurfVerdoppelt: true });
  g.einwuerfe = 2;
  g.contract = { seat: 0, game: 'wenz', level: 0 };
  g.phase = 'spiel';
  g.points = [70, 50];
  g.tricks = [4, 2];
  g.finish();
  assert.equal(g.result.value, 2 * 4);
  const h = gameWithHands([[c('EO')], [c('E9')], [c('GO')], [c('G9')]], { einwurfVerdoppelt: true });
  h.einwuerfe = 20;
  h.contract = { seat: 0, game: 'wenz', level: 0 };
  h.phase = 'spiel';
  h.points = [70, 50];
  h.tricks = [4, 2];
  h.finish();
  assert.equal(h.result.value, 2 * 16);
  assert.doesNotThrow(() => checkView(JSON.parse(JSON.stringify({ ...h.view(0), phase: 'fertig' }))));
});

test('Mehr Ansage bringt nie weniger: Schwarz angesagt >= Schneider angesagt >= normal', () => {
  const values = (over) => {
    const out = {};
    for (const [key, level] of [['normal', 0], ['schneider', 1], ['schwarz', 2]]) {
      const g = gameWithHands([[c('EO')], [c('E9')], [c('GO')], [c('G9')]], over);
      g.contract = { seat: 0, game: 'muck', level };
      g.phase = 'spiel';
      g.points = [120, 0];
      g.tricks = [6, 0];
      g.finish();
      out[key] = g.result.value;
    }
    return out;
  };
  for (const over of [{}, { games: { ...DEFAULT_RULES.games, muck: { enabled: true, werte: werte(1, 1, 1, 1, 1, 1) } } }]) {
    const v = values(over);
    assert.ok(v.schneider >= v.normal, JSON.stringify(v));
    assert.ok(v.schwarz >= v.schneider, JSON.stringify(v));
  }
});

test('validateRules: Mehr erreicht oder mehr angesagt darf nie weniger zählen', () => {
  const mit = (w) => rules({ games: { ...DEFAULT_RULES.games, muck: { enabled: true, werte: w } } });
  assert.deepEqual(validateRules(mit(werte(3, 4, 5, 5, 6, 10))), []);
  assert.match(validateRules(mit(werte(3, 2, 5, 5, 6, 10))).join(), /nie weniger/, 'Schneider erreicht < gewonnen');
  assert.match(validateRules(mit(werte(3, 4, 5, 3, 6, 10))).join(), /nie weniger/, 'Schneider angesagt < Schneider erreicht');
  assert.match(validateRules(mit(werte(3, 4, 5, 5, 6, 5))).join(), /nie weniger/, 'Schwarz angesagt < Schwarz erreicht');
  assert.match(validateRules(mit(werte(3, 4, 5, 5, 6, 51))).join(), /0 bis 50/);
  assert.match(validateRules(mit(werte(3, 4, 5, 5, 6, 1.5))).join(), /0 bis 50/);
  // Abgeschaltete Stufen werden nicht geprüft: deren Felder sind im Formular gesperrt.
  const ohne = mit(werte(3, 4, 0, 5, 0, 0));
  ohne.schwarz.enabled = false;
  assert.deepEqual(validateRules(ohne), []);
  // Abgeschaltete Spiele ebenso nicht.
  const aus = rules({ games: { ...DEFAULT_RULES.games, geier: { enabled: false, werte: werte(9, 0, 0, 0, 0, 0) } } });
  assert.deepEqual(validateRules(aus), []);
  const kaputt = rules({ games: { ...DEFAULT_RULES.games, muck: { enabled: true, werte: { normal: [3, 4] } } } });
  assert.deepEqual(validateRules(kaputt), ['Die Regeln sind unvollständig.']);
});

test('checkView: manipulierte Ansage- und Ergebnisdaten werden abgelehnt', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 0, rng: seeded(22) });
  const v = JSON.parse(JSON.stringify(g.view(0)));
  assert.throws(() => checkView({ ...v, ansage: { turn: 1, ann: { seat: 99, game: 'toString', level: 1 }, done: 0 } }));
  assert.throws(() => checkView({ ...v, phase: 'fertig', result: null }));
  assert.throws(() => checkView({ ...v, phase: 'fertig', result: { winner: 3, value: 5, basis: 0, points: [1, 2], tricks: [1, 2], game: 'muck', bobblEnded: false } }));
});

test('Alle passen mit "einwerfen": neue Runde, Wert wird verdoppelt', () => {
  const g = new Game(rules({ allPass: 'einwerfen', einwurfVerdoppelt: true }), ['A', 'B', 'C', 'D'], { dealer: 0, rng: seeded(5) });
  for (let i = 0; i < 4; i++) g.announce(g.turnSeat, null);
  assert.equal(g.phase, 'ansage');
  assert.equal(g.dealer, 1);
  assert.equal(g.einwuerfe, 1);
});

test('Alle passen mit "pflicht": Eichel-Ober-Besitzer spielt Pflichtspiel', () => {
  const g = new Game(rules({ allPass: 'pflicht' }), ['A', 'B', 'C', 'D'], { dealer: 0, rng: seeded(6) });
  for (let i = 0; i < 4; i++) g.announce(g.turnSeat, null);
  assert.equal(g.phase, 'spiel');
  assert.equal(g.contract.game, 'muck');
  // Der Spielansager muss den Eichel-Ober auf der Hand haben.
  assert.ok(g.hands[g.contract.seat].some((x) => x.s === 'E' && x.r === 'O'));
});

test('Wertung: Ansagender Team gewinnt mit mehr als 60 Augen', () => {
  const g = ausgang({ points: [61, 59], tricks: [3, 3] });
  assert.equal(g.result.declarerWins, true);
  assert.equal(g.result.winner, 0);
  assert.equal(g.result.value, 3);
});

test('Wertung: 60:60 gewinnt die Gegenpartei', () => {
  const g = gameWithHands([[c('EO')], [c('E9')], [c('GO')], [c('G9')]]);
  g.contract = { seat: 0, game: 'wenz', level: 0 };
  g.phase = 'spiel';
  g.points = [60, 60];
  g.tricks = [3, 3];
  g.finish();
  assert.equal(g.result.winner, 1);
});

test('Werte-Tabelle wie in der Quelle: angesagt und erreicht', () => {
  // [angesagt, Augen, Stiche, erwarteter Wert] für Muck (3/4/5, 5/6, 10) und Wenz (2/3/4, 4/5, 8)
  const faelle = [
    ['muck', 0, [61, 59], [3, 3], 3],
    ['muck', 0, [95, 25], [5, 1], 4], // Schneider erreicht
    ['muck', 0, [120, 0], [6, 0], 5], // Schwarz erreicht
    ['muck', 1, [90, 30], [5, 1], 5], // Schneider angesagt und geschafft
    ['muck', 1, [120, 0], [6, 0], 6], // Schneider angesagt, Schwarz erreicht
    ['muck', 2, [120, 0], [6, 0], 10],
    ['wenz', 0, [61, 59], [3, 3], 2],
    ['wenz', 1, [100, 20], [5, 1], 4],
    ['wenz', 2, [120, 0], [6, 0], 8],
  ];
  for (const [game, level, points, tricks, wert] of faelle) {
    const g = ausgang({ game, level, points, tricks });
    assert.equal(g.result.declarerWins, true);
    assert.equal(g.result.value, wert, `${game} ${level} ${points}`);
    assert.ok(checkView(JSON.parse(JSON.stringify(g.view(0)))));
  }
});

test('Ohne Schwarz zählt ein schwarz gewonnenes Spiel wie Schneider', () => {
  const g = ausgang({ over: { schwarz: { enabled: false } }, points: [120, 0], tricks: [6, 0] });
  assert.equal(g.result.erreicht, 1);
  assert.equal(g.result.value, 4);
});

test('Verlorene Ansage: Gegner bekommen den normalen oder den angesagten Wert', () => {
  // Schneider-Muck angesagt, Gegner haben 40 Augen: verloren.
  const grund = ausgang({ level: 1, points: [80, 40], tricks: [4, 2] });
  assert.equal(grund.result.winner, 1);
  assert.equal(grund.result.value, 3, 'Grundwert: wie ein normaler Muck');
  const ang = ausgang({ over: { verloren: 'angesagt' }, level: 1, points: [80, 40], tricks: [4, 2] });
  assert.equal(ang.result.value, 5, 'angesagter Wert: wie Schneider-Muck');
  // Schwarz-Muck angesagt, Gegner machen einen Stich ohne Augen.
  assert.equal(ausgang({ level: 2, points: [120, 0], tricks: [5, 1] }).result.value, 3);
  assert.equal(ausgang({ over: { verloren: 'angesagt' }, level: 2, points: [120, 0], tricks: [5, 1] }).result.value, 10);
  // Gegner schneiden selbst: Grundwert + erreicht (Muck, Schneider erreicht = 4) bzw. Schneider-Muck, Schneider (5).
  assert.equal(ausgang({ level: 1, points: [20, 100], tricks: [1, 5] }).result.value, 4);
  assert.equal(ausgang({ over: { verloren: 'angesagt' }, level: 1, points: [20, 100], tricks: [1, 5] }).result.value, 5);
  assert.equal(ausgang({ over: { verloren: 'angesagt' }, level: 1, points: [0, 120], tricks: [0, 6] }).result.value, 6);
  assert.match(ang.describeResult(), /C & A|B & D erhalten 5 Punkte/);
});

test('checkView: gültige Sicht passt, manipulierte wird abgelehnt', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 0, rng: seeded(21) });
  const v = JSON.parse(JSON.stringify(g.view(0)));
  assert.doesNotThrow(() => checkView(v));
  assert.throws(() => checkView({ ...v, handCounts: [1e9, 0, 0, 0] }));
  assert.throws(() => checkView({ ...v, names: ['x'] }));
  assert.throws(() => checkView({ ...v, seat: 7 }));
  assert.throws(() => checkView({ ...v, rules: { games: {} } }));
  assert.throws(() => checkView({ ...v, hand: [{ s: 'X', r: 'A' }] }));
});

test('Schneider angesagt, aber 31 Augen beim Gegner: Ansagende verlieren', () => {
  const g = gameWithHands([[c('EO')], [c('E9')], [c('GO')], [c('G9')]]);
  g.contract = { seat: 0, game: 'muck', level: 1 };
  g.phase = 'spiel';
  g.points = [89, 31];
  g.tricks = [5, 1];
  g.finish();
  assert.equal(g.result.declarerWins, false);
  assert.equal(g.result.winner, 1);
});

test('Schwarz angesagt: ein Stich der Gegner ohne Augen reicht zum Verlieren', () => {
  const g = ausgang({ game: 'wenz', level: 2, points: [120, 0], tricks: [5, 1] });
  assert.equal(g.result.declarerWins, false);
});

test('Bobbl: erreicht ein Paar das Limit, wird der Bobbl dem Gegner zugeteilt', () => {
  const g = gameWithHands([[c('EO')], [c('E9')], [c('GO')], [c('G9')]], { bobbl: 21 });
  g.scores = [20, 0]; // 20 + Spielwert 2 = 22 >= 21
  g.contract = { seat: 0, game: 'wenz', level: 0 };
  g.phase = 'spiel';
  g.points = [70, 50];
  g.tricks = [4, 2];
  g.finish();
  assert.equal(g.result.bobblEnded, true);
  assert.deepEqual(g.scores, [0, 0]);
  assert.deepEqual(g.bobblLost, [0, 1]); // Bobbl bekommt das unterlegene Paar (Index 1)
});

test('Regel-Validierung', () => {
  assert.deepEqual(validateRules(DEFAULT_RULES), []);
  const aus = { enabled: false, werte: werte(1, 1, 1, 1, 1, 1) };
  const none = rules({ games: { muck: aus, wenz: aus, geier: aus }, order: [] });
  assert.ok(validateRules(none).length > 0);
  assert.ok(validateRules(rules({ bobbl: 10 })).length > 0);
  assert.ok(validateRules(rules({ order: ['muck'] })).length > 0);
  assert.ok(validateRules(rules({ verloren: 'egal' })).length > 0);
  assert.deepEqual(validateRules(rules({ partnerAbnehmen: 'ja' })), ['Die Regeln sind unvollständig.']);
  assert.ok(validateRules(rules({ pflicht: { spiel: 'schafkopf', einPunkt: false, gleichstand: 'gegner' } })).length > 0);
  assert.ok(validateRules(rules({ pflicht: { spiel: 'muck', einPunkt: false, gleichstand: 'auslosen' } })).length > 0);
  assert.ok(validateRules(rules({ allPass: 'pflicht', pflicht: { spiel: 'geier', einPunkt: false, gleichstand: 'gegner' } })).length > 0, 'Geier ist aus');
  assert.deepEqual(validateRules(rules({ allPass: 'pflicht', pflicht: { spiel: 'frei', einPunkt: true, gleichstand: 'ungewertet' } })), []);
});

test('Reihenfolgen: alle Permutationen der aktiven Spiele', () => {
  assert.equal(orderOptions(rules({ games: { muck: { enabled: true }, wenz: { enabled: true }, geier: { enabled: true } } }).games).length, 6);
  assert.equal(orderOptions(DEFAULT_RULES.games).length, 2);
});

test('Komplette Partien mit Bots: Invarianten gelten für viele Zufallsspiele', () => {
  const configs = [
    rules(),
    rules({ games: { ...DEFAULT_RULES.games, geier: { enabled: true, werte: werte(2, 3, 4, 4, 5, 8) } }, order: ['geier', 'wenz', 'muck'] }),
    rules({ allPass: 'pflicht' }),
    rules({ allPass: 'pflicht', pflicht: { spiel: 'frei', einPunkt: true, gleichstand: 'ungewertet' }, partnerAbnehmen: false }),
    rules({ bobbl: 31, schwarz: { enabled: false }, verloren: 'angesagt', kontra: { ...DEFAULT_RULES.kontra, uebernimmt: 'ganz' } }),
  ];
  let rounds = 0;
  for (const cfg of configs) {
    for (let seed = 1; seed <= 150; seed++) {
      const g = new Game(cfg, ['A', 'B', 'C', 'D'], { dealer: seed % 4, rng: seeded(seed * 7919) });
      let guard = 0;
      while (guard++ < 500) {
        if (g.phase === 'ansage') {
          const seat = g.turnSeat;
          const a = g.pflichtWahl === seat ? botPflicht(g, seat) : botAnnounce(g, seat);
          if (a) g.announce(seat, a.game, a.level);
          else g.announce(seat, null, 0);
        } else if (g.phase === 'spiel') {
          const seat = g.turnSeat;
          if (g.kontra.frage) g.kontraGut(seat); // Kontra-Fragerunde vor der ersten Karte
          else g.play(seat, botPlay(g, seat));
        } else {
          break;
        }
        if (g.phase === 'fertig') break;
      }
      assert.equal(g.phase, 'fertig', `Runde endet nicht (seed ${seed})`);
      assert.equal(g.tricks[0] + g.tricks[1], 6, 'genau 6 Stiche');
      assert.equal(g.points[0] + g.points[1], 120, 'alle 120 Augen verteilt');
      assert.ok(g.result.value >= 0);
      assert.doesNotThrow(() => checkView(JSON.parse(JSON.stringify(g.view(seed % 4)))));
      assert.ok(g.hands.every((h) => h.length === 0));
      rounds++;
      if (g.phase === 'fertig') g.nextRound?.();
    }
  }
  assert.ok(rounds > 500);
});

test('Ansicht: Gegnerhände werden nie mitgeschickt', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 0, rng: seeded(9) });
  const v = g.view(0);
  assert.equal(v.hand.length, 6);
  const json = JSON.stringify(v);
  for (const other of [...g.hands[1], ...g.hands[2], ...g.hands[3]]) {
    assert.ok(!json.includes(`"${cardId(other)}"`), `gegnerische Karte ${cardId(other)} sichtbar`);
  }
  assert.equal(sortHand(g.hands[0], 'muck').length, 6);
});

test('Ansage-Äußerungen je Platz: „weiter“ und Spiele werden mitgeführt und geprüft', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(11) });
  assert.deepEqual(g.view(0).calls, [null, null, null, null]);
  g.announce(0, null);
  g.announce(1, 'wenz', 0);
  const v = JSON.parse(JSON.stringify(g.view(2)));
  assert.equal(v.calls[0], 'weiter');
  assert.deepEqual(v.calls[1], { game: 'wenz', level: 0 });
  assert.ok(v.history.some((h) => h.type === 'ansage' && h.text === 'B: Wenz'));
  assert.doesNotThrow(() => checkView(v));
  assert.throws(() => checkView({ ...v, calls: [null, null, null] }));
  assert.throws(() => checkView({ ...v, calls: ['hallo', null, null, null] }));
  assert.throws(() => checkView({ ...v, calls: [{ game: 'toString', level: 0 }, null, null, null] }));
  assert.throws(() => checkView({ ...v, einwuerfe: -1 }));
  // Neue Runde setzt die Äußerungen zurück
  g.announce(2, null);
  g.announce(3, null); // Wenz wurde nicht überboten: Spiel beginnt
  assert.equal(g.phase, 'spiel');
});

test('checkView: Ergebnis braucht Ansagepaar, Stufe und Ausgang', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(5) });
  while (g.phase !== 'fertig') {
    const s = g.turnSeat;
    if (g.phase === 'ansage') g.announce(s, s === 0 ? 'muck' : null);
    else if (g.kontra.frage) g.kontraGut(s);
    else g.play(s, botPlay(g, s));
  }
  const v = JSON.parse(JSON.stringify(g.view(1)));
  assert.doesNotThrow(() => checkView(v));
  assert.throws(() => checkView({ ...v, result: { ...v.result, declarerTeam: 2 } }));
  assert.throws(() => checkView({ ...v, result: { ...v.result, declarerWins: 'ja' } }));
  assert.throws(() => checkView({ ...v, result: { ...v.result, level: 7 } }));
  assert.throws(() => checkView({ ...v, result: { ...v.result, erreicht: 3 } }));
  assert.throws(() => checkView({ ...v, result: { ...v.result, basis: 51 } }));
  assert.throws(() => checkView({ ...v, result: { ...v.result, ungewertet: 'nein' } }));
  assert.throws(() => checkView({ ...v, result: { ...v.result, wertAngesagt: 2, erreicht: 1 } }));
  // Ausgeschaltete Spiele dürfen nicht im Ergebnis stehen
  assert.throws(() => checkView({ ...v, result: { ...v.result, game: 'geier' } }));
});


// ---- Kontra, Re, Hirsch, Supra ----

// Muck von Platz 0 (Vorhand bei Geber 3); Gegner sind 1 und 3.
function muckFromSeat0(kontra) {
  const g = new Game(rules({ kontra }), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(21) });
  g.announce(0, 'muck');
  for (const x of [1, 2, 3]) g.announce(x, null);
  assert.equal(g.phase, 'spiel');
  return g;
}

function playOut(g) {
  while (g.phase === 'spiel') {
    if (g.kontra.frage) { g.kontraGut(g.turnSeat); continue; }
    const seat = g.turnSeat;
    g.play(seat, botPlay(g, seat));
  }
}

test('Kontra bis zur eigenen Karte: nur Gegner, Re als sofortige Antwort, Spiel hält an', () => {
  const g = muckFromSeat0({ ...DEFAULT_RULES.kontra, bis: 'eigene-karte' });
  assert.equal(g.canDouble(0), 0, 'Ansagepaar sagt kein Kontra');
  assert.equal(g.canDouble(2), 0);
  assert.equal(g.canDouble(1), 1);
  assert.throws(() => g.double(2), /nicht möglich/);
  g.double(3); // Kontra außerhalb der Reihe, Platz 3 hat noch keine Karte gelegt
  assert.equal(g.kontra.stufe, 1);
  assert.equal(g.turnSeat, 0, 'zuerst wird Platz 0 (Ansagepaar, nach Platz 3) gefragt');
  assert.deepEqual(g.legal(0), [], 'während der Frage wird nicht gespielt');
  assert.throws(() => g.play(0, cardId(g.hands[0][0])), /Kontra-Frage/);
  g.kontraGut(0);
  assert.equal(g.turnSeat, 2);
  g.double(2); // Re
  assert.equal(g.kontra.stufe, 2);
  assert.deepEqual(g.kontra.frage.queue, [3, 1], 'Hirsch-Frage an die Gegner ab dem nächsten Platz');
  g.kontraGut(3);
  g.kontraGut(1);
  assert.equal(g.kontra.frage, null);
  assert.equal(g.canDouble(1), 0, 'Hirsch nur als direkte Antwort');
  assert.equal(g.turnSeat, 0);
});

test('Kontra bis zur eigenen Karte: nach der eigenen ersten Karte nicht mehr', () => {
  const g = muckFromSeat0({ ...DEFAULT_RULES.kontra, bis: 'eigene-karte' });
  g.play(0, g.legal(0)[0]);
  g.play(1, g.legal(1)[0]);
  assert.equal(g.canDouble(1), 0, 'Platz 1 hat schon gespielt');
  assert.equal(g.canDouble(3), 1, 'Platz 3 noch nicht');
});

test('Kontra während des ersten Stichs, danach nicht mehr', () => {
  const g = muckFromSeat0({ ...DEFAULT_RULES.kontra, bis: 'erster-stich' });
  for (const x of [0, 1, 2]) g.play(x, g.legal(x)[0]);
  assert.equal(g.canDouble(1), 1, 'auch nach der eigenen Karte, solange der Stich offen ist');
  g.play(3, g.legal(3)[0]);
  assert.equal(g.canDouble(1), 0);
  assert.equal(g.canDouble(3), 0);
});

test('Kontra vor der ersten Karte: Fragerunde der Gegner ab der Vorhand', () => {
  const g = muckFromSeat0({ ...DEFAULT_RULES.kontra, bis: 'erste-karte' });
  assert.equal(g.kontra.frage.art, 'runde');
  assert.equal(g.turnSeat, 1);
  assert.equal(g.canDouble(3), 0, 'nur wer gefragt ist');
  g.kontraGut(1);
  assert.equal(g.turnSeat, 3);
  g.kontraGut(3);
  assert.equal(g.kontra.frage, null);
  assert.equal(g.turnSeat, 0, 'danach spielt die Vorhand aus');
  assert.equal(g.canDouble(1), 0, 'später kein Kontra mehr');
});

test('Kontra: höchste Stufe begrenzt die Kette', () => {
  const g = muckFromSeat0({ ...DEFAULT_RULES.kontra, stufen: 2, bis: 'eigene-karte' });
  g.double(1);
  g.double(2); // Re = höchste Stufe
  assert.equal(g.kontra.frage, null, 'kein Hirsch mehr erlaubt');
  assert.equal(g.canDouble(3), 0);
  const off = muckFromSeat0({ ...DEFAULT_RULES.kontra, enabled: false, bis: 'eigene-karte' });
  assert.equal(off.canDouble(1), 0);
});

test('Kontra und Re verdoppeln das ganze Spiel', () => {
  const g = muckFromSeat0({ ...DEFAULT_RULES.kontra, bis: 'eigene-karte' });
  g.double(1);
  g.double(2); // Re (Platz 2 wird nach Platz 1 zuerst gefragt)
  playOut(g);
  const res = g.result;
  assert.equal(res.kontraStufe, 2);
  assert.equal(res.value, res.basis * 4);
  assert.ok(checkView(g.view(1)));
});

test('checkView: manipulierte Kontra-Daten werden abgelehnt', () => {
  const g = muckFromSeat0({ ...DEFAULT_RULES.kontra, stufen: 2, bis: 'eigene-karte' });
  g.double(1);
  const v = g.view(2);
  assert.ok(checkView(structuredClone(v)));
  for (const bad of [
    (x) => { x.kontra.stufe = 3; x.kontra.wer = [1, 0, 1]; }, // über der erlaubten Stufe
    (x) => { x.kontra.wer = []; },
    (x) => { x.kontra.frage = { seat: 7, art: 'antwort' }; },
    (x) => { x.kontra.frage = { seat: 0, art: 'quatsch' }; },
    (x) => { delete x.kontra; },
  ]) {
    const x = structuredClone(v);
    bad(x);
    assert.throws(() => checkView(x), /Kontra/);
  }
});

test('Bot gibt Kontra nur mit starker Hand', () => {
  const g = muckFromSeat0({ ...DEFAULT_RULES.kontra, bis: 'eigene-karte' });
  g.hands[1] = ['EO', 'GO', 'EU', 'HA', 'H10', 'GA'].map(c);
  g.hands[3] = ['E9', 'G9', 'S9', 'EK', 'GK', 'SK'].map(c);
  assert.equal(botDouble(g, 1, 1), true);
  assert.equal(botDouble(g, 3, 1), false);
});

test('Regeln ohne Kontra-Angabe sind unvollständig, falsche Stufen werden gemeldet', () => {
  const r = rules();
  delete r.kontra;
  assert.deepEqual(validateRules(r), ['Die Regeln sind unvollständig.']);
  assert.ok(validateRules(rules({ kontra: { ...DEFAULT_RULES.kontra, stufen: 5 } })).length);
  assert.ok(validateRules(rules({ kontra: { ...DEFAULT_RULES.kontra, bis: 'irgendwann' } })).length);
  assert.ok(validateRules(rules({ kontra: { ...DEFAULT_RULES.kontra, uebernimmt: 'halb' } })).length);
});

test('Kontra übernimmt: bei 60:60 nach Kontra gewinnt das Ansagepaar, ohne Kontra die Gegner', () => {
  for (const [stufe, uebernimmt, gewinntAnsage] of [[0, 'gleichstand', false], [1, 'gleichstand', true], [1, 'ganz', true], [1, 'aus', false]]) {
    const over = { kontra: { ...DEFAULT_RULES.kontra, uebernimmt } };
    const g = ausgang({ over, points: [60, 60], tricks: [3, 3], kontra: stufe });
    assert.equal(g.result.declarerWins, gewinntAnsage, `Kontra-Stufe ${stufe}, ${uebernimmt}`);
  }
});

test('Kontra übernimmt ganz: Das Kontra-Paar muss das angesagte Ziel selbst schaffen', () => {
  const over = { kontra: { ...DEFAULT_RULES.kontra, uebernimmt: 'ganz' } };
  // Schneider-Muck mit Kontra: Ansagepaar hat 40 Augen -> es gewinnt (Kontra-Paar hätte es auf 30 halten müssen).
  let g = ausgang({ over, level: 1, points: [40, 80], tricks: [2, 4], kontra: 1 });
  assert.equal(g.result.declarerWins, true);
  assert.equal(g.result.value, 5 * 2, 'Schneider-Muck × Kontra');
  g = ausgang({ over, level: 1, points: [30, 90], tricks: [2, 4], kontra: 1 });
  assert.equal(g.result.declarerWins, false);
  assert.equal(g.result.value, 4 * 2, 'Gegner: Muck mit Schneider erreicht × Kontra');
  // Schwarz-Muck mit Kontra: ein Stich reicht dem Ansagepaar.
  assert.equal(ausgang({ over, level: 2, points: [0, 120], tricks: [1, 5], kontra: 1 }).result.declarerWins, true);
  assert.equal(ausgang({ over, level: 2, points: [0, 120], tricks: [0, 6], kontra: 1 }).result.declarerWins, false);
  // Ohne Kontra gilt die normale Regel.
  assert.equal(ausgang({ over, level: 1, points: [40, 80], tricks: [2, 4] }).result.declarerWins, false);
  // Bei der Vorgabe ändert Kontra an Schneider nichts.
  assert.equal(ausgang({ level: 1, points: [40, 80], tricks: [2, 4], kontra: 1 }).result.declarerWins, false);
});

test('Einwurf verdoppelt das ganze Spiel; Ergebnistext rechnet nachvollziehbar', () => {
  const g = ausgang({ level: 1, points: [95, 25], tricks: [5, 1], kontra: 1, einwuerfe: 2 });
  assert.equal(g.result.value, 5 * 4 * 2);
  assert.equal(g.result.einwurfMult, 4);
  const text = g.history[g.history.length - 1].text;
  assert.ok(text.includes('5 × 4 × 2 = 40'), text);
});

test('Pflichtspiel wird im Ergebnis als solches gekennzeichnet', () => {
  const g = new Game(rules({ allPass: 'pflicht' }), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(9) });
  for (const x of [0, 1, 2, 3]) g.announce(x, null);
  assert.equal(g.contract.pflicht, true);
  while (g.phase === 'spiel') {
    const x = g.turnSeat;
    if (g.kontra.frage) g.kontraGut(x); else g.play(x, botPlay(g, x));
  }
  assert.equal(g.result.pflicht, true);
  assert.match(g.history[g.history.length - 1].text, /Pflicht-Muck/);
  assert.ok(checkView(g.view(0)));
});

test('Extremwert 50 × 16 × 16 = 12 800 besteht checkView beim Gast', () => {
  const max = { enabled: true, werte: werte(50, 50, 50, 50, 50, 50) };
  const g = ausgang({ over: { games: { ...DEFAULT_RULES.games, muck: max } }, level: 2, points: [120, 0], tricks: [6, 0], kontra: 4, einwuerfe: 6 });
  assert.equal(g.result.value, 12800);
  assert.ok(checkView(JSON.parse(JSON.stringify(g.view(1)))));
});

// ---- Pflichtspiel-Varianten und Partner-Überbieten ----

test('Pflichtspiel nach Wahl: Eichel-Ober-Besitzer muss ansagen, „weiter“ geht nicht', () => {
  const g = new Game(rules({ allPass: 'pflicht', pflicht: { spiel: 'frei', einPunkt: false, gleichstand: 'gegner' } }), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(9) });
  for (const x of [0, 1, 2, 3]) g.announce(x, null);
  const holder = g.hands.findIndex((h) => h.some((k) => k.s === 'E' && k.r === 'O'));
  assert.equal(g.phase, 'ansage');
  assert.equal(g.turnSeat, holder);
  const v = JSON.parse(JSON.stringify(g.view(holder)));
  assert.equal(v.ansage.pflichtWahl, holder);
  assert.ok(checkView(v));
  assert.throws(() => checkView({ ...v, ansage: { ...v.ansage, pflichtWahl: (holder + 1) % 4 } }), /Pflichtwahl/);
  assert.throws(() => g.announce(holder, null), /musst/);
  const wahl = botPflicht(g, holder);
  g.announce(holder, wahl.game, 1); // auch Schneider ist erlaubt
  assert.equal(g.phase, 'spiel');
  assert.deepEqual(g.contract, { seat: holder, game: wahl.game, level: 1, pflicht: true });
});

test('Pflichtspiel zählt auf Wunsch nur 1 Punkt, mal Kontra', () => {
  const over = { allPass: 'pflicht', pflicht: { spiel: 'muck', einPunkt: true, gleichstand: 'gegner' } };
  const g = ausgang({ over, pflicht: true, points: [120, 0], tricks: [6, 0], kontra: 1 });
  assert.equal(g.result.value, 2);
  assert.equal(g.result.einPunkt, true);
  // Ohne Pflicht zählt die Tabelle.
  assert.equal(ausgang({ over, points: [120, 0], tricks: [6, 0] }).result.value, 5);
});

test('Pflichtspiel bei 60:60: Gegner, Pflichtspieler oder nicht gewertet', () => {
  const mit = (gleichstand) => ({ allPass: 'pflicht', pflicht: { spiel: 'muck', einPunkt: false, gleichstand } });
  assert.equal(ausgang({ over: mit('gegner'), pflicht: true, points: [60, 60], tricks: [3, 3] }).result.winner, 1);
  assert.equal(ausgang({ over: mit('spieler'), pflicht: true, points: [60, 60], tricks: [3, 3] }).result.winner, 0);
  const u = ausgang({ over: mit('ungewertet'), pflicht: true, points: [60, 60], tricks: [3, 3] });
  assert.equal(u.result.ungewertet, true);
  assert.equal(u.result.value, 0);
  assert.deepEqual(u.scores, [0, 0]);
  assert.match(u.describeResult(), /nicht gewertet/);
  assert.ok(checkView(JSON.parse(JSON.stringify(u.view(0)))));
  // Kein Pflichtspiel: normale Regel
  assert.equal(ausgang({ over: mit('ungewertet'), points: [60, 60], tricks: [3, 3] }).result.ungewertet, false);
});

test('Muss-Spiel: Gegner sind schon mit 30 Augen schneiderfrei', () => {
  const over = { allPass: 'pflicht', pflicht: { spiel: 'muck', einPunkt: false, gleichstand: 'spieler' } };
  assert.equal(ausgang({ over, pflicht: true, points: [90, 30], tricks: [5, 1] }).result.erreicht, 0);
  assert.equal(ausgang({ over, pflicht: true, points: [91, 29], tricks: [5, 1] }).result.erreicht, 1);
  // Gewinnen die Gegner, gilt für sie die normale Grenze.
  assert.equal(ausgang({ over, pflicht: true, points: [30, 90], tricks: [1, 5] }).result.erreicht, 1);
});

test('Muss-Spiel: angesagter Schneider braucht 29 Gegneraugen', () => {
  const over = { allPass: 'pflicht', pflicht: { spiel: 'frei', einPunkt: false, gleichstand: 'spieler' } };
  assert.equal(ausgang({ over, pflicht: true, level: 1, points: [90, 30], tricks: [5, 1] }).result.declarerWins, false);
  const r = ausgang({ over, pflicht: true, level: 1, points: [91, 29], tricks: [5, 1] }).result;
  assert.equal(r.declarerWins, true);
  assert.equal(r.erreicht, 1);
});

test('checkView: widersprüchliche Sichten werden abgelehnt', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(5) });
  const v = JSON.parse(JSON.stringify(g.view(1)));
  assert.doesNotThrow(() => checkView(structuredClone(v)));
  assert.throws(() => checkView({ ...structuredClone(v), points: [100, 100] }), /Augen/);
  assert.throws(() => checkView({ ...structuredClone(v), tricks: [4, 4] }), /Stiche/);
  assert.throws(() => checkView({ ...structuredClone(v), handCounts: [6, 5, 6, 6] }), /eigene Hand/);
  const fremd = ['E', 'G', 'H', 'S'].flatMap((s) => ['A', '10', 'K', 'O', 'U', '9'].map((r) => s + r))
    .find((id) => !v.hand.some((c) => c.s + c.r === id));
  assert.throws(() => checkView({ ...structuredClone(v), legal: [fremd] }), /eigene Hand/);
  assert.throws(() => checkView({ ...structuredClone(v), phase: 'spiel', turn: null }));
});

test('Partner-Überbieten: je nach Hausregel neue Ansagerunde oder nicht', () => {
  for (const [partnerAbnehmen, neueRunde] of [[true, true], [false, false]]) {
    const g = new Game(rules({ partnerAbnehmen }), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(12) });
    g.announce(0, 'wenz');
    g.announce(1, null);
    g.announce(2, 'muck'); // Partner von 0 überbietet
    g.announce(3, null);
    assert.equal(g.phase === 'ansage', neueRunde, `partnerAbnehmen ${partnerAbnehmen}`);
    if (!neueRunde) assert.equal(g.contract.seat, 2);
  }
  // Überbietet ein Gegner, gibt es immer eine neue Runde.
  const g = new Game(rules({ partnerAbnehmen: false }), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(12) });
  g.announce(0, 'wenz');
  g.announce(1, 'muck');
  g.announce(2, null);
  g.announce(3, null);
  assert.equal(g.phase, 'ansage');
});

test('Die höchste mögliche Ansage steht sofort, niemand wird mehr gefragt', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(6) });
  g.announce(0, 'wenz');
  g.announce(1, 'muck', 2); // Schwarz-Muck: höher geht es nicht
  assert.equal(g.phase, 'spiel');
  assert.deepEqual({ seat: g.contract.seat, game: g.contract.game, level: g.contract.level }, { seat: 1, game: 'muck', level: 2 });
});

// ---- Vorwerfen ----

test('Vorwerfen: erst nach der ersten Karte, nur Erlaubtes, zählt in der richtigen Reihenfolge', () => {
  const g = muckFromSeat0({ ...DEFAULT_RULES.kontra, enabled: false });
  // Alle Hände fest: Platz 0 spielt Eichel-Ass aus.
  g.hands = [
    ['EA', 'HO', 'GO', 'SO', 'EU', 'GU'].map(c),
    ['E10', 'G9', 'GA', 'SA', 'S10', 'SK'].map(c),
    ['EK', 'G10', 'GK', 'S9', 'HU', 'SU'].map(c),
    ['E9', 'H9', 'HK', 'H10', 'HA', 'EO'].map(c),
  ];
  assert.deepEqual(g.vorLegal(3), [], 'vor der ersten Karte geht nichts');
  g.play(0, 'EA');
  assert.deepEqual(g.vorLegal(3), ['E9'], 'Eichel muss bedient werden');
  assert.throws(() => g.vorwerfen(3, 'HA'), /nicht vorwerfen/);
  assert.deepEqual(g.vorLegal(1), [], 'wer dran ist, spielt normal');
  g.vorwerfen(3, 'E9');
  assert.equal(g.hands[3].length, 5);
  assert.deepEqual(g.vorLegal(3), [], 'nur eine Karte');
  let v = JSON.parse(JSON.stringify(g.view(2)));
  assert.deepEqual(v.vor, [{ seat: 3, id: 'E9' }], 'alle sehen die vorgeworfene Karte');
  assert.ok(checkView(v));
  assert.throws(() => checkView({ ...v, vor: [{ seat: 0, id: 'E9' }] }), /Vorgeworfen/, 'Platz 0 hat schon gelegt');
  g.vorwerfen(2, 'EK');
  g.play(1, 'E10'); // danach kommen 2 und 3 von selbst
  assert.equal(g.trick.length, 0);
  assert.deepEqual(g.lastTrick.plays.map((p) => [p.seat, cardId(p.card)]), [[0, 'EA'], [1, 'E10'], [2, 'EK'], [3, 'E9']]);
  assert.equal(g.lastTrick.winner, 0);
  assert.deepEqual(g.vor, [null, null, null, null]);
  v = JSON.parse(JSON.stringify(g.view(1)));
  assert.ok(checkView(v));
});

test('Vorwerfen: Lücke in der Reihenfolge wartet auf den Spieler dazwischen', () => {
  const g = muckFromSeat0({ ...DEFAULT_RULES.kontra, enabled: false });
  g.hands = [
    ['EA', 'HO', 'GO', 'SO', 'EU', 'GU'].map(c),
    ['E10', 'G9', 'GA', 'SA', 'S10', 'SK'].map(c),
    ['EK', 'G10', 'GK', 'S9', 'HU', 'SU'].map(c),
    ['E9', 'H9', 'HK', 'H10', 'HA', 'EO'].map(c),
  ];
  g.play(0, 'EA');
  g.vorwerfen(3, 'E9');
  g.play(1, 'E10');
  assert.equal(g.turnSeat, 2, 'Platz 2 ist dran, Platz 3 liegt schon');
  assert.equal(g.trick.length, 2);
  g.play(2, 'EK');
  assert.equal(g.trick.length, 0, 'Stich ist voll und abgerechnet');
});

// Spielstand mitten im Stich für Bot-Tests: Platz 0 hat Muck angesagt und ausgespielt.
function mittenImStich(trick, hand2, vor = [null, null, null, null]) {
  const g = gameWithHands([[c('EU')], [c('GU')], hand2.map(c), [c('SU')]]);
  g.contract = { seat: 0, game: 'muck', level: 0 };
  g.phase = 'spiel';
  g.leader = 0;
  g.trick = trick.map(([seat, id]) => ({ seat, card: c(id) }));
  g.vor = vor.map((id) => (id ? c(id) : null));
  return g;
}

test('Bot schmiert, wenn der Stich des Partners sicher ist', () => {
  // Eichel-Ober ist der höchste Trumpf: niemand kann ihn mehr schlagen.
  const g = mittenImStich([[0, 'EO'], [1, 'S9']], ['SA', 'GK', 'E9']);
  assert.equal(botPlay(g, 2), 'SA');
});

test('Bot schmiert nicht, wenn der Gegner hinter ihm noch stechen kann', () => {
  // Schellen-König des Partners kann der Gegner auf Platz 3 noch übertrumpfen.
  const g = mittenImStich([[0, 'SK'], [1, 'S9']], ['GA', 'G10', 'E9']);
  assert.equal(botPlay(g, 2), 'E9');
});

test('Bot schmiert, wenn der Gegner hinter ihm schon vorgeworfen hat', () => {
  // Platz 3 hat offen die Grün-Neun vorgeworfen: der Stich bleibt beim Partner.
  const g = mittenImStich([[0, 'SK'], [1, 'S9']], ['GA', 'G10', 'E9'], [null, null, null, 'G9']);
  assert.equal(botPlay(g, 2), 'GA');
});

test('Hänger: wer zuerst zwei Bobbl gewinnt, gewinnt den Hänger', () => {
  const g = gameWithHands([[c('EO')], [c('E9')], [c('GO')], [c('G9')]], { haenger: true });
  const runde = (gewinnerPaar) => {
    g.phase = 'spiel';
    g.contract = { seat: gewinnerPaar, game: 'muck', level: 0 };
    g.kontra = { stufe: 0, wer: [], frage: null };
    g.scores = gewinnerPaar === 0 ? [20, 0] : [0, 20];
    g.points = gewinnerPaar === 0 ? [90, 30] : [30, 90];
    g.tricks = [3, 3];
    g.einwuerfe = 0;
    g.finish();
    return g.result;
  };
  assert.equal(runde(0).haengerEnded, false);
  assert.deepEqual(g.haengerBobbl, [1, 0]);
  const r2 = runde(1);
  assert.equal(r2.haengerEnded, false);
  assert.match(g.history.at(-1).text, /in den Hänger/);
  const r3 = runde(0);
  assert.equal(r3.haengerEnded, true);
  assert.deepEqual(g.haengerLost, [0, 1]);
  assert.deepEqual(g.haengerBobbl, [0, 0]);
  assert.deepEqual(g.bobblLost, [1, 2]);
});

test('Geld-Regel: Prüfung der Einstellungen', () => {
  assert.equal(validateRules(rules({ geld: { art: 'bobbl', cent: 50 } })).length, 0);
  assert.ok(validateRules(rules({ geld: { art: 'haenger', cent: 50 } })).length > 0, 'Hänger-Geld ohne Hänger');
  assert.equal(validateRules(rules({ haenger: true, geld: { art: 'haenger', cent: 100 } })).length, 0);
  assert.ok(validateRules(rules({ geld: { art: 'bobbl', cent: 0 } })).length > 0);
  assert.ok(validateRules(rules({ geld: { art: 'bobbl', cent: 2.5 } })).length > 0);
});

test('Spielstand sichern und fortsetzen: gleiche Sicht, Partie läuft weiter', () => {
  const g = new Game(rules({ haenger: true }), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(21) });
  // Ansage per Bot und ein paar Züge
  for (let i = 0; i < 40 && g.phase !== 'fertig'; i++) {
    const seat = g.turnSeat;
    if (g.phase === 'ansage') {
      if (g.pflichtWahl !== null) { const p = botPflicht(g, seat); g.announce(seat, p.game, p.level); continue; }
      const a = botAnnounce(g, seat);
      g.announce(seat, a ? a.game : null, a ? a.level : 0);
    } else if (g.kontra.frage) g.kontraGut(seat);
    else g.play(seat, botPlay(g, seat));
    if (i === 12) break;
  }
  const gespeichert = JSON.parse(JSON.stringify(g));
  const h = Game.fromJSON(gespeichert, seeded(3));
  for (const seat of [0, 1, 2, 3]) assert.deepEqual(h.view(seat), g.view(seat));
  // Manipulierte Stände werden abgelehnt.
  const kaputt = structuredClone(gespeichert);
  kaputt.hands[0].push({ s: 'E', r: 'O' });
  assert.throws(() => Game.fromJSON(kaputt));
  assert.throws(() => Game.fromJSON({ ...gespeichert, v: 99 }));
});

test('Zuschauersicht: ohne Hand gültig, mit Hand abgelehnt', () => {
  const g = new Game(structuredClone(DEFAULT_RULES), ['A', 'B', 'C', 'D'], { dealer: 3 });
  const sicht = JSON.parse(JSON.stringify(g.view(null)));
  assert.equal(sicht.hand, null);
  assert.doesNotThrow(() => checkView(sicht));
  const mitHand = { ...sicht, hand: JSON.parse(JSON.stringify(g.view(0))).hand };
  assert.throws(() => checkView(mitHand));
});

test('Ansicht nennt vor dem Spiel die eigenen Karten in Austeil-Reihenfolge', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 0, rng: seeded(9) });
  const v = g.view(2);
  assert.deepEqual(v.eingang, g.hands[2].map((c) => c.s + c.r));
  assert.deepEqual([...v.eingang].sort(), v.hand.map((c) => c.s + c.r).sort());
  assert.equal(g.view(null).eingang, null);
  checkView(JSON.parse(JSON.stringify(v)));
  assert.throws(() => checkView({ ...JSON.parse(JSON.stringify(v)), eingang: ['EA', 'EA', 'EA', 'EA', 'EA', 'EA'] }));
});

test('Rangfolge: neues Spiel reiht sich nach seinem Wert ein, Bisheriges bleibt', () => {
  const g = structuredClone(DEFAULT_RULES.games);
  g.geier.enabled = true;
  assert.deepEqual(sinnvolleRangfolge(g, 'wenz,muck'), ['geier', 'wenz', 'muck']); // Muck über Wenz über Geier
  assert.deepEqual(sinnvolleRangfolge(g, 'muck,wenz'), ['geier', 'muck', 'wenz']); // eigene Wahl bleibt
  g.geier.werte.normal[0] = 4;
  assert.deepEqual(sinnvolleRangfolge(g, 'wenz,muck'), ['wenz', 'muck', 'geier']);
  g.wenz.enabled = false;
  assert.deepEqual(sinnvolleRangfolge(g, 'wenz,muck,geier'), ['muck', 'geier']);
  assert.deepEqual(sinnvolleRangfolge(structuredClone(DEFAULT_RULES.games), ''), ['wenz', 'muck']);
});

test('Hausregel „Beim Erhöhen“: nur das eigene Spiel oder jedes höhere', () => {
  const mitGeier = (erhoehen) => {
    const r = rules({ erhoehen });
    r.games = structuredClone(DEFAULT_RULES.games);
    r.games.geier.enabled = true;
    r.order = ['geier', 'wenz', 'muck'];
    return new Game(r, ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(12) });
  };
  const runde = (g) => {
    g.announce(0, 'wenz');
    g.announce(1, 'muck');
    g.announce(2, null);
    g.announce(3, null);
    assert.equal(g.phase, 'ansage');
    assert.equal(g.turnSeat, 0);
  };
  const eigen = mitGeier('eigenes');
  runde(eigen);
  assert.throws(() => eigen.announce(0, 'geier', 1), /eigene Spiel \(Wenz\)/);
  assert.deepEqual(eigen.view(0).ansage.eigenes, ['wenz', 'muck', null, null]);
  checkView(JSON.parse(JSON.stringify(eigen.view(0))));
  eigen.announce(0, 'wenz', 1); // Schneider-Wenz darf er
  assert.throws(() => eigen.announce(1, 'wenz', 2), /eigene Spiel \(Muck\)/);
  eigen.announce(1, 'muck', 2);
  assert.equal(eigen.phase, 'spiel'); // Schwarz-Muck ist das Höchste
  // Wer noch nichts angesagt hat, wählt frei.
  const frei = mitGeier('eigenes');
  runde(frei);
  frei.announce(0, 'wenz', 1);
  frei.announce(1, null);
  frei.announce(2, 'geier', 2);
  assert.equal(frei.ann.game, 'geier');
  // Vorgabe: jedes höhere Spiel.
  const jedes = mitGeier('jedes');
  runde(jedes);
  jedes.announce(0, 'geier', 1);
  assert.equal(jedes.ann.game, 'geier');
  assert.deepEqual(validateRules(rules({ erhoehen: 'manchmal' })), ['Ungültige Regel fürs Erhöhen.']);
  assert.equal(DEFAULT_RULES.erhoehen, 'jedes');
});

test('Bots halten sich an „nur das eigene Spiel“', () => {
  for (let i = 0; i < 300; i++) {
    const r = rules({ erhoehen: 'eigenes' });
    r.games = structuredClone(DEFAULT_RULES.games);
    r.games.geier.enabled = true;
    r.order = ['geier', 'wenz', 'muck'];
    const g = new Game(r, ['A', 'B', 'C', 'D'], { dealer: i % 4, rng: seeded(1000 + i) });
    while (g.phase === 'ansage') {
      const s = g.turnSeat;
      const a = g.pflichtWahl === s ? botPflicht(g, s) : botAnnounce(g, s, { stufe: 'stammtisch' });
      g.announce(s, a?.game ?? null, a?.level ?? 0); // würfe bei einer unerlaubten Ansage
      if (g.phase !== 'ansage') break;
    }
  }
});

test('Spielstand von vor der Regel „Beim Erhöhen“ lässt sich fortsetzen', () => {
  const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(5) });
  g.announce(0, 'wenz');
  const alt = g.toJSON();
  delete alt.rules.erhoehen;
  delete alt.eigenes;
  const neu = Game.fromJSON(alt);
  assert.equal(neu.rules.erhoehen, 'jedes');
  assert.deepEqual(neu.eigenes, [null, null, null, null]);
  neu.announce(1, 'muck');
});
