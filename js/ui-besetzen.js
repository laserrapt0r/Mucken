// Tisch besetzen, Einladen und Beitreten über das Netz. Alle Texte über textContent (kein innerHTML).
// Teilnehmer, Wartebereich und Setzen des Gastgebers stehen in ui-leute.js.
import { DEFAULT_RULES, Game, checkView } from './engine.js';
import { Guest, LINK_KEY, STUN_MUSTER, cleanChat, cleanName, codeFromInput, fromCode, nachsicht, reinerText, turnEintrag, ueberEigenesRelais, PROTOKOLL } from './net.js';
import { TID_MUSTER, ausweisText, meinAusweis, unterschreiben } from './ausweis.js';
import { TISCH_KEY, angebotAbholen, antwortSenden, klopfen, tischAusText, tischSchliessen, tischUebernehmen, tischVorschau, zufallHex } from './vermittlung.js';
import { ReserveSammler, reserveLesen } from './reserve.js';
import { tr } from './i18n.js';
import { Klang } from './klang.js';
import { qrSvg } from './qr.js';
import { SPRUECHE } from './sprache.js';
import { $, NAME_KEY, button, el, partyVisible, setText, showScreen, state, storeSet, zurueckZumTisch } from './ui-basis.js';
import { refresh } from './ui-spiellauf.js';
import { chatErlaubt, spruchErlaubt, zeigeChat, zeigeSpruch } from './ui-gespraech.js';
import { renderTable, resetAni, setStatus } from './ui-tisch.js';
import { leaveGame, wachHalten } from './app.js';
import { rundeVermerken, zaehlenderPlatz } from './statistik.js';
import { statistikAnzeigen } from './ui-statistik.js';
import { einladungZeigen, gastgeberBeenden, turnErneuernFuer, gastgeberStarten, gastgeberWerden, handKarteZeigen, leuteAnzeigen, leuteReihen, menuPerson, menuPlatz, personAufPlatz, platzRolle, sitzVerbunden, sortierteLeute, tischInfoAuffrischen } from './ui-leute.js';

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

// Vor der Partie: Sitzen auf allen Plätzen mit Menschen alle verbunden, das einmal sagen und das
// Austeilen gleich anbieten (ohne Dialog, der Gastgeber kann auch noch warten oder umsetzen).
export function alleDaMelden() {
  if (state.game || state.mode !== 'host') return;
  const menschen = [0, 1, 2, 3].filter((i) => state.hostTypes[i] === 'remote');
  if (!menschen.length || !menschen.every(sitzVerbunden)) return;
  const p = $('lobby-error');
  meldungSetzen(p, menschen.length > 1
    ? tr('✓ Alle Plätze mit Mitspielern sind besetzt. Jetzt austeilen?', '✓ All player seats are taken. Deal now?')
    : tr(`✓ ${state.names[menschen[0]]} sitzt am Tisch. Jetzt austeilen?`, `✓ ${state.names[menschen[0]]} is at the table. Deal now?`));
  p.classList.add('ok');
  p.append(' ', button('text-knopf warum-knopf', tr('Austeilen!', 'Deal!'), () => $('austeilen').click()));
  $('austeilen').classList.remove('neu-markiert');
  void $('austeilen').offsetWidth;
  $('austeilen').classList.add('neu-markiert');
}

// Bestätigung mit Ton und kurzem Vibrieren (wo es das Gerät kann).
export function freudenSignal() {
  Klang.play('klopfen');
  try { navigator.vibrate?.(60); } catch { /* ohne Vibration */ }
}

// ---------- Tisch besetzen ----------

export function setMode(mode) {
  if (partyVisible() && mode !== state.mode) {
    lobbyMeldung(tr('Erst aufstehen (Partie verlassen), dann die Spielart wechseln.', 'Leave the game first, then change how you play.'));
    return;
  }
  if (mode === 'local' && state.mode === 'host') {
    const andere = [...state.leute.values()].some((p) => p.tid !== state.meinTid && p.da);
    if (andere && !window.confirm(tr('Die Verbindungen zu den anderen trennen und den Tisch schließen?', 'Disconnect the others and close the table?'))) return;
    gastgeberBeenden();
    netzAufraeumen();
  }
  state.mode = mode;
  lobbyMeldung('');
  $('modus-lokal').setAttribute('aria-pressed', String(mode === 'local'));
  $('modus-host').setAttribute('aria-pressed', String(mode === 'host'));
  $('stun-details').hidden = mode !== 'host';
  if (mode === 'host') {
    state.seatTypes = state.hostTypes;
    gastgeberStarten();
  } else {
    state.seatTypes = state.localTypes;
    state.seatTypes[0] = 'human';
  }
  buildSeatPlan();
}

// Vorgabenamen der Bots beim Spiel an einem Gerät.
const BOT_NAMEN = ['Sepp', 'Vroni', 'Klaus'];
const rolleLokal = (i) => (i === 0 ? tr('das bist du', 'that’s you') : i === 2 ? tr('dein Partner', 'your partner') : tr('Gegner', 'opponent'));

function namensFeld(i, nachher) {
  const name = document.createElement('input');
  name.type = 'text';
  name.maxLength = 20;
  name.value = state.names[i];
  name.autocomplete = 'off';
  name.spellcheck = false;
  name.setAttribute('aria-label', tr(`Name Platz ${i + 1}`, `Name, seat ${i + 1}`));
  name.disabled = partyVisible(); // die laufende Partie hat ihre Namen schon
  name.addEventListener('input', () => {
    state.names[i] = cleanName(name.value) || tr(`Platz ${i + 1}`, `Seat ${i + 1}`);
    nachher?.();
  });
  return name;
}

export function buildSeatPlan() {
  const host = state.mode === 'host';
  for (let i = 0; i < 4; i++) {
    const box = $(`deckel-${i}`);
    box.replaceChildren();
    const deckel = el('div', 'deckel');
    box.append(deckel);
    if (host) {
      deckelGastgeber(i, box, deckel);
      continue;
    }
    deckel.append(namensFeld(i), el('span', 'deckel-zeile', rolleLokal(i)));
    if (i === 0) continue;
    const type = document.createElement('select');
    type.setAttribute('aria-label', tr(`Wer spielt auf Platz ${i + 1}?`, `Who plays in seat ${i + 1}?`));
    type.append(new Option('Bot', 'bot'), new Option(tr('Mensch an diesem Gerät', 'Person on this device'), 'human'));
    type.value = state.seatTypes[i];
    type.addEventListener('change', () => changeSeatType(i, type));
    box.append(type);
    // Seitlich Sitzende können vor Spielbeginn mit dem Partnerplatz tauschen.
    if (i !== 2 && !partyVisible()) {
      const t = button('kreide-knopf tausch-knopf', tr('als Partner', 'as partner'), () => tauscheLokal(i, 2));
      t.setAttribute('aria-label', tr(`${state.names[i]} wird dein Partner (tauscht mit ${state.names[2]})`, `${state.names[i]} becomes your partner (swaps with ${state.names[2]})`));
      box.append(t);
    }
  }
  $('tisch-einladung').hidden = !host;
  $('leute-reihen').hidden = !host;
  if (host) {
    einladungZeigen();
    leuteReihen();
    handKarteZeigen();
  } else $('einladung').hidden = true;
}

