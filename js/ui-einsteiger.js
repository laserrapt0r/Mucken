// Für Einsteiger: Namensdialog, Schnellstart, Tipps und Begriffe zum Antippen. Alle Texte über textContent (kein innerHTML).
import { botAnnounce, botDouble, botPflicht, botPlay } from './bot.js';
import { cleanName } from './net.js';
import { $, NAME_KEY, OPT_KEY, button, el, state, storeGet, storeSet } from './ui-basis.js';
import { setMode, startLocalGame } from './ui-besetzen.js';
import { confirmLeave, leaveGame } from './app.js';

// ---------- Name beim Spielstart ----------
// Vor jedem neuen Spiel fragt ein kleiner Dialog nach dem eigenen Namen, vorausgefüllt mit dem
// zuletzt benutzten. Bestätigen genügt; „Zurück“ oder Esc bricht ab.

export function frageName(weiter) {
  const d = $('name-dialog');
  state.nameWeiter = weiter;
  $('name-eingabe').value = cleanName(storeGet(NAME_KEY)) || '';
  $('name-eingabe').placeholder = state.names[0];
  d.showModal();
  $('name-eingabe').select();
}

export function nameUebernehmen() {
  const name = cleanName($('name-eingabe').value) || state.names[0];
  storeSet(NAME_KEY, name);
  state.names[0] = name;
  $('gast-name').value = name;
  $('name-dialog').close();
  const weiter = state.nameWeiter;
  state.nameWeiter = null;
  weiter?.();
}

// „Schnell losspielen“: mit den zuletzt benutzten Hausregeln allein gegen drei Bots.
export function schnellLosspielen() {
  leaveGame(false);
  setMode('local');
  state.localTypes = ['human', 'bot', 'bot', 'bot'];
  state.seatTypes = state.localTypes;
  startLocalGame();
}

// ---------- Tipps für Einsteiger ----------
// Nur wenn eingeschaltet (Anzeige → „Tipps für Einsteiger“ oder Übungsrunde): Der Knopf bzw. die
// Karte, die ein Bot an dieser Stelle wählen würde, bekommt ein kleines „Tipp“-Schild.
// Gäste haben die Partie nicht vorliegen und bekommen keine Tipps.

export function berechneTipp(view) {
  const g = state.game;
  if (!state.opt.tipps || state.mode === 'guest' || !g || view.seat === null || state.seatTypes[view.seat] === 'bot') return null;
  const seat = view.seat;
  try {
    if (g.phase === 'ansage' && g.turnSeat === seat) {
      const a = g.pflichtWahl === seat ? botPflicht(g, seat) : botAnnounce(g, seat);
      return { art: 'ansage', game: a?.game ?? null, level: a?.level ?? 0 };
    }
    if (g.phase !== 'spiel') return null;
    if (g.kontra.frage && view.kontra.frage?.seat === seat) {
      const next = g.canDouble(seat);
      return { art: 'kontra', ja: !!next && botDouble(g, seat, next) };
    }
    if (g.turnSeat === seat && !g.kontra.frage) return { art: 'karte', id: botPlay(g, seat) };
  } catch {
    // Ein Tipp ist Beiwerk: lieber keiner als ein Fehler am Tisch.
  }
  return null;
}

export function uebungsrunde() {
  if (!confirmLeave()) return;
  frageName(() => {
    state.opt.tipps = true;
    $('opt-tipps').checked = true;
    storeSet(OPT_KEY, state.opt);
    schnellLosspielen();
  });
}

// ---------- Begriffe zum Antippen ----------
// Fachwörter sind dezent gepunktet unterstrichen. Erst ein Antippen zeigt eine kurze Erklärung;
// das nächste Tippen irgendwo schließt sie wieder. Geübte Spieler sehen davon nichts.

export const BEGRIFFE = {
  bobbl: 'Ein Bobbl ist eine Partie bis zur eingestellten Punktzahl (21 oder 31). Wer zuerst dort ist, gewinnt; das andere Paar bekommt einen Bobbl angeschrieben.',
  haenger: 'Ein Hänger geht über mehrere Bobbl: Wer zuerst zwei Bobbl gewinnt, gewinnt den Hänger. Steht es 1:1, „geht es in den Hänger“.',
  einwurf: 'Sagen alle „weiter“, wird eingeworfen und neu gegeben. Je nach Hausregel zählt das nächste Spiel dann doppelt, nach mehreren Einwürfen in Folge 4-, 8- oder 16-fach.',
  pflicht: 'Sagen alle „weiter“, muss beim Pflichtspiel spielen, wer den Eichel-Ober hat – zusammen mit seinem Partner.',
  schneider: 'Schneider: Die Verlierer haben höchstens 30 Augen. Das zählt mehr als ein einfaches Spiel.',
  schwarz: 'Schwarz: Die Verlierer haben keinen einzigen Stich gemacht.',
  kontra: 'Kontra verdoppelt das Spiel. Darauf kann Re folgen, dann Hirsch und Supra – jede Stufe verdoppelt noch einmal.',
  augen: 'Augen sind die Kartenpunkte: Ass 11, Zehn 10, König 4, Ober 3, Unter 2, Neun 0 – zusammen 120. Das Paar mit dem Spiel braucht mehr als 60; bei 60:60 gewinnen meist die Gegner.',
};

export function begriff(wort, schluessel) {
  const b = el('button', 'begriff', wort);
  b.type = 'button';
  b.dataset.begriff = schluessel;
  return b;
}

export function zeigeBegriff(knopf) {
  const tipp = $('begriff-tipp');
  const text = BEGRIFFE[knopf.dataset.begriff];
  if (!text) return;
  if (!tipp.hidden && state.begriffKnopf === knopf) return schliesseBegriff();
  tipp.textContent = text;
  tipp.hidden = false;
  state.begriffKnopf = knopf;
  knopf.setAttribute('aria-expanded', 'true');
  const r = knopf.getBoundingClientRect();
  const breite = tipp.offsetWidth;
  const hoehe = tipp.offsetHeight;
  const x = Math.max(6, Math.min(r.left, innerWidth - breite - 6));
  const y = r.bottom + 6 + hoehe < innerHeight ? r.bottom + 6 : Math.max(6, r.top - hoehe - 6);
  tipp.style.left = `${x}px`;
  tipp.style.top = `${y}px`;
}

export function schliesseBegriff() {
  $('begriff-tipp').hidden = true;
  state.begriffKnopf?.setAttribute('aria-expanded', 'false');
  state.begriffKnopf = null;
}

// Statische Begriffe im HTML (<span data-begriff="…">) werden zu Knöpfen.
export function begriffeAufbauen() {
  for (const span of document.querySelectorAll('span[data-begriff]')) {
    span.replaceWith(begriff(span.textContent, span.dataset.begriff));
  }
  // Ein Klick im Formular-Label soll nicht nebenbei den Haken umschalten.
  document.addEventListener('click', (e) => {
    const knopf = e.target.closest?.('.begriff');
    if (knopf) {
      e.preventDefault();
      zeigeBegriff(knopf);
    } else if (!$('begriff-tipp').hidden) schliesseBegriff();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') schliesseBegriff(); });
  addEventListener('resize', schliesseBegriff);
}
