// Tisch besetzen, Einladungen, Zuschauer und Beitreten über das Netz. Alle Texte über textContent (kein innerHTML).
import { Game, checkView } from './engine.js';
import { ERSTER_ZUSCHAUER, Guest, Host, LINK_KEY, MAX_PLATZ, STUN_MUSTER, cleanChat, nurLokal } from './net.js';
import { Klang } from './klang.js';
import { qrSvg } from './qr.js';
import { SPRUECHE } from './sprache.js';
import { $, button, el, partyVisible, setText, showScreen, state, zurueckZumTisch } from './ui-basis.js';
import { apply, refresh } from './ui-spiellauf.js';
import { SPRUCH_ABSTAND, chatErlaubt, sprichAmTisch, spruchErlaubt, zeigeChat, zeigeSpruch } from './ui-gespraech.js';
import { renderTable, resetAni, setStatus } from './ui-tisch.js';
import { leaveGame, wachHalten } from './app.js';
import { rundeVermerken, zaehlenderPlatz } from './statistik.js';
import { statistikAnzeigen } from './ui-statistik.js';

// ---------- Tisch besetzen ----------

export function setMode(mode) {
  if (partyVisible() && mode !== state.mode) {
    setText('lobby-error', 'Erst aufstehen (Partie verlassen), dann die Spielart wechseln.');
    return;
  }
  if (mode === 'local' && state.mode === 'host' && (state.host?.size ?? 0) > 0) {
    if (!window.confirm('Die offenen Einladungen und Verbindungen verwerfen?')) return;
    state.host.closeAll();
    state.host = null;
    state.inviteSeat = null;
  }
  state.mode = mode;
  setText('lobby-error', '');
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

export function seatStatus(i) {
  if (state.mode !== 'host' || i === 0) return null;
  const t = state.seatTypes[i];
  if (state.host?.isPending(i)) return { text: t === 'bot' ? 'Bot spielt, Einladung offen' : 'Einladung offen', ok: false };
  if (t === 'bot') return { text: 'Bot spielt', ok: true };
  if (state.host?.isOpen(i)) return { text: 'verbunden!', ok: true };
  return { text: state.host?.isPending(i) ? 'Einladung offen' : 'noch nicht eingeladen', ok: false };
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
    name.setAttribute('aria-label', `Name Platz ${i + 1}`);
    name.disabled = partyVisible(); // die laufende Partie hat ihre Namen schon
    name.addEventListener('input', () => {
      state.names[i] = name.value.trim() || `Platz ${i + 1}`;
    });
    deckel.append(name);
    const sub = el('span', 'deckel-zeile', i === 0 ? 'das bist du' : i === 2 ? 'dein Partner' : 'Gegner');
    deckel.append(sub);
    box.append(deckel);

    if (i > 0) {
      const type = document.createElement('select');
      type.setAttribute('aria-label', `Wer spielt auf Platz ${i + 1}?`);
      if (state.mode === 'host') type.append(new Option('Mitspieler', 'remote'), new Option('Bot', 'bot'));
      else type.append(new Option('Bot', 'bot'), new Option('Mensch an diesem Gerät', 'human'));
      type.value = state.seatTypes[i];
      type.addEventListener('change', () => changeSeatType(i, type));
      box.append(type);

      // Seitlich Sitzende können vor Spielbeginn mit dem Partnerplatz tauschen.
      if (i !== 2 && !partyVisible()) {
        const t = button('kreide-knopf tausch-knopf', 'als Partner', () => tauscheSitze(i, 2));
        t.setAttribute('aria-label', `${state.names[i]} wird dein Partner (tauscht mit ${state.names[2]})`);
        box.append(t);
      }
      const st = seatStatus(i);
      if (st) {
        box.append(el('span', `deckel-status${st.ok ? ' ok' : ''}`, st.text));
        const canInvite = state.seatTypes[i] === 'remote' || state.substituted.has(i);
        if (canInvite && !state.host?.isOpen(i)) {
          box.append(button('kreide-knopf', state.host?.isPending(i) ? 'Neu einladen' : 'Einladen', () => startInvite(i)));
        }
      }
    }
  }
  zuschauerAnzeigen();
}

export function changeSeatType(i, select) {
  if (state.mode === 'host' && partyVisible() && select.value === 'remote' && !state.host?.isOpen(i)) {
    select.value = state.seatTypes[i];
    setText('lobby-error', 'Während einer Partie kann ein Mitspieler nur über eine bestehende Verbindung einsteigen.');
    return;
  }
  state.seatTypes[i] = select.value;
  if (select.value === 'bot') {
    state.host?.closeSeat(i);
    if (state.inviteSeat === i) {
      state.inviteSeat = null;
      $('einladung').hidden = true;
    }
  }
  buildSeatPlan();
  if (state.game) refresh(); // Zug neu bewerten, falls der Platz gerade dran ist
}