// Bierdeckel beim Gastgeber: eigener Platz und Bots mit Namensfeld, Menschen mit ihrem Namen.
function deckelGastgeber(i, box, deckel) {
  const p = personAufPlatz(i);
  const selbst = p && p.tid === state.meinTid;
  if (!p || selbst) deckel.append(namensFeld(i, selbst ? tischInfoAuffrischen : null));
  else deckel.append(el('span', 'deckel-name', p.name));
  deckel.append(el('span', 'deckel-zeile', platzRolle(i)));
  if (p && !selbst) {
    const st = state.gehalten[i] ? tr('weg, Platz frei gehalten', 'gone, seat kept free') : state.substituted.has(i) ? tr('weg, Bot spielt', 'gone, bot plays') : p.da ? tr('✓ da', '✓ here') : tr('weg', 'gone');
    box.append(el('span', `deckel-status${p.da ? ' ok' : ' fehler-status'}`, st));
  } else if (!p) box.append(el('span', 'deckel-status ok', tr('Bot spielt', 'bot plays')));
  const text = selbst ? tr('Umsetzen …', 'Move …') : p ? tr('Ändern …', 'Change …') : tr('Jemand setzen …', 'Seat someone …');
  const b = button('kreide-knopf einladen-knopf', text, () => (p ? menuPerson(p.tid) : menuPlatz(i)));
  b.setAttribute('aria-label', p ? tr(`${p.name}: umsetzen, zuschauen lassen, wegschicken oder sperren`, `${p.name}: move, let watch, send away or block`) : tr(`Platz ${i + 1}: jemanden aus dem Wartebereich setzen`, `Seat ${i + 1}: seat someone from the waiting area`));
  box.append(b);
}

export function changeSeatType(i, select) {
  lobbyMeldung('');
  state.seatTypes[i] = select.value;
  if (select.value === 'bot' && !partyVisible() && /^(Gast|Guest|Platz|Seat) /.test(state.names[i])) state.names[i] = BOT_NAMEN[i - 1];
  buildSeatPlan();
  if (state.game) refresh(); // Zug neu bewerten, falls der Platz gerade dran ist
}

// Plätze tauschen beim Spiel an einem Gerät, solange keine Partie läuft.
function tauscheLokal(a, b) {
  if (partyVisible() || a === 0 || b === 0) return;
  [state.names[a], state.names[b]] = [state.names[b], state.names[a]];
  [state.seatTypes[a], state.seatTypes[b]] = [state.seatTypes[b], state.seatTypes[a]];
  buildSeatPlan();
}

// Getrennte Gäste übernehmen Bots, bevor eine Runde weiterläuft. Frei gehaltene Plätze warten.
export function substituteDisconnected() {
  if (state.mode !== 'host') return;
  for (let seat = 0; seat < 4; seat++) {
    if (state.seatTypes[seat] === 'remote' && !sitzVerbunden(seat) && !state.gehalten[seat]) {
      state.seatTypes[seat] = 'bot';
      state.substituted.add(seat);
    }
  }
}

// Tisch besetzen, auch während einer laufenden Partie (Gastgeber: einladen von Hand).
export function refreshSeatingScreen() {
  const running = partyVisible();
  $('austeilen').textContent = running ? tr('Zurück an den Tisch', 'Back to the table') : tr('Austeilen!', 'Deal!');
  $('besetzen-zurueck').hidden = running;
  $('schritt-regeln').disabled = running;
  $('modus-lokal').disabled = running;
  $('modus-host').disabled = running;
  if (state.mode === 'host' && !state.host) gastgeberStarten();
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
  const fehlen = [0, 1, 2, 3].filter((i) => state.seatTypes[i] === 'remote' && !sitzVerbunden(i)).map((i) => state.names[i]);
  if (fehlen.length) {
    lobbyMeldung(tr(`Noch nicht verbunden: ${fehlen.join(', ')}. Warten oder den Platz umsetzen (Bot).`, `Not connected yet: ${fehlen.join(', ')}. Wait or change the seat (bot).`));
    return;
  }
  // Häufige Verwechslung: Jemand wartet noch im Wartebereich, und auf den Plätzen spielen Bots.
  const wartend = sortierteLeute().filter((p) => p.rolle === 'warten' && p.da).map((p) => p.name);
  const bots = [0, 1, 2, 3].filter((i) => state.seatTypes[i] === 'bot').map((i) => state.names[i]);
  if (wartend.length && bots.length && !window.confirm(tr(
    `${wartend.join(', ')} ${wartend.length > 1 ? 'warten' : 'wartet'} noch im Wartebereich, auf ${bots.length > 1 ? 'den Plätzen' : 'dem Platz'} von ${bots.join(', ')} ${bots.length > 1 ? 'spielen Bots' : 'spielt ein Bot'}. Trotzdem austeilen? (Zum Setzen den Namen antippen.)`,
    `${wartend.join(', ')} ${wartend.length > 1 ? 'are' : 'is'} still in the waiting area; ${bots.length > 1 ? `bots play the seats of ${bots.join(', ')}` : `a bot plays ${bots[0]}’s seat`}. Deal anyway? (Tap the name to seat them.)`))) return;
  lobbyMeldung('');
  state.guest?.close(); // eine alte Gastverbindung darf nicht weiterlaufen
  state.guest = null;
  state.mode = 'host';
  nachsicht(false);
  state.game = new Game(state.rules, state.names, { dealer: 3 });
  resetAni();
  showScreen('tisch');
  refresh();
  leuteAnzeigen();
}

// ---------- Links, Teilen, QR ----------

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
    const von = cleanName(state.mode === 'host' ? (state.meinPlatz !== null ? state.names[state.meinPlatz] : '') : '');
    if (id === 'invite-code') {
      // Einladung von Hand: Der Gast schickt danach einen Antwortcode zurück.
      await navigator.share({ title: 'Mucken', text: von ? tr(`${von} lädt dich an den Mucken-Tisch ein:`, `${von} invites you to the Mucken table:`) : tr('Einladung an den Mucken-Tisch:', 'Invitation to the Mucken table:'), url: wert });
    } else if (id === 'tisch-link' || id === 'leute-link') {
      // Der Link steht im Text selbst: Manche Apps (etwa Messenger) übergehen sonst entweder den Text oder den Link.
      const gruss = von
        ? tr(`${von} lädt dich zum Mucken ein! Einfach den Link öffnen und deinen Namen eingeben:`, `${von} invites you to play Mucken! Just open the link and enter your name:`)
        : tr('Komm zum Mucken! Einfach den Link öffnen und deinen Namen eingeben:', 'Come and play Mucken! Just open the link and enter your name:');
      await navigator.share({ title: 'Mucken', text: `${gruss}\n${wert}` });
    } else {
      await navigator.share({ text: `${tr('Meine Antwort für Mucken (bei „Antwortcode“ einfügen):', 'My reply for Mucken (paste it as the “reply code”):')}\n${wert}` });
    }
  } catch (e) {
    if (e?.name !== 'AbortError') setText(errTarget, tr('Teilen hat nicht geklappt. Bitte kopieren.', 'Sharing did not work. Please copy.'));
  }
}

// QR-Code eines Links (Tisch-Link oder Einladung von Hand), groß über der Seite.
let qrZurueck = null;
export function zeigeQr(feld = 'tisch-link', titel = tr('Einladung an den Tisch', 'Invitation to the table')) {
  const link = $(feld).value;
  if (!link) return;
  try {
    $('qr-bild').replaceChildren(qrSvg(link, { ecc: 'L', label: tr('QR-Code des Einladungslinks', 'QR code of the invitation link') }));
  } catch (e) {
    lobbyMeldung(tr(`QR-Code geht nicht: ${e.message}`, `QR code not possible: ${e.message}`));
    return;
  }
  qrZurueck = document.activeElement;
  setText('qr-titel', titel);
  $('qr-ansicht').hidden = false;
  $('qr-zu').focus();
}

