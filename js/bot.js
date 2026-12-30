// Bots für freie Plätze. Sie nutzen nur, was auch ein Mensch am Tisch weiß: die eigene Hand,
// offen liegende und schon gefallene Karten (game.stiche, game.trick, game.vor), die Ansagen und den
// Kontra-Stand. Fremde Hände (game.hands anderer Plätze) lesen sie nie.
import {
  GAMES, POINTS, TRUMP_ORDER, announceRank, cardId, spielErlaubt, cardPoints, followSuit, fullDeck, isTrump, legalCards, levelsOf,
  parseCard, strength, tableValue, teamOf, trickWinner,
} from './engine.js';

// ---- Spielstärke ---------------------------------------------------------------
// „Stammtisch“ (Vorgabe) spielt so gut, wie es mit dem Wissen am Tisch geht; „Gemütlich“ sagt
// vorsichtiger an, vergisst gefallene Karten und greift ab und zu daneben – aber immer regelkonform.
// Alle Bot-Funktionen nehmen als letztes Argument { stufe, zufall } (zufall: Zahl in [0, 1),
// nur für „Gemütlich“; Vorgabe Math.random). Ohne Angabe spielt der Bot „Stammtisch“.
export const BOT_STUFEN = ['gemuetlich', 'stammtisch'];
export const BOT_STUFE_NAME = { gemuetlich: 'Gemütlich', stammtisch: 'Stammtisch' };
export const BOT_STUFE_VORGABE = 'stammtisch';

// Grenzen für die Ansage. Mit „Muck ab 4 Trümpfen“ sagten die Bots fast jede Hand an und
// verloren jedes vierte Spiel; die Grenzen halten die Einwurfquote dennoch niedrig.
// Sagt sonst niemand an (letzter Platz der Runde, noch keine Ansage), reicht eine etwas schwächere Hand.
const GRENZE = { normal: 0.65, letzter: 0.5, partner: 0.85, schneider: 0.62, schwarz: 0.93 };

const PROFILE = {
  // Verhalten bis Version 0.3.3, nur noch als Vergleich für die Stärkemessung (tests/bot-staerke.mjs).
  bisher: {
    grenze: GRENZE, partnerSchonen: false, schmierWissen: false, endspiel: 0,
    vergesslich: false, fehler: 0, schmierLust: 1, ansageRauschen: 0, kontraAufschlag: 0,
  },
  stammtisch: {
    // Weil der Stammtisch-Bot das Endspiel durchrechnet, gewinnt er knappere Hände und sagt früher an
    // (Grenzen per Simulation bestimmt: zwischen 0,5 und 0,6 kaum Unterschied, 0,65 und 0,45 schwächer).
    grenze: { normal: 0.55, letzter: 0.47, partner: 0.8, schneider: 0.62, schwarz: 0.93 },
    partnerSchonen: true, // sticht nicht über einen Partner, der den Stich sicher hat
    schmierWissen: true, // rechnet beim Schmieren mit, wer welche Farbe nicht mehr hat
    endspiel: 4, // ab vier Karten auf der Hand: zum Wissen passende Verteilungen durchrechnen
    vergesslich: false, fehler: 0, schmierLust: 1, ansageRauschen: 0, kontraAufschlag: 0,
  },
  gemuetlich: {
    // Vorsichtiger: höhere Grenzen, Schneider seltener, Schwarz nur mit sicherer Hand.
    grenze: { normal: 0.7, letzter: 0.55, partner: 0.9, schneider: 0.72, schwarz: 0.97 },
    partnerSchonen: false, schmierWissen: false, endspiel: 0,
    vergesslich: true, // merkt sich nur den letzten Stich
    fehler: 0.12, // greift ab und zu zu einer anderen erlaubten Karte
    schmierLust: 0.5, // denkt nur jedes zweite Mal ans Schmieren
    ansageRauschen: 0.08, // schätzt seine Hand mal besser, mal schlechter ein
    kontraAufschlag: 0.05,
  },
};