// Getrennte Gäste übernehmen Bots, bevor eine Runde weiterläuft.
export function substituteDisconnected() {
  if (state.mode !== 'host') return;
  for (let seat = 1; seat < 4; seat++) {
    if (state.seatTypes[seat] === 'remote' && !state.host?.isOpen(seat)) {
      state.seatTypes[seat] = 'bot';
      state.substituted.add(seat);
    }
  }
}

// Tisch besetzen während einer laufenden Partie (Gastgeber holt einen Mitspieler zurück).
export function refreshSeatingScreen() {
  const running = partyVisible();
  $('austeilen').textContent = running ? 'Zurück an den Tisch' : 'Austeilen!';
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
    setText('lobby-error', `Noch nicht verbunden: ${missing.join(', ')}. Einladen oder den Platz einem Bot geben.`);
    return;
  }
  setText('lobby-error', '');
  state.guest?.close(); // eine alte Gastverbindung darf nicht weiterlaufen
  state.guest = null;
  state.mode = 'host';
  state.game = new Game(state.rules, state.names, { dealer: 3 });
  resetAni();
  showScreen('tisch');
  refresh();
}

// ---------- Einladungen (Gastgeber) ----------

// Der Code steht hinter „#“: Dieser Teil der Adresse wird nie an den Webserver geschickt.
export function einladungsLink(code) {
  return `${location.origin}${location.pathname}#${LINK_KEY}=${code}`;
}

export function stunServers(inputId) {
  const url = $(inputId).value.trim();
  return url && STUN_MUSTER.test(url) ? [{ urls: url }] : [];
}

export async function startInvite(seat) {
  if (state.inviteBusy) return; // Doppelklick: erst die laufende Einladung fertig erzeugen
  setText('lobby-error', '');
  if (!state.host) {
    state.host = new Host({ iceServers: [], onMessage: onHostMessage, onStatus: onHostStatus });
  }
  const host = state.host;
  host.iceServers = stunServers('stun'); // bei jeder Einladung neu, damit ein geleertes Feld sofort wirkt
  state.inviteBusy = true;
  setText('lobby-error', 'Einladung wird erzeugt …');
  try {
    const code = await host.createInvite(seat);
    if (state.host !== host) return; // inzwischen verlassen
    setText('lobby-error', '');
    state.inviteSeat = seat;
    setText('einladung-titel', seat >= ERSTER_ZUSCHAUER ? 'Einladung für einen Zuschauer' : `Einladung für ${state.names[seat]}`);
    $('invite-code').value = einladungsLink(code);
    // Ohne STUN stehen nur lokale Adressen im Code: Das klappt nur im selben Netz.
    const lokal = await nurLokal(code, 'offer');
    if (state.host !== host) return;
    $('invite-hinweis').hidden = !lokal;
    const mitStun = stunServers('stun').length > 0;
    setText('invite-hinweis', !lokal ? '' : mitStun
      ? 'Hinweis: Der STUN-Server war nicht erreichbar. Dieser Link funktioniert deshalb nur im selben WLAN. Netz prüfen oder unten einen anderen STUN-Server eintragen und neu einladen.'
      : 'Hinweis: Ohne STUN-Server funktioniert dieser Link nur, wenn der Mitspieler im selben WLAN ist.');
    $('answer-code').value = '';
    $('einladung').hidden = false;
    buildSeatPlan();
    wachHalten();
    $('einladung').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) {
    if (state.host === host && !e.stale) setText('lobby-error', e.message);
  } finally {
    state.inviteBusy = false;
  }
}

// Der Antwortcode nennt seinen Platz, daher ist es egal, welche Einladung gerade angezeigt wird.
export async function applyAnswer() {
  if (!state.host) return setText('lobby-error', 'Erst eine Einladung erzeugen.');
  try {
    const { seat, name, nurMdns } = await state.host.acceptAnswer($('answer-code').value.trim());
    state.nurMdns ??= {};
    state.nurMdns[seat] = nurMdns;
    // Der Gast nennt seinen Namen selbst; in einer laufenden Partie bleiben die Namen fest.
    if (seat >= ERSTER_ZUSCHAUER) state.zuschauer[seat] = { name: name || 'Zuschauer', verbunden: false };
    else if (name && !partyVisible()) state.names[seat] = name;
    setText('lobby-error', `Antwort von ${platzName(seat)} übernommen – die Verbindung wird aufgebaut …`);
    $('answer-code').value = '';
  } catch (e) {
    setText('lobby-error', e.message);
  }
  buildSeatPlan();
}

// ---------- Zuschauer (Plätze 4–6) ----------
// Zuschauer bekommen die Sicht ohne Handkarten (view(null)) und können nichts spielen.

