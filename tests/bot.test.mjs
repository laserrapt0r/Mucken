import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RULES, Game, parseCard, trickWinner } from '../js/engine.js';
import { BOT_STUFEN, botAnnounce, botDouble, botPflicht, botPlay } from '../js/bot.js';
import { vergleich } from './bot-staerke.mjs';

const c = (id) => parseCard(id);

function seeded(seed) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 2 ** 32;
  };
}

const rules = (over = {}) => ({ ...structuredClone(DEFAULT_RULES), ...over });

// Spielstand mitten im Spiel: stiche = Liste fertiger Stiche als [[Sitz, Karte], ...].
function spielStand({ game = 'muck', ansager = 0, level = 0, hands, stiche = [], trick = [], leader, over = {} }) {
  const g = new Game(rules(over), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(3) });
  g.hands = hands.map((h) => h.map(c));
  g.contract = { seat: ansager, game, level };
  g.phase = 'spiel';
  g.kontra.frage = null;
  g.stiche = stiche.map((st) => {
    const plays = st.map(([seat, id]) => ({ seat, card: c(id) }));
    return { plays, winner: trickWinner(plays, game) };
  });
  g.trick = trick.map(([seat, id]) => ({ seat, card: c(id) }));
  g.leader = leader ?? (trick.length ? trick[0][0] : ansager);
  return g;
}

// Ansagerunde mit fester Hand für einen Platz (Geber 3, Vorhand 0).
function ansageStand(seat, hand, over = {}) {
  const g = new Game(rules(over), ['A', 'B', 'C', 'D'], { dealer: 3, rng: seeded(11) });
  g.hands[seat] = hand.map(c);
  return g;
}

// Ruft eine Bot-Funktion auf, während fremde Hände nicht lesbar sind.
function blind(g, seat, f) {
  const echt = g.hands;
  g.hands = new Proxy(echt, {
    get(t, prop) {
      if (typeof prop === 'string' && /^\d+$/.test(prop) && Number(prop) !== seat) {
        throw new Error(`Bot auf Platz ${seat} liest die Hand von Platz ${prop}`);
      }
      return Reflect.get(t, prop);
    },
  });
  try { return f(); } finally { g.hands = echt; }
}

for (const stufe of BOT_STUFEN) test(`Bots (${stufe}) spielen ganze Runden nur mit eigenem Wissen, immer legal und schnell`, () => {
  const configs = [
    rules(),
    rules({ games: { ...DEFAULT_RULES.games, geier: { ...DEFAULT_RULES.games.geier, enabled: true } }, order: ['geier', 'wenz', 'muck'] }),
    rules({ schneider: { enabled: false }, schwarz: { enabled: false } }),
    rules({ allPass: 'pflicht', pflicht: { spiel: 'frei', einPunkt: false, gleichstand: 'gegner' }, partnerAbnehmen: false }),
    rules({ kontra: { ...DEFAULT_RULES.kontra, bis: 'eigene-karte' }, verloren: 'angesagt' }),
  ];
  const zeiten = [];
  for (const cfg of configs) {
    for (let seed = 1; seed <= 60; seed++) {
      const g = new Game(cfg, ['A', 'B', 'C', 'D'], { dealer: seed % 4, rng: seeded(seed * 4099) });
      const o = { stufe, zufall: seeded(seed * 31) };
      let guard = 0;
      while (g.phase !== 'fertig' && guard++ < 500) {
        const seat = g.turnSeat;
        if (g.phase === 'ansage') {
          const a = blind(g, seat, () => (g.pflichtWahl === seat ? botPflicht(g, seat, o) : botAnnounce(g, seat, o)));
          if (a) assert.ok(cfg.games[a.game].enabled && [0, 1, 2].includes(a.level));
          g.announce(seat, a ? a.game : null, a ? a.level : 0); // wirft bei ungültiger Ansage
          continue;
        }
        const next = g.canDouble(seat);
        if (next && blind(g, seat, () => botDouble(g, seat, next, o))) { g.double(seat); continue; }
        if (g.kontra.frage) { g.kontraGut(seat); continue; }
        const legal = g.legal(seat);
        const t0 = performance.now();
        const id = blind(g, seat, () => botPlay(g, seat, o));
        zeiten.push(performance.now() - t0);
        assert.ok(legal.includes(id), `${id} ist nicht legal (${legal})`);
        g.play(seat, id);
      }
      assert.equal(g.phase, 'fertig');
    }
  }
  zeiten.sort((a, b) => a - b);
  const mittel = zeiten.reduce((s, x) => s + x, 0) / zeiten.length;
  // Der Stammtisch-Bot rechnet das Endspiel durch; auch das bleibt weit unter einer spürbaren Pause.
  assert.ok(mittel < 3, `Bot-Zug im Mittel ${mittel.toFixed(3)} ms`);
  const p99 = zeiten[Math.floor(zeiten.length * 0.99)];
  assert.ok(p99 < 25, `auch langsame Züge bleiben unter 25 ms (99 %: ${p99.toFixed(1)} ms)`);
});

