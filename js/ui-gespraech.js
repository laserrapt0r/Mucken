// Sprüche und Chat am Tisch. Alle Texte über textContent (kein innerHTML).
import { cleanChat } from './net.js';
import { SPRUECHE, spruchText } from './sprache.js';
import { $, SWEEP_DELAY_MS, button, el, state } from './ui-basis.js';
import { humanCount } from './ui-spiellauf.js';
import { rerender } from './app.js';
import { anGaeste as anAlle } from './ui-leute.js';
import { tr } from './i18n.js';

// ---------- Sprüche am Tisch ----------
// Nur feste Sprüche aus sprache.js; über das Netz geht allein die Kennung.

export const SPRUCH_DAUER = 3500;
export const SPRUCH_ABSTAND = 2500;

export function spruchErlaubt(seat, abstand) {
  const jetzt = performance.now();
  if (jetzt - state.spruchZuletzt[seat] < abstand) return false;
  state.spruchZuletzt[seat] = jetzt;
  return true;
}

export function zeigeSpruch(seat, id, text = null) {
  const eigener = seat === eigenerSpruchSitz();
  if (!state.opt.chat && !eigener && !(state.seatTypes?.[seat] === 'bot' && state.mode !== 'guest')) return; // ausgeblendet
  const alt = state.sprueche[seat];
  if (alt) clearTimeout(alt.timer);
  const timer = setTimeout(() => {
    if (state.sprueche[seat]?.timer !== timer) return;
    state.sprueche[seat] = null;
    rerender();
  }, SPRUCH_DAUER);
  state.sprueche[seat] = { id, text, timer };
  rerender();
}

// Gastgeber: Spruch oder Chat an alle verbundenen Gäste weitergeben.
export function anGaeste(msg) {
  anAlle(msg); // Mitspieler und Zuschauer; Geräte ohne Ausweis und der Wartebereich hören nicht mit
}

// ---------- Chat (nur beim Spiel über das Netz) ----------
// Freier Text, aber nur als reiner Text (textContent), höchstens 140 Zeichen, gedrosselt.
// Der Gastgeber prüft und verteilt; Gäste prüfen erneut.

export const CHAT_ABSTAND = 1000;
export const CHAT_MAX_ZEILEN = 30;

export function chatAktiv() {
  return state.mode === 'guest' ? !!state.guestView : state.mode === 'host' && !!state.game;
}

export function chatErlaubt(seat, abstand = CHAT_ABSTAND) {
  const jetzt = performance.now();
  state.chatZuletzt ??= [-1e9, -1e9, -1e9, -1e9];
  if (jetzt - state.chatZuletzt[seat] < abstand) return false;
  state.chatZuletzt[seat] = jetzt;
  return true;
}

export function chatSenden() {
  const text = cleanChat($('chat-eingabe').value);
  if (!text || !chatAktiv()) return;
  if (state.mode === 'guest') {
    const jetzt = performance.now();
    if (!state.guest || jetzt - (state.chatGesendet ?? -1e9) < CHAT_ABSTAND) return;
    state.chatGesendet = jetzt;
    state.guest.send({ type: 'chat', text }); // erscheint, wenn der Gastgeber sie verteilt
  } else {
    if (!chatErlaubt(0)) return;
    zeigeChat(0, text);
  }
  $('chat-eingabe').value = '';
}

export function zeigeChat(seat, text) {
  anGaeste({ type: 'chat', seat, text });
  const names = state.mode === 'guest' ? state.guestView?.names : state.game?.names;
  const eigener = seat === eigenerSpruchSitz();
  if (!state.opt.chat && !eigener) return;
  state.chatLog.push({ seat, name: names?.[seat] ?? tr(`Platz ${seat + 1}`, `Seat ${seat + 1}`), text });
  if (state.chatLog.length > CHAT_MAX_ZEILEN) state.chatLog.splice(0, state.chatLog.length - CHAT_MAX_ZEILEN);
  if (!eigener && !$('spruch-menue').open) $('spruch-knopf').classList.add('ungelesen');
  chatAnzeigen();
  zeigeSpruch(seat, null, text.length > 60 ? `${text.slice(0, 58)}…` : text); // ganz steht er im Chat-Verlauf
}

export function chatAnzeigen() {
  const an = chatAktiv();
  const zuschauer = state.mode === 'guest' && state.guestView?.seat === null;
  $('chat-teil').hidden = !an;
  $('spruch-knopf').textContent = zuschauer ? 'Chat' : an ? tr('Sagen', 'Say') : tr('Spruch', 'Quip');
  $('chat-eingabe').parentElement.hidden = zuschauer; // Zuschauer lesen nur mit
  $('spruch-liste').hidden = zuschauer;
  if (!an) return;
  $('chat-verlauf').replaceChildren(...state.chatLog.map((z) => {
    const li = el('li', 'chat-zeile-text');
    li.append(el('b', '', `${z.name}: `), z.text);
    return li;
  }));
  $('chat-verlauf').scrollTop = $('chat-verlauf').scrollHeight;
}

