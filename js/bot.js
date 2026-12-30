// Einfache Bots für freie Plätze. Sie sehen nur ihre eigene Hand und den offenen Stich.
import { GAMES, POINTS, TRUMP_ORDER, announceRank, cardId, cardPoints, fullDeck, isTrump, parseCard, strength, trickWinner } from './engine.js';

const cardValue = (c, game) => POINTS[c.r] * 100 + strength(c, game);

// Entscheidet die Ansage: höchstes aktives Spiel mit ausreichend Trümpfen, sofern es über der bisherigen Ansage liegt.
export function botAnnounce(game, seat) {
  const r = game.rules;
  const hand = game.hands[seat];
  const trumps = (g) => hand.filter((c) => isTrump(c, g)).length;
  // Durchschnitt: Muck 3 Trümpfe, Wenz/Geier 1. Mit 5 für Muck sagten Bots so selten an, dass ständig eingeworfen wurde.
  const need = { muck: 4, wenz: 3, geier: 3 };
  const candidates = GAMES.filter((g) => r.games[g].enabled)
    .sort((a, b) => announceRank(r, b, 0) - announceRank(r, a, 0));
  for (const g of candidates) {
    if (trumps(g) < need[g]) continue;
    const rank = announceRank(r, g, 0);
    if (game.ann && rank <= announceRank(r, game.ann.game, game.ann.level)) continue;
    return { game: g, level: 0 };
  }
  return null;
}

// Freies Pflichtspiel: Der Bot muss ansagen und nimmt das Spiel, für das seine Hand am besten passt.
export function botPflicht(game, seat) {
  const r = game.rules;
  const hand = game.hands[seat];
  const avg = { muck: 3, wenz: 1, geier: 1 };
  const score = (g) => hand.filter((c) => isTrump(c, g)).length - avg[g];
  const best = GAMES.filter((g) => r.games[g].enabled).sort((a, b) => score(b) - score(a))[0];
  return { game: best, level: 0 };
}

export function botPlay(game, seat) {
  const g = game.contract.game;
  const legal = game.legal(seat);
  if (legal.length === 1) return legal[0];
  const cards = legal.map(parseCard);
  const partner = (seat + 2) % 4;

  if (game.trick.length === 0) {
    // Ausspiel: mit mehreren Trümpfen Trumpf ziehen, sonst die billigste Karte.
    const trumps = cards.filter((c) => isTrump(c, g));
    if (trumps.length >= 2) return cardId(trumps.sort((a, b) => strength(b, g) - strength(a, g))[0]);
    return cardId(cards.sort((a, b) => cardValue(a, g) - cardValue(b, g))[0]);
  }

  const trickSoFar = game.trick; // [{seat, card}]
  const cheapest = (list) => list.slice().sort((a, b) => cardValue(a, g) - cardValue(b, g))[0];
  if (trickWinner(trickSoFar, g) === partner) {
    // Schmieren: Ist der Stich dem eigenen Paar sicher, die Karte mit den meisten Augen dazulegen.
    const schmier = schmierKarte(game, seat, cards);
    return cardId(schmier ?? cheapest(cards));
  }

  const winning = cards.filter((c) => trickWinner([...trickSoFar, { seat, card: c }], g) === seat);
  const pointsOnTable = cardPoints(trickSoFar.map((p) => p.card));
  // Bei einer Schwarz-Ansage zählt jeder Stich, auf beiden Seiten, auch ohne Augen.
  const schwarz = game.contract.level === 2;
  if (winning.length && (schwarz || pointsOnTable >= 10 || winning.length === cards.length)) {
    return cardId(cheapest(winning));
  }
  return cardId(cheapest(cards));
}

// Karten, die der Bot nicht kennt: alles außer der eigenen Hand und den offen liegenden Karten.
function unbekannteKarten(game, seat) {
  const offen = new Set([
    ...game.hands[seat].map(cardId),
    ...game.trick.map((p) => cardId(p.card)),
    ...game.vor.filter(Boolean).map(cardId),
  ]);
  return fullDeck().filter((c) => !offen.has(cardId(c)));
}

// Sucht eine Schmierkarte: nur wenn der Stich nach dieser Karte für das eigene Paar nicht mehr zu
// verlieren ist. Später sitzende Spieler, deren Karte schon offen vorgeworfen liegt, zählen mit dieser
// Karte; für die übrigen wird jede unbekannte Karte angenommen (vorsichtig, ohne Bedienpflicht).
function schmierKarte(game, seat, cards) {
  const g = game.contract.game;
  const team = seat % 2;
  const spaeter = [];
  for (let i = 1; i <= 3 - game.trick.length; i++) spaeter.push((seat + i) % 4);
  const bekannt = spaeter.filter((s) => game.vor[s]).map((s) => ({ seat: s, card: game.vor[s] }));
  const offen = spaeter.filter((s) => !game.vor[s]);
  const fremd = offen.length ? unbekannteKarten(game, seat) : [];
  const sicher = (c) => {
    const stich = [...game.trick, { seat, card: c }, ...bekannt];
    if (trickWinner(stich, g) % 2 !== team) return false;
    // Reihenfolge der Plätze im Stich spielt für trickWinner keine Rolle, nur wer was gelegt hat.
    return offen.every((s) => fremd.every((x) => trickWinner([...stich, { seat: s, card: x }], g) % 2 === team));
  };
  const kandidaten = cards.filter((c) => POINTS[c.r] > 0 && sicher(c));
  if (!kandidaten.length) return null;
  // Ober sind zu wertvoll zum Schmieren, solange es anderes gibt.
  const ohneOber = kandidaten.filter((c) => c.r !== 'O');
  const liste = ohneOber.length ? ohneOber : kandidaten;
  return liste.sort((a, b) => POINTS[b.r] - POINTS[a.r] || strength(a, g) - strength(b, g))[0];
}

// Kontra, Re, Hirsch, Supra: nur mit deutlich überdurchschnittlicher Hand.
// Im Schnitt hat jeder beim Muck 3 Trümpfe, bei Wenz und Geier 1.
export function botDouble(game, seat, next) {
  const g = game.contract.game;
  const hand = game.hands[seat];
  const trumps = hand.filter((c) => isTrump(c, g));
  const top = trumps.filter((c) => TRUMP_ORDER[g].indexOf(cardId(c)) < 2).length;
  const aces = hand.filter((c) => !isTrump(c, g) && c.r === 'A').length;
  const score = trumps.length - (g === 'muck' ? 3 : 1) + top + aces * 0.5;
  const need = [0, 2.5, 3.5, 4, 5][next] ?? Infinity;
  return score >= need;
}
