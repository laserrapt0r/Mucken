// Bots für freie Plätze. Sie nutzen nur, was auch ein Mensch am Tisch weiß: die eigene Hand,
// offen liegende und schon gefallene Karten (game.stiche, game.trick, game.vor), die Ansagen und den
// Kontra-Stand. Fremde Hände (game.hands anderer Plätze) lesen sie nie.
import {
  GAMES, POINTS, TRUMP_ORDER, announceRank, cardId, cardPoints, followSuit, fullDeck, isTrump, levelsOf,
  parseCard, strength, teamOf, trickWinner,
} from './engine.js';

// ---- Handbewertung -----------------------------------------------------------

// Merkmale einer Hand für ein Spiel. Die Gewichte unten wurden per Simulation (Bot gegen Bot,
// Logistische Regression über viele zufällige Blätter) bestimmt.
function merkmale(hand, g, vorhand) {
  const order = TRUMP_ORDER[g];
  const n = order.length;
  const tr = hand.filter((c) => isTrump(c, g)).map((c) => order.indexOf(cardId(c)));
  const farbe = hand.filter((c) => !isTrump(c, g));
  const farben = [...new Set(fullDeck().filter((c) => !isTrump(c, g)).map((c) => c.s))];
  const hat = (s, r) => farbe.some((c) => c.s === s && c.r === r);
  let asse = 0;
  let zehnMitAss = 0;
  let blankeZehn = 0;
  let frei = 0;
  for (const s of farben) {
    if (hat(s, 'A')) asse++;
    if (hat(s, '10')) (hat(s, 'A') ? zehnMitAss++ : blankeZehn++);
    if (!farbe.some((c) => c.s === s)) frei++;
  }
  return [
    1,
    tr.length,
    tr.filter((i) => i < n / 3).length, // hohe Trümpfe (Muck: Ober, Wenz/Geier: die beiden höchsten)
    tr.includes(0) ? 1 : 0,
    tr.filter((i) => i >= n / 3 && i < (2 * n) / 3).length, // mittlere Trümpfe (Muck: Unter)
    asse,
    zehnMitAss,
    blankeZehn,
    tr.length >= 2 ? frei : 0,
    vorhand ? 1 : 0,
  ];
}

// Gewichte je Spiel und Ziel: [gewinnen, Schneider erreicht, Schwarz erreicht].
const GEWICHTE = {
  muck: [
    [-2.65, 0.53, 0.38, 0.17, 0.15, 0.29, -0.1, -0.02, 0.13, 0.02],
    [-4.41, 0.5, 0.45, 0.1, 0.16, 0.34, -0.25, -0.02, 0.29, 0],
    [-5.98, 0.28, 0.69, 0.4, 0.24, 0.27, -0.14, -0.04, 0.37, 0.14],
  ],
  wenz: [
    [-1.6, 0.66, 0.07, -0.15, -0.01, 0.66, -0.11, 0.1, 0.45, -0.03],
    [-3.09, 0.41, 0.07, 0.08, 0.06, 0.64, 0.06, 0.04, 0.57, 0.03],
    [-4.83, 0.27, 0.22, 0.35, -0.02, 0.67, 0.19, 0, 0.69, -0.09],
  ],
  geier: [
    [-1.48, 0.61, 0.17, -0.05, 0.18, 0.57, 0.05, 0.04, 0.34, -0.04],
    [-3.07, 0.37, 0.22, 0.13, 0.15, 0.57, 0.13, 0.03, 0.57, -0.02],
    [-4.61, -0.05, 0.51, 0.56, 0.34, 0.55, 0.13, -0.02, 0.56, 0.09],
  ],
};

const logistisch = (w, x) => 1 / (1 + Math.exp(-w.reduce((s, wi, i) => s + wi * x[i], 0)));