export function platzName(seat) {
  return seat >= ERSTER_ZUSCHAUER ? (state.zuschauer[seat]?.name ?? 'Zuschauer') : state.names[seat];
}

export function freierZuschauerPlatz() {
  for (let s = ERSTER_ZUSCHAUER; s <= MAX_PLATZ; s++) {
    if (!state.zuschauer[s] && !state.host?.isPending(s) && !state.host?.isOpen(s)) return s;
  }
  return null;
}

export function zuschauerStatus(seat, status) {
  if (state.inviteSeat === seat) {
    state.inviteSeat = null;
    $('einladung').hidden = true;
    setText('lobby-error', status === 'verbunden' ? '' : `Die Verbindung zum Zuschauer ist nicht zustande gekommen. ${URSACHEN}`);
  }
  if (status === 'verbunden') {
    state.zuschauer[seat] ??= { name: 'Zuschauer' };
    state.zuschauer[seat].verbunden = true;
    if (state.game) state.host.send(seat, { type: 'view', view: state.game.view(null) });
  } else {
    delete state.zuschauer[seat];
  }
  zuschauerAnzeigen();
}

export function zuschauerAnzeigen() {
  const teil = $('zuschauer-teil');
  teil.hidden = state.mode !== 'host';
  if (teil.hidden) return;
  const namen = Object.values(state.zuschauer).filter((z) => z.verbunden).map((z) => z.name);
  setText('zuschauer-liste', namen.length ? `Zuschauer: ${namen.join(', ')}` : 'Noch keine Zuschauer.');
  $('zuschauer-einladen').disabled = freierZuschauerPlatz() === null;
}

// Plätze tauschen, solange keine Partie läuft (z. B. wer mit wem zusammenspielt).
export function tauscheSitze(a, b) {
  if (partyVisible() || a === 0 || b === 0) return;
  [state.names[a], state.names[b]] = [state.names[b], state.names[a]];
  [state.seatTypes[a], state.seatTypes[b]] = [state.seatTypes[b], state.seatTypes[a]];
  state.host?.tauscheSitze(a, b);
  if (state.inviteSeat === a) state.inviteSeat = b;
  else if (state.inviteSeat === b) state.inviteSeat = a;
  if (state.inviteSeat !== null) setText('einladung-titel', `Einladung für ${platzName(state.inviteSeat)}`);
  buildSeatPlan();
}

// Typische Gründe, warum eine Direktverbindung nicht zustande kommt (für Gastgeber und Gast).
// Haben beide Seiten nur mDNS-Adressen ausgetauscht, ist die wahrscheinlichste Ursache der Router.
export const MDNS_URSACHE = 'Die Geräte haben nur verdeckte WLAN-Adressen (mDNS) ausgetauscht und sich darüber nicht gefunden. Viele Router lassen das zwischen zwei Geräten nicht durch (Mesh, Gastnetz, „Geräte voneinander abschirmen“). Abhilfe: unten bei „Verbindung über das Internet“ einen STUN-Server eintragen (voreingestellt: stun:stun.cloudflare.com:3478) und neu einladen. Am Handy die Mucken-Seite bis zum Austeilen möglichst nicht verlassen.';
export const URSACHEN = 'Häufige Ursachen: nicht im selben WLAN (dann brauchen beide Seiten denselben STUN-Server) · Gäste-WLAN, in dem sich die Geräte nicht sehen · beide im Mobilfunknetz (ohne Relay-Server klappt das oft nicht).';

// Verbindungsstatus eines Gastes. Bricht während einer Partie ein Gast ab, übernimmt ein Bot.
export function onHostStatus(seat, status) {
  if (state.mode !== 'host') return;
  if (seat >= ERSTER_ZUSCHAUER) return zuschauerStatus(seat, status);
  if (state.inviteSeat === seat) {
    state.inviteSeat = null;
    $('einladung').hidden = true;
    setText('lobby-error', status === 'verbunden'
      ? ''
      : `Die Verbindung zu ${state.names[seat]} ist nicht zustande gekommen. ${state.nurMdns?.[seat] ? MDNS_URSACHE : `${URSACHEN} Bitte neu einladen.`}`);
  }
  if (state.game) {
    if (status === 'getrennt' && state.seatTypes[seat] === 'remote') {
      state.seatTypes[seat] = 'bot'; // gilt auch nach Rundenende, damit die nächste Runde nicht hängt
      state.substituted.add(seat);
      if (state.game.phase !== 'fertig') {
        state.game.history.push({ type: 'info', text: `${state.names[seat]} ist weg. Ein Bot übernimmt den Platz.` });
        refresh();
      }
    } else if (status === 'verbunden' && state.substituted.has(seat)) {
      state.seatTypes[seat] = 'remote';
      state.substituted.delete(seat);
      state.game.history.push({ type: 'info', text: `${state.names[seat]} ist wieder da.` });
      refresh();
    }
  }
  buildSeatPlan();
}