function profilVon(opts) {
  const p = PROFILE[opts?.stufe] || PROFILE[BOT_STUFE_VORGABE];
  return { ...p, zufall: opts?.zufall || Math.random };
}

// Leichte Schwankung (±rauschen), nur bei „Gemütlich“.
const rauschen = (p) => (p.ansageRauschen ? (p.zufall() - 0.5) * 2 * p.ansageRauschen : 0);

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

// Erwarteter Wert einer Ansage aus Sicht des Ansagepaars (ohne Einwurf und Kontra).
function erwartung(r, g, level, ch) {
  const w = r.games[g].werte;
  const verlust = r.verloren === 'angesagt' ? w[['normal', 'schneider', 'schwarz'][level]][0] : w.normal[0];
  // Zuschläge nur für Stufen, die die Hausregel kennt (gesperrte Tabellenzellen zählen nicht).
  const mitS = r.schneider.enabled;
  const mitW = r.schwarz.enabled;
  if (level === 0) {
    const zuschlag = mitS ? ch.pS * (w.normal[1] - w.normal[0]) : mitW ? ch.pW * (w.normal[2] - w.normal[0]) : 0;
    return ch.p * w.normal[0] + zuschlag - (1 - ch.p) * verlust;
  }
  if (level === 1) return ch.pS * w.schneider[0] + (mitW ? ch.pW * (w.schneider[1] - w.schneider[0]) : 0) - (1 - ch.pS) * verlust;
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
export function botAnnounce(game, seat, opts) {
  const pr = profilVon(opts);
  const G = pr.grenze;
  const r = game.rules;
  const ann = game.ann;
  const ueber = ann ? announceRank(r, ann.game, ann.level) : -1;
  // Hält der Partner die Ansage, nur mit sehr guter Hand überbieten.
  const partnerHaelt = ann && teamOf(ann.seat) === teamOf(seat) && ann.seat !== seat;
  // Hat der Partner schon „weiter“ gesagt, ist von ihm wenig Hilfe zu erwarten.
  const partnerSchwach = game.calls[(seat + 2) % 4] === 'weiter' ? 0.03 : 0;
  const laune = rauschen(pr);
  const ok = (k) => {
    if (k.rank <= ueber || !spielErlaubt(r, game.eigenes[seat], k.game)) return false;
    const normal = !ann && game.ansageTurn === 3 ? G.letzter : G.normal;
    const grenze = k.level === 2 ? G.schwarz : k.level === 1 ? G.schneider : normal;
    return k.p + laune >= Math.max(grenze, partnerHaelt ? G.partner : 0) + partnerSchwach;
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
export function botPflicht(game, seat, opts) {
  const G = profilVon(opts).grenze;
  const liste = kandidaten(game, seat);
  const normal = liste.filter((k) => k.level === 0).sort((a, b) => b.ev - a.ev);
  const best = normal[0];
  const schneider = liste.find((k) => k.game === best.game && k.level === 1);
  if (schneider && schneider.p >= G.schneider && schneider.ev > best.ev) return { game: best.game, level: 1 };
  return { game: best.game, level: 0 };
}

// ---- Wissen am Tisch ---------------------------------------------------------

// Was jeder am Tisch weiß: gefallene Karten, welche Farbe (oder Trumpf, 'T') ein Platz nicht mehr hat,
// wie oft eine Farbe schon angespielt wurde, und welche Karten noch unbekannt in fremden Händen sind.
// vergesslich: nur der letzte Stich und der laufende bleiben im Kopf (für „Gemütlich“).
function wissen(game, seat, vergesslich = false) {
  const g = game.contract.game;
  const gefallen = new Set();
  const frei = [new Set(), new Set(), new Set(), new Set()];
  const angespielt = {};
  const stiche = (vergesslich ? game.stiche.slice(-1) : game.stiche).map((s) => s.plays);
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

export function botPlay(game, seat, opts) {
  const p = profilVon(opts);
  const legal = game.legal(seat);
  if (legal.length === 1) return legal[0];
  // „Gemütlich“: ab und zu eine andere erlaubte Karte, wie sie einem am Tisch halt passiert.
  if (p.fehler && p.zufall() < p.fehler) return legal[Math.floor(p.zufall() * legal.length)];
  const cards = legal.map(parseCard);
  const w = wissen(game, seat, p.vergesslich);
  const faustregel = game.trick.length === 0 ? ausspielen(game, seat, cards, w) : zugeben(game, seat, cards, w, p);
  if (p.endspiel && game.hands[seat].length <= p.endspiel) {
    const gerechnet = endspiel(game, seat, cards, w, faustregel);
    if (gerechnet) return cardId(gerechnet);
  }
  return cardId(faustregel);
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

function zugeben(game, seat, cards, w, p) {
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

  const partnerVorn = trickWinner(game.trick, g) === partner;
  if (partnerVorn && (p.schmierLust >= 1 || p.zufall() < p.schmierLust)) {
    // Schmieren: Ist der Stich dem eigenen Paar sicher, die Karte mit den meisten Augen dazulegen.
    const schmier = schmierKarte(game, seat, cards, p.schmierWissen ? w : null);
    if (schmier) return schmier;
    // Hat der Partner den Stich ohnehin sicher, nicht darüber stechen: billig abwerfen.
    if (p.partnerSchonen && !schwarz) {
      const billig = billigste(cards, (c) => abwurfKosten(c, hand, g));
      if (schlaeger(billig) === 0) return billig;
    }
  }

  const mitSchlaeger = cards.map((c) => ({ c, n: schlaeger(c) }));
  const sichere = mitSchlaeger.filter((x) => x.n === 0).map((x) => x.c);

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
// Mit Wissen (w) nur die Karten, die der Platz nach seinen Fehlfarben noch haben kann.
function schmierKarte(game, seat, cards, w) {
  const g = game.contract.game;
  const team = seat % 2;
  const spaeter = [];
  for (let i = 1; i <= 3 - game.trick.length; i++) spaeter.push((seat + i) % 4);
  const bekannt = spaeter.filter((s) => game.vor[s]).map((s) => ({ seat: s, card: game.vor[s] }));
  const offen = spaeter.filter((s) => !game.vor[s]);
  const alle = offen.length && !w ? unbekannteKarten(game, seat) : [];
  const fremd = (s) => (w ? w.kannHaben(s) : alle);
  const sicher = (c) => {
    const stich = [...game.trick, { seat, card: c }, ...bekannt];
    if (trickWinner(stich, g) % 2 !== team) return false;
    // Reihenfolge der Plätze im Stich spielt für trickWinner keine Rolle, nur wer was gelegt hat.
    return offen.every((s) => fremd(s).every((x) => trickWinner([...stich, { seat: s, card: x }], g) % 2 === team));
  };
  const kandidaten = cards.filter((c) => POINTS[c.r] > 0 && sicher(c));
  if (!kandidaten.length) return null;
  // Ober sind zu wertvoll zum Schmieren, solange es anderes gibt.
  const ohneOber = kandidaten.filter((c) => c.r !== 'O');
  const liste = ohneOber.length ? ohneOber : kandidaten;
  return liste.sort((a, b) => POINTS[b.r] - POINTS[a.r] || strength(a, g) - strength(b, g))[0];
}

// ---- Endspiel: durchrechnen --------------------------------------------------
// Mit wenigen Karten auf der Hand verteilt der Bot die unbekannten Karten mehrmals zufällig auf die
// anderen Plätze – passend zu dem, was am Tisch zu sehen war (wer welche Farbe nicht bedienen konnte,
// wie viele Karten jeder noch hat) – und rechnet jede Verteilung bis zum letzten Stich durch. Er nimmt
// die Karte, die über alle Verteilungen das beste Ergebnis bringt. Fremde Hände liest er dabei nicht.

// Rechenzeit begrenzen: höchstens 20 Verteilungen; ab rund 10 000 Suchschritten keine weitere
// (mindestens aber vier), und eine Verteilung, die über 30 000 hinausliefe, zählt nicht mehr.
// So bleibt ein Zug am PC unter etwa 15 ms, auf dem Handy ohne spürbare Pause.
const EINST = { WELTEN: 20, MIN: 4, BUDGET: 10000, HART: 30000 };
let knoten = 0;

// Karten je Platz, nur aus offen Gelegtem abgeleitet (jeder hat anfangs sechs).
function handGroessen(game) {
  const n = [6, 6, 6, 6];
  for (const st of game.stiche) for (const p of st.plays) n[p.seat]--;
  for (const p of game.trick) n[p.seat]--;
  game.vor.forEach((c, s) => { if (c) n[s]--; });
  return n;
}

// Fester Zufall aus dem Spielstand (xorshift): gleiche Lage, gleiche Rechnung.
function standZufall(game, seat) {
  let x = Math.floor(launeVon(game.hands[seat], seat, 7 + game.stiche.length * 4 + game.trick.length) * 2 ** 32) || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 2 ** 32;
  };
}

// Eine zufällige Verteilung der unbekannten Karten, die zu den Fehlfarben passt; null, wenn keine gelingt.
function verteilen(seat, w, groessen, rnd) {
  const andere = [0, 1, 2, 3].filter((s) => s !== seat);
  const karten = w.unbekannt.map((c) => ({ c, plaetze: andere.filter((s) => !w.frei[s].has(followSuit(c, w.g))), z: 0 }));
  for (let versuch = 0; versuch < 12; versuch++) {
    for (const k of karten) k.z = rnd();
    // Eng eingeschränkte Karten zuerst verteilen, sonst zufällig.
    karten.sort((a, b) => a.plaetze.length - b.plaetze.length || a.z - b.z);
    const platz = groessen.slice();
    const haende = [[], [], [], []];
    let ok = true;
    for (const k of karten) {
      const frei = k.plaetze.filter((s) => platz[s] > 0);
      if (!frei.length) { ok = false; break; }
      let summe = 0;
      for (const s of frei) summe += platz[s];
      let r = rnd() * summe;
      let s = frei[frei.length - 1];
      for (const f of frei) { r -= platz[f]; if (r < 0) { s = f; break; } }
      haende[s].push(k.c);
      platz[s]--;
    }
    if (ok) return haende;
  }
  return null;
}

// Bewertung am Ende der Runde aus Sicht eines Paares, wie sie die Abrechnung zählt (ohne Einwurf und Kontra-Faktor).
function zielFunktion(game, team) {
  const r = game.rules;
  const { game: g, level, seat } = game.contract;
  const d = teamOf(seat);
  const o = 1 - d;
  const pflicht = game.contract.pflicht === true;
  const kontra = game.kontra.stufe > 0 ? r.kontra.uebernimmt : 'aus';
  const muss = pflicht && r.pflicht.gleichstand === 'spieler';
  const einPunkt = pflicht && r.pflicht.einPunkt;
  return (P, T) => {
    let gewinnt;
    if (kontra === 'ganz' && level > 0) gewinnt = level === 2 ? T[d] > 0 : P[d] > 30;
    else if (level === 2) gewinnt = T[o] === 0;
    else if (level === 1) gewinnt = P[o] <= (muss ? 29 : 30);
    else if (P[d] === 60) {
      if (pflicht && r.pflicht.gleichstand === 'ungewertet') return 0;
      gewinnt = muss || kontra !== 'aus';
    } else gewinnt = P[d] > 60;
    const sieger = gewinnt ? d : o;
    const verlierer = 1 - sieger;
    let erreicht = 0;
    if (r.schwarz.enabled && T[verlierer] === 0) erreicht = 2;
    else if (r.schneider.enabled && P[verlierer] <= (muss && sieger === d ? 29 : 30)) erreicht = 1;
    const angesagt = sieger === d ? level : (r.verloren === 'angesagt' ? level : 0);
    const wert = einPunkt ? 1 : tableValue(r, g, angesagt, Math.max(erreicht, angesagt));
    // Kleiner Zuschlag für Augen, damit bei gleichem Ausgang die Karte mit mehr Augen gewinnt.
    return (sieger === team ? wert : -wert) + (P[team] - P[1 - team]) / 1000;
  };
}

// Vollständige Suche (Alpha-Beta) über eine Verteilung: Wert aus Sicht von „team“.
function durchrechnen(lage, g, team, ziel, alpha, beta) {
  if (++knoten > EINST.HART) return 0; // Rechenzeit aufgebraucht: diese Verteilung zählt nicht
  const { haende, stich, vor, P, T } = lage;
  if (stich.length === 4) {
    const sieger = trickWinner(stich, g);
    const t = teamOf(sieger);
    const augen = cardPoints(stich.map((x) => x.card));
    P[t] += augen;
    T[t]++;
    let wert;
    if (haende.every((h) => h.length === 0)) wert = ziel(P, T);
    else {
      const alt = lage.stich;
      const fuehrteAlt = lage.fuehrt;
      lage.stich = [];
      lage.fuehrt = sieger;
      wert = durchrechnen(lage, g, team, ziel, alpha, beta);
      lage.stich = alt;
      lage.fuehrt = fuehrteAlt;
    }
    P[t] -= augen;
    T[t]--;
    return wert;
  }
  const s = (lage.fuehrt + stich.length) % 4;
  const max = teamOf(s) === team;
  let best = max ? -Infinity : Infinity;
  if (vor[s]) {
    const c = vor[s];
    vor[s] = null;
    stich.push({ seat: s, card: c });
    best = durchrechnen(lage, g, team, ziel, alpha, beta);
    stich.pop();
    vor[s] = c;
    return best;
  }
  const hand = haende[s];
  const moeglich = legalCards(hand, stich.length ? stich[0].card : null, g);
  for (const c of moeglich) {
    const i = hand.indexOf(c);
    hand.splice(i, 1);
    stich.push({ seat: s, card: c });
    const v = durchrechnen(lage, g, team, ziel, alpha, beta);
    stich.pop();
    hand.splice(i, 0, c);
    if (max) {
      if (v > best) best = v;
      if (best > alpha) alpha = best;
    } else {
      if (v < best) best = v;
      if (best < beta) beta = best;
    }
    if (alpha >= beta) break;
  }
  return best;
}

function endspiel(game, seat, cards, w, faustregel) {
  const g = w.g;
  const team = teamOf(seat);
  const groessen = handGroessen(game);
  const rnd = standZufall(game, seat);
  const ziel = zielFunktion(game, team);
  const summe = new Array(cards.length).fill(0);
  let welten = 0;
  knoten = 0;
  for (let i = 0; i < EINST.WELTEN && (welten < EINST.MIN || knoten < EINST.BUDGET); i++) {
    const haende = verteilen(seat, w, groessen, rnd);
    if (!haende) break;
    haende[seat] = game.hands[seat].slice();
    const werte = cards.map((c) => {
      const hand = haende[seat];
      const eigen = hand.find((x) => cardId(x) === cardId(c));
      const lage = {
        haende: haende.map((h) => (h === hand ? hand.filter((x) => x !== eigen) : h.slice())),
        stich: [...game.trick, { seat, card: c }],
        vor: game.vor.slice(),
        fuehrt: game.leader,
        P: game.points.slice(),
        T: game.tricks.slice(),
      };
      return durchrechnen(lage, g, team, ziel, -Infinity, Infinity);
    });
    if (knoten > EINST.HART) break;
    werte.forEach((v, k) => { summe[k] += v; });
    welten++;
  }
  if (welten < 4) return null;
  // Die Faustregel-Karte behält den Vorzug, wenn sie im Schnitt gleich gut ist.
  const iF = cards.findIndex((c) => cardId(c) === cardId(faustregel));
  let iB = iF;
  for (let k = 0; k < cards.length; k++) if (summe[k] > summe[iB] + 1e-9) iB = k;
  return cards[iB];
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
export function botDouble(game, seat, next, opts) {
  const pr = profilVon(opts);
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
  grenze += (launeVon(hand, seat, next) - 0.5) * 0.08 + pr.kontraAufschlag;
  return p >= grenze;
}