// ---- Ansage ----

test('Ansage nach Güte: starke Hand sagt an, schwache passt', () => {
  assert.deepEqual(botAnnounce(ansageStand(0, ['EO', 'GO', 'HO', 'EU', 'HA', 'GA']), 0), { game: 'muck', level: 0 });
  assert.equal(botAnnounce(ansageStand(0, ['E9', 'G9', 'S9', 'EK', 'GK', 'SK']), 0), null);
  // Vier kleine Trümpfe ohne Ass reichen nicht mehr (früher: Muck ab vier Trümpfen).
  assert.equal(botAnnounce(ansageStand(0, ['SU', 'HU', 'H9', 'HK', 'G9', 'SK']), 0), null);
  // Drei Unter mit zwei Assen: Wenz, sogar Schneider.
  assert.deepEqual(botAnnounce(ansageStand(0, ['EU', 'GU', 'HU', 'EA', 'GA', 'E10']), 0), { game: 'wenz', level: 1 });
});

test('Schneider und Schwarz nur, wenn die Regeln sie zulassen', () => {
  const wenz = ['EU', 'GU', 'HU', 'EA', 'GA', 'E10'];
  assert.deepEqual(botAnnounce(ansageStand(0, wenz, { schneider: { enabled: false } }), 0), { game: 'wenz', level: 0 });
  // Lauter höchste Trümpfe: Schwarz ist praktisch sicher.
  const sicher = ['EO', 'GO', 'HO', 'SO', 'EU', 'GU'];
  assert.deepEqual(botAnnounce(ansageStand(0, sicher), 0), { game: 'muck', level: 2 });
  assert.deepEqual(botAnnounce(ansageStand(0, ['EU', 'GU', 'HU', 'SU', 'EA', 'GA']), 0), { game: 'wenz', level: 2 });
  const ohneSchwarz = botAnnounce(ansageStand(0, sicher, { schwarz: { enabled: false } }), 0);
  assert.equal(ohneSchwarz.level, 1);
  assert.equal(botAnnounce(ansageStand(0, sicher, { schneider: { enabled: false }, schwarz: { enabled: false } }), 0).level, 0);
  // Mit einer Lücke in den Trümpfen kein Schwarz.
  assert.notEqual(botAnnounce(ansageStand(0, ['EO', 'GO', 'HO', 'EU', 'GU', 'GA']), 0)?.level, 2);
});

test('Ansage: Partner wird nicht unnötig überboten, Gegner schon', () => {
  const hand = ['GO', 'SO', 'HU', 'HK', 'EA', 'G9']; // ordentlicher Muck, kein Überflieger
  const partner = ansageStand(0, hand);
  partner.ann = { seat: 2, game: 'wenz', level: 0 };
  partner.calls[2] = { game: 'wenz', level: 0 };
  assert.equal(botAnnounce(partner, 0), null);
  const gegner = ansageStand(0, hand);
  gegner.ann = { seat: 1, game: 'wenz', level: 0 };
  gegner.calls[1] = { game: 'wenz', level: 0 };
  assert.deepEqual(botAnnounce(gegner, 0), { game: 'muck', level: 0 });
  // Liegt die Ansage schon höher, als die Hand trägt, sagt der Bot nichts.
  gegner.ann = { seat: 1, game: 'muck', level: 0 };
  assert.equal(botAnnounce(gegner, 0), null);
});

test('Pflichtspiel: Bot wählt ein aktives Spiel', () => {
  const g = ansageStand(0, ['EU', 'GU', 'HU', 'EA', 'GA', 'E10'], { allPass: 'pflicht', pflicht: { spiel: 'frei', einPunkt: false, gleichstand: 'gegner' } });
  const a = botPflicht(g, 0);
  assert.equal(a.game, 'wenz');
  assert.ok([0, 1].includes(a.level));
});

// ---- Ausspielen ----

test('Gegner spielen die Sau einer frischen Farbe, keine blanke Zehn', () => {
  const g = spielStand({ ansager: 0, leader: 1, hands: [[], ['GA', 'G9', 'S10', 'SK', 'H9', 'E9'], [], []] });
  assert.equal(botPlay(g, 1), 'GA');
});

test('Ansagepaar zieht Trumpf und merkt sich gefallene Trümpfe', () => {
  // Mit dem höchsten Trumpf: ihn ziehen.
  let g = spielStand({ ansager: 0, leader: 0, hands: [['EO', 'SU', 'H9', 'GA', 'S9', 'E9'], [], [], []] });
  assert.equal(botPlay(g, 0), 'EO');
  // Ohne den höchsten: einen niedrigen Trumpf vorspielen.
  const hand = ['HO', 'SU', 'GA', 'G9', 'S9'];
  g = spielStand({ ansager: 0, leader: 0, hands: [hand, [], [], []] });
  assert.equal(botPlay(g, 0), 'SU');
  // Sind Eichel- und Grün-Ober schon gefallen, ist der Herz-Ober der höchste: ihn ziehen.
  g = spielStand({
    ansager: 0, leader: 0, hands: [hand, [], [], []],
    stiche: [[[0, 'E10'], [1, 'EO'], [2, 'GO'], [3, 'H10']]],
  });
  assert.equal(botPlay(g, 0), 'HO');
});