export function schliesseQr() {
  $('qr-ansicht').hidden = true;
  $('qr-bild').replaceChildren();
  qrZurueck?.focus?.();
}

// Typische Gründe, warum eine Direktverbindung nicht zustande kommt.
// Haben beide Seiten nur mDNS-Adressen ausgetauscht, ist die wahrscheinlichste Ursache der Router.
export const mdnsUrsache = (gast) => tr(
  `Die Geräte haben nur verdeckte WLAN-Adressen (mDNS) ausgetauscht und sich darüber nicht gefunden. Viele Router lassen das zwischen zwei Geräten nicht durch (Mesh, Gastnetz, „Geräte voneinander abschirmen“). Abhilfe: ${gast ? 'den Gastgeber bitten, einen STUN-Server einzutragen und neu einzuladen' : 'unten bei „Probleme mit der Verbindung?“ einen STUN-Server eintragen (voreingestellt: stun:stun.cloudflare.com:3478) und neu einladen'}.`,
  `The devices only exchanged hidden Wi-Fi addresses (mDNS) and could not find each other that way. Many routers block this between two devices (mesh, guest network, “client isolation”). Fix: ${gast ? 'ask the host to enter a STUN server and invite again' : 'enter a STUN server below under “Connection problems?” (default: stun:stun.cloudflare.com:3478) and invite again'}.`);
export const ursachen = () => tr('Liegt es am Netz, sind das die häufigsten Gründe: Gäste-WLAN, in dem sich die Geräte nicht sehen · beide im Mobilfunknetz · Firmen- oder Schulnetz.', 'If it is the network, these are the usual reasons: a guest Wi-Fi where devices can’t see each other · both on mobile data · a company or school network.');
// Waren nur direkte Adressen im Spiel (kein Relay), hilft in schwierigen Netzen ein TURN-Server.
export const turnHinweis = (gast) => (gast
  ? tr('Ausweg: ein TURN-Server (Relay), beim Gastgeber oder unten bei dir eingetragen.', 'Way out: a TURN server (relay), entered by the host or below on your side.')
  : tr('Ausweg: unter „Probleme mit der Verbindung?“ einen TURN-Server (Relay) eintragen.', 'Way out: enter a TURN server (relay) under “Connection problems?”.'));

// ---------- Platz frei halten (Gastgeber) ----------
// Bricht ein Mitspieler während der Partie ab, wartet das Spiel an seinem Platz bis zu HALTE_MS.
// Kommt er über den Link zurück, sitzt er wieder dort; der Gastgeber kann auch sofort einen Bot nehmen.

export const HALTE_MS = 180000;
let halteUhr = null;

export function platzHalten(seat) {
  if (state.gehalten[seat]) return;
  state.gehalten[seat] = Date.now() + HALTE_MS;
  if (state.game.phase !== 'fertig') {
    state.game.log({ k: 'weg', seat, min: Math.round(HALTE_MS / 60000) });
  }
  halteUhrStarten();
  refresh();
}

export function halteUhrStarten() {
  halteUhr ??= setInterval(halteUhrTick, 1000);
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

// Frist abgelaufen oder vom Gastgeber gewählt: Ein Bot spielt weiter; kommt der Mensch zurück, wieder er.
export function botUebernimmt(seat) {
  if (!state.gehalten[seat]) return;
  delete state.gehalten[seat];
  if (!state.game || state.seatTypes[seat] !== 'remote' || sitzVerbunden(seat)) return;
  state.seatTypes[seat] = 'bot';
  state.substituted.add(seat);
  if (state.game.phase !== 'fertig') state.game.log({ k: 'bot', seat });
  refresh();
  leuteAnzeigen();
  if (state.screen === 'besetzen') buildSeatPlan();
}

// Beim Verlassen der Partie oder Moduswechsel: Fristen und Merker verwerfen.
export function netzAufraeumen() {
  clearInterval(halteUhr);
  halteUhr = null;
  state.gehalten = {};
  state.nurMdns = {};
  state.ohneRelay = {};
}

// ---------- Beitreten (Gast) ----------
// Mit Tisch-Link: Vorschau „Tisch von …“ → Name → „Zum Tisch“. Das Gerät klopft beim Dienst an, holt
// das Angebot des Gastgebers, schickt die Antwort zurück und weist sich nach dem Verbinden aus. Reißt
// die Verbindung ab, klopft es von selbst wieder an. Ohne Dienst (Link mit Code): Antwortcode von Hand.
// Die Einladung steht bis zum Verlassen in sessionStorage, damit sie ein Neuladen des Tabs übersteht.

export const SITZUNG_KEY = 'mucken.einladung.v2';
const FRIST_HAND_MS = 180000; // so lange wartet ein Gast ohne Vermittlung, bevor er nachfragen soll
const FRIST_DIENST_MS = 60000; // mit Vermittlung kommt die Verbindung normalerweise in Sekunden
let gastUhr = null;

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

// Ein Gast ohne Dienst merkt sich (nur in diesem Tab), bei wem er sitzt: Lädt die Seite mitten in der
// Partie neu, sagt die Startseite, was zu tun ist. Mit Tisch-Link geht es ohnehin von selbst weiter.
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
  setText('start-hinweis', tr(`Du warst gerade an einem Tisch bei ${von}. Die Verbindung ist durch das Neuladen weg: Bitte ${von} um eine neue Einladung – dein Platz bleibt ein paar Minuten frei.`,
    `You were just at a table with ${von}. Reloading dropped the connection: ask ${von} for a new invitation – your seat stays free for a few minutes.`));
  $('start-hinweis').hidden = false;
  return true;
}

function gastUhrStoppen() {
  clearInterval(gastUhr);
  gastUhr = null;
  setText('guest-uhr', '');
}

const hostVon = () => state.guest?.hostName || state.gastAngebot?.host || tr('dem Gastgeber', 'the host');

// Vorschau der Einladung und Beschriftung des Hauptknopfs (auch nach einem Sprachwechsel).
export function beitretenAnzeigen() {
  const a = state.gastAngebot;
  $('beitritt-vorschau').hidden = !a;
  $('beitritt-vorschau').classList.remove('zuschauen');
  if (a) {
    setText('vorschau-von', a.host ? tr(`${a.host} lädt dich an den Tisch ein`, `${a.host} invites you to the table`) : tr('Einladung an den Mucken-Tisch', 'Invitation to the Mucken table'));
    setText('vorschau-rolle', a.dienst
      ? tr(`Du kommst erst in den Wartebereich; ${a.host || 'der Gastgeber'} setzt dich dann an einen Platz oder lässt dich zuschauen.`, `You first enter the waiting area; ${a.host || 'the host'} then gives you a seat or lets you watch.`)
      : tr('Einladung von Hand: Du schickst einen Antwortcode zurück.', 'Invitation by hand: you send a reply code back.'));
  }
  // Aus dem Link übernommen: das Einfügefeld braucht es nicht mehr (auf Wunsch wieder aufklappbar).
  // Solange eine Verbindung aufgebaut wird oder steht, gibt es nichts mehr zu drücken.
  const aktiv = (!!state.guest && !state.guestLost) || !!state.beitritt;
  $('beitritt-code').hidden = (!!state.gastAusLink && !!a) || aktiv;
  $('anderer-link').hidden = !state.gastAusLink || !a || aktiv;
  $('guest-answer').hidden = aktiv;
  $('gast-name').disabled = aktiv;
  setText('guest-answer', !a ? tr('Beitreten', 'Join')
    : a.dienst ? tr('Zum Tisch', 'To the table')
      : tr(`Antwort${a.host ? ` für ${a.host}` : ''} erzeugen`, `Create reply${a.host ? ` for ${a.host}` : ''}`));
}

