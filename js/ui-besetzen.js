// Tisch besetzen, Einladungen, Zuschauer und Beitreten über das Netz. Alle Texte über textContent (kein innerHTML).
import { Game, checkView } from './engine.js';
import { ERSTER_ZUSCHAUER, Guest, Host, ueberEigenesRelais, LINK_KEY, MAX_PLATZ, SCHLUESSEL_MUSTER, STUN_MUSTER, cleanChat, cleanName, codeFromInput, fromCode, gleicherSchluessel, nachsicht, neuerSchluessel, nurLokal, reinerText, turnEintrag } from './net.js';
import { TISCH_KEY, angebotAblegen, angebotHolen, antwortAblegen, aufAntwortWarten, einladungLoeschen, einloesen, neueEinladung, reservieren, tischAusText, tischLink, vermittlungAn } from './vermittlung.js';
import { tr } from './i18n.js';
import { Klang } from './klang.js';
import { qrSvg } from './qr.js';
import { SPRUECHE } from './sprache.js';
import { $, NAME_KEY, PLATZ_KEY, button, el, partyVisible, setText, showScreen, state, storeGet, storeSet, zurueckZumTisch } from './ui-basis.js';
import { apply, refresh } from './ui-spiellauf.js';
import { SPRUCH_ABSTAND, chatErlaubt, sprichAmTisch, spruchErlaubt, zeigeChat, zeigeSpruch } from './ui-gespraech.js';
import { renderTable, resetAni, setStatus } from './ui-tisch.js';
import { leaveGame, wachHalten } from './app.js';
import { rundeVermerken, zaehlenderPlatz } from './statistik.js';
import { statistikAnzeigen } from './ui-statistik.js';