// Geschätzte Wahrscheinlichkeiten, als Ansager (mit unbekanntem Partner) zu gewinnen,
// Schneider bzw. Schwarz zu erreichen.
function chancen(hand, g, vorhand) {
  const x = merkmale(hand, g, vorhand);
  const [p, pS, pW] = GEWICHTE[g].map((w) => logistisch(w, x));
  // Schneider/Schwarz setzen den Sieg voraus.
  return { p, pS: Math.min(pS, p), pW: Math.min(pW, pS, p) };
}

// Grenzen für die Ansage. Mit „Muck ab 4 Trümpfen“ sagten die Bots fast jede Hand an und
// verloren jedes vierte Spiel; die Grenzen halten die Einwurfquote dennoch niedrig.
// Sagt sonst niemand an (letzter Platz der Runde, noch keine Ansage), reicht eine etwas schwächere Hand.
const GRENZE = { normal: 0.65, letzter: 0.5, partner: 0.85, schneider: 0.62, schwarz: 0.93 };

// Erwarteter Wert einer Ansage aus Sicht des Ansagepaars (ohne Einwurf und Kontra).
function erwartung(r, g, level, ch) {
  const w = r.games[g].werte;
  const verlust = r.verloren === 'angesagt' ? w[['normal', 'schneider', 'schwarz'][level]][0] : w.normal[0];
  if (level === 0) return ch.p * w.normal[0] + ch.pS * (w.normal[1] - w.normal[0]) - (1 - ch.p) * verlust;
  if (level === 1) return ch.pS * w.schneider[0] + ch.pW * (w.schneider[1] - w.schneider[0]) - (1 - ch.pS) * verlust;
  return ch.pW * w.schwarz[0] - (1 - ch.pW) * verlust;
}

function kandidaten(game, seat) {
  const r = game.rules;
  const hand = game.hands[seat];
  const vorhand = seat === game.vorhand;
  const liste = [];
  for (const g of GAMES) {
    if (!r.games[g].enabled) continue;
    const ch = chancen(hand, g, vorhand);
    // Eine Hand, die praktisch jeden Stich macht, unterschätzt die Schätzung (solche Hände sind sehr selten).
    if (schwarzSicher(hand, g)) for (const k of ['p', 'pS', 'pW']) ch[k] = Math.max(ch[k], 0.97);
    for (const level of levelsOf(r)) {
      const p = [ch.p, ch.pS, ch.pW][level];
      liste.push({ game: g, level, p, ev: erwartung(r, g, level, ch), rank: announceRank(r, g, level) });
    }
  }
  return liste;
}

// Ansage nach Güte der Hand: Spiel und Stufe mit dem besten Erwartungswert, sofern die Hand reicht.
export function botAnnounce(game, seat) {
  const r = game.rules;
  const ann = game.ann;
  const ueber = ann ? announceRank(r, ann.game, ann.level) : -1;
  // Hält der Partner die Ansage, nur mit sehr guter Hand überbieten.
  const partnerHaelt = ann && teamOf(ann.seat) === teamOf(seat) && ann.seat !== seat;
  // Hat der Partner schon „weiter“ gesagt, ist von ihm wenig Hilfe zu erwarten.
  const partnerSchwach = game.calls[(seat + 2) % 4] === 'weiter' ? 0.03 : 0;
  const ok = (k) => {
    if (k.rank <= ueber) return false;
    const normal = !ann && game.ansageTurn === 3 ? GRENZE.letzter : GRENZE.normal;
    const grenze = k.level === 2 ? GRENZE.schwarz : k.level === 1 ? GRENZE.schneider : normal;
    return k.p >= Math.max(grenze, partnerHaelt ? GRENZE.partner : 0) + partnerSchwach;
  };
  const moeglich = kandidaten(game, seat).filter(ok);
  if (!moeglich.length) return null;
  // Schwarz nur, wenn die Hand praktisch sicher ist: neben der Schätzung auch alle hohen Trümpfe.
  const sicher = moeglich.filter((k) => k.level < 2 || schwarzSicher(game.hands[seat], k.game));
  if (!sicher.length) return null;
  // Bester Erwartungswert; bei gleichem Wert die niedrigere Ansage.
  sicher.sort((a, b) => b.ev - a.ev || a.rank - b.rank);
  const best = sicher[0];
  return { game: best.game, level: best.level };
}