// Einladung aus einem Link oder eingefügtem Text übernehmen. ausLink: über die Adresse gekommen.
export async function einladungUebernehmen(text, { ausLink = false } = {}) {
  gastUhrStoppen();
  setText('guest-error', '');
  const tisch = tischAusText(text);
  state.gastTisch = tisch;
  state.gastAngebot = null;
  state.gastAusLink = ausLink;
  state.weggeschickt = false;
  if (tisch) {
    const alt = sitzungLesen();
    const gleich = alt?.tisch?.id === tisch.id && alt?.tisch?.schluessel === tisch.schluessel;
    sitzungMerken(gleich ? { ...alt, tisch } : { tisch });
    if (!ausLink) $('offer-code').value = '';
    beitretenAnzeigen();
    setText('guest-status', tr('Einladung wird geladen …', 'Loading invitation …'));
    try {
      const { info } = await tischVorschau(tisch.id, tisch.schluessel);
      if (state.gastTisch !== tisch) return;
      if (info.v !== PROTOKOLL) {
        setText('guest-status', '');
        setText('guest-error', Number(info.v) > PROTOKOLL
          ? tr('Der Gastgeber hat eine neuere Mucken-Version. Bitte diese Seite neu laden (notfalls zweimal) und den Link erneut öffnen.', 'The host has a newer version of Mucken. Please reload this page (twice if needed) and open the link again.')
          : tr('Der Gastgeber hat eine ältere Mucken-Version. Er soll seine Seite neu laden (notfalls zweimal) und den Tisch neu öffnen.', 'The host has an older version of Mucken. Ask them to reload their page (twice if needed) and open the table again.'));
        return beitretenAnzeigen();
      }
      state.gastAngebot = { host: cleanName(info.host), dienst: true };
      setText('guest-status', tr('Namen eintragen und los.', 'Enter your name and off you go.'));
    } catch (e) {
      if (state.gastTisch !== tisch) return;
      setText('guest-status', '');
      setText('guest-error', e.message);
    }
    return beitretenAnzeigen();
  }
  const code = codeFromInput(text);
  if (!code) return beitretenAnzeigen();
  try {
    const obj = await fromCode(code, 'offer');
    state.gastAngebot = { code, host: obj.host, dienst: false };
    sitzungMerken({ code });
    if (ausLink) $('offer-code').value = code;
  } catch (e) {
    setText('guest-error', e.message);
  }
  beitretenAnzeigen();
}

// Knopf „Zum Tisch“ bzw. „Antwort erzeugen“.
export async function guestAnswer() {
  setText('guest-error', '');
  if (state.game || (state.mode === 'host' && [...state.leute.values()].some((p) => p.tid !== state.meinTid && p.da))) {
    return setText('guest-error', tr('Erst die eigene Partie bzw. den eigenen Tisch beenden.', 'First end your own game or your own table.'));
  }
  if (state.beitritt || state.antwortBusy) return; // läuft schon
  if (state.guest && state.guestVerbunden) return; // eine stehende Verbindung nie durch einen zweiten Druck trennen
  if (!state.gastAngebot && !state.gastTisch) await einladungUebernehmen($('offer-code').value);
  const angebot = state.gastAngebot;
  if (!angebot) {
    if (!$('guest-error').textContent) setText('guest-error', tr('Bitte zuerst den Einladungslink einfügen.', 'Please paste the invitation link first.'));
    return;
  }
  // Ohne Namen stünde am Tisch nur „Gast“: einmal nachfragen.
  const name = cleanName($('gast-name').value);
  if (!name) {
    setText('guest-error', tr('Bitte deinen Namen eintragen, damit die anderen wissen, wer mitspielt.', 'Please enter your name so the others know who is playing.'));
    $('gast-name').focus();
    return;
  }
  storeSet(NAME_KEY, name); // beim nächsten Mal schon eingetragen
  if (state.mode === 'host') {
    gastgeberBeenden(); // eine vorbereitete, leere Runde als Gastgeber wird verworfen
    netzAufraeumen();
  }
  if (angebot.dienst) return beitreten(name);
  return antwortVonHand(angebot, name);
}

function gastVorbereiten() {
  state.guest?.close();
  state.guest = null;
  state.mode = 'guest';
  state.tableShown = false;
  state.guestView = null;
  state.guestLost = false;
  state.guestVerbunden = false;
  state.tischbuch = null;
  resetAni();
  nachsicht(true);
}

function neuerGast() {
  state.guest?.close();
  const guest = new Guest({ iceServers: stunServers('stun-gast'), turnServers: turnServersSicher('turn-gast'), onMessage: onGuestMessage, onStatus: onGuestStatus });
  state.guest = guest;
  state.guestLost = false;
  state.guestVerbunden = false;
  return guest;
}

