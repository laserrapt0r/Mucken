// Spiellogik für Mucken (kurzes bayerisches/fränkisches Blatt, 24 Karten).
// Reines JavaScript ohne Browser-APIs: wird im Browser und in den Node-Tests genutzt.
import { tr } from './i18n.js';

export const SUITS = ['E', 'G', 'H', 'S']; // Eichel, Grün (Gras), Herz, Schellen
// Namen in der eingestellten Sprache (Getter, damit ein Sprachwechsel sofort wirkt).
export const SUIT_NAME = Object.freeze({
  get E() { return tr('Eichel', 'Acorns'); },
  get G() { return tr('Grün', 'Leaves'); },
  get H() { return tr('Herz', 'Hearts'); },
  get S() { return tr('Schellen', 'Bells'); },
});
export const RANKS = ['A', '10', 'K', 'O', 'U', '9'];
export const RANK_NAME = Object.freeze({
  get A() { return tr('Ass', 'Ace'); },
  '10': '10',
  get K() { return tr('König', 'King'); },
  O: 'Ober',
  U: 'Unter',
  '9': '9',
});
export const POINTS = { A: 11, '10': 10, K: 4, O: 3, U: 2, '9': 0 };
export const GAMES = ['muck', 'wenz', 'geier'];
export const GAME_NAME = { muck: 'Muck', wenz: 'Wenz', geier: 'Geier' };
export const LEVEL_NAME = ['', 'Schneider', 'Schwarz'];
// Doppelungen während des Spiels: Kontra (Gegner), Re (Ansagepaar), Hirsch (Gegner), Supra (Ansagepaar).
export const KONTRA_NAME = ['', 'Kontra', 'Re', 'Hirsch', 'Supra'];
// Bis wann Kontra gegeben werden darf.
export const KONTRA_BIS = ['erste-karte', 'eigene-karte', 'erster-stich'];

// Reihenfolge der Trümpfe von hoch nach niedrig.
export const TRUMP_ORDER = {
  muck: ['EO', 'GO', 'HO', 'SO', 'EU', 'GU', 'HU', 'SU', 'HA', 'H10', 'HK', 'H9'],
  wenz: ['EU', 'GU', 'HU', 'SU'],
  geier: ['EO', 'GO', 'HO', 'SO'],
};
// Rangfolge der Nicht-Trümpfe innerhalb einer Farbe.
// Ober bzw. Unter stehen dort, wo sie kein Trumpf sind, zwischen König und Neun.
const PLAIN_RANK = { A: 5, '10': 4, K: 3, O: 2, U: 2, '9': 1 };

export const MAX_MULT = 16; // höchstens 16-fach durch Einwürfe

// Werte-Tabelle je Spiel, wie in der Quelle (Wikipedia „Mucken (Kartenspiel)“, Wertung bei „Muck über Wenz“):
// Zeile = angesagte Stufe, Spalte = erreichte Stufe ab der angesagten.
//   normal:    [gewonnen, Schneider erreicht, Schwarz erreicht]
//   schneider: [Schneider erreicht, Schwarz erreicht]
//   schwarz:   [Schwarz erreicht]
export const LEVEL_KEYS = ['normal', 'schneider', 'schwarz'];
const werte = (n0, n1, n2, s1, s2, w2) => ({ normal: [n0, n1, n2], schneider: [s1, s2], schwarz: [w2] });
export const MAX_WERT = 50;

export const DEFAULT_RULES = {
  games: {
    muck: { enabled: true, werte: werte(3, 4, 5, 5, 6, 10) },
    wenz: { enabled: true, werte: werte(2, 3, 4, 4, 5, 8) },
    // „Oft werden Wenz und Geier gleich bewertet“ (Quelle).
    geier: { enabled: false, werte: werte(2, 3, 4, 4, 5, 8) },
  },
  order: ['wenz', 'muck'], // schwächstes zuerst: "Muck über Wenz"
  schneider: { enabled: true }, // Schneider ansagen und zählen
  schwarz: { enabled: true },
  // Gewinnen die Gegner ein angesagtes Spiel: 'grundwert' = sie bekommen den Wert eines normalen Spiels
  // (samt dem, was sie selbst erreicht haben), 'angesagt' = sie bekommen den angesagten Wert.
  verloren: 'grundwert',
  // Startet auch das Überbieten durch den eigenen Partner eine neue Ansagerunde? (Quelle: „auch der eigene Partner“)
  partnerAbnehmen: true,
  // Beim Überbieten: 'jedes' = jedes höhere Spiel (wie beim Schafkopf), 'eigenes' = wer schon angesagt hat,
  // darf nur sein eigenes Spiel höher ansagen (Schneider/Schwarz). Keine Mucken-Quelle regelt das ausdrücklich.
  erhoehen: 'jedes',
  bobbl: 21, // Punktelimit, ab dem ein Bobbl entschieden ist (21 oder 31)
  allPass: 'einwerfen', // 'einwerfen' oder 'pflicht'
  // Pflichtspiel des Eichel-Ober-Besitzers: spiel = festes Spiel oder 'frei' (er wählt selbst);
  // einPunkt = zählt nur einen Punkt (Pflichtmuck); gleichstand = wer bei 60:60 gewinnt:
  // 'gegner', 'spieler' (Muss-Spiel: 60 Augen reichen, Gegner mit 30 Augen schneiderfrei) oder 'ungewertet'.
  pflicht: { spiel: 'muck', einPunkt: false, gleichstand: 'gegner' },
  einwurfVerdoppelt: true, // jedes Einwerfen verdoppelt den Spielwert
  // Kontra, Re, Hirsch, Supra: jede Stufe verdoppelt; stufen = höchste erlaubte Stufe (1–4).
  // Vorgabe „vor der ersten Karte“: so nennen es die Mucken-Quellen; die anderen Zeitpunkte sind Schafkopf-Brauch.
  // uebernimmt: 'gleichstand' = nach Kontra reichen dem Ansagepaar 60 Augen; 'ganz' = das Kontra-Paar übernimmt
  // das angesagte Ziel (Quelle: normal 61 Augen, Schneider: Ansagepaar höchstens 30, Schwarz: Ansagepaar ohne Stich);
  // 'aus' = Kontra verdoppelt nur.
  kontra: { enabled: true, stufen: 4, bis: 'erste-karte', uebernimmt: 'gleichstand' },
  // Hänger (Quelle: „Zum Gewinnen des Hängers müssen zwei Bobbl gewonnen werden“): mehrere Bobbl als Einheit.
  haenger: false,
  // Um Geld (Quelle: „pro Bobbl oder Hänger einen definierten Geldbetrag“): art 'aus', 'bobbl' oder 'haenger',
  // cent = Betrag, den das Verliererpaar dem Gewinnerpaar zahlt. Nur Anzeige, das Spiel bleibt gleich.
  geld: { art: 'aus', cent: 50 },
};

export const GELD_ARTEN = ['aus', 'bobbl', 'haenger'];
const SPEICHER_VERSION = 1;
export const MAX_CENT = 10000;

export const PFLICHT_SPIELE = [...GAMES, 'frei'];
export const GLEICHSTAND = ['gegner', 'spieler', 'ungewertet'];
export const UEBERNIMMT = ['aus', 'gleichstand', 'ganz'];
export const ERHOEHEN = ['jedes', 'eigenes'];
// Darf ein Platz mit seinem bisherigen Spiel (null = noch nichts angesagt) dieses Spiel ansagen?
export const spielErlaubt = (rules, eigenes, game) => rules.erhoehen !== 'eigenes' || eigenes == null || eigenes === game;

// Stufen, die in einer Regel überhaupt vorkommen können (0 immer, 1/2 nur wenn eingeschaltet).
export const levelsOf = (rules) => [0, 1, 2].filter((l) => l === 0 || (l === 1 ? rules.schneider.enabled : rules.schwarz.enabled));