test('Gegner spielen eine Farbe an, die der Partner stechen kann', () => {
  // Platz 3 konnte Eichel nicht bedienen und hat mit Trumpf gestochen.
  const g = spielStand({
    ansager: 0, leader: 1, hands: [[], ['E9', 'GK', 'G9', 'SK', 'S9'], [], []],
    stiche: [[[1, 'EK'], [2, 'EA'], [3, 'H9'], [0, 'E10']]],
  });
  assert.equal(botPlay(g, 1), 'E9');
});

test('Als Letzter wird ein Stich mit vielen Augen billig gestochen', () => {
  const g = spielStand({ ansager: 0, hands: [[], [], [], ['SU', 'EO', 'S9', 'E9']], trick: [[0, 'GA'], [1, 'G10'], [2, 'GK']] });
  assert.equal(botPlay(g, 3), 'SU');
});

// ---- Kontra ----

test('Kontra: fest je Hand, hinter dem Ansager und nach überbotener Ansage eher', () => {
  const rng = seeded(77);
  let hinter = 0;
  let vor = 0;
  let ueberboten = 0;
  for (let i = 0; i < 1500; i++) {
    const g = new Game(rules(), ['A', 'B', 'C', 'D'], { dealer: 3, rng });
    g.contract = { seat: 0, game: 'muck', level: 0 };
    g.phase = 'spiel';
    const hand = g.hands[1];
    const a = botDouble(g, 1, 1);
    assert.equal(botDouble(g, 1, 1), a, 'gleiche Lage, gleiche Entscheidung');
    if (a) hinter++;
    g.hands[3] = hand; // dieselbe Hand auf dem Platz vor dem Ansager
    if (botDouble(g, 3, 1)) vor++;
    g.calls[3] = { game: 'wenz', level: 0 };
    if (botDouble(g, 3, 1)) ueberboten++;
  }
  assert.ok(hinter > vor, `hinter ${hinter}, vor ${vor}`);
  assert.ok(ueberboten > vor, `überboten ${ueberboten}, vor ${vor}`);
  assert.ok(hinter < 1500 * 0.2, 'Kontra bleibt die Ausnahme');
});

test('Re: Ansager mit sehr starker Hand antwortet, schwacher nicht', () => {
  const g = spielStand({ ansager: 0, leader: 0, hands: [['EO', 'GO', 'HO', 'SO', 'EU', 'GA'], [], [], []] });
  g.kontra.stufe = 1;
  assert.equal(botDouble(g, 0, 2), true);
  g.hands[0] = ['SU', 'HU', 'H9', 'HK', 'G9', 'SK'].map(c);
  assert.equal(botDouble(g, 0, 2), false);
});

// ---- Spielstärke ----

test('Stammtisch schmiert, wenn der Gegner hinten nachweislich keinen Trumpf mehr hat', () => {
  // Platz 3 hat auf Trumpf eine Schelle gelegt: trumpffrei. Der Partner (0) liegt mit der Eichel-Sau vorn,
  // Platz 2 hat kein Eichel mehr und darf frei zugeben.
  const lage = () => spielStand({
    ansager: 0, hands: [[], [], ['G10', 'S9', 'GK', 'HK', 'G9'], []],
    stiche: [[[0, 'GO'], [1, 'HU'], [2, 'H9'], [3, 'SK']]],
    trick: [[0, 'EA'], [1, 'E9']],
  });
  assert.equal(botPlay(lage(), 2), 'G10');
});

test('Gemütlich bleibt mit festem Zufall reproduzierbar', () => {
  const lage = () => spielStand({ ansager: 0, leader: 1, hands: [[], ['GA', 'G9', 'S10', 'SK', 'H9', 'E9'], [], []] });
  const zuege = (seed) => {
    const z = seeded(seed);
    return Array.from({ length: 30 }, () => botPlay(lage(), 1, { stufe: 'gemuetlich', zufall: z })).join();
  };
  assert.equal(zuege(5), zuege(5));
});

test('Stärke: Stammtisch schlägt das bisherige Verhalten, das bisherige schlägt Gemütlich', () => {
  // Kleine Stichprobe mit festen Blättern (vollständige Messung: node tests/bot-staerke.mjs).
  const st = vergleich('stammtisch', 'bisher', 150);
  assert.ok(st.punkteJeRunde > 0.15, `Stammtisch gegen bisher: ${st.punkteJeRunde.toFixed(3)} Punkte je Runde`);
  const gem = vergleich('bisher', 'gemuetlich', 150, { start: 1001 });
  assert.ok(gem.punkteJeRunde > 0, `bisher gegen Gemütlich: ${gem.punkteJeRunde.toFixed(3)} Punkte je Runde`);
});
