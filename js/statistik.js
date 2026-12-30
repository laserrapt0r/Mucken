// Kleine Statistik, nur auf diesem Gerät (localStorage). Wird nie übertragen.
// Gezählt wird aus Sicht des Menschen an diesem Gerät: allein gegen Bots, als Gastgeber (Platz 1)
// oder als Gast (eigener Platz). Sitzen mehrere Menschen am selben Gerät, wird nicht gezählt –
// es wäre unklar, wessen Statistik es ist. Zuschauer zählen nie.
// Dieser Teil ist reines JavaScript ohne DOM, damit er sich mit Node testen lässt.

export const STATISTIK_KEY = 'mucken.statistik.v1';
const SPIELE = ['muck', 'wenz', 'geier'];
const GRENZE = Number.MAX_SAFE_INTEGER;

const paar = () => ({ gewonnen: 0, verloren: 0 });

export function leereStatistik() {
  return {
    v: 1,
    runden: 0,
    gewonnen: 0,
    verloren: 0,
    ungewertet: 0, // Pflichtspiel 60:60, nicht gewertet
    spiele: Object.fromEntries(SPIELE.map((g) => [g, { gespielt: 0, gewonnen: 0 }])), // selbst angesagt
    schneider: paar(), // gewonnen = selbst geschafft, verloren = selbst bekommen
    schwarz: paar(),
    kontra: { gesagt: 0, gewonnen: 0 }, // Runden, in denen man Kontra, Re, Hirsch oder Supra gesagt hat
    bobbl: paar(), // verloren = Bobbl bekommen
    haenger: paar(),
    geldCent: 0, // Saldo des eigenen Paares bei „um Geld“ (+ = das andere Paar schuldet)
    geldRunden: 0, // Runden, in denen um Geld gespielt wurde
  };
}

const zahl = (x) => (Number.isSafeInteger(x) && x >= 0 ? x : 0);
const saldo = (x) => (Number.isSafeInteger(x) ? x : 0);

// Gespeicherte Daten prüfen: Unbekanntes und Kaputtes fällt auf 0 zurück, nie eine Ausnahme.
export function statistikPruefen(roh) {
  const s = leereStatistik();
  if (!roh || typeof roh !== 'object' || roh.v !== 1) return s;
  for (const k of ['runden', 'gewonnen', 'verloren', 'ungewertet', 'geldRunden']) s[k] = zahl(roh[k]);
  s.geldCent = saldo(roh.geldCent);
  for (const g of SPIELE) {
    const r = roh.spiele?.[g];
    s.spiele[g] = { gespielt: zahl(r?.gespielt), gewonnen: Math.min(zahl(r?.gewonnen), zahl(r?.gespielt)) };
  }
  for (const k of ['schneider', 'schwarz', 'bobbl', 'haenger']) {
    s[k] = { gewonnen: zahl(roh[k]?.gewonnen), verloren: zahl(roh[k]?.verloren) };
  }
  s.kontra = { gesagt: zahl(roh.kontra?.gesagt), gewonnen: Math.min(zahl(roh.kontra?.gewonnen), zahl(roh.kontra?.gesagt)) };
  return s;
}

const plus = (n, d = 1) => Math.min(n + d, GRENZE);