// Wert aus der Tabelle: angesagt a, erreicht e (e >= a).
export const tableValue = (rules, game, a, e) => rules.games[game].werte[LEVEL_KEYS[a]][e - a];

export function validateRules(rules) {
  const errors = [];
  if (!rules || typeof rules !== 'object') return [tr('Regeln fehlen.', 'Rules are missing.')];
  // Jedes Spiel muss vollständig vorhanden sein, auch wenn es deaktiviert ist.
  for (const g of GAMES) {
    if (!rules.games?.[g] || typeof rules.games[g].enabled !== 'boolean') {
      return [tr('Die Regeln sind unvollständig.', 'The rules are incomplete.')];
    }
  }
  const enabled = GAMES.filter((g) => rules.games[g].enabled);
  if (enabled.length === 0) errors.push(tr('Mindestens ein Spiel muss aktiv sein.', 'At least one game must be switched on.'));
  for (const k of ['schneider', 'schwarz']) {
    if (!rules[k] || typeof rules[k].enabled !== 'boolean') return [tr('Die Regeln sind unvollständig.', 'The rules are incomplete.')];
  }
  // Werte-Tabelle: jede Zelle vorhanden; geprüft werden nur Zellen, die vorkommen können.
  for (const g of GAMES) {
    const w = rules.games[g].werte;
    if (!w || LEVEL_KEYS.some((k, a) => !Array.isArray(w[k]) || w[k].length !== 3 - a)) return [tr('Die Regeln sind unvollständig.', 'The rules are incomplete.')];
  }
  const levels = levelsOf(rules);
  for (const g of enabled) {
    const bad = [];
    for (const a of levels) {
      for (const e of levels) {
        if (e < a) continue;
        const v = tableValue(rules, g, a, e);
        if (!Number.isInteger(v) || v < 0 || v > MAX_WERT) { bad.push('0–50'); continue; }
      }
    }
    if (bad.length) { errors.push(tr(`Werte von ${GAME_NAME[g]} müssen ganze Zahlen von 0 bis 50 sein.`, `${GAME_NAME[g]} values must be whole numbers from 0 to 50.`)); continue; }
    // Mehr Leistung darf nie weniger bringen: weiter rechts (mehr erreicht) und weiter unten (mehr angesagt)
    // ist der Wert mindestens so hoch.
    let mono = true;
    for (const a of levels) {
      for (const e of levels) {
        if (e < a) continue;
        const v = tableValue(rules, g, a, e);
        const prevE = levels.filter((x) => x >= a && x < e).pop();
        if (prevE !== undefined && tableValue(rules, g, a, prevE) > v) mono = false;
        const prevA = levels.filter((x) => x < a).pop();
        if (prevA !== undefined && tableValue(rules, g, prevA, e) > v) mono = false;
      }
    }
    if (!mono) errors.push(tr(`${GAME_NAME[g]}: Mehr erreicht oder mehr angesagt darf nie weniger zählen.`, `${GAME_NAME[g]}: achieving or bidding more must never score less.`));
  }
  const order = Array.isArray(rules.order) ? rules.order : [];
  const sameSet = order.length === enabled.length && enabled.every((g) => order.includes(g));
  if (!sameSet) errors.push(tr('Die Rangfolge muss genau die aktiven Spiele enthalten.', 'The ranking must contain exactly the games switched on.'));
  if (!['grundwert', 'angesagt'].includes(rules.verloren)) errors.push(tr('Ungültige Regel für verlorene Ansagen.', 'Invalid rule for lost bids.'));
  if (typeof rules.partnerAbnehmen !== 'boolean') return [tr('Die Regeln sind unvollständig.', 'The rules are incomplete.')];
  if (!ERHOEHEN.includes(rules.erhoehen)) errors.push(tr('Ungültige Regel fürs Erhöhen.', 'Invalid rule for raising.'));
  if (![21, 31].includes(rules.bobbl)) errors.push(tr('Bobbl-Limit muss 21 oder 31 sein.', 'The Bobbl limit must be 21 or 31.'));
  if (!['einwerfen', 'pflicht'].includes(rules.allPass)) errors.push(tr('Ungültige Regel für „alle passen“.', 'Invalid rule for “everyone passes”.'));
  if (typeof rules.einwurfVerdoppelt !== 'boolean') return [tr('Die Regeln sind unvollständig.', 'The rules are incomplete.')];
  const k = rules.kontra;
  if (!k || typeof k.enabled !== 'boolean') return [tr('Die Regeln sind unvollständig.', 'The rules are incomplete.')];
  if (![1, 2, 3, 4].includes(k.stufen)) errors.push(tr('Kontra: Die höchste Stufe muss Kontra, Re, Hirsch oder Supra sein.', 'Kontra: the highest level must be Kontra, Re, Hirsch or Supra.'));
  if (!KONTRA_BIS.includes(k.bis)) errors.push(tr('Kontra: Ungültiger Zeitpunkt.', 'Kontra: invalid timing.'));
  if (!UEBERNIMMT.includes(k.uebernimmt)) errors.push(tr('Kontra: Ungültige Regel für „Kontra übernimmt“.', 'Kontra: invalid rule for “Kontra takes over”.'));
  const p = rules.pflicht;
  if (!p || typeof p.einPunkt !== 'boolean') return [tr('Die Regeln sind unvollständig.', 'The rules are incomplete.')];
  if (!PFLICHT_SPIELE.includes(p.spiel)) errors.push(tr('Ungültiges Pflichtspiel.', 'Invalid compulsory game.'));
  if (!GLEICHSTAND.includes(p.gleichstand)) errors.push(tr('Ungültige Regel für 60:60 beim Pflichtspiel.', 'Invalid rule for 60:60 in the compulsory game.'));
  if (rules.allPass === 'pflicht' && p.spiel !== 'frei' && !enabled.includes(p.spiel)) {
    errors.push(tr('Das Pflichtspiel muss ein aktives Spiel sein.', 'The compulsory game must be a game that is switched on.'));
  }
  if (typeof rules.haenger !== 'boolean') return [tr('Die Regeln sind unvollständig.', 'The rules are incomplete.')];
  const geld = rules.geld;
  if (!geld || !GELD_ARTEN.includes(geld.art) || !Number.isInteger(geld.cent) || geld.cent < 1 || geld.cent > MAX_CENT) {
    errors.push(tr(`Geld: Betrag zwischen 1 und ${MAX_CENT} Cent.`, `Money: amount between 1 and ${MAX_CENT} cents.`));
  } else if (geld.art === 'haenger' && !rules.haenger) {
    errors.push(tr('Geld pro Hänger geht nur, wenn mit Hänger gespielt wird.', 'Money per Hänger only works when playing with Hänger.'));
  }
  return errors;
}

// ---- Karten ----------------------------------------------------------------

export function fullDeck() {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push({ s, r });
  return deck;
}

export const cardId = (c) => c.s + c.r;

export function parseCard(id) {
  const s = id[0];
  const r = id.slice(1);
  if (!SUITS.includes(s) || !RANKS.includes(r)) throw new Error(`Ungültige Karte: ${id}`);
  return { s, r };
}

export function isTrump(card, game) {
  if (game === 'muck') return card.r === 'O' || card.r === 'U' || card.s === 'H';
  if (game === 'wenz') return card.r === 'U';
  if (game === 'geier') return card.r === 'O';
  throw new Error(`Unbekanntes Spiel: ${game}`);
}

// Stärke innerhalb der Trümpfe bzw. der Farbe (größer = stärker).
export function strength(card, game) {
  if (isTrump(card, game)) {
    const idx = TRUMP_ORDER[game].indexOf(cardId(card));
    return 100 - idx;
  }
  return PLAIN_RANK[card.r];
}