function turnServersSicher(prefix) {
  try { return turnServers(prefix); } catch { return []; }
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Mit Tisch-Link: anklopfen, Angebot holen, antworten. Läuft, bis die Verbindung aufgebaut wird,
// der Gast aufgibt oder weggeschickt wird; Fehler des Dienstes werden mit Pausen wiederholt.
async function beitreten(name) {
  const tisch = state.gastTisch;
  if (!tisch) return;
  const lauf = {};
  if (!state.beitritt) gastVorbereiten();
  state.mode = 'guest';
  state.beitritt = lauf;
  state.weggeschickt = false; // neuer, bewusster Versuch
  const aktiv = () => state.beitritt === lauf && state.gastTisch === tisch && state.mode === 'guest';
  try {
    await beitretenLauf(tisch, name, lauf, aktiv);
  } finally {
    // Abgebrochen, weil sich Link oder Modus geändert haben: den Versuch freigeben.
    if (state.beitritt === lauf && !aktiv()) {
      state.beitritt = null;
      beitretenAnzeigen();
    }
  }
}

async function beitretenLauf(tisch, name, lauf, aktiv) {
  beitretenAnzeigen();
  wachHalten();
  const von = hostVon();
  let ausweis;
  try {
    ausweis = await meinAusweis();
  } catch {
    state.beitritt = null;
    setText('guest-error', tr('Dieser Browser kann sich nicht ausweisen (WebCrypto fehlt). Bitte einen aktuellen Browser nehmen.', 'This browser cannot identify itself (WebCrypto missing). Please use a current browser.'));
    return beitretenAnzeigen();
  }
  for (let versuch = 1; aktiv(); versuch++) {
    const warte = Math.min(30000, 2000 * versuch);
    let k;
    try {
      k = await klopfen(tisch.id, tisch.schluessel, sitzungLesen()?.gast ?? null, { name, tid: ausweis.tid });
    } catch (e) {
      if (!aktiv()) return;
      if (e.art === 'abgelaufen') return beitrittEnde(e.message);
      setText('guest-status', `${e.message} ${tr('Ich versuche es gleich wieder …', 'Trying again shortly …')}`);
      await pause(warte);
      continue;
    }
    if (!aktiv()) return;
    sitzungMerken({ tisch, gast: k.gast, beantwortet: true });
    if (k.verwaist && await uebernahmeVersuchen(tisch, k.epoche, aktiv)) return;
    if (!aktiv()) return;
    setText('guest-status', k.verwaist
      ? tr(`${von} ist gerade nicht erreichbar. Ich versuche es weiter …`, `${von} can’t be reached right now. Still trying …`)
      : tr(`Klopfe bei ${von} an …`, `Knocking at ${von}’s table …`));
    let code = null;
    let ice = k.ice;
    for (let runde = 0; aktiv() && runde < 4 && code === null; runde++) {
      let r;
      try {
        r = await angebotAbholen(tisch.id, tisch.schluessel, k.gast);
      } catch (e) {
        if (!aktiv()) return;
        if (e.art === 'abgelaufen' || e.art === 'beantwortet') break; // neu anklopfen
        await pause(3000);
        continue;
      }
      if (!aktiv()) return;
      if (r.abgelehnt && r.grund === 'gesperrt') {
        sitzungMerken(null); // nach einem Neuladen nicht wieder von selbst anklopfen
        state.nachfolgeGast = null;
        state.reserve = null;
        return beitrittEnde(tr(`${von} hat dich von diesem Tisch ausgeschlossen.`, `${von} has blocked you from this table.`));
      }
      if (r.abgelehnt && r.grund === 'selbst') {
        sitzungMerken(null);
        return beitrittEnde(tr('Das ist dein eigener Tisch – der Link ist für die anderen.', 'This is your own table – the link is for the others.'));
      }
      if (r.abgelehnt) return beitrittEnde(tr(`${von} kann gerade niemanden mehr aufnehmen (Tisch voll).`, `${von} can’t take anyone else right now (table full).`));
      if (r.code) {
        code = r.code;
        if (r.ice?.length) ice = r.ice;
      }
      else if (r.verwaist) {
        if (await uebernahmeVersuchen(tisch, k.epoche, aktiv)) return;
        if (!aktiv()) return;
        setText('guest-status', tr(`${von} ist gerade nicht erreichbar. Ich versuche es weiter …`, `${von} can’t be reached right now. Still trying …`));
      }
    }
    if (code === null) {
      await pause(Math.min(warte, 5000));
      continue;
    }
    const guest = neuerGast();
    let antwort;
    try {
      antwort = await guest.answer(code, name, ice);
    } catch (e) {
      if (state.guest === guest) { guest.close(); state.guest = null; }
      if (!aktiv()) return;
      if (e.version) return beitrittEnde(e.message);
      setText('guest-status', `${e.message} ${tr('Neuer Versuch …', 'Trying again …')}`);
      await pause(warte);
      continue;
    }
    if (!aktiv() || state.guest !== guest) return guest.close();
    try {
      await antwortSenden(tisch.id, tisch.schluessel, k.gast, antwort);
    } catch {
      guest.close();
      if (state.guest === guest) state.guest = null;
      if (!aktiv()) return;
      await pause(Math.min(warte, 5000));
      continue;
    }
    state.beitritt = null; // ab hier meldet onGuestStatus
    setText('guest-status', tr(`Verbinde mit ${von} … Seite bitte offen lassen.`, `Connecting to ${von} … please keep this page open.`));
    gastUhrStarten(FRIST_DIENST_MS, von, false);
    beitretenAnzeigen();
    return;
  }
}

// ---------- Gastgeberwechsel (Gastseite) ----------
// Ist der Gastgeber weg und dieses Gerät als Nachfolger bestimmt, übernimmt es den Tisch beim Dienst.
// Der bekommt dabei die Kiste, mit der sich der vorab geschickte Stand öffnen lässt.
async function uebernahmeVersuchen(tisch, epoche, aktiv) {
  const n = state.nachfolgeGast;
  if (!n || n.tischId !== tisch.id || !state.reserve?.fertig || !Number.isInteger(epoche)) return false;
  setText('guest-status', tr('Der Gastgeber ist weg. Du übernimmst gleich den Tisch …', 'The host is gone. You’ll take over the table shortly …'));
  // Der Dienst sagt „zu früh“, solange der alte Gastgeber noch als wartend gilt oder ein Nachfolger mit
  // höherem Rang noch dran ist; dann geduldig weiter versuchen (höchstens ein paar Minuten).
  const bis = Date.now() + 4 * 60000;
  // Ein Geheimnis für alle Versuche: Ging eine Antwort verloren, liefert der Dienst dieselbe noch einmal.
  const geheim = zufallHex();
  while (aktiv() && Date.now() < bis) {
    const reserveText = state.reserve?.fertig ?? null; // vor dem Warten sichern: Verlassen leert es
    let r;
    try {
      r = await tischUebernehmen(tisch.id, n.token, geheim, epoche);
    } catch (e) {
      if (e.code === 'frueh') {
        await pause(Math.min(20000, Math.max(2000, Number(e.daten?.warte) || 5000)));
        // Ist der Gastgeber inzwischen wieder da (oder hat ein anderer übernommen), normal anklopfen.
        try {
          const v = await tischVorschau(tisch.id, tisch.schluessel);
          if (!v.verwaist || v.epoche !== epoche) return false;
        } catch {
          return false;
        }
        continue;
      }
      if (['epoche', 'token'].includes(e.code) || e.art === 'abgelaufen') {
        state.nachfolgeGast = null; // jemand anderes war schneller oder der Tisch ist zu
        state.reserve = null; // gehört zum alten Gastgeber und seinem Schlüssel
        return false;
      }
      await pause(3000);
      continue;
    }
    state.nachfolgeGast = null;
    const neu = { ...tisch, geheim, epoche: r.epoche, ice: r.ice };
    if (!aktiv()) {
      // Inzwischen bewusst gegangen: den übernommenen Tisch nicht verwaist stehen lassen.
      tischSchliessen(neu);
      return true;
    }
    let stand = null;
    try {
      stand = await reserveLesen(reserveText, r.kiste);
    } catch { /* unlesbar: dann ohne Partie weiter (siehe unten) */ }
    state.reserve = null;
    const not = await notStand();
    if (!aktiv()) {
      tischSchliessen(neu);
      return true;
    }
    nachsicht(!stand?.game); // als Gastgeber Abbrüche wieder schnell bemerken
    try {
      await gastgeberWerden(stand ?? not, neu);
    } catch {
      await gastgeberWerden(not, neu);
    }
    return true;
  }
  return false;
}

// Ohne brauchbaren Stand: Tisch ohne Partie weiterführen, die anderen kommen in den Wartebereich.
async function notStand() {
  const ich = (await meinAusweis()).tid;
  const name = cleanName($('gast-name').value) || tr('Gast', 'Guest');
  const names = state.names.slice();
  names[0] = name;
  return { v: 1, altTid: null, rules: state.guestView?.rules ?? state.rules ?? structuredClone(DEFAULT_RULES), names, sitz: [ich, null, null, null], leute: [{ tid: ich, name, rolle: 'platz' }], substituted: [], game: null };
}

// Der bisherige Gastgeber wurde abgelöst: über denselben Link als Gast zurück an den Tisch.
export async function alsGastZurueck(tisch, name) {
  leaveGame(false);
  state.mode = 'local'; // bis das Anklopfen beginnt: kein Gastgeber mehr
  state.nachfolgeGast = null;
  state.reserve = null;
  $('gast-name').value = cleanName(name);
  showScreen('beitreten');
  await einladungUebernehmen(`#${TISCH_KEY}=${tisch.id}.${tisch.schluessel}`, { ausLink: true });
  if (!state.gastAngebot?.dienst) return; // Fehler steht schon da (etwa Tisch aufgelöst)
  setText('guest-status', tr('Ein anderer führt jetzt den Tisch. Du kommst als Gast zurück auf deinen Platz …', 'Someone else runs the table now. You’re coming back as a guest to your seat …'));
  beitreten(cleanName(name) || tr('Gast', 'Guest'));
}

// Beitreten endgültig gescheitert (Tisch aufgelöst, voll, andere Version).
function beitrittEnde(text) {
  state.beitritt = null;
  state.guest?.close();
  state.guest = null;
  state.mode = 'local';
  setText('guest-status', '');
  setText('guest-error', text);
  beitretenAnzeigen();
  wachHalten();
}

// Ohne Dienst: Antwortcode erzeugen und zeigen.
async function antwortVonHand(angebot, name) {
  state.antwortBusy = true;
  $('guest-answer').disabled = true;
  gastUhrStoppen();
  try {
    gastVorbereiten();
    const guest = neuerGast();
    setText('guest-status', tr('Verbindung wird vorbereitet …', 'Preparing the connection …'));
    const code = await guest.answer(angebot.code, name);
    if (state.guest !== guest) return;
    beitretenAnzeigen();
    sitzungMerken({ code: angebot.code, beantwortet: true });
    const von = angebot.host || tr('dem Gastgeber', 'the host');
    setText('beitritt-antwort-text', tr(`Diesen Antwortcode an ${von} zurückschicken – danach hierher zurückkommen und die Seite offen lassen, bis der Tisch erscheint:`, `Send this reply code back to ${von} – then come back here and keep the page open until the table appears:`));
    $('guest-answer-out').value = code;
    $('beitritt-antwort').hidden = false;
    setText('guest-status', '');
    gastUhrStarten(FRIST_HAND_MS, von, true);
    wachHalten();
  } catch (e) {
    state.guest?.close();
    state.guest = null;
    state.mode = 'local';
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
    if (manuell) {
      setText('guest-status', tr(`${von} hat deine Antwort noch nicht übernommen. Frag nach, ob sie angekommen ist. Diese Seite bitte offen lassen.`, `${von} hasn’t taken your reply yet. Ask whether it arrived. Please keep this page open.`));
      return;
    }
    // Mit Dienst: hängt die Verbindung, von vorn anklopfen.
    wiederAnklopfen(tr(`Die Verbindung zu ${von} kommt nicht zustande. Neuer Versuch …`, `The connection to ${von} isn’t coming through. Trying again …`));
  }, 1000);
}

