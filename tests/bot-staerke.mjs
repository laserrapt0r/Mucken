// Stärkemessung der Bot-Stufen: Zwei Stufen spielen paarweise gegeneinander, jede Hand zweimal
// mit vertauschten Plätzen („Duplikat“), damit das Kartenglück herausfällt.
// Aufruf: node tests/bot-staerke.mjs [Anzahl Blätter, Vorgabe 1000]
// Auch als Modul nutzbar (tests/bot.test.mjs misst mit weniger Blättern).
import { DEFAULT_RULES, Game } from '../js/engine.js';
import { botAnnounce, botDouble, botPflicht, botPlay } from '../js/bot.js';

export function seeded(seed) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 2 ** 32;
  };
}

// Eine Runde (samt Einwürfen) mit festen Karten; stufen = Stufe je Platz. Ergebnis aus Sicht von Paar 0.
export function runde(seed, stufen, rules = DEFAULT_RULES, zeiten = null) {
  const g = new Game(structuredClone(rules), ['A', 'B', 'C', 'D'], { dealer: seed % 4, rng: seeded(seed * 2654435761) });
  const zufall = seeded(seed * 40503 + 17); // nur „Gemütlich“ würfelt
  const opts = stufen.map((stufe) => ({ stufe, zufall }));
  let guard = 0;
  while (g.phase !== 'fertig' && guard++ < 2000) {
    const s = g.turnSeat;
    const o = opts[s];
    if (g.phase === 'ansage') {
      const a = g.pflichtWahl === s ? botPflicht(g, s, o) : botAnnounce(g, s, o);
      g.announce(s, a ? a.game : null, a ? a.level : 0);
      continue;
    }
    const next = g.canDouble(s);
    if (next && botDouble(g, s, next, o)) { g.double(s); continue; }
    if (g.kontra.frage) { g.kontraGut(s); continue; }
    const t0 = zeiten ? performance.now() : 0;
    const id = botPlay(g, s, o);
    if (zeiten) zeiten.push(performance.now() - t0);
    g.play(s, id);
  }
  const r = g.result;
  return { wert: r.winner === 0 ? r.value : -r.value, ansage: r.declarerTeam, gewonnen: r.declarerWins };
}

// Stufe a gegen Stufe b über n Blätter. Liefert Punkte je Runde für a (mit Standardfehler) und Siegquoten.
export function vergleich(a, b, n, { start = 1, rules = DEFAULT_RULES } = {}) {
  const diffs = [];
  let siegeA = 0;
  let ansagenA = 0;
  let ansagenAGewonnen = 0;
  let ansagenB = 0;
  let ansagenBGewonnen = 0;
  const zeiten = [];
  for (let seed = start; seed < start + n; seed++) {
    const x = runde(seed, [a, b, a, b], rules, zeiten); // a sitzt auf 0/2
    const y = runde(seed, [b, a, b, a], rules, zeiten); // a sitzt auf 1/3
    diffs.push((x.wert - y.wert) / 2);
    if (x.wert > 0) siegeA++;
    if (y.wert < 0) siegeA++;
    for (const [e, aPaar] of [[x, 0], [y, 1]]) {
      if (e.ansage === aPaar) { ansagenA++; if (e.gewonnen) ansagenAGewonnen++; } else { ansagenB++; if (e.gewonnen) ansagenBGewonnen++; }
    }
  }
  const mittel = diffs.reduce((s, d) => s + d, 0) / n;
  const varianz = diffs.reduce((s, d) => s + (d - mittel) ** 2, 0) / (n - 1);
  zeiten.sort((p, q) => p - q);
  return {
    punkteJeRunde: mittel,
    fehler: Math.sqrt(varianz / n),
    siegquote: siegeA / (2 * n),
    ansageQuoteA: ansagenAGewonnen / Math.max(1, ansagenA),
    ansageQuoteB: ansagenBGewonnen / Math.max(1, ansagenB),
    ansagenA,
    ansagenB,
    zugMittelMs: zeiten.reduce((s, t) => s + t, 0) / zeiten.length,
    zug99Ms: zeiten[Math.floor(zeiten.length * 0.99)],
    zugMaxMs: zeiten[zeiten.length - 1],
  };
}

const prozent = (x) => `${(x * 100).toFixed(1)} %`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2]) || 1000;
  for (const [a, b] of [['stammtisch', 'bisher'], ['stammtisch', 'gemuetlich'], ['bisher', 'gemuetlich']]) {
    const t0 = performance.now();
    const v = vergleich(a, b, n);
    console.log(`${a} gegen ${b}, ${n} Blätter doppelt gespielt (${((performance.now() - t0) / 1000).toFixed(1)} s):`);
    console.log(`  ${v.punkteJeRunde >= 0 ? '+' : ''}${v.punkteJeRunde.toFixed(3)} ± ${v.fehler.toFixed(3)} Punkte je Runde für ${a}, gewinnt ${prozent(v.siegquote)} der Runden`);
    console.log(`  Ansagen gewonnen: ${a} ${prozent(v.ansageQuoteA)} von ${v.ansagenA}, ${b} ${prozent(v.ansageQuoteB)} von ${v.ansagenB}`);
    console.log(`  Bedenkzeit je Karte: Mittel ${v.zugMittelMs.toFixed(3)} ms, 99 % unter ${v.zug99Ms.toFixed(2)} ms, höchstens ${v.zugMaxMs.toFixed(1)} ms`);
  }
}
