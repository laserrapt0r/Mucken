// Spiellauf: Aktionen anwenden, Bots takten, Partie speichern und fortsetzen. Alle Texte über textContent (kein innerHTML).
import { Game, KONTRA_NAME } from './engine.js';
import { botAnnounce, botDouble, botPflicht, botPlay } from './bot.js';
import { Klang } from './klang.js';
import { tr } from './i18n.js';
import { sag } from './sprache.js';
import { $, BOT_DELAY, PARTIE_KEY, button, setText, showScreen, state, storeGet, storeSet } from './ui-basis.js';
import { setMode, substituteDisconnected } from './ui-besetzen.js';
import { botNamenNachRunde, leuteAnzeigen, leuteSichern, leuteWiederherstellen, sichtenSenden, sitzeAbleiten } from './ui-leute.js';
import { meinAusweis } from './ausweis.js';
import { botSprueche } from './ui-gespraech.js';
import { renderTable, resetAni, setStatus, startGeben, stichAlsGesehen } from './ui-tisch.js';
import { rundeVermerken, zaehlenderPlatz } from './statistik.js';
import { statistikAnzeigen } from './ui-statistik.js';
import { leaveGame } from './app.js';

// ---------- Spiellauf ----------

// Wendet eine Aktion für einen Sitz an. Gibt eine Fehlermeldung zurück oder null.
export function apply(seat, action) {
  if (!state.game) return tr('Kein Spiel aktiv.', 'No game running.');
  if (state.mode === 'host' && state.dienstPause) return tr('Partie angehalten: Der Vermittlungsdienst ist gerade nicht erreichbar. Sonst übernähme ein Nachfolger und es liefen zwei Partien nebeneinander.', 'Game paused: the relay service can’t be reached right now. Otherwise a successor would take over and two games would run side by side.');
  const vorher = state.game.phase;
  try {
    if (action?.type === 'ansage') {
      const game = action.game ?? null;
      const level = action.level ?? 0;
      if (game !== null && typeof game !== 'string') throw new Error(tr('Ungültige Ansage.', 'Invalid bid.'));
      state.game.announce(seat, game, level);
    } else if (action?.type === 'karte') {
      if (typeof action.id !== 'string') throw new Error(tr('Ungültige Karte.', 'Invalid card.'));
      state.game.play(seat, action.id);
    } else if (action?.type === 'vor') {
      if (typeof action.id !== 'string') throw new Error(tr('Ungültige Karte.', 'Invalid card.'));
      state.game.vorwerfen(seat, action.id);
    } else if (action?.type === 'kontra') {
      state.game.double(seat);
    } else if (action?.type === 'gut') {
      state.game.kontraGut(seat);
    } else {
      throw new Error(tr('Unbekannte Aktion.', 'Unknown action.'));
    }
  } catch (e) {
    return e.message;
  }
  // Statistik: jede Runde genau einmal, beim Wechsel nach „fertig“ (nicht beim Neuzeichnen oder Fortsetzen).
  if (vorher !== 'fertig' && state.game.phase === 'fertig') {
    rundeVermerken(state.game.view(null), zaehlenderPlatz(state.mode, state.localTypes, state.meinPlatz));
    statistikAnzeigen();
  }
  refresh();
  return null;
}

export function humanCount() {
  return state.localTypes.filter((t) => t === 'human').length;
}

export function refresh() {
  const g = state.game;
  if (g && state.mode === 'local') {
    const turn = g.turnSeat;
    const humanTurn = turn !== null && state.seatTypes[turn] === 'human';
    if (humanCount() <= 1) {
      state.revealed = 0; // allein gegen Bots: keine Sichtschutz-Abfrage nötig
    } else if (humanTurn && state.revealed !== turn && !state.geben && state.screen === 'tisch') {
      state.revealed = null;
      showCover(turn);
    }
    else if (!$('cover').hidden && state.coverSeat != null) fillCoverKontra(state.coverSeat); // Stand nach Kontra
  }
  renderLocalOrHost();
  scheduleBot();
  broadcast();
  botSprueche(g);
  partieSpeichern();
}