// Tisch des Gastes zu: auch noch gepufferte Ansichten verwerfen, sonst zeichnen sie ihn wieder.
function gastAnsichtWeg() {
  clearTimeout(state.guestTimer);
  state.guestTimer = null;
  state.guestQueue = [];
  state.guestView = null;
  state.tableShown = false;
}

// Mit Tisch-Link von selbst erneut anklopfen (nach Abbruch, Hänger oder Gastgeberwechsel).
let wiederVersuche = 0;
function wiederAnklopfen(text, verzoegerung = 1500) {
  if (!state.gastTisch || state.weggeschickt) return;
  state.guest?.close();
  state.guest = null;
  state.guestVerbunden = false;
  state.guestLost = true;
  wiederVersuche++;
  setText('guest-status', text);
  const name = cleanName($('gast-name').value) || tr('Gast', 'Guest');
  const lauf = {};
  state.beitritt = lauf; // hält „aktiv“, bis der nächste Versuch startet
  beitretenAnzeigen();
  setTimeout(() => {
    if (state.beitritt !== lauf || !state.gastTisch) return;
    state.beitritt = null;
    state.mode = 'guest';
    beitreten(name);
  }, Math.min(20000, verzoegerung * Math.max(1, wiederVersuche)));
}

// ---------- Ablauf der TURN-Zugangsdaten ----------
// Läuft eine Verbindung über das eigene TURN-Relais, trennt Cloudflare sie, wenn die Zugangsdaten
// ablaufen. 30 Minuten vorher erneuert der Gastgeber sie unbemerkt (turnErneuernFuer); nutzt die
// Verbindung das Relais des Gastes, bittet der Gast darum. Nur wenn das 10 Minuten vor dem Ablauf noch
// nicht geklappt hat, gibt es einmal Bescheid; danach kommt der Gast von selbst zurück.
const TURN_ERNEUERN_MS = 30 * 60 * 1000;
const TURN_WARNUNG_MS = 10 * 60 * 1000;
const gewarnt = new WeakSet();
let turnUhr = null;
let turnBitteZeit = 0;

export function turnUhrStarten() {
  if (!turnUhr) turnUhr = setInterval(turnAblaufPruefen, 60 * 1000);
}

async function turnAblaufPruefen() {
  const jetzt = Date.now();
  const vor = (bis, ms) => Number.isFinite(bis) && jetzt >= bis - ms && jetzt < bis;
  const minuten = (bis) => Math.max(1, Math.round((bis - jetzt) / 60000));
  if (state.mode === 'guest' && state.guest?.pc && state.guestVerbunden) {
    const g = state.guest;
    if (vor(g.turnBis, TURN_ERNEUERN_MS) && await ueberEigenesRelais(g.pc)) {
      // Den Gastgeber um frische Zugangsdaten bitten (höchstens alle 5 Minuten).
      if (jetzt - turnBitteZeit > 5 * 60 * 1000) {
        turnBitteZeit = jetzt;
        g.send({ type: 'turn-bitte', bis: g.turnBis });
      }
      if (vor(g.turnBis, TURN_WARNUNG_MS) && !gewarnt.has(g.pc)) {
        gewarnt.add(g.pc);
        netzHinweis(tr(`Deine Verbindung läuft über den TURN-Server. Dessen Zugang endet in etwa ${minuten(g.turnBis)} Minuten, dann wird sie kurz getrennt. Du kommst danach von selbst an deinen Platz zurück.`,
          `Your connection runs via the TURN server. Its access ends in about ${minuten(g.turnBis)} minutes, and the connection will drop briefly. You’ll get back to your seat on your own afterwards.`));
      }
    }
  }
  if (state.mode === 'host' && state.host) {
    for (const [vid, peer] of [...state.host.peers]) {
      if (!peer.open || !vor(peer.turnBis, TURN_ERNEUERN_MS) || !(await ueberEigenesRelais(peer.pc))) continue;
      if (await turnErneuernFuer(vid)) continue;
      if (!vor(peer.turnBis, TURN_WARNUNG_MS) || gewarnt.has(peer.pc)) continue;
      gewarnt.add(peer.pc);
      const name = state.leute.get(state.vidTid.get(vid))?.name ?? tr('einem Gast', 'a guest');
      netzHinweis(tr(`Die Verbindung zu ${name} läuft über den TURN-Server. Dessen Zugang endet in etwa ${minuten(peer.turnBis)} Minuten, dann wird sie kurz getrennt. ${name} kommt danach über denselben Link von selbst zurück; das Spiel wartet so lange.`,
        `The connection to ${name} runs via the TURN server. Its access ends in about ${minuten(peer.turnBis)} minutes, and the connection will drop briefly. ${name} will come back on their own via the same link; the game waits meanwhile.`));
    }
  }
}