// Schwarz: Alle eigenen Trümpfe sind die höchsten in lückenloser Folge (Muck: mindestens fünf,
// Wenz/Geier: alle vier), daneben höchstens Asse. Beim Wenz/Geier ist das sicher, beim Muck fast.
function schwarzSicher(hand, g) {
  const order = TRUMP_ORDER[g];
  const tr = hand.filter((c) => isTrump(c, g)).map((c) => order.indexOf(cardId(c))).sort((a, b) => a - b);
  let folge = 0;
  while (tr[folge] === folge) folge++;
  const rest = hand.filter((c) => !isTrump(c, g));
  const genug = folge === tr.length && (g === 'muck' ? folge >= 5 : folge === 4);
  return genug && rest.every((c) => c.r === 'A');
}

// Freies Pflichtspiel: Der Bot muss ansagen und nimmt das Spiel, für das seine Hand am besten passt.
export function botPflicht(game, seat) {
  const liste = kandidaten(game, seat);
  const normal = liste.filter((k) => k.level === 0).sort((a, b) => b.ev - a.ev);
  const best = normal[0];
  const schneider = liste.find((k) => k.game === best.game && k.level === 1);
  if (schneider && schneider.p >= GRENZE.schneider && schneider.ev > best.ev) return { game: best.game, level: 1 };
  return { game: best.game, level: 0 };
}

// ---- Wissen am Tisch ---------------------------------------------------------

// Was jeder am Tisch weiß: gefallene Karten, welche Farbe (oder Trumpf, 'T') ein Platz nicht mehr hat,
// wie oft eine Farbe schon angespielt wurde, und welche Karten noch unbekannt in fremden Händen sind.
function wissen(game, seat) {
  const g = game.contract.game;
  const gefallen = new Set();
  const frei = [new Set(), new Set(), new Set(), new Set()];
  const angespielt = {};
  const stiche = game.stiche.map((s) => s.plays);
  if (game.trick.length) {
    const laufend = [...game.trick];
    game.vor.forEach((card, s) => { if (card) laufend.push({ seat: s, card }); });
    stiche.push(laufend);
  }
  for (const plays of stiche) {
    const led = followSuit(plays[0].card, g);
    angespielt[led] = (angespielt[led] || 0) + 1;
    for (const p of plays) {
      gefallen.add(cardId(p.card));
      if (followSuit(p.card, g) !== led) frei[p.seat].add(led);
    }
  }
  const eigen = new Set(game.hands[seat].map(cardId));
  const unbekannt = fullDeck().filter((c) => !gefallen.has(cardId(c)) && !eigen.has(cardId(c)));
  // Karten, die ein Platz noch haben kann (nach dem, was er bisher nicht bedienen konnte).
  const kannHaben = (s) => unbekannt.filter((c) => !frei[s].has(followSuit(c, g)));
  return { g, frei, angespielt, unbekannt, kannHaben };
}

// ---- Kartenspiel -------------------------------------------------------------

// Wie ungern gibt man eine Karte her? Trümpfe und Asse behält man, Einzelkarten in Farben gibt man gern ab.
function abwurfKosten(c, hand, g) {
  if (isTrump(c, g)) return 20 + (TRUMP_ORDER[g].length - TRUMP_ORDER[g].indexOf(cardId(c))) + POINTS[c.r];
  let k = POINTS[c.r];
  if (c.r === 'A') k += 8;
  const inFarbe = hand.filter((x) => !isTrump(x, g) && x.s === c.s);
  if (c.r === '10' && inFarbe.some((x) => x.r === 'A')) k += 2;
  if (inFarbe.length === 1 && c.r !== 'A') k -= 1.5; // Farbe frei machen
  return k;
}