// Farbe, nach der bedient werden muss: 'T' für Trumpf, sonst die Farbe.
export const followSuit = (card, game) => (isTrump(card, game) ? 'T' : card.s);

// Gewinner eines Stichs: plays = [{seat, card}] in Spielreihenfolge.
export function trickWinner(plays, game) {
  const led = plays[0].card;
  const ledSuit = followSuit(led, game);
  let best = null;
  let bestScore = -1;
  for (const p of plays) {
    let score = 0;
    if (isTrump(p.card, game)) score = 1000 + strength(p.card, game);
    else if (ledSuit !== 'T' && p.card.s === ledSuit) score = strength(p.card, game);
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best.seat;
}

// Erlaubte Karten aus der Hand (Bedienpflicht, kein Stichzwang).
export function legalCards(hand, ledCard, game) {
  if (!ledCard) return hand.slice();
  const lead = followSuit(ledCard, game);
  if (lead === 'T') {
    const t = hand.filter((c) => isTrump(c, game));
    return t.length ? t : hand.slice();
  }
  const same = hand.filter((c) => !isTrump(c, game) && c.s === lead);
  return same.length ? same : hand.slice();
}

export function cardPoints(cards) {
  return cards.reduce((sum, c) => sum + POINTS[c.r], 0);
}

// Rang einer Ansage: Stufe zuerst (0 normal, 1 Schneider, 2 Schwarz), dann die Spielreihenfolge.
// So liegt z. B. Schneider-Wenz über normalem Muck (Quelle: Schneider ist höher als normal).
export function announceRank(rules, game, level) {
  return level * rules.order.length + rules.order.indexOf(game);
}

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function secureRng() {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return buf[0] / 2 ** 32;
}

// ---- Spielzustand ----------------------------------------------------------

// Sitze 0..3 im Uhrzeigersinn. Paare sind diagonal: 0+2 und 1+3.
export const teamOf = (seat) => seat % 2;

export class Game {
  constructor(rules, names, { dealer = 0, rng = secureRng } = {}) {
    const errors = validateRules(rules);
    if (errors.length) throw new Error(errors.join(' '));
    this.rules = structuredClone(rules);
    this.names = names.slice(0, 4);
    this.rng = rng;
    this.scores = [0, 0]; // laufender Bobbl-Stand je Paar
    this.bobblLost = [0, 0]; // Bobbl, den ein Paar bekommen hat
    this.haengerBobbl = [0, 0]; // im laufenden Hänger gewonnene Bobbl
    this.haengerLost = [0, 0]; // verlorene Hänger
    this.history = [];
    this.startRound(dealer, 0);
  }

  startRound(dealer, einwuerfe) {
    this.dealer = dealer;
    this.einwuerfe = einwuerfe;
    this.phase = 'ansage';
    this.ansageTurn = 0; // 0..3, Vorhand beginnt
    this.overridden = false; // wurde in der laufenden Ansagerunde überboten?
    this.passesSinceBid = 0; // „weiter“ seit der letzten Ansage
    this.ann = null; // höchste bisherige Ansage {seat, game, level}
    this.pflichtWahl = null; // Sitz, der beim freien Pflichtspiel ein Spiel ansagen muss
    this.eigenes = [null, null, null, null]; // erstes in dieser Runde angesagtes Spiel je Platz (Regel „erhoehen“)
    this.contract = null;
    this.trick = [];
    this.vor = [null, null, null, null]; // vorgeworfene Karten im laufenden Stich (noch nicht an der Reihe)
    this.leader = null;
    this.tricks = [0, 0];
    this.points = [0, 0];
    this.lastTrick = null;
    // Alle Stiche dieser Runde (für alle sichtbar gewesen): Bots merken sich daraus gefallene Karten.
    this.stiche = [];
    this.result = null;
    this.calls = [null, null, null, null]; // letzte Äußerung je Platz in der Ansage: null, 'weiter' oder {game, level}
    // Kontra-Stand: erreichte Stufe, wer welche Stufe gesagt hat, und eine offene Frage
    // ({art: 'runde' | 'antwort', queue: [Sitze]}), die das Spiel anhält, bis sie beantwortet ist.
    this.kontra = { stufe: 0, wer: [], frage: null };
    const deck = shuffle(fullDeck(), this.rng);
    this.hands = [[], [], [], []];
    deck.forEach((card, i) => this.hands[(dealer + 1 + i) % 4].push(card));
  }

  get vorhand() {
    return (this.dealer + 1) % 4;
  }

  // Wer ist gerade am Zug?
  get turnSeat() {
    if (this.phase === 'ansage') return this.pflichtWahl ?? (this.vorhand + this.ansageTurn) % 4;
    if (this.phase === 'spiel') {
      if (this.kontra.frage) return this.kontra.frage.queue[0];
      return (this.leader + this.trick.length) % 4;
    }
    return null;
  }

  announce(seat, game = null, level = 0) {
    if (this.phase !== 'ansage') throw new Error(tr('Gerade ist keine Ansagerunde.', 'There is no bidding right now.'));
    if (seat !== this.turnSeat) throw new Error(tr('Nicht am Zug.', 'Not your turn.'));
    if (![0, 1, 2].includes(level)) throw new Error(tr('Ungültige Stufe.', 'Invalid level.'));
    if (game === null) level = 0; // „weiter“ hat keine Stufe (sonst landete Beliebiges im Verlauf)
    if (game !== null) {
      const r = this.rules;
      if (!GAMES.includes(game) || !r.games[game].enabled) throw new Error(tr('Spiel nicht aktiv.', 'Game not switched on.'));
      if (![0, 1, 2].includes(level)) throw new Error(tr('Ungültige Stufe.', 'Invalid level.'));
      if (level === 1 && !r.schneider.enabled) throw new Error(tr('Schneider ist nicht erlaubt.', 'Schneider is not allowed.'));
      if (level === 2 && !r.schwarz.enabled) throw new Error(tr('Schwarz ist nicht erlaubt.', 'Schwarz is not allowed.'));
    }
    if (this.pflichtWahl !== null) {
      // Freies Pflichtspiel: der Eichel-Ober-Besitzer muss ein Spiel ansagen, „weiter“ gibt es nicht.
      if (game === null) throw new Error(tr('Du musst ein Spiel ansagen.', 'You must bid a game.'));
      this.pflichtWahl = null;
      this.contract = { seat, game, level, pflicht: true };
      this.calls[seat] = { game, level };
      this.log({ k: 'pflichtGewaehlt', seat, game, level });
      this.startPlay();
      return;
    }
    if (game !== null) {
      const r = this.rules;
      const rank = announceRank(r, game, level);
      if (this.ann && rank <= announceRank(r, this.ann.game, this.ann.level)) {
        throw new Error(tr('Ansage muss über der bisherigen liegen.', 'A bid must beat the current one.'));
      }
      if (!spielErlaubt(r, this.eigenes[seat], game)) {
        throw new Error(tr(`Beim Erhöhen nur das eigene Spiel (${GAME_NAME[this.eigenes[seat]]}).`, `When raising, only your own game (${GAME_NAME[this.eigenes[seat]]}).`));
      }
      this.eigenes[seat] ??= game;
      // Eine bisherige Ansage wurde überboten („abgenommen“). Ob das auch beim eigenen Partner
      // eine neue Ansagerunde auslöst, ist Hausregel.
      if (this.ann && (r.partnerAbnehmen || teamOf(this.ann.seat) !== teamOf(seat))) this.overridden = true;
      this.ann = { seat, game, level };
      this.calls[seat] = { game, level };
      this.passesSinceBid = 0;
    } else {
      this.calls[seat] = 'weiter';
      this.passesSinceBid++;
    }
    this.log({ k: 'ansage', seat, game, level });
    this.ansageTurn++;
    // Haben die drei anderen nach der höchsten Ansage nacheinander „weiter“ gesagt, steht sie sofort.
    // Wer die höchste Ansage hält, wird also nicht noch einmal gefragt.
    // Die höchste überhaupt mögliche Ansage kann niemand mehr überbieten: Sie steht sofort.
    const r = this.rules;
    const topLevel = r.schwarz.enabled ? 2 : r.schneider.enabled ? 1 : 0;
    const topRank = announceRank(r, r.order[r.order.length - 1], topLevel);
    const unschlagbar = game !== null && announceRank(r, game, level) === topRank;
    if (this.ann && (this.passesSinceBid === 3 || unschlagbar)) {
      this.contract = { ...this.ann };
      this.startPlay();
      return;
    }
    if (this.ansageTurn === 4) this.endAnsage();
  }

  endAnsage() {
    // Wurde überboten, beginnt eine neue Ansagerunde ab der Vorhand (Quelle: „abgenommen“).
    if (this.overridden) {
      this.overridden = false;
      this.ansageTurn = 0;
      return;
    }
    if (this.ann) {
      this.contract = { ...this.ann };
      this.startPlay();
      return;
    }
    if (this.rules.allPass === 'pflicht') {
      const holder = this.hands.findIndex((h) => h.some((c) => c.s === 'E' && c.r === 'O'));
      const spiel = this.rules.pflicht.spiel;
      if (spiel === 'frei') {
        this.pflichtWahl = holder;
        this.log({ k: 'pflichtMuss', seat: holder });
        return;
      }
      this.contract = { seat: holder, game: spiel, level: 0, pflicht: true };
      this.log({ k: 'pflichtFest', seat: holder, game: spiel });
      this.startPlay();
      return;
    }
    this.log({ k: 'einwurf' });
    this.startRound((this.dealer + 1) % 4, this.einwuerfe + 1);
  }

  startPlay() {
    this.phase = 'spiel';
    this.leader = this.vorhand;
    const k = this.rules.kontra;
    if (k.enabled && k.bis === 'erste-karte') {
      // Vor der ersten Karte werden die Gegner der Reihe nach (ab der Vorhand) gefragt.
      const o = 1 - teamOf(this.contract.seat);
      const queue = [0, 1, 2, 3].map((i) => (this.vorhand + i) % 4).filter((x) => teamOf(x) === o);
      this.kontra.frage = { art: 'runde', queue };
    }
  }

  // Welche Stufe darf dieser Sitz jetzt sagen? 0 = keine.
  // Kontra und Hirsch sagen die Gegner, Re und Supra das Ansagepaar.
  // Kontra selbst ist nur im eingestellten Zeitraum möglich; jede weitere Stufe nur als direkte Antwort.
  canDouble(seat) {
    const k = this.rules.kontra;
    if (!k.enabled || this.phase !== 'spiel' || !this.contract) return 0;
    const next = this.kontra.stufe + 1;
    if (next > k.stufen) return 0;
    const d = teamOf(this.contract.seat);
    const team = next % 2 === 1 ? 1 - d : d;
    if (teamOf(seat) !== team) return 0;
    const f = this.kontra.frage;
    if (f) return f.queue[0] === seat ? next : 0;
    if (next !== 1) return 0;
    if (k.bis === 'eigene-karte') return this.hands[seat].length === 6 ? 1 : 0;
    if (k.bis === 'erster-stich') return this.tricks[0] + this.tricks[1] === 0 ? 1 : 0;
    return 0; // 'erste-karte': nur in der Fragerunde vor dem Ausspielen
  }

  double(seat) {
    const next = this.canDouble(seat);
    if (!next) throw new Error(tr(`${KONTRA_NAME[this.kontra.stufe + 1] || 'Kontra'} ist gerade nicht möglich.`, `${KONTRA_NAME[this.kontra.stufe + 1] || 'Kontra'} is not possible right now.`));
    this.kontra.stufe = next;
    this.kontra.wer.push(seat);
    this.log({ k: 'kontra', seat, stufe: next });
    if (next < this.rules.kontra.stufen) {
      // Die andere Partei darf sofort antworten, der Reihe nach ab dem nächsten Platz.
      const other = 1 - teamOf(seat);
      const queue = [1, 2, 3].map((i) => (seat + i) % 4).filter((x) => teamOf(x) === other);
      this.kontra.frage = { art: 'antwort', queue };
    } else {
      this.kontra.frage = null;
    }
  }

  // „Gut“: auf eine offene Kontra-Frage nichts weiter sagen.
  kontraGut(seat) {
    const f = this.kontra.frage;
    if (this.phase !== 'spiel' || !f || f.queue[0] !== seat) throw new Error(tr('Gerade ist keine Kontra-Frage an dich offen.', 'No Kontra question is waiting for you.'));
    f.queue.shift();
    this.log({ k: 'keinKontra', seat, stufe: this.kontra.stufe + 1 });
    if (f.queue.length === 0) this.kontra.frage = null;
  }

  // Vorwerfen: Ist im Stich schon ausgespielt, darf man seine Karte legen, bevor man dran ist.
  // Sie liegt sofort offen und zählt, sobald man an der Reihe ist. Erlaubt ist, was nach der
  // ausgespielten Karte bedient werden muss – das steht ab der ersten Karte fest.
  vorLegal(seat) {
    if (this.phase !== 'spiel' || this.kontra.frage || this.trick.length === 0) return [];
    if (this.turnSeat === seat || this.vor[seat] || this.trick.some((p) => p.seat === seat)) return [];
    return legalCards(this.hands[seat], this.trick[0].card, this.contract.game).map(cardId);
  }

  vorwerfen(seat, id) {
    if (!this.vorLegal(seat).includes(id)) throw new Error(tr('Diese Karte kannst du gerade nicht vorwerfen.', 'You cannot play this card ahead right now.'));
    const hand = this.hands[seat];
    const [card] = hand.splice(hand.findIndex((c) => cardId(c) === id), 1);
    this.vor[seat] = card;
  }

  legal(seat) {
    if (this.phase !== 'spiel' || this.kontra.frage || this.turnSeat !== seat) return [];
    const led = this.trick.length ? this.trick[0].card : null;
    return legalCards(this.hands[seat], led, this.contract.game).map(cardId);
  }

  play(seat, id) {
    if (this.phase !== 'spiel') throw new Error(tr('Gerade wird nicht gespielt.', 'No cards are being played right now.'));
    if (this.kontra.frage) throw new Error(tr('Erst die Kontra-Frage beantworten.', 'Answer the Kontra question first.'));
    if (this.turnSeat !== seat) throw new Error(tr('Nicht am Zug.', 'Not your turn.'));
    if (!this.legal(seat).includes(id)) throw new Error(tr('Diese Karte darf nicht gespielt werden.', 'This card may not be played.'));
    const hand = this.hands[seat];
    const idx = hand.findIndex((c) => cardId(c) === id);
    const [card] = hand.splice(idx, 1);
    this.trick.push({ seat, card });
    this.nachziehen();
  }

  // Vorgeworfene Karten der folgenden Plätze kommen der Reihe nach in den Stich.
  nachziehen() {
    while (this.trick.length < 4) {
      const s = (this.leader + this.trick.length) % 4;
      if (!this.vor[s]) break;
      this.trick.push({ seat: s, card: this.vor[s] });
      this.vor[s] = null;
    }
    if (this.trick.length === 4) this.resolveTrick();
  }

  resolveTrick() {
    const game = this.contract.game;
    const winner = trickWinner(this.trick, game);
    const team = teamOf(winner);
    this.points[team] += cardPoints(this.trick.map((p) => p.card));
    this.tricks[team]++;
    this.lastTrick = { plays: this.trick, winner };
    this.stiche.push(this.lastTrick);
    this.trick = [];
    this.leader = winner;
    if (this.hands.every((h) => h.length === 0)) this.finish();
  }

  finish() {
    const r = this.rules;
    const { game, level, seat } = this.contract;
    const pflicht = this.contract.pflicht === true;
    const d = teamOf(seat);
    const o = 1 - d;
    const P = this.points;
    const T = this.tricks;
    const kontra = this.kontra.stufe > 0 ? r.kontra.uebernimmt : 'aus';
    // Muss-Spiel mit „Pflichtspieler gewinnen bei 60:60“: 60 Augen reichen, die Gegner sind schon mit 30 schneiderfrei.
    const mussSpiel = pflicht && r.pflicht.gleichstand === 'spieler';
    let declWins;
    let ungewertet = false;
    if (kontra === 'ganz' && level > 0) {
      // „Kontra übernimmt“ ganz: Das Kontra-Paar muss das angesagte Ziel selbst erreichen
      // (beim normalen Spiel heißt das 61 Augen, das regelt der Fall 60:60 unten).
      if (level === 2) declWins = T[d] > 0;
      else declWins = P[d] > 30;
    } else if (level === 2) declWins = T[o] === 0;
    else if (level === 1) declWins = P[o] <= (mussSpiel ? 29 : 30);
    else if (P[d] === 60) {
      // 60:60: sonst gewinnen die Gegner; nach Kontra („Kontra übernimmt“) braucht das Kontra-Paar 61.
      // Beim Pflichtspiel entscheidet die Hausregel.
      if (pflicht && r.pflicht.gleichstand === 'ungewertet') ungewertet = true;
      declWins = mussSpiel || kontra !== 'aus';
    } else declWins = P[d] > 60;
    const winner = declWins ? d : o;
    const loser = 1 - winner;
    // Erreichte Stufe des Gewinners: Schwarz = Verlierer ohne Stich, Schneider = Verlierer höchstens 30 Augen.
    const schneiderGrenze = mussSpiel && winner === d ? 29 : 30;
    let erreicht = 0;
    if (r.schwarz.enabled && T[loser] === 0) erreicht = 2;
    else if (r.schneider.enabled && P[loser] <= schneiderGrenze) erreicht = 1;
    // Wert aus der Tabelle. Gewinnt das Ansagepaar, ist die erreichte Stufe mindestens die angesagte.
    // Gewinnen die Gegner, zählt je nach Hausregel der Grundwert oder der angesagte Wert.
    let basis;
    let wertAngesagt;
    if (winner === d) {
      wertAngesagt = level;
      erreicht = Math.max(erreicht, level);
    } else {
      wertAngesagt = r.verloren === 'angesagt' ? level : 0;
      erreicht = Math.max(erreicht, wertAngesagt);
    }
    basis = tableValue(r, game, wertAngesagt, erreicht);
    const einPunkt = pflicht && r.pflicht.einPunkt;
    if (einPunkt) basis = 1;
    // Verdopplung pro Einwurf, mit Obergrenze (MAX_MULT): das folgende Spiel zählt doppelt.
    const mult = r.einwurfVerdoppelt ? Math.min(2 ** this.einwuerfe, MAX_MULT) : 1;
    // Kontra, Re, Hirsch, Supra verdoppeln ebenfalls das ganze Spiel.
    const kontraMult = 2 ** this.kontra.stufe;
    const value = ungewertet ? 0 : basis * mult * kontraMult;

    this.scores[winner] += value;
    let bobblEnded = false;
    let haengerEnded = false;
    if (!ungewertet && this.scores[winner] >= r.bobbl) {
      this.bobblLost[loser]++;
      this.scores = [0, 0];
      bobblEnded = true;
      if (r.haenger) {
        this.haengerBobbl[winner]++;
        if (this.haengerBobbl[winner] >= 2) {
          this.haengerLost[loser]++;
          this.haengerBobbl = [0, 0];
          haengerEnded = true;
        }
      }
    }
    this.result = {
      declarerTeam: d,
      winner,
      game,
      level,
      points: P.slice(),
      tricks: T.slice(),
      value,
      basis,
      wertAngesagt,
      erreicht,
      einPunkt,
      ungewertet,
      kontraStufe: this.kontra.stufe,
      pflicht,
      einwurfMult: mult,
      bobblEnded,
      haengerEnded,
      declarerWins: declWins,
    };
    this.phase = 'fertig';
    const e = this.result;
    this.log({
      k: 'ergebnis',
      res: {
        declarerTeam: e.declarerTeam, winner: e.winner, game: e.game, level: e.level, pflicht: e.pflicht,
        ungewertet: e.ungewertet, declarerWins: e.declarerWins, kontraStufe: e.kontraStufe, points: e.points.slice(),
        basis: e.basis, einwurfMult: e.einwurfMult, value: e.value, haengerEnded: e.haengerEnded, bobblEnded: e.bobblEnded,
        inHaenger: e.bobblEnded && !e.haengerEnded && this.haengerBobbl[0] === 1 && this.haengerBobbl[1] === 1,
      },
    });
  }

  // Verlaufseintrag: Daten (d) für die Anzeige in der Sprache des Lesers, dazu ein Text als Rückfall.
  log(d) {
    this.history.push({ type: d.k, text: verlaufText(d, this.names), d });
  }

  describeResult() {
    return this.history.findLast((h) => h.d?.k === 'ergebnis')?.text ?? '';
  }

  nextRound() {
    if (this.phase !== 'fertig') throw new Error(tr('Runde läuft noch.', 'The round is still going.'));
    this.startRound((this.dealer + 1) % 4, 0);
  }

  // ---- Spielstand sichern und fortsetzen (nur lokal im eigenen Browser) ----
  // Alle Felder außer dem Zufallsgenerator; Karten sind einfache Objekte {s, r}.
  toJSON() {
    const { rng, ...daten } = this;
    daten.history = this.history.slice(-24); // die Anzeige braucht nicht mehr
    return structuredClone({ v: SPEICHER_VERSION, ...daten });
  }

  // Baut eine Partie aus gespeicherten Daten wieder auf und prüft sie gründlich: Alle 24 Karten genau
  // einmal, Regeln gültig, und jede Sicht besteht checkView. Bei Fehlern: Ausnahme.
  static fromJSON(daten, rng = secureRng) {
    if (!daten || typeof daten !== 'object' || daten.v !== SPEICHER_VERSION) throw new Error(tr('Spielstand passt nicht.', 'Saved game does not fit.'));
    const { v, ...felder } = structuredClone(daten);
    // Spielstände von vor 0.4.4 kennen die Regel „erhoehen“ noch nicht: Sie spielten mit „jedes“.
    if (felder.rules && typeof felder.rules === 'object' && !('erhoehen' in felder.rules)) felder.rules.erhoehen = 'jedes';
    if (!('eigenes' in felder)) felder.eigenes = [null, null, null, null];
    if (validateRules(felder.rules).length) throw new Error(tr('Spielstand: Regeln ungültig.', 'Saved game: invalid rules.'));
    const g = Object.assign(Object.create(Game.prototype), felder, { rng });
    const karten = [
      ...g.hands.flat(),
      ...g.trick.map((p) => p.card),
      ...g.vor.filter(Boolean),
      ...g.stiche.flatMap((t) => t.plays.map((p) => p.card)),
    ];
    const ids = karten.map(cardId);
    if (ids.length !== 24 || new Set(ids).size !== 24 || !karten.every((c) => SUITS.includes(c?.s) && RANKS.includes(c?.r))) {
      throw new Error(tr('Spielstand: Karten passen nicht.', 'Saved game: cards do not add up.'));
    }
    // Innerer Zusammenhang: Sitze, Fragerunde, Augen aus den Stichen, vorgeworfene Karte des Spielers am Zug.
    const sitzOk = (x) => Number.isInteger(x) && x >= 0 && x < 4;
    const f = g.kontra?.frage;
    if (!g.kontra || !Number.isInteger(g.kontra.stufe) || g.kontra.stufe < 0 || g.kontra.stufe > 4
      || (f && (!Array.isArray(f.queue) || !f.queue.length || !f.queue.every(sitzOk)))) {
      throw new Error(tr('Spielstand: Kontra passt nicht.', 'Saved game: Kontra does not fit.'));
    }
    if (!Array.isArray(g.stiche) || !g.stiche.every((t) => sitzOk(t?.winner))) throw new Error(tr('Spielstand: Stiche passen nicht.', 'Saved game: tricks do not fit.'));
    const augen = [0, 0];
    const anzahl = [0, 0];
    for (const t of g.stiche) {
      // Sieger nachrechnen (Stiche gibt es nur mit einem Spiel) und Stiche je Paar nachzählen (zählt für Schwarz).
      if (!g.contract?.game || t.plays?.length !== 4 || trickWinner(t.plays, g.contract.game) !== t.winner) {
        throw new Error(tr('Spielstand: Stiche passen nicht.', 'Saved game: tricks do not fit.'));
      }
      augen[teamOf(t.winner)] += cardPoints(t.plays.map((p) => p.card));
      anzahl[teamOf(t.winner)]++;
    }
    if (anzahl[0] !== g.tricks?.[0] || anzahl[1] !== g.tricks?.[1]) throw new Error(tr('Spielstand: Stiche passen nicht.', 'Saved game: tricks do not fit.'));
    if (g.phase !== 'fertig' && (augen[0] !== g.points?.[0] || augen[1] !== g.points?.[1])) {
      throw new Error(tr('Spielstand: Augen passen nicht.', 'Saved game: points do not add up.'));
    }
    if (g.turnSeat !== null && g.turnSeat !== undefined && (!sitzOk(g.turnSeat) || (g.phase === 'spiel' && !f && g.vor?.[g.turnSeat]))) {
      throw new Error(tr('Spielstand: Zug passt nicht.', 'Saved game: turn does not fit.'));
    }
    for (const seat of [0, 1, 2, 3]) checkView(JSON.parse(JSON.stringify(g.view(seat))));
    return g;
  }

  // Sicht eines Sitzes (null = Zuschauer). Andere Hände werden nie mitgeschickt.
  view(seat = null) {
    const legal = seat === null ? [] : this.legal(seat);
    return {
      phase: this.phase,
      names: this.names,
      rules: this.rules,
      dealer: this.dealer,
      vorhand: this.vorhand,
      seat,
      scores: this.scores.slice(),
      bobblLost: this.bobblLost.slice(),
      haengerBobbl: this.haengerBobbl.slice(),
      haengerLost: this.haengerLost.slice(),
      ansage: this.phase === 'ansage'
        ? { turn: this.turnSeat, ann: this.ann, done: this.ansageTurn, pflichtWahl: this.pflichtWahl, eigenes: this.eigenes.slice() }
        : null,
      contract: this.contract,
      turn: this.turnSeat,
      trick: this.trick.map((p) => ({ seat: p.seat, id: cardId(p.card) })),
      vor: this.vor.map((c, s) => (c ? { seat: s, id: cardId(c) } : null)).filter(Boolean),
      vorLegal: seat === null ? [] : this.vorLegal(seat),
      lastTrick: this.lastTrick && {
        winner: this.lastTrick.winner,
        plays: this.lastTrick.plays.map((p) => ({ seat: p.seat, id: cardId(p.card) })),
      },
      points: this.points.slice(),
      tricks: this.tricks.slice(),
      handCounts: this.hands.map((h) => h.length),
      hand: seat === null ? null : sortHand(this.hands[seat], this.contract?.game),
      // Vor dem Spiel: die eigenen Karten in der Reihenfolge, in der sie ausgeteilt wurden
      // (die Anzeige zeigt sie beim Austeilen so und sortiert erst danach).
      eingang: seat !== null && this.phase === 'ansage' ? this.hands[seat].map(cardId) : null,
      legal,
      result: this.result,
      einwuerfe: this.einwuerfe,
      calls: this.calls.slice(),
      kontra: {
        stufe: this.kontra.stufe,
        wer: this.kontra.wer.slice(),
        frage: this.kontra.frage ? { seat: this.kontra.frage.queue[0], art: this.kontra.frage.art } : null,
        darf: seat === null ? 0 : this.canDouble(seat),
      },
      history: this.history.slice(-24),
    };
  }
}

// Anzeige-Sortierung: Trümpfe zuerst (nach Stärke), dann Farben.
export function sortHand(hand, game) {
  const copy = hand.map((c) => ({ s: c.s, r: c.r }));
  if (!game) {
    return copy.sort((a, b) => SUITS.indexOf(a.s) - SUITS.indexOf(b.s) || strength(b, 'geier') - strength(a, 'geier'));
  }
  return copy.sort((a, b) => {
    const ta = isTrump(a, game);
    const tb = isTrump(b, game);
    if (ta !== tb) return ta ? -1 : 1;
    if (ta) return strength(b, game) - strength(a, game);
    if (a.s !== b.s) return SUITS.indexOf(a.s) - SUITS.indexOf(b.s);
    return strength(b, game) - strength(a, game);
  });
}

// Alle sinnvollen Reihenfolgen der aktiven Spiele (für das Einstellungsmenü).
export function orderOptions(games) {
  const enabled = GAMES.filter((g) => games[g]?.enabled);
  const perms = [];
  const rec = (rest, acc) => {
    if (rest.length === 0) return perms.push(acc);
    rest.forEach((g, i) => rec(rest.filter((_, j) => j !== i), [...acc, g]));
  };
  rec(enabled, []);
  return perms; // schwächstes zuerst
}

// Rangfolge, wenn ein Spiel dazukommt oder wegfällt: Die übrigen behalten ihre Reihenfolge, ein neues
// Spiel reiht sich nach seinem Wert ein (mehr Punkte sticht), bei gleichem Wert gilt Muck vor Wenz vor Geier.
export function sinnvolleRangfolge(games, bisher = '') {
  const aktiv = GAMES.filter((g) => games[g]?.enabled);
  const schluessel = (g) => games[g].werte.normal[0] * 10 + (GAMES.length - GAMES.indexOf(g));
  const folge = bisher.split(',').filter((g) => aktiv.includes(g)); // schwächstes zuerst
  for (const g of aktiv.filter((x) => !folge.includes(x)).sort((a, b) => schluessel(b) - schluessel(a))) {
    const i = folge.findIndex((x) => schluessel(x) > schluessel(g));
    folge.splice(i < 0 ? folge.length : i, 0, g);
  }
  return folge;
}

export const announceName = (game, level) => `${LEVEL_NAME[level] ? LEVEL_NAME[level] + '-' : ''}${GAME_NAME[game]}`;

// Text eines Verlaufseintrags in der eingestellten Sprache. d stammt beim Gast vom Gastgeber:
// Alles wird geprüft; passt etwas nicht, liefert die Funktion null (dann zeigt die Anzeige den Rückfalltext).
export function verlaufText(d, names) {
  if (!d || typeof d !== 'object') return null;
  const seatOk = (x) => Number.isInteger(x) && x >= 0 && x < 4;
  const gameOk = (g) => GAMES.includes(g);
  const levelOk = (l) => l === 0 || l === 1 || l === 2;
  const name = (x) => (seatOk(x) && typeof names?.[x] === 'string' ? names[x] : '?');
  switch (d.k) {
    case 'ansage':
      if (!seatOk(d.seat) || !(d.game === null || (gameOk(d.game) && levelOk(d.level)))) return null;
      return `${name(d.seat)}: ${d.game === null ? tr('weiter', 'pass') : announceName(d.game, d.level)}`;
    case 'pflichtGewaehlt':
      if (!seatOk(d.seat) || !gameOk(d.game) || !levelOk(d.level)) return null;
      return `${name(d.seat)}: ${tr('Pflicht-', 'compulsory ')}${announceName(d.game, d.level)}`;
    case 'pflichtMuss':
      if (!seatOk(d.seat)) return null;
      return tr(`Alle weiter – Pflichtspiel: ${name(d.seat)} hat den Eichel-Ober und muss ein Spiel ansagen`,
        `Everyone passed – compulsory game: ${name(d.seat)} holds the Ober of Acorns and must bid a game`);
    case 'pflichtFest':
      if (!seatOk(d.seat) || !gameOk(d.game)) return null;
      return tr(`Alle weiter – Pflichtspiel: ${name(d.seat)} hat den Eichel-Ober und spielt ${GAME_NAME[d.game]}`,
        `Everyone passed – compulsory game: ${name(d.seat)} holds the Ober of Acorns and plays ${GAME_NAME[d.game]}`);
    case 'einwurf':
      return tr('Alle weiter – eingeworfen, es wird neu gegeben', 'Everyone passed – thrown in, redealing');
    case 'kontra':
    case 'keinKontra':
      if (!seatOk(d.seat) || !Number.isInteger(d.stufe) || d.stufe < 1 || d.stufe > 4) return null;
      return d.k === 'kontra' ? `${name(d.seat)}: ${KONTRA_NAME[d.stufe]}!` : `${name(d.seat)}: ${tr('kein', 'no')} ${KONTRA_NAME[d.stufe]}`;
    case 'ergebnis':
      return ergebnisText(d.res, name);
    case 'wieder':
      if (!seatOk(d.seat)) return null;
      return tr(`${name(d.seat)} ist wieder da.`, `${name(d.seat)} is back.`);
    case 'weg':
      if (!seatOk(d.seat) || !Number.isInteger(d.min) || d.min < 1 || d.min > 60) return null;
      return tr(`${name(d.seat)} ist weg. Der Platz bleibt ${d.min} Minuten frei.`, `${name(d.seat)} has left. The seat is kept free for ${d.min} minutes.`);
    case 'bot':
      if (!seatOk(d.seat)) return null;
      return tr(`Ein Bot übernimmt den Platz von ${name(d.seat)}.`, `A bot takes over ${name(d.seat)}’s seat.`);
    case 'fortgesetzt':
      return tr('Partie fortgesetzt. Bots halten die Plätze der Mitspieler frei, bis sie über den Tisch-Link zurückkommen.',
        'Game resumed. Bots keep the other players’ seats free until they come back via the table link.');
    case 'wechsel':
      // Der Gastgeber ist weg, ein anderer führt den Tisch weiter (seat: dessen Platz, null = Zuschauer).
      if (d.seat !== null && !seatOk(d.seat)) return null;
      return d.seat === null
        ? tr('Gastgeberwechsel: Ein Zuschauer führt jetzt den Tisch, die Partie geht weiter.', 'Host change: a spectator now runs the table, the game goes on.')
        : tr(`Gastgeberwechsel: ${name(d.seat)} führt jetzt den Tisch, die Partie geht weiter.`, `Host change: ${name(d.seat)} now runs the table, the game goes on.`);
    default:
      return null;
  }
}

function ergebnisText(res, name) {
  const int = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
  if (!res || typeof res !== 'object' || !int(res.declarerTeam, 1) || !int(res.winner, 1) || !GAMES.includes(res.game)
    || !int(res.level, 2) || !int(res.kontraStufe, 4) || !Array.isArray(res.points) || res.points.length !== 2
    || !res.points.every((p) => int(p, 120)) || !int(res.basis, MAX_WERT) || ![1, 2, 4, 8, 16].includes(res.einwurfMult)
    || !int(res.value, MAX_WERT * MAX_MULT * 16)) return null;
  const who = (t) => `${name(t)} & ${name(t + 2)}`;
  const what = announceName(res.game, res.level);
  let s = res.pflicht
    ? tr(`${who(res.declarerTeam)} spielten Pflicht-${what}: `, `${who(res.declarerTeam)} played compulsory ${what}: `)
    : tr(`${who(res.declarerTeam)} sagten ${what} an: `, `${who(res.declarerTeam)} bid ${what}: `);
  s += res.ungewertet ? '60:60. ' : `${res.declarerWins ? tr('gewonnen', 'won') : tr('verloren', 'lost')}. `;
  if (res.kontraStufe) s += `${KONTRA_NAME.slice(1, res.kontraStufe + 1).join(', ')}. `;
  s += `${tr('Augen', 'Points')} ${res.points[0]}:${res.points[1]}. `;
  if (res.ungewertet) return s + tr('Das Pflichtspiel wird nicht gewertet.', 'The compulsory game is not scored.');
  // Rechnung so, wie sie gezählt wird: Wert × Einwurf × Kontra
  const parts = [String(res.basis)];
  if (res.einwurfMult > 1) parts.push(String(res.einwurfMult));
  if (res.kontraStufe) parts.push(String(2 ** res.kontraStufe));
  const rechnung = parts.length > 1 ? `${parts.join(' × ')} = ` : '';
  s += tr(`${who(res.winner)} erhalten ${rechnung}${res.value} ${res.value === 1 ? 'Punkt' : 'Punkte'}.`, `${who(res.winner)} get ${rechnung}${res.value} ${res.value === 1 ? 'point' : 'points'}.`);
  if (res.haengerEnded) s += tr(' Bobbl und Hänger entschieden.', ' Bobbl and Hänger decided.');
  else if (res.bobblEnded) s += res.inHaenger ? tr(' Bobbl entschieden – es geht in den Hänger.', ' Bobbl decided – on to the Hänger.') : tr(' Bobbl entschieden.', ' Bobbl decided.');
  return s;
}

export const orderLabel = (order) => order.slice().reverse().map((g) => GAME_NAME[g]).join(tr(' über ', ' over '));

// Prüft eine vom Host empfangene Sicht streng, bevor sie angezeigt wird.
// Wirft bei jeder Abweichung; so kann ein fremder Host den Gast nicht mit Unsinn lahmlegen.
export function checkView(v) {
  const bad = (what) => { throw new Error(`Ungültige Ansicht: ${what}`); };
  const isSeat = (x) => Number.isInteger(x) && x >= 0 && x <= 3;
  const isCardId = (x) => typeof x === 'string' && (x.length === 2 || x.length === 3)
    && SUITS.includes(x[0]) && RANKS.includes(x.slice(1));
  const isInt = (x, max) => Number.isInteger(x) && x >= 0 && x <= max;
  if (!v || typeof v !== 'object') bad('kein Objekt');
  if (!['ansage', 'spiel', 'fertig'].includes(v.phase)) bad('Phase');
  if (!isSeat(v.seat) && !(v.seat === null && v.hand === null)) bad('Sitz'); // null = Zuschauer ohne Hand
  if (!Array.isArray(v.names) || v.names.length !== 4 || v.names.some((n) => typeof n !== 'string' || n.length > 20)) bad('Namen');
  if (validateRules(v.rules).length) bad('Regeln');
  if (!isSeat(v.dealer) || !isSeat(v.vorhand)) bad('Geber');
  if (!Array.isArray(v.handCounts) || v.handCounts.length !== 4 || v.handCounts.some((n) => !isInt(n, 6))) bad('Kartenzahl');
  if (!Array.isArray(v.scores) || v.scores.length !== 2 || v.scores.some((n) => !isInt(n, 10000))) bad('Punkte');
  if (!Array.isArray(v.bobblLost) || v.bobblLost.length !== 2 || v.bobblLost.some((n) => !isInt(n, 10000))) bad('Bobbl');
  if (!Array.isArray(v.haengerBobbl) || v.haengerBobbl.length !== 2 || v.haengerBobbl.some((n) => !isInt(n, 1))
    || !Array.isArray(v.haengerLost) || v.haengerLost.length !== 2 || v.haengerLost.some((n) => !isInt(n, 10000))) bad('Hänger');
  if (!Array.isArray(v.points) || v.points.length !== 2 || v.points.some((n) => !isInt(n, 120))) bad('Augen');
  if (!Array.isArray(v.tricks) || v.tricks.length !== 2 || v.tricks.some((n) => !isInt(n, 6))) bad('Stiche');
  // Pflichtfelder je Phase: die Oberfläche greift darauf zu.
  // Spiele in Ansicht und Ergebnis müssen in den Regeln eingeschaltet sein.
  const activeGame = (g) => GAMES.includes(g) && v.rules.games[g].enabled === true;
  if (v.phase === 'ansage') {
    const a = v.ansage;
    if (!a || !isSeat(a.turn) || a.turn !== v.turn || !isInt(a.done, 4)) bad('Ansagerunde');
    if (a.ann !== null && (!isSeat(a.ann?.seat) || !activeGame(a.ann?.game) || !isInt(a.ann?.level, 2))) bad('bisherige Ansage');
    if (!Array.isArray(a.eigenes) || a.eigenes.length !== 4 || a.eigenes.some((g) => g !== null && !activeGame(g))) bad('eigene Spiele');
    if (a.pflichtWahl !== null && (!isSeat(a.pflichtWahl) || a.pflichtWahl !== a.turn || a.ann !== null
      || v.rules.allPass !== 'pflicht' || v.rules.pflicht.spiel !== 'frei')) bad('Pflichtwahl');
  }
  if (v.phase === 'fertig') {
    const r = v.result;
    if (!r || !isInt(r.winner, 1) || !isInt(r.value, MAX_WERT * MAX_MULT * 16) || !isInt(r.basis, MAX_WERT) || !isInt(r.kontraStufe, 4)
      || !isInt(r.wertAngesagt, 2) || !isInt(r.erreicht, 2) || r.erreicht < r.wertAngesagt
      || typeof r.einPunkt !== 'boolean' || typeof r.ungewertet !== 'boolean'
      || !Array.isArray(r.points) || r.points.length !== 2 || r.points.some((n) => !isInt(n, 120))
      || !Array.isArray(r.tricks) || r.tricks.length !== 2 || r.tricks.some((n) => !isInt(n, 6))
      || !GAMES.includes(r.game) || typeof r.bobblEnded !== 'boolean' || typeof r.haengerEnded !== 'boolean'
      || !isInt(r.declarerTeam, 1) || !isInt(r.level, 2) || typeof r.declarerWins !== 'boolean'
      || typeof r.pflicht !== 'boolean' || ![1, 2, 4, 8, 16].includes(r.einwurfMult)
      || !activeGame(r.game)) bad('Ergebnis');
  }
  if (!Array.isArray(v.hand) && v.hand !== null) bad('Hand');
  if (Array.isArray(v.hand)) {
    if (v.hand.length > 6 || v.hand.some((c) => !c || !SUITS.includes(c.s) || !RANKS.includes(c.r))) bad('Karten');
  }
  if (!Array.isArray(v.legal) || v.legal.length > 6 || v.legal.some((id) => !isCardId(id))) bad('Legale Karten');
  if (!Array.isArray(v.trick) || v.trick.length > 4 || v.trick.some((p) => !isSeat(p.seat) || !isCardId(p.id))) bad('Stich');
  if (!Array.isArray(v.vor) || v.vor.length > 3 || v.vor.some((p) => !isSeat(p?.seat) || !isCardId(p.id)
    || v.trick.some((q) => q.seat === p.seat)) || (v.vor.length && v.trick.length === 0)
    || new Set(v.vor.map((p) => p.seat)).size !== v.vor.length) bad('Vorgeworfen');
  if (!Array.isArray(v.vorLegal) || v.vorLegal.length > 6 || v.vorLegal.some((id) => !isCardId(id))) bad('Vorwerfen');
  if (v.lastTrick && (!isSeat(v.lastTrick.winner) || !Array.isArray(v.lastTrick.plays) || v.lastTrick.plays.length !== 4
    || v.lastTrick.plays.some((p) => !isSeat(p.seat) || !isCardId(p.id)))) bad('letzter Stich');
  // Zusammenhänge: Summen, eigene Hand, Sitze im Stich.
  if (v.points[0] + v.points[1] > 120 || v.tricks[0] + v.tricks[1] > 6) bad('Augen/Stiche');
  if (Array.isArray(v.hand)) {
    const own = new Set(v.hand.map(cardId));
    if (own.size !== v.hand.length || v.hand.length !== v.handCounts[v.seat]
      || v.legal.some((id) => !own.has(id)) || v.vorLegal.some((id) => !own.has(id))) bad('eigene Hand');
  } else if (v.legal.length || v.vorLegal.length) bad('Legale Karten');
  if (v.eingang !== undefined && v.eingang !== null) { // fehlt bei älteren Gastgebern
    const own = new Set((v.hand ?? []).map(cardId));
    if (!Array.isArray(v.eingang) || v.eingang.length !== own.size || new Set(v.eingang).size !== own.size
      || v.eingang.some((id) => !own.has(id))) bad('Kartenfolge');
  }
  if (new Set(v.trick.map((p) => p.seat)).size !== v.trick.length) bad('Stich');
  if (v.turn !== null && !isSeat(v.turn)) bad('Zug');
  if ((v.phase === 'ansage' || v.phase === 'spiel') && v.turn === null) bad('Zug');
  if (v.contract && (!isSeat(v.contract.seat) || !activeGame(v.contract.game) || !isInt(v.contract.level, 2))) bad('Ansage');
  if (!isInt(v.einwuerfe, 1000)) bad('Einwürfe');
  if (!Array.isArray(v.calls) || v.calls.length !== 4 || v.calls.some((c) => c !== null && c !== 'weiter'
    && !(c && typeof c === 'object' && activeGame(c.game) && isInt(c.level, 2)))) bad('Ansagen');
  if (v.phase === 'spiel' && !v.contract) bad('Ansage fehlt');
  const k = v.kontra;
  if (!k || typeof k !== 'object' || !isInt(k.stufe, 4) || k.stufe > v.rules.kontra.stufen
    || (k.stufe > 0 && !v.rules.kontra.enabled)
    || (k.frage && (k.stufe >= v.rules.kontra.stufen || v.phase !== 'spiel' || k.frage.seat !== v.turn))
    || !Array.isArray(k.wer) || k.wer.length !== k.stufe || k.wer.some((x) => !isSeat(x)) || !isInt(k.darf, 4)
    || (k.frage !== null && (!k.frage || typeof k.frage !== 'object' || !isSeat(k.frage.seat) || !['runde', 'antwort'].includes(k.frage.art)))) bad('Kontra');
  if (!Array.isArray(v.history) || v.history.length > 50 || v.history.some((h) => typeof h?.text !== 'string' || h.text.length > 400
    || (h.d !== undefined && (!h.d || typeof h.d !== 'object' || JSON.stringify(h.d).length > 600)))) bad('Verlauf');
  return v;
}