export function loescheSprueche() {
  for (const s of state.sprueche) if (s) clearTimeout(s.timer);
  state.sprueche = [null, null, null, null];
  state.spruchZuletzt = [-1e9, -1e9, -1e9, -1e9];
  state.spruchStand = null;
  state.chatLog = [];
  state.srStich = null;
  state.chatZuletzt = null;
  $('spruch-knopf').classList.remove('ungelesen');
}

// Wer spricht am eigenen Gerät? Gastgeber: sein Platz (null, wenn er zuschaut); Ein-Gerät: wer gerade die Karten sieht.
export function eigenerSpruchSitz() {
  if (state.mode === 'guest') return state.guestView?.seat ?? null;
  if (!state.game) return null;
  if (state.mode === 'host') return state.meinPlatz;
  if (humanCount() <= 1) return state.localTypes.indexOf('human');
  return state.revealed ?? null;
}

export function sagSpruch(id) {
  $('spruch-menue').open = false;
  const seat = eigenerSpruchSitz();
  if (seat === null || seat < 0 || !SPRUECHE.includes(id)) return;
  if (state.mode === 'guest') {
    const jetzt = performance.now();
    if (!state.guest || jetzt - (state.spruchGesendet ?? -1e9) < SPRUCH_ABSTAND) return;
    state.spruchGesendet = jetzt;
    state.guest.send({ type: 'spruch', id }); // erscheint, wenn der Gastgeber ihn zurückschickt
    return;
  }
  if (spruchErlaubt(seat, SPRUCH_ABSTAND)) sprichAmTisch(seat, id);
}

// Spruch zeigen und als Gastgeber an alle Gäste geben.
export function sprichAmTisch(seat, id) {
  anGaeste({ type: 'spruch', seat, id });
  zeigeSpruch(seat, id);
}

export function fuelleSpruchMenue() {
  $('spruch-liste').replaceChildren(...SPRUECHE.map((id) => button('brett brett-mini', spruchText(id), () => sagSpruch(id))));
}

// Bots reden gelegentlich: bei eigenem Kontra und am Rundenende. Zufall reicht hier,
// es ist nur Beiwerk.
// Wirklich Schneider gespielt? res.erreicht zählt auch die angesagte Stufe mit, die reicht hier nicht.
function schneiderGemacht(res) {
  const r = state.game?.rules;
  if (!r?.schneider?.enabled) return false;
  const v = 1 - res.winner;
  // wie engine.js: Beim Muss-Spiel (60 Augen reichen) sind die Gegner schon mit 30 Augen schneiderfrei.
  const muss = res.pflicht && r.pflicht?.gleichstand === 'spieler' && res.winner === res.declarerTeam;
  return res.tricks?.[v] === 0 || res.points[v] <= (muss ? 29 : 30);
}

export function botSprueche(g) {
  if (!g) return;
  const vorher = state.spruchStand;
  const jetzt = { partie: g, stufe: g.kontra.stufe, fertig: g.phase === 'fertig' };
  state.spruchStand = jetzt;
  if (!vorher || vorher.partie !== g) return;
  const istBot = (s) => state.seatTypes[s] === 'bot';
  // „Da geb ich Kontra!“ passt nur zum ersten Kontra, nicht zu den Erwiderungen darauf.
  if (jetzt.stufe > vorher.stufe && jetzt.stufe === 1) {
    const wer = g.kontra.wer[g.kontra.wer.length - 1];
    if (istBot(wer) && Math.random() < 0.6) botSagt(wer, 'kontra', 400);
  }
  const res = g.result;
  if (jetzt.fertig && !vorher.fertig && res && !res.ungewertet) {
    const bots = [0, 1, 2, 3].filter(istBot);
    if (!bots.length) return;
    const wer = bots[Math.floor(Math.random() * bots.length)];
    const gewonnen = wer % 2 === res.winner;
    let id = null;
    if (!gewonnen && res.bobblEnded && Math.random() < 0.6) id = 'zahlen';
    else if (gewonnen && schneiderGemacht(res) && Math.random() < 0.6) id = 'schneider';
    else if (Math.random() < 0.35) {
      const wahl = gewonnen ? ['gut', 'glueck', 'prost'] : ['mist', 'besser'];
      id = wahl[Math.floor(Math.random() * wahl.length)];
    }
    if (id) botSagt(wer, id, SWEEP_DELAY_MS + 500);
  }
}

export function botSagt(seat, id, verzoegerung) {
  const g = state.game;
  setTimeout(() => {
    if (state.game !== g || state.seatTypes[seat] !== 'bot') return;
    if (spruchErlaubt(seat, SPRUCH_ABSTAND)) sprichAmTisch(seat, id);
  }, verzoegerung);
}