// Meldung unter dem Tischplan; sie wird in Sicht gerollt, damit sie nicht unbemerkt bleibt.
// ok = Erfolgsmeldung (grün statt rot).
// mehr = längere Erklärung (etwa Netz-Ursachen), erst auf Antippen sichtbar.
export function lobbyMeldung(text, ok = false, mehr = '') {
  const p = $('lobby-error');
  meldungSetzen(p, text, mehr);
  p.classList.toggle('ok', !!ok);
  if (text && state.screen === 'besetzen') p.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

export function meldungSetzen(p, text, mehr = '') {
  p.textContent = text;
  if (!text || !mehr) return;
  const knopf = button('text-knopf warum-knopf', tr('Mögliche Ursachen', 'Possible causes'), () => knopf.replaceWith(` ${mehr}`));
  p.append(' ', knopf);
}

// Vor der Partie: Sind alle eingeladenen Mitspieler verbunden, das einmal sagen und das Austeilen
// gleich anbieten (ohne Dialog, der Gastgeber kann auch noch warten oder umsetzen).
function alleDaMelden() {
  const eingeladen = [1, 2, 3].filter((i) => state.seatTypes[i] === 'remote');
  if (!eingeladen.length || !eingeladen.every((i) => state.host?.isOpen(i))) return;
  const p = $('lobby-error');
  meldungSetzen(p, eingeladen.length > 1
    ? tr('✓ Alle Eingeladenen sitzen am Tisch. Jetzt austeilen?', '✓ Everyone you invited is at the table. Deal now?')
    : tr(`✓ ${state.names[eingeladen[0]]} sitzt am Tisch, alle sind da. Jetzt austeilen?`, `✓ ${state.names[eingeladen[0]]} has joined, everyone is here. Deal now?`));
  p.classList.add('ok');
  p.append(' ', button('text-knopf warum-knopf', tr('Austeilen!', 'Deal!'), () => $('austeilen').click()));
  $('austeilen').classList.remove('neu-markiert');
  void $('austeilen').offsetWidth;
  $('austeilen').classList.add('neu-markiert');
}

// Bestätigung mit Ton und kurzem Vibrieren (wo es das Gerät kann).
function freudenSignal() {
  Klang.play('klopfen');
  try { navigator.vibrate?.(60); } catch { /* ohne Vibration */ }
}

// ---------- Tisch besetzen ----------

export function setMode(mode) {
  if (partyVisible() && mode !== state.mode) {
    lobbyMeldung(tr('Erst aufstehen (Partie verlassen), dann die Spielart wechseln.', 'Leave the game first, then change how you play.'));
    return;
  }
  if (mode === 'local' && state.mode === 'host' && (state.host?.size ?? 0) > 0) {
    if (!window.confirm(tr('Die offenen Einladungen und Verbindungen verwerfen?', 'Discard the open invitations and connections?'))) return;
    alleEinladungenBeenden();
    state.host.closeAll();
    state.host = null;
    state.inviteSeat = null;
    netzAufraeumen();
  }
  state.mode = mode;
  lobbyMeldung('');
  $('modus-lokal').setAttribute('aria-pressed', String(mode === 'local'));
  $('modus-host').setAttribute('aria-pressed', String(mode === 'host'));
  $('stun-details').hidden = mode !== 'host';
  if (mode === 'host') {
    state.seatTypes = state.hostTypes;
    state.seatTypes[0] = 'self';
    $('einladung').hidden = !(state.inviteSeat !== null && state.host?.isPending(state.inviteSeat));
  } else {
    state.seatTypes = state.localTypes;
    state.seatTypes[0] = 'human';
    $('einladung').hidden = true;
  }
  buildSeatPlan();
}

// Vorgabenamen der Bots; ein eingeladener Platz heißt bis zum Namen des Gastes neutral „Gast“.
const BOT_NAMEN = ['Sepp', 'Vroni', 'Klaus'];
const gastName = (i) => (i === 2 ? tr('Gast (Partner)', 'Guest (partner)') : tr(`Gast (Gegner ${i === 1 ? 'links' : 'rechts'})`, `Guest (opponent ${i === 1 ? 'left' : 'right'})`));
const istPlatzhalter = (i) => BOT_NAMEN.includes(state.names[i]) || /^(Gast|Guest) \(/.test(state.names[i]);

const rolle = (i) => (i === 0 ? tr('das bist du', 'that’s you') : i === 2 ? tr('dein Partner', 'your partner') : tr('Gegner', 'opponent'));

export function seatStatus(i) {
  if (state.mode !== 'host' || i === 0) return null;
  const t = state.seatTypes[i];
  if (state.ungeprueft.has(i)) return { text: tr('prüft den Platz-Schlüssel …', 'checking the seat key …'), ok: false };
  if (state.gehalten[i] && !state.host?.isPending(i)) return { text: tr('weg, Platz frei gehalten', 'gone, seat kept free'), ok: false };
  if (state.host?.isPending(i) || (state.einladungen[i] && !state.host?.isOpen(i))) {
    return { text: t === 'bot' ? tr('Bot spielt, Einladung offen', 'bot plays, invitation open') : tr('eingeladen, wartet …', 'invited, waiting …'), ok: false, wartet: true };
  }
  if (state.host?.isOpen(i)) return { text: tr('verbunden!', 'connected!'), ok: true };
  if (state.verloren.has(i)) return { text: tr('Verbindung verloren', 'connection lost'), ok: false, fehler: true };
  if (t === 'bot') return { text: tr('Bot spielt', 'bot plays'), ok: true };
  return { text: tr('noch nicht eingeladen', 'not invited yet'), ok: false };
}

// Darf an diesem Platz eingeladen werden? Vor der Partie überall, in der Partie nur auf Plätzen
// von Mitspielern (auch solchen, für die nach einem Abbruch ein Bot spielt).
function einladbar(i) {
  if (state.host?.isOpen(i)) return false;
  return !partyVisible() || state.seatTypes[i] === 'remote' || state.substituted.has(i);
}

export function buildSeatPlan() {
  for (let i = 0; i < 4; i++) {
    const box = $(`deckel-${i}`);
    box.replaceChildren();
    const deckel = el('div', 'deckel');
    const name = document.createElement('input');
    name.type = 'text';
    name.maxLength = 20;
    name.value = state.names[i];
    name.autocomplete = 'off';
    name.spellcheck = false;
    name.setAttribute('aria-label', tr(`Name Platz ${i + 1}`, `Name, seat ${i + 1}`));
    name.disabled = partyVisible(); // die laufende Partie hat ihre Namen schon
    name.addEventListener('input', () => {
      state.names[i] = name.value.trim() || tr(`Platz ${i + 1}`, `Seat ${i + 1}`);
      if (state.inviteSeat === i) einladungsTexte();
    });
    deckel.append(name);
    deckel.append(el('span', 'deckel-zeile', rolle(i)));
    box.append(deckel);

    if (i > 0) {
      const type = document.createElement('select');
      type.setAttribute('aria-label', tr(`Wer spielt auf Platz ${i + 1}?`, `Who plays in seat ${i + 1}?`));
      if (state.mode === 'host') type.append(new Option(tr('Mitspieler', 'Player'), 'remote'), new Option('Bot', 'bot'));
      else type.append(new Option('Bot', 'bot'), new Option(tr('Mensch an diesem Gerät', 'Person on this device'), 'human'));
      type.value = state.seatTypes[i];
      type.addEventListener('change', () => changeSeatType(i, type));
      box.append(type);

      // Seitlich Sitzende können vor Spielbeginn mit dem Partnerplatz tauschen.
      if (i !== 2 && !partyVisible()) {
        const t = button('kreide-knopf tausch-knopf', tr('als Partner', 'as partner'), () => tauscheSitze(i, 2));
        t.setAttribute('aria-label', tr(`${state.names[i]} wird dein Partner (tauscht mit ${state.names[2]})`, `${state.names[i]} becomes your partner (swaps with ${state.names[2]})`));
        box.append(t);
      }
      const st = seatStatus(i);
      if (st) {
        box.append(el('span', `deckel-status${st.ok ? ' ok' : ''}${st.fehler ? ' fehler-status' : ''}${st.wartet ? ' wartet' : ''}`, st.text));
        if (state.einladungen[i]) {
          // Offene Einladung: Link wieder anzeigen (ein neuer Link entsteht nur über die Einladungskarte).
          // Ohne offene Verbindung wird die Einladung gerade erneuert – dann kein Knopf.
          if (state.inviteSeat !== i && state.host?.isPending(i)) box.append(button('kreide-knopf einladen-knopf', tr('Link zeigen', 'Show link'), () => einladungZeigen(i)));
        } else if (einladbar(i)) {
          box.append(button('kreide-knopf einladen-knopf', state.verloren.has(i) ? tr('Neu einladen', 'Invite again') : tr('Einladen', 'Invite'), () => startInvite(i)));
        }
      }
    }
  }
  zuschauerAnzeigen();
  if (state.inviteSeat !== null && !$('einladung').hidden) einladungsTexte();
}

export function changeSeatType(i, select) {
  if (state.mode === 'host' && partyVisible() && select.value === 'remote' && !state.host?.isOpen(i)) {
    select.value = state.seatTypes[i];
    lobbyMeldung(tr('Während einer Partie kann ein Mitspieler nur über „Neu einladen“ einsteigen.', 'During a game a player can only join via “Invite again”.'));
    return;
  }
  lobbyMeldung(''); // eine alte Meldung („noch nicht verbunden“) gilt dann meist nicht mehr
  state.seatTypes[i] = select.value;
  if (select.value === 'bot') {
    if (!partyVisible() && istPlatzhalter(i)) state.names[i] = BOT_NAMEN[i - 1];
    einladungBeenden(i);
    state.host?.closeSeat(i);
    state.verloren.delete(i);
    delete state.gehalten[i];
    pruefungAbbrechen(i);
    delete state.schluessel[i];
    if (state.inviteSeat === i) {
      state.inviteSeat = null;
      $('einladung').hidden = true;
    }
  }
  buildSeatPlan();
  if (state.game) refresh(); // Zug neu bewerten, falls der Platz gerade dran ist
}

// Getrennte Gäste übernehmen Bots, bevor eine Runde weiterläuft. Frei gehaltene Plätze warten.
export function substituteDisconnected() {
  if (state.mode !== 'host') return;
  for (let seat = 1; seat < 4; seat++) {
    if (state.seatTypes[seat] === 'remote' && !state.host?.isOpen(seat) && !state.gehalten[seat]) {
      state.seatTypes[seat] = 'bot';
      state.substituted.add(seat);
    }
  }
}

// Tisch besetzen während einer laufenden Partie (Gastgeber holt einen Mitspieler zurück).
export function refreshSeatingScreen() {
  const running = partyVisible();
  $('austeilen').textContent = running ? tr('Zurück an den Tisch', 'Back to the table') : tr('Austeilen!', 'Deal!');
  $('besetzen-zurueck').hidden = running;
  $('schritt-regeln').disabled = running;
  $('modus-lokal').disabled = running;
  $('modus-host').disabled = running;
  buildSeatPlan();
}

export function deal() {
  if (partyVisible()) return zurueckZumTisch();
  if (!state.rules) return showScreen('regeln');
  if (state.mode === 'host') return startHostGame();
  return startLocalGame();
}

export function startLocalGame() {
  leaveGame(false);
  state.mode = 'local';
  state.seatTypes = state.localTypes;
  state.game = new Game(state.rules, state.names, { dealer: 3 });
  state.revealed = null;
  state.lastViewer = 0;
  resetAni();
  showScreen('tisch');
  refresh();
}

export function startHostGame() {
  const missing = [];
  for (let i = 1; i < 4; i++) {
    if (state.seatTypes[i] === 'remote' && !state.host?.isOpen(i)) missing.push(state.names[i]);
  }
  if (missing.length) {
    const zuschauer = Object.values(state.zuschauer).filter((z) => z.verbunden).map((z) => z.name);
    lobbyMeldung(tr(`Noch nicht verbunden: ${missing.join(', ')}. Warten, neu einladen oder den Platz einem Bot geben.`, `Not connected yet: ${missing.join(', ')}. Wait, invite again or give the seat to a bot.`)
      + (zuschauer.length ? tr(` Nur als Zuschauer verbunden: ${zuschauer.join(', ')}. Zum Mitspielen beim Platz auf „Einladen“ drücken und diesen Link schicken.`, ` Connected only as spectators: ${zuschauer.join(', ')}. To play, press “Invite” at a seat and send that link.`) : ''));
    return;
  }
  // Häufige Verwechslung: jemand ist nur als Zuschauer verbunden, und auf den Plätzen spielen Bots.
  const zuschauer = Object.values(state.zuschauer).filter((z) => z.verbunden).map((z) => z.name);
  const bots = [1, 2, 3].filter((i) => state.seatTypes[i] === 'bot').map((i) => state.names[i]);
  if (zuschauer.length && bots.length && !window.confirm(tr(
    `${zuschauer.join(', ')} schaut nur zu, auf ${bots.length > 1 ? 'den Plätzen' : 'dem Platz'} von ${bots.join(', ')} spielt ein Bot. Trotzdem austeilen? (Zum Mitspielen: „Einladen“ am Platz drücken und diesen Link schicken.)`,
    `${zuschauer.join(', ')} is only watching; a bot plays ${bots.join(', ')}’s seat${bots.length > 1 ? 's' : ''}. Deal anyway? (To play: press “Invite” at a seat and send that link.)`))) return;
  lobbyMeldung('');
  // Offene Einladungen verfallen. Links über den Vermittlungsdienst zu verbundenen Plätzen gelten weiter:
  // Lädt ein Gast mitten in der Partie neu, kommt er damit (und mit seinem Platz-Schlüssel) zurück.
  for (const s of Object.keys(state.einladungen).map(Number)) {
    if (!(state.einladungen[s].einl && state.host?.isOpen(s))) einladungBeenden(s);
  }
  state.guest?.close(); // eine alte Gastverbindung darf nicht weiterlaufen
  state.guest = null;
  state.mode = 'host';
  nachsicht(false);
  state.game = new Game(state.rules, state.names, { dealer: 3 });
  resetAni();
  showScreen('tisch');
  refresh();
}

// ---------- Einladungen (Gastgeber) ----------
// Mit Vermittlungsdienst: Der Link enthält nur Kennung und Schlüssel (…/#tisch=…); Angebot und Antwort
// laufen verschlüsselt über den Dienst, der Gast muss nichts zurückschicken. Der Link bleibt gültig,
// bis der Gast verbunden ist: Scheitert eine Verbindung, legt der Gastgeber unter derselben Kennung
// ein neues Angebot ab. Ohne Dienst (oder wenn er ausfällt): Link mit Code, Antwortcode von Hand.

export const EINLADUNG_MS = 30 * 60 * 1000; // so lange gilt eine unbeantwortete Einladung
let einladungsUhr = null;

// Der Code steht hinter „#“: Dieser Teil der Adresse wird nie an den Webserver geschickt.
export function einladungsLink(code) {
  return `${location.origin}${location.pathname}#${LINK_KEY}=${code}`;
}

export function stunServers(inputId) {
  const url = $(inputId).value.trim();
  return url && STUN_MUSTER.test(url) ? [{ urls: url }] : [];
}

// TURN-Eintrag aus den Feldern (Präfix „turn“ bzw. „turn-gast“); wirft bei ungültigen Angaben.
export function turnServers(prefix) {
  const e = turnEintrag($(prefix).value, $(`${prefix}-user`).value, $(`${prefix}-pass`).value);
  return e ? [e] : [];
}

function eintragPlatz(eintrag) {
  for (const [s, e] of Object.entries(state.einladungen)) if (e === eintrag) return Number(s);
  return null;
}

// Vermittlung für diesen Platz beenden (Warten abbrechen, Einladung beim Dienst löschen).
export function einladungBeenden(seat) {
  const e = state.einladungen[seat];
  if (!e) return;
  delete state.einladungen[seat];
  e.ab?.abort();
  if (e.einl) einladungLoeschen(e.einl);
}

export function alleEinladungenBeenden() {
  for (const s of Object.keys(state.einladungen)) einladungBeenden(Number(s));
}

// Angebot für einen Platz erzeugen; mit Vermittlung beim Dienst ablegen. Gibt den Eintrag zurück.
const TURN_AUFFRISCHEN_MS = 65 * 60 * 1000;

async function angebotErzeugen(host, seat, einl) {
  let dienstFehler = null;
  // Kennung reservieren und dabei TURN holen, damit es schon im Angebot steht. Beim Erneuern nach
  // über einer Stunde frische Zugangsdaten holen (sie gelten beim Dienst sechs Stunden).
  if (einl && (!einl.ice || Date.now() - (einl.iceZeit ?? 0) > TURN_AUFFRISCHEN_MS)) {
    try {
      const neu = await reservieren(einl);
      if (neu.length || !einl.ice) {
        einl.ice = neu;
        einl.iceZeit = Date.now();
      }
    } catch (e) {
      // Nur beim ersten Reservieren ein Grund für den Rückfall; beim Auffrischen die alten Daten behalten.
      if (!einl.ice) {
        dienstFehler = e;
        einl = null;
      }
    }
  }
  const code = await host.createInvite(seat, { hostName: state.names[0], extraIce: einl?.ice ?? [] });
  if (einl) {
    try {
      await angebotAblegen(einl, code);
      return { link: tischLink(einl.id, einl.schluessel), einl, code, manuell: false };
    } catch (e) {
      dienstFehler = e;
    }
  }
  return { link: einladungsLink(code), einl: null, code, manuell: true, dienstFehler };
}

export async function startInvite(seat) {
  if (state.inviteBusy) return lobbyMeldung(tr('Einen Moment – die vorige Einladung wird noch erzeugt.', 'One moment – the previous invitation is still being created.'));
  lobbyMeldung('');
  if (!state.host) {
    state.host = new Host({ iceServers: [], onMessage: onHostMessage, onStatus: onHostStatus });
  }
  const host = state.host;
  state.inviteBusy = true;
  // Vor der Partie macht „Einladen“ aus einem Bot-Platz einen Mitspieler-Platz.
  if (seat < ERSTER_ZUSCHAUER && !partyVisible()) {
    state.seatTypes[seat] = 'remote';
    if (istPlatzhalter(seat)) state.names[seat] = gastName(seat);
  }
  einladungBeenden(seat);
  state.verloren.delete(seat);
  nachsicht(!state.game);
  try {
    // bei jeder Einladung neu, damit ein geändertes Feld sofort wirkt
    host.iceServers = [...stunServers('stun'), ...turnServers('turn')];
    lobbyMeldung(tr('Einladung wird erzeugt …', 'Creating invitation …'));
    const eintrag = await angebotErzeugen(host, seat, vermittlungAn() ? neueEinladung() : null);
    if (state.host !== host || !host.isPending(seat)) {
      if (eintrag.einl) einladungLoeschen(eintrag.einl);
      if (state.host !== host) host.closeAll(); // Verbindung auf dem verlassenen Gastgeber nicht liegen lassen
      if (state.host === host) lobbyMeldung('');
      return; // inzwischen verlassen oder ersetzt
    }
    state.einladungen[seat] = eintrag;
    lobbyMeldung(eintrag.dienstFehler?.art === 'grenze' || eintrag.dienstFehler?.art === 'sonst'
      ? `${eintrag.dienstFehler.message} ${tr('Diesmal geht es mit Antwortcode: Dein Gast schickt dir einen Code zurück.', 'This time it works with a reply code: your guest sends you a code back.')}`
      : eintrag.dienstFehler
      ? tr('Der Vermittlungsdienst ist gerade nicht erreichbar. Diesmal geht es mit Antwortcode: Dein Gast schickt dir einen Code zurück.', 'The relay service cannot be reached right now. This time it works with a reply code: your guest sends you a code back.')
      : '');
    // Ohne STUN stehen nur lokale Adressen im Code: Das klappt nur im selben Netz.
    const lokal = await nurLokal(eintrag.code, 'offer');
    eintrag.hinweis = !lokal ? '' : stunServers('stun').length
      ? tr('Hinweis: Der STUN-Server war nicht erreichbar. Dieser Link funktioniert deshalb nur im selben WLAN. Netz prüfen oder unten einen anderen STUN-Server eintragen und neu einladen.', 'Note: the STUN server could not be reached, so this link only works on the same Wi-Fi. Check the network or enter another STUN server below and invite again.')
      : tr('Hinweis: Ohne STUN-Server funktioniert dieser Link nur, wenn der Mitspieler im selben WLAN ist.', 'Note: without a STUN server this link only works if the player is on the same Wi-Fi.');
    if (state.host !== host || state.einladungen[seat] !== eintrag) return;
    if (eintrag.einl) aufAntwortLauschen(eintrag, host);
    einladungZeigen(seat);
    buildSeatPlan();
    wachHalten();
    einladungsUhrStarten();
  } catch (e) {
    if (state.host === host && !e.stale) lobbyMeldung(e.message);
  } finally {
    state.inviteBusy = false;
  }
}

// Mit Vermittlung: auf die Antwort des Gastes warten und sie selbst übernehmen.
// Eine unbrauchbare Antwort (anderer Stand, verändert, zu einem alten Angebot) macht die Einladung nicht
// kaputt: Das Angebot wird neu abgelegt, die Antwort verworfen, und es wird weiter gewartet.
async function aufAntwortLauschen(eintrag, host) {
  const ab = new AbortController();
  eintrag.ab = ab;
  let antwort;
  try {
    antwort = await aufAntwortWarten(eintrag.einl, ab.signal);
  } catch (e) {
    const seat = eintragPlatz(eintrag);
    if (e.art === 'abbruch' || ab.signal.aborted || state.host !== host || seat === null) return;
    if (e.art === 'abgelaufen') return einladungAbgelaufen(seat);
    if (e.art) return lobbyMeldung(`${e.message} ${tr('Klappt es nicht wieder, über „Neuer Link“ einen neuen schicken – notfalls geht es dann mit Antwortcode.', 'If it doesn’t recover, send a new one via “New link” – if need be it then works with a reply code.')}`);
    return antwortVerwerfen(eintrag, host, tr('Eine Antwort ließ sich nicht lesen und wurde verworfen.', 'A reply could not be read and was discarded.'));
  }
  if (state.host !== host || eintragPlatz(eintrag) === null) return;
  try {
    await antwortUebernehmen(antwort);
  } catch (e) {
    if (!e.doppelt) antwortVerwerfen(eintrag, host, e.message || tr('Eine Antwort war unbrauchbar und wurde verworfen.', 'A reply was unusable and was discarded.'));
  }
}

async function antwortVerwerfen(eintrag, host, text) {
  lobbyMeldung(`${text} ${tr('Der Link gilt weiter.', 'The link still works.')}`);
  for (let versuch = 0; ; versuch++) {
    try {
      await angebotAblegen(eintrag.einl, eintrag.code);
      break;
    } catch (e) {
      if (state.host !== host || eintragPlatz(eintrag) === null) return;
      if (versuch >= 3 || e.art === 'abgelaufen') {
        return lobbyMeldung(tr('Der Link ließ sich nicht erneuern. Bitte über „Neuer Link“ einen frischen schicken.', 'The link could not be renewed. Please send a fresh one via “New link”.'));
      }
      await new Promise((r) => setTimeout(r, 3000 * (versuch + 1)));
    }
  }
  if (state.host === host && eintragPlatz(eintrag) !== null) aufAntwortLauschen(eintrag, host);
}

// Die Verbindung zu einem Gast ist vor dem ersten Kontakt gescheitert (Seite neu geladen, Netz).
// Mit Vermittlung bleibt der Link gültig: unter derselben Kennung ein frisches Angebot ablegen.
async function einladungErneuern(seat, einl) {
  const host = state.host;
  if (!host) return false;
  // Solange erneuert wird, darf kein Platztausch die Sitznummer unter den Füßen wegziehen.
  state.erneuernLaeuft = (state.erneuernLaeuft ?? 0) + 1;
  try {
    const eintrag = await angebotErzeugen(host, seat, einl);
    if (state.host !== host || !eintrag.einl || !host.isPending(seat)) return false;
    state.einladungen[seat] = eintrag;
    eintrag.hinweis = '';
    aufAntwortLauschen(eintrag, host);
    einladungsUhrStarten();
    return true;
  } catch {
    return false;
  } finally {
    state.erneuernLaeuft--;
  }
}

function einladungAbgelaufen(seat) {
  einladungBeenden(seat);
  state.host?.closeSeat(seat);
  if (seat < ERSTER_ZUSCHAUER && !partyVisible()) {
    state.seatTypes[seat] = 'bot';
    if (istPlatzhalter(seat)) state.names[seat] = BOT_NAMEN[seat - 1];
  }
  if (state.inviteSeat === seat) {
    state.inviteSeat = null;
    $('einladung').hidden = true;
  }
  lobbyMeldung(tr(`Die Einladung ist abgelaufen (nach ${EINLADUNG_MS / 60000} Minuten), der Platz spielt wieder ein Bot. Bei Bedarf neu einladen.`, `The invitation has expired (after ${EINLADUNG_MS / 60000} minutes); a bot plays the seat again. Invite again if needed.`));
  buildSeatPlan();
}

// Einmal je Sekunde: Warteanzeige auffrischen und abgelaufene Einladungen schließen.
function einladungsUhrStarten() {
  einladungsUhr ??= setInterval(() => {
    const jetzt = Date.now();
    let offen = false;
    for (let s = 1; s <= MAX_PLATZ; s++) {
      const seit = state.host?.einladungSeit(s);
      if (seit == null) continue;
      if (jetzt - seit > EINLADUNG_MS) einladungAbgelaufen(s);
      else offen = true;
    }
    warteText();
    if (!offen) {
      clearInterval(einladungsUhr);
      einladungsUhr = null;
    }
  }, 1000);
}

function warteText() {
  const s = state.inviteSeat;
  const seit = s === null ? null : state.host?.einladungSeit(s);
  const e = s === null ? null : state.einladungen[s];
  if (seit == null || !e) return setText('invite-warten', '');
  const rest = Math.max(1, Math.ceil((EINLADUNG_MS - (Date.now() - seit)) / 60000));
  setText('invite-warten', e.manuell
    ? tr(`Link gilt noch ${rest} min.`, `Link valid for ${rest} more min.`)
    : s >= ERSTER_ZUSCHAUER
      ? tr(`Warte, bis der Zuschauer den Link öffnet … (gilt noch ${rest} min)`, `Waiting for the spectator to open the link … (valid for ${rest} more min)`)
      : istPlatzhalter(s)
        ? tr(`Warte, bis dein Gast den Link öffnet … (gilt noch ${rest} min)`, `Waiting for your guest to open the link … (valid for ${rest} more min)`)
        : tr(`Warte, bis ${platzName(s)} den Link öffnet … (gilt noch ${rest} min)`, `Waiting for ${platzName(s)} to open the link … (valid for ${rest} more min)`));
  $('invite-warten').classList.toggle('wartet', !e.manuell);
}

// Texte der Einladungskarte für den angezeigten Platz (auch nach einem Sprachwechsel).
function einladungsTexte() {
  const seat = state.inviteSeat;
  const e = seat === null ? null : state.einladungen[seat];
  if (!e) return;
  const zuschauer = seat >= ERSTER_ZUSCHAUER;
  const name = state.names[seat];
  $('einladung').classList.toggle('einladung-zuschauer', zuschauer);
  setText('einladung-titel', zuschauer
    ? tr('Einladung zum Zuschauen (spielt nicht mit)', 'Invitation to watch (does not play)')
    : istPlatzhalter(seat)
      ? tr(`Einladung zum Mitspielen (${rolle(seat)})`, `Invitation to play (${rolle(seat)})`)
      : tr(`Einladung zum Mitspielen · Platz von ${name} (${rolle(seat)})`, `Invitation to play · ${name}’s seat (${rolle(seat)})`));
  setText('einladung-text1', zuschauer
    ? tr('Diesen Link an den Zuschauer schicken (Messenger, E-Mail …). Er sieht den Tisch, spielt aber nicht mit.', 'Send this link to the spectator (messenger, e-mail …). They see the table but don’t play.')
    : tr('Diesen Link nur an diesen einen Mitspieler schicken (Messenger, E-Mail …). Jeder Platz hat seinen eigenen Link.', 'Send this link to this one player only (messenger, e-mail …). Every seat has its own link.'));
  setText('einladung-text2', e.manuell
    ? tr('Dein Gast schickt einen Antwortcode zurück. Hier einfügen – das verbindet sofort:', 'Your guest sends a reply code back. Paste it here – that connects straight away:')
    : tr('Antwortcode hier einfügen – das verbindet sofort:', 'Paste the reply code here – that connects straight away:'));
  // Mit Vermittlung gibt es keinen Antwortcode: Das Feld erscheint nur beim Austausch von Hand.
  $('antwort-schritt').hidden = !e.manuell;
  $('invite-hinweis').hidden = !e.hinweis;
  setText('invite-hinweis', e.hinweis ?? '');
  warteText();
}

// Einladungskarte für einen Platz zeigen (frisch erzeugt oder über „Link zeigen“).
export function einladungZeigen(seat) {
  const e = state.einladungen[seat];
  if (!e) return;
  state.inviteSeat = seat;
  $('invite-code').value = e.link;
  $('answer-code').value = '';
  setText('invite-rueckmeldung', '');
  $('einladung').hidden = false;
  einladungsTexte();
  buildSeatPlan();
  $('einladung').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// „Neuer Link“ in der Einladungskarte: Der bisherige Link gilt danach nicht mehr.
export function neuerLink() {
  const seat = state.inviteSeat;
  if (seat === null) return;
  if (!window.confirm(tr('Neuen Link erzeugen? Der bisherige Link für diesen Platz gilt dann nicht mehr.', 'Create a new link? The previous link for this seat will stop working.'))) return;
  startInvite(seat);
}

// Antwortcode übernehmen (eingefügt oder über den Vermittlungsdienst). Der Code nennt seine
// Einladung, daher ist es egal, welche Einladung gerade angezeigt wird.
async function antwortUebernehmen(code) {
  const { seat, name, nurMdns, ohneRelay } = await state.host.acceptAnswer(code);
  state.nurMdns[seat] = nurMdns;
  state.ohneRelay[seat] = ohneRelay;
  state.beantwortet.add(seat);
  // Der Gast nennt seinen Namen selbst; in einer laufenden Partie bleiben die Namen fest.
  if (seat >= ERSTER_ZUSCHAUER) state.zuschauer[seat] = { name: name || tr('Zuschauer', 'Spectator'), verbunden: false };
  else if (name && !partyVisible()) state.names[seat] = name;
  const e = state.einladungen[seat];
  if (e) {
    e.ab?.abort(); // die Vermittlung bleibt bestehen, bis die Verbindung steht (für ein Erneuern)
    e.ab = null;
  }
  lobbyMeldung(tr(`Antwort von ${platzName(seat)} ist da – Verbindung wird aufgebaut …`, `Reply from ${platzName(seat)} received – connecting …`), true);
  buildSeatPlan();
}

export async function applyAnswer() {
  const text = $('answer-code').value;
  if (!codeFromInput(text)) return;
  if (!state.host) return lobbyMeldung(tr('Erst eine Einladung erzeugen.', 'Create an invitation first.'));
  try {
    await antwortUebernehmen(text);
    $('answer-code').value = '';
  } catch (e) {
    lobbyMeldung(e.message);
  }
}

// ---------- Zuschauer (Plätze 4–6) ----------
// Zuschauer bekommen die Sicht ohne Handkarten (view(null)) und können nichts spielen.

export function platzName(seat) {
  return seat >= ERSTER_ZUSCHAUER ? (state.zuschauer[seat]?.name ?? tr('Zuschauer', 'Spectator')) : state.names[seat];
}

export function freierZuschauerPlatz() {
  for (let s = ERSTER_ZUSCHAUER; s <= MAX_PLATZ; s++) {
    if (!state.zuschauer[s] && !state.host?.isPending(s) && !state.host?.isOpen(s)) return s;
  }
  // Alle belegt: eine noch unbeantwortete Zuschauer-Einladung wird ersetzt (etwa wenn der Link verloren ging).
  for (let s = ERSTER_ZUSCHAUER; s <= MAX_PLATZ; s++) {
    if (!state.zuschauer[s] && state.host?.isPending(s)) return s;
  }
  return null;
}

export function zuschauerStatus(seat, status) {
  const angezeigt = state.inviteSeat === seat;
  if (status === 'verbunden') {
    const e = state.einladungen[seat];
    if (e?.einl) {
      e.ab?.abort(); // der Link gilt weiter, falls der Zuschauer neu lädt
      e.ab = null;
    } else einladungBeenden(seat);
    if (angezeigt) {
      state.inviteSeat = null;
      $('einladung').hidden = true;
    }
    state.zuschauer[seat] ??= { name: tr('Zuschauer', 'Spectator') };
    state.zuschauer[seat].verbunden = true;
    lobbyMeldung(tr(`✓ ${state.zuschauer[seat].name} schaut zu.`, `✓ ${state.zuschauer[seat].name} is watching.`), true);
    freudenSignal();
    if (state.game) state.host.send(seat, { type: 'view', view: state.game.view(null) });
  } else {
    const warVerbunden = state.zuschauer[seat]?.verbunden;
    delete state.zuschauer[seat];
    const e = state.einladungen[seat];
    if (warVerbunden && e?.einl) einladungErneuern(seat, e.einl);
    else if (!warVerbunden && state.beantwortet.has(seat)) verbindungGescheitert(seat);
    else if (angezeigt) {
      state.inviteSeat = null;
      $('einladung').hidden = true;
    }
  }
  state.beantwortet.delete(seat);
  zuschauerAnzeigen();
}

export function zuschauerAnzeigen() {
  const teil = $('zuschauer-teil');
  teil.hidden = state.mode !== 'host';
  if (teil.hidden) return;
  const namen = Object.values(state.zuschauer).filter((z) => z.verbunden).map((z) => z.name);
  setText('zuschauer-liste', namen.length
    ? tr(`Zuschauer (spielen nicht mit): ${namen.join(', ')}`, `Spectators (not playing): ${namen.join(', ')}`)
    : '');
  $('zuschauer-einladen').disabled = freierZuschauerPlatz() === null;
}

// Plätze tauschen, solange keine Partie läuft (z. B. wer mit wem zusammenspielt).
export function tauscheSitze(a, b) {
  if (partyVisible() || a === 0 || b === 0) return;
  if (state.inviteBusy || state.erneuernLaeuft > 0) return lobbyMeldung(tr('Einen Moment – die Einladung wird noch erzeugt.', 'One moment – the invitation is still being created.'));
  const tausch = (obj) => {
    [obj[a], obj[b]] = [obj[b], obj[a]];
    for (const x of [a, b]) if (obj[x] === undefined) delete obj[x];
  };
  [state.names[a], state.names[b]] = [state.names[b], state.names[a]];
  [state.seatTypes[a], state.seatTypes[b]] = [state.seatTypes[b], state.seatTypes[a]];
  tausch(state.schluessel);
  tausch(state.einladungen);
  tausch(state.nurMdns);
  tausch(state.ohneRelay);
  for (const menge of [state.verloren, state.beantwortet]) {
    const hatA = menge.has(a);
    const hatB = menge.has(b);
    menge.delete(a);
    menge.delete(b);
    if (hatA) menge.add(b);
    if (hatB) menge.add(a);
  }
  state.host?.tauscheSitze(a, b);
  if (state.inviteSeat === a) state.inviteSeat = b;
  else if (state.inviteSeat === b) state.inviteSeat = a;
  buildSeatPlan();
}

// Typische Gründe, warum eine Direktverbindung nicht zustande kommt (für Gastgeber und Gast).
// Haben beide Seiten nur mDNS-Adressen ausgetauscht, ist die wahrscheinlichste Ursache der Router.
export const mdnsUrsache = (gast) => tr(
  `Die Geräte haben nur verdeckte WLAN-Adressen (mDNS) ausgetauscht und sich darüber nicht gefunden. Viele Router lassen das zwischen zwei Geräten nicht durch (Mesh, Gastnetz, „Geräte voneinander abschirmen“). Abhilfe: ${gast ? 'den Gastgeber bitten, einen STUN-Server einzutragen und neu einzuladen' : 'unten bei „Probleme mit der Verbindung?“ einen STUN-Server eintragen (voreingestellt: stun:stun.cloudflare.com:3478) und neu einladen'}.`,
  `The devices only exchanged hidden Wi-Fi addresses (mDNS) and could not find each other that way. Many routers block this between two devices (mesh, guest network, “client isolation”). Fix: ${gast ? 'ask the host to enter a STUN server and invite again' : 'enter a STUN server below under “Connection problems?” (default: stun:stun.cloudflare.com:3478) and invite again'}.`);
export const ursachen = () => tr('Liegt es am Netz, sind das die häufigsten Gründe: Gäste-WLAN, in dem sich die Geräte nicht sehen · beide im Mobilfunknetz · Firmen- oder Schulnetz.', 'If it is the network, these are the usual reasons: a guest Wi-Fi where devices can’t see each other · both on mobile data · a company or school network.');
// Waren nur direkte Adressen im Spiel (kein Relay), hilft in schwierigen Netzen ein TURN-Server.
export const turnHinweis = (gast) => (gast
  ? tr('Ausweg: ein TURN-Server (Relay), beim Gastgeber oder unten bei dir eingetragen.', 'Way out: a TURN server (relay), entered by the host or below on your side.')
  : tr('Ausweg: unter „Probleme mit der Verbindung?“ einen TURN-Server (Relay) eintragen.', 'Way out: enter a TURN server (relay) under “Connection problems?”.'));

// Eine beantwortete Einladung hat nicht zur Verbindung geführt. Häufigste Ursache: Der Gast hat die
// Seite zwischendurch geschlossen oder neu geladen. Mit Vermittlung bleibt der Link gültig, ohne wird
// gleich ein neuer Link erzeugt – die Einladungskarte bleibt offen.
async function verbindungGescheitert(seat, warVerbunden = false) {
  const name = platzName(seat);
  const alt = state.einladungen[seat];
  const netz = state.nurMdns[seat] ? mdnsUrsache(false)
    : state.ohneRelay[seat] ? `${ursachen()} ${turnHinweis(false)}` : ursachen();
  if (alt?.einl && await einladungErneuern(seat, alt.einl)) {
    if (warVerbunden) {
      lobbyMeldung(tr(`${name} ist weg (Seite geschlossen oder neu geladen?). Der Link gilt weiter: ${name} kann ihn einfach noch einmal öffnen.`,
        `${name} has gone (page closed or reloaded?). The link still works: ${name} can simply open it again.`));
      return;
    }
    if (state.inviteSeat === seat || $('einladung').hidden) einladungZeigen(seat);
    lobbyMeldung(tr(`Keine Verbindung zu ${name}. Hat ${name} die Seite zwischendurch geschlossen oder neu geladen? Der Link gilt weiter: einfach noch einmal öffnen und die Seite offen lassen, bis der Tisch erscheint.`,
      `No connection to ${name}. Did ${name} close or reload the page in between? The link still works: just open it again and keep the page open until the table appears.`), false, netz);
    return;
  }
  einladungBeenden(seat);
  if (state.screen === 'besetzen' && !partyVisible() && state.mode === 'host') {
    await startInvite(seat);
    if (state.einladungen[seat]) {
      lobbyMeldung(tr(`Keine Verbindung zu ${name}. Hat ${name} die Seite zwischendurch geschlossen oder neu geladen? Dann gilt die alte Antwort nicht mehr: Schick ${name} diesen neuen Link.`,
        `No connection to ${name}. Did ${name} close or reload the page in between? Then the old reply no longer works: send ${name} this new link.`), false, netz);
      $('invite-code').classList.remove('neu-markiert');
      void $('invite-code').offsetWidth;
      $('invite-code').classList.add('neu-markiert');
      return;
    }
  }
  if (warVerbunden) state.verloren.add(seat);
  lobbyMeldung(tr(`Keine Verbindung zu ${name}. Bitte neu einladen.`, `No connection to ${name}. Please invite again.`), false, netz);
}

// Verbindungsstatus eines Gastes. Bricht während einer Partie ein Gast ab, bleibt sein Platz
// eine Weile frei (siehe platzHalten); erst danach übernimmt ein Bot.
export function onHostStatus(seat, status) {
  if (state.mode !== 'host') return;
  if (status === 'verbunden') turnUhrStarten();
  if (seat >= ERSTER_ZUSCHAUER) return zuschauerStatus(seat, status);
  const angezeigt = state.inviteSeat === seat;
  const warBeantwortet = state.beantwortet.has(seat);
  state.beantwortet.delete(seat);
  if (status === 'verbunden') {
    // Mit Vermittlung gilt der Link weiter, auch in der Partie: Lädt der Gast neu, kommt er damit zurück.
    const e = state.einladungen[seat];
    if (e?.einl) {
      e.ab?.abort();
      e.ab = null;
    } else einladungBeenden(seat);
    state.verloren.delete(seat);
    if (angezeigt) {
      state.inviteSeat = null;
      $('einladung').hidden = true;
    }
    lobbyMeldung(tr(`✓ ${state.names[seat]} sitzt am Tisch.`, `✓ ${state.names[seat]} has joined the table.`), true);
    freudenSignal();
    if (!state.game) alleDaMelden();
    // Während einer Partie kommt auf einen schon vergebenen Platz nur, wer dessen Schlüssel hat.
    if (state.game && (state.schluessel[seat] || state.ohneSchluessel.has(seat))) pruefungStarten(seat);
    else {
      schluesselGeben(seat);
      platzFreigeben(seat);
    }
  } else {
    pruefungAbbrechen(seat);
    if (warBeantwortet) verbindungGescheitert(seat); // noch nie verbunden gewesen
    else {
      if (angezeigt) {
        state.inviteSeat = null;
        $('einladung').hidden = true;
      }
      const e = state.einladungen[seat];
      if (e?.einl) {
        verbindungGescheitert(seat, true); // erneuert den Link; der Gast kommt damit zurück
        if (state.game && state.seatTypes[seat] === 'remote') platzHalten(seat);
        buildSeatPlan();
        return;
      }
      einladungBeenden(seat);
      state.verloren.add(seat);
      if (state.screen === 'besetzen' && !state.gehalten[seat]) {
        lobbyMeldung(tr(`Die Verbindung zu ${state.names[seat]} ist abgerissen. Bitte neu einladen.`, `The connection to ${state.names[seat]} dropped. Please invite again.`));
      }
    }
    if (state.game && state.seatTypes[seat] === 'remote') platzHalten(seat);
  }
  buildSeatPlan();
}

// ---------- Platz-Schlüssel (Gastgeber) ----------
// Jeder Mitspieler bekommt beim Beitritt einen geheimen Schlüssel. Kommt er nach einem Abbruch
// zurück, schickt sein Gerät den Schlüssel als „hallo“; erst dann bekommt er seine Karten.

const PRUEF_MS = 5000; // so lange wartet der Gastgeber auf das „hallo“ des Gastes

function schluesselGeben(seat) {
  state.ohneSchluessel.delete(seat);
  state.schluessel[seat] = neuerSchluessel();
  state.host?.send(seat, { type: 'platz', schluessel: state.schluessel[seat] });
}

// Darf dieser Platz Ansichten bekommen und Züge schicken?
export function freigegeben(seat) {
  return !!state.host?.isOpen(seat) && !state.ungeprueft.has(seat);
}

function pruefungStarten(seat) {
  pruefungAbbrechen(seat);
  state.ungeprueft.set(seat, setTimeout(() => fremdesGeraet(seat), PRUEF_MS));
}

function pruefungAbbrechen(seat) {
  clearTimeout(state.ungeprueft.get(seat));
  state.ungeprueft.delete(seat);
}

function schluesselPruefen(seat, msg) {
  if (!state.ungeprueft.has(seat)) return;
  if (!gleicherSchluessel(msg.schluessel, state.schluessel[seat])) return fremdesGeraet(seat);
  pruefungAbbrechen(seat);
  platzFreigeben(seat);
  buildSeatPlan();
}

// Ohne passenden Schlüssel (anderes Gerät, privater Modus, alte Version) entscheidet der Gastgeber.
function fremdesGeraet(seat) {
  if (!state.ungeprueft.has(seat)) return;
  pruefungAbbrechen(seat);
  const name = state.names[seat];
  const ja = window.confirm(tr(`Ein Gerät ohne den Platz-Schlüssel von ${name} will auf diesen Platz. Zulassen? Es bekommt dann die Karten von ${name}.`, `A device without ${name}’s seat key wants this seat. Allow it? It will then get ${name}’s cards.`));
  if (state.mode !== 'host' || !state.host?.isOpen(seat)) return; // inzwischen getrennt
  if (ja) {
    schluesselGeben(seat);
    platzFreigeben(seat);
  } else {
    state.host.closeSeat(seat);
    lobbyMeldung(tr(`Fremdes Gerät abgewiesen. Der Platz von ${name} bleibt frei.`, `Unknown device turned away. ${name}’s seat stays free.`));
    // Mit Dienst: den Link gleich wieder öffnen, damit der echte Gast damit zurückkommt.
    const alt = state.einladungen[seat];
    if (alt?.einl) einladungErneuern(seat, alt.einl).then((ok) => { if (ok) buildSeatPlan(); });
  }
  buildSeatPlan();
}

// Verbunden und (falls nötig) geprüft: Der Gast sitzt wieder auf seinem Platz.
function platzFreigeben(seat) {
  const warWeg = !!state.gehalten[seat] || state.substituted.has(seat);
  delete state.gehalten[seat];
  if (state.substituted.has(seat)) {
    state.seatTypes[seat] = 'remote';
    state.substituted.delete(seat);
  }
  if (!state.game) return;
  if (warWeg) state.game.log({ k: 'wieder', seat });
  refresh();
  // Der Gastgeber hat neu eingeladen: zurück an den Tisch, sobald der Gast wieder sitzt.
  if (warWeg && state.screen === 'besetzen' && state.inviteSeat === null) zurueckZumTisch();
}

// ---------- Platz frei halten (Gastgeber) ----------
// Bricht ein Mitspieler während der Partie ab, wartet das Spiel an seinem Platz bis zu HALTE_MS.
// Der Gastgeber kann am Bierdeckel neu einladen oder sofort einen Bot übernehmen lassen.

export const HALTE_MS = 180000;
let halteUhr = null;

function platzHalten(seat) {
  if (state.gehalten[seat]) return; // läuft schon (z. B. eine neue Einladung ist gescheitert)
  state.gehalten[seat] = Date.now() + HALTE_MS;
  if (state.game.phase !== 'fertig') {
    state.game.log({ k: 'weg', seat, min: Math.round(HALTE_MS / 60000) });
  }
  halteUhr ??= setInterval(halteUhrTick, 1000);
  refresh();
}

// Restzeit als „m:ss“.
export function restzeit(seat) {
  const s = Math.max(0, Math.ceil(((state.gehalten[seat] ?? 0) - Date.now()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function halteUhrTick() {
  const jetzt = Date.now();
  for (const [s, bis] of Object.entries(state.gehalten)) if (jetzt >= bis) botUebernimmt(Number(s));
  for (const e of document.querySelectorAll('[data-halte-platz]')) e.textContent = restzeit(Number(e.dataset.haltePlatz));
  if (!Object.keys(state.gehalten).length) {
    clearInterval(halteUhr);
    halteUhr = null;
  }
}

// Frist abgelaufen oder vom Gastgeber gewählt: Ein Bot spielt weiter, neu einladen geht trotzdem.
export function botUebernimmt(seat) {
  if (!state.gehalten[seat]) return;
  delete state.gehalten[seat];
  if (!state.game || state.seatTypes[seat] !== 'remote' || freigegeben(seat)) return;
  state.seatTypes[seat] = 'bot';
  state.substituted.add(seat);
  if (state.game.phase !== 'fertig') state.game.log({ k: 'bot', seat });
  refresh();
  buildSeatPlan();
}

// Knopf „Neu einladen“ am Bierdeckel: Einladung für genau diesen Platz.
export function wiedereinladen(seat) {
  showScreen('besetzen');
  startInvite(seat);
}

// Beim Verlassen der Partie oder Moduswechsel: Fristen, Prüfungen und Schlüssel verwerfen.
export function netzAufraeumen() {
  clearInterval(halteUhr);
  halteUhr = null;
  state.gehalten = {};
  for (const t of state.ungeprueft.values()) clearTimeout(t);
  state.ungeprueft.clear();
  state.schluessel = {};
  state.ohneSchluessel.clear();
  clearInterval(einladungsUhr);
  einladungsUhr = null;
  alleEinladungenBeenden();
  state.verloren.clear();
  state.beantwortet.clear();
  state.nurMdns = {};
  state.ohneRelay = {};
}

export function onHostMessage(seat, msg) {
  if (state.ungeprueft.has(seat)) {
    if (msg.type === 'hallo') schluesselPruefen(seat, msg);
    return; // vor der Prüfung zählt nichts anderes
  }
  if (msg.type === 'action' && state.mode === 'host' && state.game && state.seatTypes[seat] === 'remote') {
    const err = apply(seat, msg.action);
    if (err) state.host.send(seat, { type: 'error', text: err });
  } else if (msg.type === 'spruch' && state.mode === 'host' && state.game && state.seatTypes[seat] === 'remote') {
    // Nur Sprüche aus der festen Liste, höchstens einer je Sitz alle SPRUCH_ABSTAND ms.
    if (SPRUECHE.includes(msg.id) && spruchErlaubt(seat, SPRUCH_ABSTAND)) sprichAmTisch(seat, msg.id);
  } else if (msg.type === 'chat' && state.mode === 'host' && state.game && state.seatTypes[seat] === 'remote') {
    const text = cleanChat(msg.text);
    if (text && chatErlaubt(seat)) zeigeChat(seat, text);
  }
}

// Rückmeldung zum Kopieren in eine eigene Zeile, damit sie keine Statusmeldung überschreibt.
export async function copyField(id, okTarget) {
  const text = $(id).value;
  try {
    await navigator.clipboard.writeText(text);
    setText(okTarget, tr('Kopiert.', 'Copied.'));
  } catch {
    $(id).select();
    setText(okTarget, tr('Bitte von Hand kopieren (Text ist markiert).', 'Please copy by hand (the text is selected).'));
  }
}

export async function shareField(id, errTarget) {
  try {
    const wert = $(id).value;
    if (id === 'invite-code') {
      const seat = state.inviteSeat;
      const von = cleanName(state.names[0]);
      const text = seat !== null && seat >= ERSTER_ZUSCHAUER
        ? tr(`${von} lädt dich zum Zuschauen beim Mucken ein:`, `${von} invites you to watch a game of Mucken:`)
        : tr(`${von} lädt dich an den Mucken-Tisch ein – du spielst mit:`, `${von} invites you to the Mucken table – you’re playing:`);
      await navigator.share({ title: 'Mucken', text, url: wert });
    } else {
      await navigator.share({ text: `${tr('Meine Antwort für Mucken (bei „Antwortcode“ einfügen):', 'My reply for Mucken (paste it as the “reply code”):')}\n${wert}` });
    }
  } catch (e) {
    if (e?.name !== 'AbortError') setText(errTarget, tr('Teilen hat nicht geklappt. Bitte kopieren.', 'Sharing did not work. Please copy.'));
  }
}

// QR-Code des Einladungslinks, groß über der Seite.
export function zeigeQr() {
  const link = $('invite-code').value;
  if (!link) return;
  try {
    $('qr-bild').replaceChildren(qrSvg(link, { ecc: 'L', label: tr('QR-Code des Einladungslinks', 'QR code of the invitation link') }));
  } catch (e) {
    lobbyMeldung(tr(`QR-Code geht nicht: ${e.message}`, `QR code not possible: ${e.message}`));
    return;
  }
  setText('qr-titel', $('einladung-titel').textContent);
  $('qr-ansicht').hidden = false;
  $('qr-zu').focus();
}

export function schliesseQr() {
  $('qr-ansicht').hidden = true;
  $('qr-bild').replaceChildren();
  $('invite-qr').focus();
}

// ---------- Beitreten (Gast) ----------
// Ablauf: Link öffnen (oder Code einfügen) → Vorschau „Einladung von … · du spielst mit / schaust zu“
// → ein Knopf. Mit Vermittlung geht die Antwort von selbst zurück; ohne zeigt die Seite einen
// Antwortcode zum Zurückschicken. Die Einladung steht bis zum Verbinden in sessionStorage, damit sie
// ein Neuladen des Tabs übersteht (der Link selbst ist dann schon aus der Adresse genommen).

export const SITZUNG_KEY = 'mucken.einladung.v1';
const FRIST_HAND_MS = 180000; // so lange wartet ein Gast ohne Vermittlung, bevor er nachfragen soll
const FRIST_DIENST_MS = 60000; // mit Vermittlung kommt die Verbindung normalerweise in Sekunden
const WIEDER_FREI_MS = 90000; // so lange prüft der Gast, ob ein benutzter Link wieder frei wird
let gastUhr = null;
let freiPruefung = null;

function sitzungLesen() {
  try {
    const d = JSON.parse(sessionStorage.getItem(SITZUNG_KEY));
    if (d && typeof d === 'object') return d;
  } catch { /* leer */ }
  return null;
}
export function sitzungMerken(daten) {
  try {
    if (daten) sessionStorage.setItem(SITZUNG_KEY, JSON.stringify(daten));
    else sessionStorage.removeItem(SITZUNG_KEY);
  } catch { /* privater Modus */ }
}

// Ein Gast am Tisch merkt sich (nur in diesem Tab), bei wem er sitzt: Lädt die Seite mitten in der
// Partie neu, sagt die Startseite, was zu tun ist.
export const AM_TISCH_KEY = 'mucken.amtisch.v1';
function amTischMerken(host) {
  try { sessionStorage.setItem(AM_TISCH_KEY, JSON.stringify({ host: cleanName(host) })); } catch { /* privater Modus */ }
}
export function amTischVergessen() {
  try { sessionStorage.removeItem(AM_TISCH_KEY); } catch { /* privater Modus */ }
  sitzungMerken(null);
}
export function amTischHinweis() {
  let d = null;
  try { d = JSON.parse(sessionStorage.getItem(AM_TISCH_KEY)); } catch { /* leer */ }
  if (!d || typeof d !== 'object') return false;
  const von = cleanName(d.host) || tr('dem Gastgeber', 'the host');
  setText('start-hinweis', tr(`Du warst gerade an einem Tisch bei ${von}. Die Verbindung ist durch das Neuladen weg: Bitte ${von}, dich über „Neu einladen“ zurückzuholen – dein Platz bleibt ein paar Minuten frei.`,
    `You were just at a table with ${von}. Reloading dropped the connection: ask ${von} to bring you back via “Re-invite” – your seat stays free for a few minutes.`));
  $('start-hinweis').hidden = false;
  return true;
}

function gastUhrStoppen() {
  clearInterval(gastUhr);
  gastUhr = null;
  setText('guest-uhr', '');
}

function freiPruefungStoppen() {
  clearTimeout(freiPruefung);
  freiPruefung = null;
}

// Vorschau der Einladung und Beschriftung des Hauptknopfs (auch nach einem Sprachwechsel).
export function beitretenAnzeigen() {
  const a = state.gastAngebot;
  $('beitritt-vorschau').hidden = !a;
  $('beitritt-vorschau').classList.toggle('zuschauen', !!a?.zuschauer);
  if (a) {
    setText('vorschau-von', a.host ? tr(`Einladung von ${a.host}`, `Invitation from ${a.host}`) : tr('Einladung an den Mucken-Tisch', 'Invitation to the Mucken table'));
    setText('vorschau-rolle', a.zuschauer
      ? tr('Du schaust zu – du siehst den Tisch, spielst aber nicht mit.', 'You’re watching – you see the table but don’t play.')
      : tr(`Du spielst mit (${a.seat === 2 ? 'als Partner' : 'als Gegner'} von ${a.host || 'dem Gastgeber'}).`, `You’re playing (as ${a.host || 'the host'}’s ${a.seat === 2 ? 'partner' : 'opponent'}).`));
  }
  // Aus dem Link übernommen: das Einfügefeld braucht es nicht mehr (auf Wunsch wieder aufklappbar).
  // Solange eine Verbindung aufgebaut wird oder steht, gibt es nichts mehr zu drücken.
  const aktiv = !!state.guest && !state.guestLost;
  $('beitritt-code').hidden = (!!state.gastAusLink && !!a) || aktiv;
  $('anderer-link').hidden = !state.gastAusLink || !a || aktiv;
  $('guest-answer').hidden = aktiv;
  $('gast-name').disabled = aktiv;
  const dienst = !!state.gastTisch;
  setText('guest-answer', !a ? tr('Beitreten', 'Join')
    : dienst ? (a.zuschauer ? tr('Zuschauen', 'Watch') : tr('Mitspielen', 'Join the game'))
      : tr(`Antwort${a.host ? ` für ${a.host}` : ''} erzeugen`, `Create reply${a.host ? ` for ${a.host}` : ''}`));
}

// Einladung aus einem Link oder eingefügtem Text übernehmen. ausLink: über die Adresse gekommen.
// wiederholt: nach einem Neuladen oder gescheiterten Versuch (dann darf ein benutzter Link wieder frei werden).
export async function einladungUebernehmen(text, { ausLink = false, wiederholt = false } = {}) {
  freiPruefungStoppen();
  gastUhrStoppen();
  setText('guest-error', '');
  const tisch = tischAusText(text);
  state.gastTisch = tisch;
  state.gastAngebot = null;
  state.gastAusLink = ausLink;
  state.gastBeantwortet = false;
  if (tisch) {
    // Dasselbe Tischchen wie vor dem Neuladen: das Gast-Zeichen behalten, sonst wartet der Gast
    // bis zu 90 s auf seine eigene Einlösung.
    const alt = sitzungLesen();
    const gleich = alt?.tisch?.id === tisch.id && alt?.tisch?.schluessel === tisch.schluessel;
    sitzungMerken(gleich ? { ...alt, tisch } : { tisch });
    if (!ausLink) $('offer-code').value = '';
    beitretenAnzeigen();
    return angebotLaden(wiederholt);
  }
  const code = codeFromInput(text);
  if (!code) return beitretenAnzeigen();
  try {
    const obj = await fromCode(code, 'offer');
    state.gastAngebot = { code, host: obj.host, seat: obj.seat, zuschauer: obj.seat >= ERSTER_ZUSCHAUER };
    sitzungMerken({ code });
    if (ausLink) $('offer-code').value = code;
  } catch (e) {
    setText('guest-error', e.message);
  }
  beitretenAnzeigen();
}

// Mit Vermittlung: das Angebot beim Dienst holen und entschlüsseln.
async function angebotLaden(wiederholt) {
  freiPruefungStoppen();
  const tisch = state.gastTisch;
  setText('guest-status', tr('Einladung wird geladen …', 'Loading invitation …'));
  try {
    const { code, vergeben: beantwortet } = await angebotHolen(tisch.id, tisch.schluessel);
    if (state.gastTisch !== tisch) return;
    const obj = await fromCode(code, 'offer');
    state.gastAngebot = { code, host: obj.host, seat: obj.seat, zuschauer: obj.seat >= ERSTER_ZUSCHAUER };
    state.gastBeantwortet = beantwortet;
    beitretenAnzeigen();
    if (beantwortet) {
      setText('guest-status', wiederholt
        ? tr('Der Link wurde gerade schon benutzt – vermutlich von dir vor dem Neuladen. Einen Moment, gleich ist er wieder frei …', 'The link was just used – probably by you before reloading. One moment, it will be free again shortly …')
        : tr('Dieser Link wurde schon benutzt. Jeder Platz hat seinen eigenen Link – bitte den Gastgeber um einen eigenen. (Warst du das selbst und hast die Seite neu geladen? Dann einen Moment warten, der Link wird gleich wieder frei.)', 'This link has already been used. Every seat has its own link – please ask the host for your own. (Was that you, and you reloaded the page? Then wait a moment, the link will be free again shortly.)'));
      $('guest-answer').disabled = true;
      wiederFreiPruefen(tisch, Date.now());
    } else {
      $('guest-answer').disabled = false;
      setText('guest-status', wiederholt
        ? tr('Deine Einladung ist noch da. Einfach noch einmal drücken.', 'Your invitation is still here. Just press the button again.')
        : tr('Namen eintragen und los.', 'Enter your name and off you go.'));
    }
  } catch (e) {
    if (state.gastTisch !== tisch) return;
    if (wiederholt && state.gastAuto && e.art === 'abgelaufen') {
      // Gastgeber hat den Link noch nicht erneuert (etwa nach langer Partie abgelaufen): abwarten.
      setText('guest-status', tr('Warte, bis der Gastgeber den Link erneuert …', 'Waiting for the host to renew the link …'));
      wiederFreiPruefen(tisch, Date.now());
      return;
    }
    state.gastAngebot = null; // ungültiger Link: das Einfügefeld wieder zeigen
    setText('guest-status', '');
    setText('guest-error', e.message);
    beitretenAnzeigen();
  }
}

// Ein schon benutzter Link wird wieder frei, wenn der Gastgeber ihn nach einer gescheiterten
// Verbindung erneuert. Alle 3 s nachsehen, höchstens WIEDER_FREI_MS lang.
function wiederFreiPruefen(tisch, start) {
  freiPruefung = setTimeout(async () => {
    freiPruefung = null;
    if (state.gastTisch !== tisch || state.guest) return;
    try {
      const { code, vergeben: beantwortet } = await angebotHolen(tisch.id, tisch.schluessel);
      if (state.gastTisch !== tisch || state.guest) return;
      if (!beantwortet) {
        const obj = await fromCode(code, 'offer');
        state.gastAngebot = { code, host: obj.host, seat: obj.seat, zuschauer: obj.seat >= ERSTER_ZUSCHAUER };
        state.gastBeantwortet = false;
        setText('guest-error', '');
        beitretenAnzeigen();
        $('guest-answer').disabled = false;
        if (state.gastAuto) {
          state.gastAuto = false;
          guestAnswer();
        } else setText('guest-status', tr('Der Link ist wieder frei. Jetzt drücken.', 'The link is free again. Press the button now.'));
        return;
      }
    } catch (e) {
      if (state.gastTisch !== tisch) return;
      // Nach einem Neuladen kann die Einladung kurz fehlen, bis der Gastgeber sie erneuert hat.
      if (!(state.gastAuto && e.art === 'abgelaufen' && Date.now() - start < WIEDER_FREI_MS)) {
        setText('guest-status', '');
        return setText('guest-error', e.message);
      }
    }
    if (Date.now() - start < WIEDER_FREI_MS) wiederFreiPruefen(tisch, start);
    else setText('guest-status', tr('Der Link ist weiter belegt. Bitte den Gastgeber um einen neuen Link.', 'The link is still taken. Please ask the host for a new link.'));
  }, 3000);
}

export async function guestAnswer() {
  setText('guest-error', '');
  if (state.game || (state.host?.size ?? 0) > 0) {
    return setText('guest-error', tr('Erst die eigene Partie bzw. die offenen Einladungen beenden.', 'First end your own game or the open invitations.'));
  }
  if (state.antwortBusy) return; // Doppelklick: erst die laufende Antwort fertig erzeugen
  if (state.guest && state.guestVerbunden) return; // eine stehende Verbindung nie durch einen zweiten Druck trennen
  if (!state.gastAngebot && !state.gastTisch) await einladungUebernehmen($('offer-code').value);
  if (state.gastTisch && (!state.gastAngebot || state.gastBeantwortet)) await angebotLaden(true);
  const angebot = state.gastAngebot;
  if (!angebot || state.gastBeantwortet) {
    if (!angebot && !$('guest-error').textContent) setText('guest-error', tr('Bitte zuerst den Einladungslink einfügen.', 'Please paste the invitation link first.'));
    return;
  }
  // Ohne Namen stünde am Tisch nur „Gast“: einmal nachfragen.
  if (!cleanName($('gast-name').value)) {
    setText('guest-error', tr('Bitte deinen Namen eintragen, damit die anderen wissen, wer mitspielt.', 'Please enter your name so the others know who is playing.'));
    $('gast-name').focus();
    return;
  }
  const tisch = state.gastTisch;
  state.antwortBusy = true;
  $('guest-answer').disabled = true;
  gastUhrStoppen();
  freiPruefungStoppen();
  try {
    state.guest?.close();
    state.guest = new Guest({ iceServers: stunServers('stun-gast'), turnServers: turnServers('turn-gast'), onMessage: onGuestMessage, onStatus: onGuestStatus });
    const guest = state.guest;
    state.mode = 'guest';
    state.tableShown = false;
    state.guestView = null;
    state.guestLost = false;
    resetAni();
    state.guestVerbunden = false;
    nachsicht(true);
    const name = cleanName($('gast-name').value);
    storeSet(NAME_KEY, name); // beim nächsten Mal schon eingetragen
    setText('guest-status', tr('Verbindung wird vorbereitet …', 'Preparing the connection …'));
    // Mit Vermittlung erst die Einladung für sich nehmen: Nur ein Gerät baut dann eine Verbindung auf.
    let eingeloest = null;
    if (tisch) {
      try {
        eingeloest = await einloesen(tisch.id, sitzungLesen()?.gast);
      } catch (e) {
        if (state.guest !== guest) return;
        guest.close();
        state.guest = null;
        state.mode = 'local';
        setText('guest-status', '');
        if (e.art === 'beantwortet') {
          state.gastBeantwortet = true;
          setText('guest-status', tr('Dieser Link wird gerade von einem anderen Gerät benutzt. Jeder Platz hat seinen eigenen Link – bitte den Gastgeber um einen eigenen. (Warst du das selbst vor dem Neuladen? Dann einen Moment warten, der Link wird gleich wieder frei.)', 'This link is being used by another device right now. Every seat has its own link – please ask the host for your own. (Was that you before reloading? Then wait a moment, the link will be free again shortly.)'));
          wiederFreiPruefen(tisch, Date.now());
        } else setText('guest-error', e.message);
        beitretenAnzeigen();
        return;
      }
      if (state.guest !== guest) return;
      sitzungMerken({ tisch, gast: eingeloest.gast });
    }
    const code = await guest.answer(angebot.code, name, eingeloest?.ice ?? []);
    if (state.guest !== guest) return;
    beitretenAnzeigen();
    sitzungMerken({ ...(tisch ? { tisch, gast: eingeloest.gast } : { code: angebot.code }), beantwortet: true });
    const von = angebot.host || tr('dem Gastgeber', 'the host');
    if (tisch) {
      try {
        await antwortAblegen(tisch.id, tisch.schluessel, eingeloest.gast, code);
        if (state.guest !== guest) return;
        setText('guest-status', tr(`Verbinde mit ${von} … Seite bitte offen lassen.`, `Connecting to ${von} … please keep this page open.`));
        gastUhrStarten(FRIST_DIENST_MS, von, false);
        wachHalten();
        return;
      } catch (e) {
        if (state.guest !== guest) return;
        if (e.art === 'beantwortet' || e.art === 'abgelaufen') {
          guest.close();
          state.guest = null;
          state.mode = 'local';
          state.gastBeantwortet = e.art === 'beantwortet';
          setText('guest-status', '');
          setText('guest-error', e.art === 'beantwortet'
            ? tr('Der Gastgeber hat den Link inzwischen erneuert. Bitte noch einmal drücken.', 'The host has renewed the link in the meantime. Please press again.')
            : e.message);
          beitretenAnzeigen();
          return;
        }
        // Dienst gerade nicht erreichbar: noch einmal drücken (die Einlösung gilt weiter).
        guest.close();
        state.guest = null;
        state.mode = 'local';
        setText('guest-status', '');
        setText('guest-error', tr(`Der Vermittlungsdienst antwortet gerade nicht. Bitte gleich noch einmal drücken. Klappt es weiter nicht, soll ${von} dir über „Neuer Link“ einen neuen schicken.`,
          `The relay service isn’t answering right now. Please press again in a moment. If it still fails, ask ${von} to send you a new one via “New link”.`));
        beitretenAnzeigen();
        return;
      }
    } else {
      setText('beitritt-antwort-text', tr(`Diesen Antwortcode an ${von} zurückschicken – danach hierher zurückkommen und die Seite offen lassen, bis der Tisch erscheint:`, `Send this reply code back to ${von} – then come back here and keep the page open until the table appears:`));
    }
    $('guest-answer-out').value = code;
    $('beitritt-antwort').hidden = false;
    setText('guest-status', angebot.zuschauer
      ? tr('Zum Zuschauen eingeladen: Du siehst den Tisch, spielst aber nicht mit.', 'Invited to watch: you see the table but don’t play.')
      : '');
    gastUhrStarten(FRIST_HAND_MS, von, true);
    wachHalten();
  } catch (e) {
    setText('guest-status', '');
    setText('guest-error', e.message);
  } finally {
    state.antwortBusy = false;
    $('guest-answer').disabled = false;
  }
}

// Zeigt, wie lange der Gast schon wartet; nach der Frist ein klarer Hinweis statt endlosen Wartens.
function gastUhrStarten(frist, von, manuell) {
  gastUhrStoppen();
  const start = Date.now();
  const guest = state.guest;
  gastUhr = setInterval(() => {
    if (state.guest !== guest || state.guestVerbunden || state.guestLost) return gastUhrStoppen();
    const s = Math.floor((Date.now() - start) / 1000);
    const zeit = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (Date.now() - start < frist) {
      setText('guest-uhr', manuell ? tr(`Warte, bis ${von} die Antwort einfügt … ${zeit}`, `Waiting for ${von} to paste the reply … ${zeit}`) : tr(`Verbinde … ${zeit}`, `Connecting … ${zeit}`));
      return;
    }
    gastUhrStoppen();
    setText('guest-status', manuell
      ? tr(`${von} hat deine Antwort noch nicht übernommen. Frag nach, ob sie angekommen ist – oder ob es inzwischen einen neuen Link gibt. Diese Seite bitte offen lassen.`, `${von} hasn’t taken your reply yet. Ask whether it arrived – or whether there is a new link by now. Please keep this page open.`)
      : tr(`Die Verbindung zu ${von} kommt nicht zustande. Öffne den Link noch einmal.`, `The connection to ${von} isn’t coming through. Open the link again.`));
  }, 1000);
}

// ---------- Warnung vor dem Ablauf der TURN-Zugangsdaten ----------
// Läuft eine Verbindung über das eigene TURN-Relais, trennt Cloudflare sie, wenn die Zugangsdaten
// ablaufen. 30 Minuten vorher einmal Bescheid geben; danach kommt der Gast von selbst zurück.
const TURN_WARNUNG_MS = 30 * 60 * 1000;
const gewarnt = new WeakSet();
let turnUhr = null;

export function turnUhrStarten() {
  if (!turnUhr) turnUhr = setInterval(turnAblaufPruefen, 60 * 1000);
}

async function turnAblaufPruefen() {
  const jetzt = Date.now();
  const bald = (bis) => Number.isFinite(bis) && jetzt >= bis - TURN_WARNUNG_MS && jetzt < bis;
  const minuten = (bis) => Math.max(1, Math.round((bis - jetzt) / 60000));
  if (state.mode === 'guest' && state.guest?.pc && state.guestVerbunden) {
    const { pc, turnBis } = state.guest;
    if (bald(turnBis) && !gewarnt.has(pc) && await ueberEigenesRelais(pc)) {
      gewarnt.add(pc);
      netzHinweis(tr(`Deine Verbindung läuft über den TURN-Server. Dessen Zugang endet in etwa ${minuten(turnBis)} Minuten, dann wird sie kurz getrennt. Du kommst danach von selbst an deinen Platz zurück.`,
        `Your connection runs via the TURN server. Its access ends in about ${minuten(turnBis)} minutes, and the connection will drop briefly. You’ll get back to your seat on your own afterwards.`));
    }
  }
  if (state.mode === 'host' && state.host) {
    for (const [seat, peer] of state.host.peers) {
      if (!peer.open || !bald(peer.turnBis) || gewarnt.has(peer.pc) || !(await ueberEigenesRelais(peer.pc))) continue;
      gewarnt.add(peer.pc);
      const name = platzName(seat);
      netzHinweis(tr(`Die Verbindung zu ${name} läuft über den TURN-Server. Dessen Zugang endet in etwa ${minuten(peer.turnBis)} Minuten, dann wird sie kurz getrennt. ${name} kommt danach über denselben Link von selbst zurück; das Spiel wartet so lange.`,
        `The connection to ${name} runs via the TURN server. Its access ends in about ${minuten(peer.turnBis)} minutes, and the connection will drop briefly. ${name} will come back on their own via the same link; the game waits meanwhile.`));
    }
  }
}

export function netzHinweis(text) {
  setText('netz-hinweis-text', text);
  $('netz-hinweis').hidden = false;
}

export function onGuestStatus(status) {
  if (state.mode !== 'guest') return;
  gastUhrStoppen();
  queueMicrotask(beitretenAnzeigen);
  const von = state.guest?.hostName || tr('dem Gastgeber', 'the host');
  if (status === 'verbunden') {
    state.guestVerbunden = true;
    state.gastWiederversuch = false;
    turnUhrStarten();
    wachHalten();
    hallo();
    freudenSignal();
    $('beitritt-antwort').hidden = true;
    setText('guest-status', state.guest?.zuschauer
      ? tr(`✓ Verbunden – du schaust zu (spielst nicht mit). Zum Mitspielen braucht es von ${von} einen Link über „Einladen“ beim Platz. Seite offen lassen.`, `✓ Connected – you’re watching (not playing). To play you need a link from ${von} via “Invite” at a seat. Keep this page open.`)
      : tr(`✓ Verbunden! Warte, bis ${von} austeilt … Seite offen lassen, nicht wegwischen.`, `✓ Connected! Waiting for ${von} to deal … Keep this page open, don’t swipe it away.`));
  } else {
    state.guestLost = true;
    const ohneRelay = state.guest?.ohneRelay && !$('turn-gast').value.trim();
    // Mit Dienst gilt der Link weiter (vor und in der Partie): einmal von selbst neu anklopfen,
    // mit dem erneuerten Angebot des Gastgebers statt dem alten.
    if (state.guestVerbunden && state.gastTisch && !state.gastWiederversuch) {
      state.gastWiederversuch = true;
      state.gastBeantwortet = true;
      state.guestVerbunden = false;
      state.guest?.close();
      state.guest = null;
      state.mode = 'local';
      state.guestView = null;
      state.tableShown = false;
      showScreen('beitreten');
      setText('guest-status', tr(`Verbindung zu ${von} getrennt – ich versuche, dich wieder an den Tisch zu bringen …`, `Connection to ${von} lost – trying to get you back to the table …`));
      // gastAuto: Ist das alte Angebot noch beantwortet, wartet die Seite, bis der Gastgeber es
      // erneuert hat, und drückt dann selbst – nie auf das alte Angebot antworten.
      state.gastAuto = true;
      setTimeout(() => { if (!state.guest && state.gastTisch) guestAnswer(); }, 1500);
      return;
    }
    if (state.guestVerbunden) {
      setText('guest-status', state.guestView?.seat != null
        ? tr(`Verbindung zu ${von} getrennt. Dein Platz bleibt ein paar Minuten frei: ${von} um einen neuen Link bitten.`, `Connection to ${von} lost. Your seat stays free for a few minutes: ask ${von} for a new link.`)
        : tr(`Verbindung zu ${von} getrennt. Für einen Wiedereinstieg einen neuen Link erbitten.`, `Connection to ${von} lost. Ask for a new link to rejoin.`));
    } else {
      const netz = state.guest?.angebotNurMdns && !stunServers('stun-gast').length ? mdnsUrsache(true) : `${ursachen()}${ohneRelay && !state.gastTisch ? ` ${turnHinweis(true)}` : ''}`;
      meldungSetzen($('guest-status'), state.gastTisch
        ? tr(`Die Verbindung zu ${von} kam nicht zustande. Einfach noch einmal drücken – der Link gilt weiter.`, `The connection to ${von} didn’t come through. Just press again – the link still works.`)
        : tr(`Die Verbindung zu ${von} kam nicht zustande. Hat ${von} inzwischen einen neuen Link geschickt? Sonst bitte um eine neue Einladung.`, `The connection to ${von} didn’t come through. Has ${von} sent a new link in the meantime? Otherwise please ask for a new invitation.`), netz);
      if (state.gastTisch) state.gastBeantwortet = true; // erneut drücken lädt das (erneuerte) Angebot
      state.guest?.close();
      state.guest = null;
      state.mode = 'local';
      $('beitritt-antwort').hidden = true;
      return;
    }
    if (state.guestView) renderTable(state.guestView, state.guestView.seat ?? 0, true);
  }
}

// Nach dem Neuladen eines Gast-Tabs: die Einladung aus sessionStorage wiederherstellen.
export function einladungAusSitzung() {
  const d = sitzungLesen();
  if (!d) return false;
  const text = d.tisch && typeof d.tisch.id === 'string' && typeof d.tisch.schluessel === 'string'
    ? `#${TISCH_KEY}=${d.tisch.id}.${d.tisch.schluessel}` : typeof d.code === 'string' ? d.code : '';
  if (!text) return false;
  showScreen('beitreten');
  // Mit Dienst und schon einmal gedrückt: nach dem Neuladen ohne weiteren Druck wieder verbinden.
  state.gastAuto = !!(d.tisch && d.beantwortet && cleanName($('gast-name').value));
  einladungUebernehmen(text, { ausLink: true, wiederholt: !!d.beantwortet }).then(() => {
    if (state.gastAuto && state.gastAngebot && !state.gastBeantwortet && !state.guest) {
      state.gastAuto = false;
      guestAnswer();
      return;
    }
    if (d.beantwortet && !d.tisch) {
      setText('guest-status', tr('Die Seite wurde neu geladen, deine alte Antwort gilt nicht mehr. Hast du sie schon verschickt? Dann bekommst du vom Gastgeber gleich einen neuen Link – den öffnen. Sonst hier eine neue Antwort erzeugen und schicken.', 'The page was reloaded, so your old reply no longer works. Already sent it? Then the host will send you a new link shortly – open that. Otherwise create a new reply here and send it.'));
    }
  });
  return true;
}

// Platz-Schlüssel des Gastes: höchstens einen Tag lang und nur für den Gastgeber mit demselben
// DTLS-Fingerabdruck, bei dem er ausgegeben wurde.
const PLATZ_DAUER = 24 * 3600 * 1000;

function gespeicherterPlatz() {
  const p = storeGet(PLATZ_KEY);
  if (!p || typeof p !== 'object' || !SCHLUESSEL_MUSTER.test(p.schluessel ?? '') || typeof p.fp !== 'string'
    || !Number.isFinite(p.zeit) || Date.now() - p.zeit > PLATZ_DAUER) return null;
  return p;
}

// Erste Nachricht nach dem Verbinden: den Schlüssel nur an denselben Gastgeber zurückschicken.
function hallo() {
  const p = gespeicherterPlatz();
  const fp = state.guest?.hostFp;
  state.guest?.send(p && fp && p.fp === fp ? { type: 'hallo', schluessel: p.schluessel } : { type: 'hallo' });
}

export const GAST_ABSTAND = 40; // ms zwischen zwei gezeichneten Ansichten
export const GAST_PUFFER = 12; // mehr wartende Ansichten gibt es im normalen Spiel nicht

export function drawGuestView() {
  state.guestTimer = null;
  const queue = state.guestQueue ?? [];
  const view = queue.shift();
  if (!view || state.mode !== 'guest') { state.guestQueue = []; return; }
  if (queue.length) state.guestTimer = setTimeout(drawGuestView, GAST_ABSTAND);
  state.guestDrawn = performance.now();
  if (state.guestView?.phase === 'fertig' && view.phase !== 'fertig') resetAni(); // neue Runde
  // Statistik des Gastes: nur beim Wechsel nach „fertig“, Zuschauer (Platz null) zählen nicht.
  if (state.guestView && state.guestView.phase !== 'fertig' && view.phase === 'fertig') {
    rundeVermerken(view, zaehlenderPlatz('guest', null, view.seat));
    statistikAnzeigen();
  }
  state.guestView = view;
  try {
    if (!state.tableShown) {
      state.tableShown = true;
      // Angekommen. Ohne Dienst gilt der Link danach nicht mehr; mit Dienst bleibt er für ein Neuladen gemerkt.
      if (!state.gastTisch) sitzungMerken(null);
      amTischMerken(state.guest?.hostName ?? '');
      nachsicht(false); // am Tisch gilt die kurze Frist wie beim Gastgeber
      resetAni();
      showScreen('tisch'); // nur beim ersten Mal, damit die Hilfe offen bleiben kann
    }
    renderTable(view, view.seat ?? 0, true); // Zuschauer sehen den Tisch von Platz 1 aus
  } catch (e) {
    setStatus(tr(`Anzeige fehlgeschlagen: ${e.message}`, `Display failed: ${e.message}`));
  }
}

export function onGuestMessage(msg) {
  if (state.mode !== 'guest') return; // alte Verbindung nach Moduswechsel ignorieren
  if (msg.type === 'view') {
    let view;
    try {
      view = checkView(msg.view); // Host-Nachricht vor der Anzeige prüfen
      // Freie Texte des Gastgebers (Namen, Verlauf) ohne unsichtbare oder steuernde Zeichen anzeigen.
      view.names = view.names.map((n) => reinerText(n));
      for (const h of view.history) h.text = reinerText(h.text);
    } catch (e) {
      setText('guest-error', tr(`Fehlerhafte Nachricht vom Gastgeber verworfen: ${e.message}`, `Faulty message from the host discarded: ${e.message}`));
      return;
    }
    // Ansichten der Reihe nach mit kurzem Abstand zeichnen. Flutet ein Gastgeber Nachrichten,
    // fallen die ältesten weg, und der Tab des Gastes bleibt bedienbar.
    state.guestQueue ??= [];
    state.guestQueue.push(view);
    if (state.guestQueue.length > GAST_PUFFER) state.guestQueue.splice(0, state.guestQueue.length - GAST_PUFFER);
    if (state.guestTimer) return;
    const warte = Math.max(0, GAST_ABSTAND - (performance.now() - (state.guestDrawn ?? -1e9)));
    state.guestTimer = setTimeout(drawGuestView, warte);
  } else if (msg.type === 'spruch') {
    // Auch vom Gastgeber nur Kennungen aus der festen Liste annehmen und drosseln.
    if (Number.isInteger(msg.seat) && msg.seat >= 0 && msg.seat < 4 && SPRUECHE.includes(msg.id)
      && state.guestView && spruchErlaubt(msg.seat, 1000)) zeigeSpruch(msg.seat, msg.id);
  } else if (msg.type === 'chat') {
    const text = cleanChat(msg.text);
    if (Number.isInteger(msg.seat) && msg.seat >= 0 && msg.seat < 4 && text && state.guestView && chatErlaubt(msg.seat, 300)) zeigeChat(msg.seat, text);
  } else if (msg.type === 'platz') {
    // Neuer Platz-Schlüssel vom Gastgeber: nur lokal speichern, nie anzeigen oder protokollieren.
    const fp = state.guest?.hostFp;
    if (fp && typeof msg.schluessel === 'string' && SCHLUESSEL_MUSTER.test(msg.schluessel)) {
      storeSet(PLATZ_KEY, { fp, schluessel: msg.schluessel, zeit: Date.now() });
    }
  } else if (msg.type === 'error' && typeof msg.text === 'string') {
    // Höchstens ein Fehlerton je 300 ms, damit eine Flut von Fehlermeldungen nichts lahmlegt.
    const jetzt = performance.now();
    if (jetzt - (state.guestFehlerTon ?? -1e9) > 300) {
      state.guestFehlerTon = jetzt;
      Klang.play('nein');
    }
    setStatus(reinerText(msg.text).slice(0, 200));
  }
}