// Was kostet es, mit einer Karte zu stechen? Hohe Trümpfe sind teuer, Farbkarten billig.
function stechKosten(c, g) {
  if (!isTrump(c, g)) return POINTS[c.r] / 4;
  const n = TRUMP_ORDER[g].length;
  return 3 + (n - TRUMP_ORDER[g].indexOf(cardId(c))) * (12 / n) / 2;
}

const billigste = (list, f) => list.reduce((a, b) => (f(b) < f(a) ? b : a));

export function botPlay(game, seat) {
  const legal = game.legal(seat);
  if (legal.length === 1) return legal[0];
  const cards = legal.map(parseCard);
  const w = wissen(game, seat);
  if (game.trick.length === 0) return cardId(ausspielen(game, seat, cards, w));
  return cardId(zugeben(game, seat, cards, w));
}

function ausspielen(game, seat, cards, w) {
  const { g } = w;
  const hand = game.hands[seat];
  const team = teamOf(seat);
  const ansagePaar = teamOf(game.contract.seat) === team;
  const partner = (seat + 2) % 4;
  const gegner = [(seat + 1) % 4, (seat + 3) % 4];
  const offeneTr = w.unbekannt.filter((c) => isTrump(c, g));
  const hoechsterOffen = offeneTr.reduce((m, c) => Math.max(m, strength(c, g)), -1);
  const trumpf = cards.filter((c) => isTrump(c, g));
  const gegnerHabenTrumpf = offeneTr.length > 0 && gegner.some((s) => !w.frei[s].has('T'));
  const bossTr = trumpf.filter((c) => strength(c, g) > hoechsterOffen);

  // Ansagepaar: Trumpf ziehen, solange die Gegner noch Trumpf haben können.
  if (ansagePaar && trumpf.length && gegnerHabenTrumpf) {
    if (bossTr.length) return billigste(bossTr, (c) => strength(c, g));
    if (trumpf.length >= 2 || trumpf.length === cards.length) {
      // Niedrigen Trumpf vorspielen, damit der Partner mit einem hohen übernehmen kann.
      return billigste(trumpf, (c) => POINTS[c.r] + strength(c, g) / 100);
    }
  }

  // Farbkarten bewerten.
  const farbe = cards.filter((c) => !isTrump(c, g));
  if (!farbe.length) {
    // Nur Trümpfe: den sicheren höchsten, sonst den billigsten.
    return bossTr.length ? billigste(bossTr, (c) => strength(c, g)) : billigste(trumpf, (c) => POINTS[c.r] + strength(c, g) / 100);
  }
  const gegnerTrumpfMoeglich = (s) => offeneTr.length > 0 && !w.frei[s].has('T');
  const wert = (c) => {
    const offenInFarbe = w.unbekannt.filter((x) => !isTrump(x, g) && x.s === c.s);
    const hoeher = offenInFarbe.filter((x) => strength(x, g) > strength(c, g));
    const gelaufen = w.angespielt[c.s] || 0;
    const eigeneInFarbe = hand.filter((x) => !isTrump(x, g) && x.s === c.s).length;
    // Kann ein Gegner die Farbe schon nicht mehr bedienen und hat vielleicht Trumpf, wird gestochen.
    const gegnerSticht = gegner.some((s) => w.frei[s].has(c.s) && gegnerTrumpfMoeglich(s));
    const partnerSticht = w.frei[partner].has(c.s) && !w.frei[partner].has('T') && offeneTr.length > 0;
    let s = 0;
    if (hoeher.length === 0) {
      // Höchste Karte der Farbe (die Sau oder was nach ihr übrig ist).
      if (gegnerSticht) s -= 6;
      else if (gelaufen === 0) s += 10 + POINTS[c.r] / 4;
      else if (offenInFarbe.length >= 2) s += 5;
      else s += 1; // fast alle Karten der Farbe sind weg: Gegner können wohl stechen
    } else {
      // Eine Farbe anspielen, deren höhere Karten noch draußen sind, kostet meist.
      s -= 2 + POINTS[c.r] / 2;
      if (c.r === '10') s -= 4; // blanke Zehn nicht vorspielen
      if (partnerSticht && !gegnerSticht) s += 9 - POINTS[c.r] / 2;
      if (eigeneInFarbe === 1 && !ansagePaar) s += 1.5; // kurze Farbe: danach kann man selbst stechen
      if (gelaufen > 0 && !gegnerSticht) s += 1; // Farbe schon gelaufen: weniger Überraschungen
    }
    if (game.contract.level === 2 && !ansagePaar && hoeher.length === 0) s += 5; // gegen Schwarz zählt jeder Stich
    return s;
  };
  let best = null;
  let bestWert = -Infinity;
  for (const c of farbe) {
    const v = wert(c) - abwurfKosten(c, hand, g) / 20;
    if (v > bestWert) { bestWert = v; best = c; }
  }
  // Gegner: mit dem höchsten Trumpf lieber selbst einen Stich holen, als eine schlechte Farbe anzuspielen.
  if (!ansagePaar && bestWert < -3 && bossTr.length) return billigste(bossTr, (c) => strength(c, g));
  // Ansagepaar ohne sinnvolle Farbe: mit Trumpf weiterspielen.
  if (ansagePaar && bestWert < -3 && trumpf.length) return billigste(trumpf, (c) => POINTS[c.r] + strength(c, g) / 100);
  return best;
}