export function renderLocalOrHost() {
  const g = state.game;
  if (!g) return;
  if (state.mode === 'host') {
    // Schaut der Gastgeber zu (kein eigener Platz), sieht er den Tisch wie ein Zuschauer.
    renderTable(g.view(state.meinPlatz), state.meinPlatz ?? 0, true);
    return;
  }
  const viewer = state.revealed; // Ein-Gerät: nur der Sitz, der gerade dran ist, sieht seine Hand
  if (viewer !== null && viewer !== undefined) state.lastViewer = viewer;
  const view = g.view(viewer ?? null);
  renderTable(view, viewer ?? state.lastViewer, viewer !== null && viewer !== undefined);
}

export function broadcast() {
  sichtenSenden();
}

export function scheduleBot() {
  clearTimeout(state.botTimer);
  state.botTimer = null;
  const g = state.game;
  if (!g || g.phase === 'fertig' || g.turnSeat === null) return;
  const seat = g.turnSeat;
  if (state.seatTypes[seat] !== 'bot') return;
  if (state.mode === 'host' && state.dienstPause) return; // geht weiter, sobald der Dienst antwortet
  if (state.geben) return; // nach dem Austeilen geht es weiter (startGeben ruft scheduleBot)
  let delay = BOT_DELAY.karte;
  if (g.phase === 'ansage') delay = BOT_DELAY.ansage;
  else if (g.kontra.frage) delay = BOT_DELAY.kontra;
  else if (g.trick.length === 0 && g.lastTrick) delay = BOT_DELAY.nachStich; // Stich erst einsammeln lassen
  state.botTimer = setTimeout(() => {
    if (state.game !== g) return;
    apply(seat, botAction(g, seat));
  }, delay);
}

// Spielstärke aus der Einstellung „Bots spielen“ (nur Gastgeber und Ein-Gerät haben Bots).
const botStufe = () => ({ stufe: state.opt.bots });

export function botAction(g, seat) {
  if (g.phase === 'ansage') return botAnnounceAction(seat);
  const o = botStufe();
  const next = g.canDouble(seat);
  if (g.kontra.frage) return next && botDouble(g, seat, next, o) ? { type: 'kontra' } : { type: 'gut' };
  // Vor der eigenen Karte darf ein Bot Kontra geben, wenn die Hausregel es zulässt.
  if (next && botDouble(g, seat, next, o)) return { type: 'kontra' };
  return { type: 'karte', id: botPlay(g, seat, o) };
}

export function botAnnounceAction(seat) {
  const o = botStufe();
  const a = state.game.pflichtWahl === seat ? botPflicht(state.game, seat, o) : botAnnounce(state.game, seat, o);
  return { type: 'ansage', game: a ? a.game : null, level: a ? a.level ?? 0 : 0 };
}

// Sichtschutz am gemeinsamen Gerät.
export function showCover(seat) {
  setText('cover-text', sag.weitergeben(state.names[seat]));
  setText('cover-ok', sag.ichBin(state.names[seat]));
  state.coverSeat = seat;
  fillCoverKontra(seat);
  $('cover').hidden = false;
  $('cover-ok').onclick = () => {
    state.revealed = seat;
    $('cover').hidden = true;
    renderLocalOrHost();
  };
  $('cover-ok').focus();
}

// Kontra-Knöpfe auf dem Sichtschutz: andere Menschen am Tisch dürfen Kontra geben,
// ohne fremde Karten zu sehen. Wird nach jedem Zug neu aufgebaut.
export function fillCoverKontra(seat) {
  const kbox = $('cover-kontra');
  kbox.replaceChildren();
  const g = state.game;
  for (let x = 0; x < 4 && g; x++) {
    if (x === seat || state.seatTypes[x] !== 'human') continue;
    const next = g.canDouble(x);
    if (next && !g.kontra.frage) {
      kbox.append(button('brett kontra-knopf', `${state.names[x]}: ${KONTRA_NAME[next]}!`, () => {
        const err = apply(x, { type: 'kontra' });
        if (err) setStatus(err);
      }));
    }
  }
}

// Sendet eine eigene Aktion (Sitz des Betrachters).
export function sendAction(action) {
  if (state.mode === 'guest') {
    if (!state.guest?.isOpen()) return setStatus(tr('Verbindung zum Gastgeber verloren – die Partie ist für dich unterbrochen.', 'Connection to the host lost – the game is on hold for you.'));
    state.guest.send({ type: 'action', action });
    return;
  }
  const seat = state.mode === 'host' ? state.meinPlatz : state.revealed;
  if (seat === null || seat === undefined) return;
  const err = apply(seat, action);
  if (err) {
    setStatus(err);
    Klang.play('nein');
  }
}