export function onHostMessage(seat, msg) {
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

export async function copyField(id, okTarget) {
  const text = $(id).value;
  try {
    await navigator.clipboard.writeText(text);
    setText(okTarget, 'Kopiert.');
  } catch {
    $(id).select();
    setText(okTarget, 'Bitte von Hand kopieren (Text ist markiert).');
  }
}

export async function shareField(id, errTarget) {
  try {
    const wert = $(id).value;
    const istLink = wert.includes(`#${LINK_KEY}=`);
    await navigator.share(istLink ? { title: 'Mucken', text: 'Komm an den Mucken-Tisch:', url: wert } : { text: wert });
  } catch (e) {
    if (e?.name !== 'AbortError') setText(errTarget, 'Teilen hat nicht geklappt. Bitte kopieren.');
  }
}

// QR-Code des Einladungslinks, groß über der Seite.
export function zeigeQr() {
  const link = $('invite-code').value;
  if (!link) return;
  try {
    $('qr-bild').replaceChildren(qrSvg(link, { ecc: 'L', label: 'QR-Code des Einladungslinks' }));
  } catch (e) {
    setText('lobby-error', `QR-Code geht nicht: ${e.message}`);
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

export async function guestAnswer() {
  setText('guest-status', '');
  setText('guest-error', '');
  if (state.game || (state.host?.size ?? 0) > 0) return setText('guest-error', 'Erst die eigene Partie bzw. die offenen Einladungen beenden.');
  try {
    state.guest?.close();
    state.guest = new Guest({ iceServers: stunServers('stun-gast'), onMessage: onGuestMessage, onStatus: onGuestStatus });
    state.mode = 'guest';
    state.tableShown = false;
    state.guestView = null;
    state.guestLost = false;
    resetAni();
    state.guestVerbunden = false;
    const code = await state.guest.answer($('offer-code').value.trim(), $('gast-name').value);
    $('guest-answer-out').value = code;
    $('beitritt-antwort').hidden = false;
    setText('guest-status', 'Antwortcode an den Gastgeber schicken. Sobald ausgeteilt wird, geht der Tisch auf.');
    wachHalten();
  } catch (e) {
    setText('guest-error', e.message);
  }
}

export function onGuestStatus(status) {
  if (state.mode !== 'guest') return;
  if (status === 'verbunden') {
    state.guestVerbunden = true;
    wachHalten();
    setText('guest-status', 'Verbunden! Warte, bis der Gastgeber austeilt … Tipp: Seite offen lassen, nicht wegwischen.');
  } else {
    state.guestLost = true;
    setText('guest-status', state.guestVerbunden
      ? 'Verbindung zum Gastgeber getrennt. Für einen Wiedereinstieg eine neue Einladung erbitten.'
      : `Die Verbindung ist nicht zustande gekommen. ${state.guest?.angebotNurMdns && !stunServers('stun-gast').length ? MDNS_URSACHE.replace('unten bei „Verbindung über das Internet“ einen STUN-Server eintragen (voreingestellt: stun:stun.cloudflare.com:3478) und neu einladen', 'den Gastgeber bitten, einen STUN-Server einzutragen und neu einzuladen') : URSACHEN} Bitte um eine neue Einladung.`);
    if (state.guestView) renderTable(state.guestView, state.guestView.seat ?? 0, true);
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
      resetAni();
      showScreen('tisch'); // nur beim ersten Mal, damit die Hilfe offen bleiben kann
    }
    renderTable(view, view.seat ?? 0, true); // Zuschauer sehen den Tisch von Platz 1 aus
  } catch (e) {
    setStatus(`Anzeige fehlgeschlagen: ${e.message}`);
  }
}

export function onGuestMessage(msg) {
  if (state.mode !== 'guest') return; // alte Verbindung nach Moduswechsel ignorieren
  if (msg.type === 'view') {
    let view;
    try {
      view = checkView(msg.view); // Host-Nachricht vor der Anzeige prüfen
    } catch (e) {
      setText('guest-error', `Fehlerhafte Nachricht vom Gastgeber verworfen: ${e.message}`);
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
  } else if (msg.type === 'error' && typeof msg.text === 'string') {
    // Höchstens ein Fehlerton je 300 ms, damit eine Flut von Fehlermeldungen nichts lahmlegt.
    const jetzt = performance.now();
    if (jetzt - (state.guestFehlerTon ?? -1e9) > 300) {
      state.guestFehlerTon = jetzt;
      Klang.play('nein');
    }
    setStatus(msg.text.slice(0, 200));
  }
}