export function netzHinweis(text) {
  setText('netz-hinweis-text', text);
  $('netz-hinweis').hidden = false;
}

// ---------- Verbindung des Gastes ----------

export function onGuestStatus(status) {
  if (state.mode !== 'guest') return;
  gastUhrStoppen();
  queueMicrotask(beitretenAnzeigen);
  const von = hostVon();
  if (status === 'verbunden') {
    state.guestVerbunden = true;
    state.guestLost = false;
    wiederVersuche = 0;
    turnUhrStarten();
    wachHalten();
    hallo();
    $('beitritt-antwort').hidden = true;
    setText('guest-status', tr(`✓ Verbunden – einen Moment, ${von} nimmt dich auf …`, `✓ Connected – one moment, ${von} is letting you in …`));
    return;
  }
  const warVerbunden = state.guestVerbunden;
  state.guestLost = true;
  state.guestVerbunden = false;
  if (state.weggeschickt) return;
  if (state.gastTisch) {
    // Mit Tisch-Link: von selbst wieder anklopfen; der Gastgeber erkennt das Gerät am Ausweis.
    if (warVerbunden && (state.guestView || state.guestQueue?.length)) {
      gastAnsichtWeg();
      showScreen('beitreten');
    }
    const ursache = !warVerbunden && state.guest?.angebotNurMdns && !stunServers('stun-gast').length ? ` ${mdnsUrsache(true)}` : '';
    wiederAnklopfen(warVerbunden
      ? tr(`Verbindung zu ${von} getrennt – ich bringe dich wieder an den Tisch …`, `Connection to ${von} lost – getting you back to the table …`)
      : tr(`Die Verbindung zu ${von} kam nicht zustande. Neuer Versuch …${ursache}`, `The connection to ${von} didn’t come through. Trying again …${ursache}`), warVerbunden ? 1500 : 3000);
    return;
  }
  if (warVerbunden) {
    setText('guest-status', tr(`Verbindung zu ${von} getrennt. Für einen Wiedereinstieg eine neue Einladung erbitten.`, `Connection to ${von} lost. Ask for a new invitation to rejoin.`));
    if (state.guestView) renderTable(state.guestView, state.guestView.seat ?? 0, true);
    return;
  }
  const ohneRelay = state.guest?.ohneRelay && !$('turn-gast').value.trim();
  const netz = state.guest?.angebotNurMdns && !stunServers('stun-gast').length ? mdnsUrsache(true) : `${ursachen()}${ohneRelay ? ` ${turnHinweis(true)}` : ''}`;
  meldungSetzen($('guest-status'), tr(`Die Verbindung zu ${von} kam nicht zustande. Hat ${von} inzwischen eine neue Einladung geschickt? Sonst bitte um eine neue.`, `The connection to ${von} didn’t come through. Has ${von} sent a new invitation in the meantime? Otherwise please ask for a new one.`), netz);
  state.guest?.close();
  state.guest = null;
  state.mode = 'local';
  $('beitritt-antwort').hidden = true;
}

// Nach dem Neuladen eines Gast-Tabs: die Einladung aus sessionStorage wiederherstellen.
export function einladungAusSitzung() {
  const d = sitzungLesen();
  if (!d) return false;
  const text = d.tisch && typeof d.tisch.id === 'string' && typeof d.tisch.schluessel === 'string'
    ? `#${TISCH_KEY}=${d.tisch.id}.${d.tisch.schluessel}` : typeof d.code === 'string' ? d.code : '';
  if (!text) return false;
  showScreen('beitreten');
  // Mit Dienst und schon einmal gedrückt: nach dem Neuladen ohne weiteren Druck wieder anklopfen.
  const auto = !!(d.tisch && d.beantwortet && cleanName($('gast-name').value));
  einladungUebernehmen(text, { ausLink: true }).then(() => {
    if (auto && state.gastAngebot?.dienst && !state.guest && !state.beitritt) {
      guestAnswer();
      return;
    }
    if (d.beantwortet && !d.tisch) {
      setText('guest-status', tr('Die Seite wurde neu geladen, deine alte Antwort gilt nicht mehr. Hast du sie schon verschickt? Dann bekommst du vom Gastgeber gleich eine neue Einladung – die öffnen. Sonst hier eine neue Antwort erzeugen und schicken.', 'The page was reloaded, so your old reply no longer works. Already sent it? Then the host will send you a new invitation shortly – open that. Otherwise create a new reply here and send it.'));
    }
  });
  return true;
}

// Erste Nachricht nach dem Verbinden: Ausweis (Unterschrift nur für diesen Gastgeber und Tisch).
async function hallo() {
  const g = state.guest;
  if (!g?.hostFp) return; // ohne Fingerabdruck wäre die Unterschrift an keinen Gastgeber gebunden
  try {
    const a = await meinAusweis();
    const sig = await unterschreiben(ausweisText(state.gastTisch?.id ?? '', g?.hostFp));
    if (state.guest === g) g.send({ type: 'hallo', tid: a.tid, pub: a.pub, name: cleanName($('gast-name').value), sig });
  } catch {
    setText('guest-error', tr('Dieser Browser kann sich nicht ausweisen (WebCrypto fehlt). Bitte einen aktuellen Browser nehmen.', 'This browser cannot identify itself (WebCrypto missing). Please use a current browser.'));
  }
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
  // Neue Runde oder umgesetzt (anderer Platz, zuschauen): Animationen neu beginnen.
  if ((state.guestView?.phase === 'fertig' && view.phase !== 'fertig') || (state.guestView && state.guestView.seat !== view.seat)) resetAni();
  // Statistik des Gastes: nur beim Wechsel nach „fertig“, Zuschauer (Platz null) zählen nicht.
  if (state.guestView && state.guestView.phase !== 'fertig' && view.phase === 'fertig' && state.guestView.seat === view.seat) {
    rundeVermerken(view, zaehlenderPlatz('guest', null, view.seat));
    statistikAnzeigen();
  }
  state.guestView = view;
  try {
    if (!state.tableShown) {
      state.tableShown = true;
      if (!state.gastTisch) amTischMerken(hostVon()); // ohne Dienst: Hinweis nach einem Neuladen
      nachsicht(false); // am Tisch gilt die kurze Frist wie beim Gastgeber
      resetAni();
      showScreen('tisch'); // nur beim ersten Mal, damit die Hilfe offen bleiben kann
      leuteAnzeigen();
    }
    renderTable(view, view.seat ?? 0, true); // Zuschauer sehen den Tisch von Platz 1 aus
  } catch (e) {
    setStatus(tr(`Anzeige fehlgeschlagen: ${e.message}`, `Display failed: ${e.message}`));
  }
}