// Zählt eine fertige Runde aus Sicht von Platz `seat` (0–3) und gibt eine neue Statistik zurück.
// `view` ist eine Tischansicht im Zustand „fertig“ (wie Game.view sie liefert).
export function rundeZaehlen(stat, view, seat) {
  const s = statistikPruefen(stat);
  const res = view?.result;
  if (view?.phase !== 'fertig' || !res || ![0, 1, 2, 3].includes(seat)) return s;
  s.runden = plus(s.runden);
  if (res.ungewertet) {
    s.ungewertet = plus(s.ungewertet);
    return s;
  }
  const team = seat % 2;
  const gewonnen = res.winner === team;
  const wo = gewonnen ? 'gewonnen' : 'verloren';
  s[wo] = plus(s[wo]);
  if (view.contract?.seat === seat && SPIELE.includes(res.game)) {
    const sp = s.spiele[res.game];
    sp.gespielt = plus(sp.gespielt);
    if (res.declarerWins) sp.gewonnen = plus(sp.gewonnen);
  }
  // Schneider und Schwarz nach dem, was tatsächlich gespielt wurde, und nur, wenn die Hausregel sie kennt.
  const r = view.rules ?? {};
  // Grenze wie in der Abrechnung: Gewinnt das Paar mit dem Muss-Spiel, gilt Schneider erst bei höchstens 29.
  // (Nicht res.erreicht: das ist für die Wertung mindestens die angesagte Stufe, auch wenn sie nicht gespielt wurde.)
  const verlierer = 1 - res.winner;
  const muss = res.pflicht && r.pflicht?.gleichstand === 'spieler' && res.declarerWins;
  const erreicht = r.schwarz?.enabled && res.tricks?.[verlierer] === 0 ? 2
    : r.schneider?.enabled && res.points?.[verlierer] <= (muss ? 29 : 30) ? 1 : 0;
  if (erreicht === 2) s.schwarz[wo] = plus(s.schwarz[wo]);
  else if (erreicht === 1) s.schneider[wo] = plus(s.schneider[wo]);
  if (Array.isArray(view.kontra?.wer) && view.kontra.wer.includes(seat)) {
    s.kontra.gesagt = plus(s.kontra.gesagt);
    if (gewonnen) s.kontra.gewonnen = plus(s.kontra.gewonnen);
  }
  if (res.bobblEnded) s.bobbl[wo] = plus(s.bobbl[wo]);
  if (res.haengerEnded) s.haenger[wo] = plus(s.haenger[wo]);
  const geld = r.geld;
  if (geld && (geld.art === 'bobbl' || geld.art === 'haenger') && Number.isSafeInteger(geld.cent)) {
    s.geldRunden = plus(s.geldRunden);
    if ((geld.art === 'bobbl' && res.bobblEnded) || (geld.art === 'haenger' && res.haengerEnded)) {
      s.geldCent = saldo(s.geldCent + (gewonnen ? geld.cent : -geld.cent));
    }
  }
  return s;
}

// Welcher Platz zählt an diesem Gerät? null = nicht zählen.
// mode: 'local' | 'host' | 'guest'; localTypes: Sitzarten am gemeinsamen Gerät; guestSeat: eigener Platz des Gastes.
export function zaehlenderPlatz(mode, localTypes, guestSeat) {
  if (mode === 'host') return 0;
  if (mode === 'guest') return [0, 1, 2, 3].includes(guestSeat) ? guestSeat : null;
  if (mode === 'local') {
    const menschen = (localTypes ?? []).flatMap((t, i) => (t === 'human' ? [i] : []));
    return menschen.length === 1 ? menschen[0] : null;
  }
  return null;
}

// ---------- Speicher ----------

export function statistikLaden() {
  try {
    return statistikPruefen(JSON.parse(globalThis.localStorage?.getItem(STATISTIK_KEY) ?? 'null'));
  } catch {
    return leereStatistik();
  }
}

export function statistikSpeichern(stat) {
  try {
    globalThis.localStorage?.setItem(STATISTIK_KEY, JSON.stringify(stat));
  } catch {
    // Speicher blockiert (privater Modus o. Ä.): dann eben ohne Statistik.
  }
}

export function statistikLoeschen() {
  try {
    globalThis.localStorage?.removeItem(STATISTIK_KEY);
  } catch {
    // nichts zu tun
  }
}

// Eine fertige Runde zählen und speichern (Aufruf genau einmal beim Wechsel in „fertig“).
export function rundeVermerken(view, seat) {
  if (seat === null || seat === undefined) return;
  statistikSpeichern(rundeZaehlen(statistikLaden(), view, seat));
}