function zugeben(game, seat, cards, w) {
  const { g } = w;
  const hand = game.hands[seat];
  const team = teamOf(seat);
  const partner = (seat + 2) % 4;
  // Bei einer Schwarz-Ansage zählt jeder Stich, auf beiden Seiten, auch ohne Augen.
  const schwarz = game.contract.level === 2;
  const spaeter = [];
  for (let i = 1; i <= 3 - game.trick.length; i++) spaeter.push((seat + i) % 4);
  const bekannt = spaeter.filter((s) => game.vor[s]).map((s) => ({ seat: s, card: game.vor[s] }));
  const gegnerNach = spaeter.filter((s) => !game.vor[s] && teamOf(s) !== team);
  const moeglich = gegnerNach.map((s) => [s, w.kannHaben(s)]);
  const augen = cardPoints([...game.trick, ...bekannt].map((p) => p.card));

  // Wie viele unbekannte Karten könnten den Stich nach dieser Karte noch für die Gegner holen?
  const schlaeger = (c) => {
    const stich = [...game.trick, { seat, card: c }, ...bekannt];
    if (teamOf(trickWinner(stich, g)) !== team) return Infinity;
    const ids = new Set();
    for (const [s, liste] of moeglich) {
      for (const x of liste) if (teamOf(trickWinner([...stich, { seat: s, card: x }], g)) !== team) ids.add(cardId(x));
    }
    return ids.size;
  };

  if (teamOf(trickWinner(game.trick, g)) === team && trickWinner(game.trick, g) === partner) {
    // Schmieren: Ist der Stich dem eigenen Paar sicher, die Karte mit den meisten Augen dazulegen.
    const schmier = schmierKarte(game, seat, cards);
    if (schmier) return schmier;
  }

  const mitSchlaeger = cards.map((c) => ({ c, n: schlaeger(c) }));
  const sichere = mitSchlaeger.filter((x) => x.n === 0).map((x) => x.c);
  const partnerVorn = trickWinner(game.trick, g) === partner;

  if (sichere.length) {
    const c = billigste(sichere, (x) => stechKosten(x, g));
    // Ein sicherer Stich lohnt sich bei Augen, gegen/für Schwarz oder wenn er billig ist.
    const lohnt = schwarz || augen + POINTS[c.r] >= 4 || stechKosten(c, g) <= 3 || !partnerVorn;
    if (lohnt && !(partnerVorn && isTrump(c, g) && augen < 10)) {
      // Mit sicherem Stich lieber Augen mitnehmen: die teuerste sichere Karte, wenn sie keine Trumpfkraft kostet.
      const fett = sichere.filter((x) => !isTrump(x, g)).sort((a, b) => POINTS[b.r] - POINTS[a.r])[0];
      return fett && POINTS[fett.r] > POINTS[c.r] ? fett : c;
    }
  }

  if (!partnerVorn) {
    // Unsicher gewinnende Karten: die mit den wenigsten möglichen Schlägern, wenn sich der Stich lohnt.
    const gewinnend = mitSchlaeger.filter((x) => Number.isFinite(x.n) && x.n > 0);
    if (gewinnend.length && (schwarz || augen >= 10 || gegnerNach.length === 0)) {
      gewinnend.sort((a, b) => a.n - b.n || stechKosten(a.c, g) - stechKosten(b.c, g));
      const kandidat = gewinnend[0];
      // Wenn fast jede offene Karte schlägt, lohnt der Einsatz nicht (außer bei viel Augen).
      if (kandidat.n <= 3 || augen >= 15 || schwarz) return kandidat.c;
    }
  }

  // Nicht stechen: billig abwerfen. Liegt der Stich beim Partner, aber nicht sicher, keine Augen riskieren.
  return billigste(cards, (c) => abwurfKosten(c, hand, g));
}