// Liste vom Gastgeber streng prüfen; null, wenn unbrauchbar.
function tischbuchPruefen(msg) {
  if (!Array.isArray(msg.leute) || msg.leute.length > 110 || !Array.isArray(msg.bots) || msg.bots.length > 4) return null;
  const platzOk = (p) => Number.isInteger(p) && p >= 0 && p < 4;
  const leute = [];
  for (const x of msg.leute) {
    if (!x || typeof x.t !== 'string' || !TID_MUSTER.test(x.t) || typeof x.n !== 'string' || !['p', 'z'].includes(x.r)) return null;
    if (x.r === 'p' && !platzOk(x.p)) return null;
    leute.push({ t: x.t, n: cleanName(x.n) || '?', r: x.r, ...(x.r === 'p' ? { p: x.p } : {}), ...(x.w ? { w: 1 } : {}), ...(x.g ? { g: 1 } : {}) });
  }
  const bots = [];
  for (const b of msg.bots) {
    if (!b || !platzOk(b.p) || typeof b.n !== 'string') return null;
    bots.push({ p: b.p, n: cleanName(b.n) || 'Bot' });
  }
  const du = msg.du;
  if (!du || !['p', 'z', 'w'].includes(du.r) || (du.r === 'p' && !platzOk(du.p))) return null;
  return { leute, bots, du: { t: typeof du.t === 'string' ? du.t : '', r: du.r, ...(du.r === 'p' ? { p: du.p } : {}) } };
}

// Vor dem Tisch: was der Gast gerade ist (Wartebereich, Platz, Zuschauer).
function gastStandZeigen() {
  const tb = state.tischbuch;
  if (!tb || state.tableShown) return;
  const von = hostVon();
  const gg = tb.leute.find((x) => x.g);
  if (tb.du.r === 'w') {
    setText('guest-status', tr(`Du bist im Wartebereich. ${von} setzt dich gleich an einen Platz oder lässt dich zuschauen.`, `You’re in the waiting area. ${von} will seat you shortly or let you watch.`));
    setText('guest-uhr', ''); // wer sonst da ist, erfährt man erst am Tisch
    return;
  } else if (tb.du.r === 'z') {
    setText('guest-status', tr(`✓ Du schaust zu. Warte, bis ${von} austeilt … Seite offen lassen.`, `✓ You’re watching. Waiting for ${von} to deal … Keep this page open.`));
  } else {
    const partner = gg?.r === 'p' && (gg.p + 2) % 4 === tb.du.p;
    const wie = !gg || gg.r !== 'p' ? tr('Du spielst mit.', 'You’re playing.') : partner ? tr(`Du spielst mit – als Partner von ${von}.`, `You’re playing – as ${von}’s partner.`) : tr(`Du spielst mit – als Gegner von ${von}.`, `You’re playing – as ${von}’s opponent.`);
    setText('guest-status', `✓ ${wie} ${tr(`Warte, bis ${von} austeilt … Seite offen lassen, nicht wegwischen.`, `Waiting for ${von} to deal … Keep this page open, don’t swipe it away.`)}`);
  }
  const amTisch = [0, 1, 2, 3].map((i) => tb.leute.find((x) => x.r === 'p' && x.p === i)?.n ?? tb.bots.find((b) => b.p === i)?.n).filter(Boolean);
  setText('guest-uhr', tr(`Am Tisch: ${amTisch.join(', ')}`, `At the table: ${amTisch.join(', ')}`));
}

function weggeschickt(grund) {
  const von = hostVon();
  state.weggeschickt = true;
  state.beitritt = null;
  state.nachfolgeGast = null;
  state.reserve = null;
  state.guest?.close();
  state.guest = null;
  gastAnsichtWeg();
  state.mode = 'local';
  state.tischbuch = null;
  sitzungMerken(null);
  showScreen('beitreten');
  setText('guest-status', '');
  setText('guest-uhr', '');
  setText('guest-error', grund === 'voll' ? tr('Der Tisch ist voll.', 'The table is full.')
    : grund === 'doppelt' ? tr('Dieser Tisch ist in einem anderen Tab oder Fenster geöffnet. Dort geht es weiter.', 'This table is open in another tab or window. Carry on there.')
    : grund === 'gesperrt' ? tr(`${von} hat dich von diesem Tisch ausgeschlossen.`, `${von} has blocked you from this table.`)
    : grund === 'selbst' ? tr('Das ist dein eigener Tisch – der Link ist für die anderen.', 'This is your own table – the link is for the others.')
      : grund === 'ausweis' ? tr('Dein Gerät konnte sich nicht ausweisen. Bitte die Seite neu laden und den Link noch einmal öffnen.', 'Your device could not identify itself. Please reload the page and open the link again.')
        : tr(`${von} hat dich nicht an den Tisch gelassen.`, `${von} didn’t let you join the table.`));
  beitretenAnzeigen();
  leuteAnzeigen();
  wachHalten();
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
  } else if (msg.type === 'tischbuch') {
    const tb = tischbuchPruefen(msg);
    if (!tb) return;
    state.tischbuch = tb;
    gastStandZeigen();
    leuteAnzeigen();
    // Vom Platz in den Wartebereich zurück (kommt praktisch nicht vor): Tisch verlassen, warten.
    if (tb.du.r === 'w' && (state.tableShown || state.guestQueue?.length)) {
      gastAnsichtWeg();
      showScreen('beitreten');
      gastStandZeigen();
    }
  } else if (msg.type === 'wechsel') {
    // Der Gastgeber steht auf und übergibt: gleich wieder anklopfen (dann beim Nachfolger oder als dieser).
    if (state.gastTisch && !state.weggeschickt) {
      if (state.guestView || state.guestQueue?.length) {
        gastAnsichtWeg();
        showScreen('beitreten');
      }
      wiederVersuche = 0;
      wiederAnklopfen(tr('Der Gastgeber ist aufgestanden – es geht gleich weiter …', 'The host has left – carrying on in a moment …'), 600);
    }
  } else if (msg.type === 'nachfolge') {
    // Dieses Gerät soll bei einem Ausfall den Tisch übernehmen (Rang 0–2) – oder nicht mehr.
    state.reserve = null; // neues Zeichen (oder keins): ein alter Stand passt nicht mehr dazu
    if (msg.token === null) state.nachfolgeGast = null;
    else if (typeof msg.token === 'string' && /^[0-9a-f]{32}$/.test(msg.token) && [0, 1, 2].includes(msg.rang) && state.gastTisch) {
      state.nachfolgeGast = { tischId: state.gastTisch.id, token: msg.token, rang: msg.rang };
    }
  } else if (msg.type === 'reserve') {
    if (state.nachfolgeGast) (state.reserve ??= new ReserveSammler()).nimm(msg);
  } else if (msg.type === 'link') {
    // Neuer Tisch-Link vom Gastgeber: für einen Wiedereinstieg merken.
    if (typeof msg.id === 'string' && typeof msg.schluessel === 'string' && tischAusText(`#${TISCH_KEY}=${msg.id}.${msg.schluessel}`)) {
      state.gastTisch = { id: msg.id, schluessel: msg.schluessel };
      sitzungMerken({ tisch: state.gastTisch, beantwortet: true });
    }
  } else if (msg.type === 'weg') {
    weggeschickt(typeof msg.grund === 'string' ? msg.grund : 'weg');
  } else if (msg.type === 'spruch') {
    // Auch vom Gastgeber nur Kennungen aus der festen Liste annehmen und drosseln.
    if (Number.isInteger(msg.seat) && msg.seat >= 0 && msg.seat < 4 && SPRUECHE.includes(msg.id)
      && state.guestView && spruchErlaubt(msg.seat, 1000)) zeigeSpruch(msg.seat, msg.id);
  } else if (msg.type === 'chat') {
    const text = cleanChat(msg.text);
    if (Number.isInteger(msg.seat) && msg.seat >= 0 && msg.seat < 4 && text && state.guestView && chatErlaubt(msg.seat, 300)) zeigeChat(msg.seat, text);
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