export function nextRound() {
  if (!state.game || state.game.phase !== 'fertig') return;
  if (state.mode === 'host' && state.dienstPause) return setStatus(tr('Partie angehalten: Der Vermittlungsdienst ist gerade nicht erreichbar. Sonst übernähme ein Nachfolger und es liefen zwei Partien nebeneinander.', 'Game paused: the relay service can’t be reached right now. Otherwise a successor would take over and two games would run side by side.'));
  substituteDisconnected();
  if (state.mode === 'host') botNamenNachRunde();
  state.game.nextRound();
  state.revealed = null;
  resetAni();
  refresh();
}

// ---------- Partie speichern und fortsetzen ----------
// Nach jedem Zug liegt die Partie im Speicher des Browsers. Wird der Tab geschlossen oder
// lädt das Handy die Seite neu, geht es über „Partie fortsetzen“ weiter. Mitspieler über das
// Netz werden dabei zu Bots und lassen sich über „Mitspieler“ neu einladen.

export function partieSpeichern() {
  const g = state.game;
  if (!g || state.abgeloest || (state.mode !== 'local' && state.mode !== 'host')) return;
  const types = state.mode === 'host'
    ? state.hostTypes.map((t, i) => (state.substituted.has(i) ? 'remote' : t))
    : state.localTypes.slice();
  storeSet(PARTIE_KEY, { mode: state.mode, types, game: g.toJSON(), ...(state.mode === 'host' ? { tisch: leuteSichern() } : {}) });
}

// Gespeicherte Partie lesen und vollständig prüfen; null, wenn keine (brauchbare) da ist.
export function gespeichertePartie() {
  const d = storeGet(PARTIE_KEY);
  if (!d || typeof d !== 'object' || !Array.isArray(d.types) || d.types.length !== 4) return null;
  const erlaubt = d.mode === 'host' ? ['self', 'remote', 'bot'] : d.mode === 'local' ? ['human', 'bot'] : null;
  if (!erlaubt || !d.types.every((t) => erlaubt.includes(t))) return null;
  if (d.mode === 'host' && d.types.filter((t) => t === 'self').length > 1) return null;
  if (d.mode === 'local' && !d.types.includes('human')) return null;
  try {
    const game = Game.fromJSON(d.game);
    return { mode: d.mode, types: d.types, game, tisch: d.mode === 'host' ? d.tisch ?? null : null };
  } catch {
    return null;
  }
}

const ausweisTid = async () => {
  try { return (await meinAusweis()).tid; } catch { return null; }
};

export async function partieFortsetzen() {
  const d = gespeichertePartie();
  if (!d) {
    $('start-fortsetzen').hidden = true;
    return;
  }
  leaveGame(false);
  state.rules = d.game.rules;
  state.names = d.game.names.slice();
  if (d.mode === 'host') {
    // Teilnehmer und Tisch-Link wiederherstellen: Wer über den Link zurückkommt, sitzt wieder auf
    // seinem Platz. Bis dahin spielen Bots. Den gespeicherten Tisch öffnet gastgeberStarten (über setMode).
    const meinTid = await ausweisTid();
    state.meinTid ??= meinTid;
    const alt = leuteWiederherstellen(d.tisch);
    if (d.tisch?.meinTid && d.tisch.meinTid !== state.meinTid) { state.leute.clear(); state.sitz = [null, null, null, null]; }
    if (!state.sitz.some(Boolean)) state.sitz[Math.max(0, d.types.indexOf('self'))] = state.meinTid;
    for (let i = 0; i < 4; i++) {
      if (state.sitz[i] && state.sitz[i] !== state.meinTid) state.substituted.add(i);
    }
    state.tisch = null;
    state.tischFehler = null;
    state.tischAlt = alt;
    setMode('host');
    sitzeAbleiten();
    if (state.substituted.size) {
      d.game.log({ k: 'fortgesetzt' });
    }
  } else {
    setMode(d.mode);
    state.localTypes = d.types.slice();
    state.seatTypes = state.localTypes;
  }
  state.game = d.game;
  state.revealed = null;
  state.lastViewer = 0;
  resetAni();
  stichAlsGesehen(state.game.view(null));
  showScreen('tisch');
  refresh();
  leuteAnzeigen();
}