// Karten, die der Bot nicht kennt: alles außer der eigenen Hand und den offen liegenden Karten.
function unbekannteKarten(game, seat) {
  const offen = new Set([
    ...game.hands[seat].map(cardId),
    ...game.trick.map((p) => cardId(p.card)),
    ...game.vor.filter(Boolean).map(cardId),
    ...game.stiche.flatMap((s) => s.plays.map((p) => cardId(p.card))),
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

// ---- Kontra, Re, Hirsch, Supra -------------------------------------------------

// Fester „Zufall“ je Hand und Platz: Ein Bot entscheidet bei gleicher Lage immer gleich
// (Tests bleiben reproduzierbar), wirkt am Tisch aber nicht schematisch.
function launeVon(hand, seat, stufe) {
  let h = 2166136261 ^ (seat * 31 + stufe);
  for (const id of hand.map(cardId).sort()) {
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 2 ** 32;
}

// Kontra/Hirsch (Gegner) und Re/Supra (Ansagepaar) mit deutlich überdurchschnittlicher Hand.
// Berücksichtigt: eigene Gewinnchance im angesagten Spiel, ob man hinter dem Ansager sitzt (dann
// spielt man nach ihm), ob die eigene Ansage überboten wurde, und eine kleine feste Laune.
export function botDouble(game, seat, next) {
  const g = game.contract.game;
  const hand = game.hands[seat];
  const ansager = game.contract.seat;
  const { p } = chancen(hand, g, seat === game.vorhand);
  let grenze;
  if (next % 2 === 1) {
    // Kontra (1) und Hirsch (3): Gegner des Ansagepaars.
    grenze = next === 1 ? 0.74 : 0.86;
    if (seat === (ansager + 1) % 4) grenze -= 0.05; // sitzt direkt hinter dem Ansager
    const eigene = game.calls[seat];
    if (eigene && eigene !== 'weiter') grenze -= 0.05; // eigene Ansage wurde überboten
  } else {
    // Re (2) und Supra (4): Ansager selbst braucht mehr als für die Ansage, sein Partner eine gute Hand.
    grenze = seat === ansager ? (next === 2 ? 0.86 : 0.93) : (next === 2 ? 0.75 : 0.88);
  }
  grenze += (launeVon(hand, seat, next) - 0.5) * 0.08;
  return p >= grenze;
}
