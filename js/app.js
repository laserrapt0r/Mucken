// Oberfläche und Spielablauf: Einstieg. Alle Texte werden über textContent gesetzt (kein innerHTML).
import { GAMES, POINTS, TRUMP_ORDER } from './engine.js';
import { BOT_STUFEN } from './bot.js';
import { cardFace, preloadCards } from './cards.js';
import { LINK_KEY, cleanName } from './net.js';
import { Klang } from './klang.js';
import { setFraenkisch } from './sprache.js';
import { $, NAME_KEY, OPT_KEY, STANDARD_STUN, STUN_KEY, TURN_KEY, el, partyVisible, setText, showScreen, state, storeGet, storeSet, zurueckZumTisch } from './ui-basis.js';
import { VORLAGEN, fillTrumpRows, fillWerteTable, loadRules, markVorlage, refreshRulesForm, rulesNext, writeRulesForm } from './ui-regeln.js';
import { applyAnswer, copyField, deal, freierZuschauerPlatz, guestAnswer, netzAufraeumen, schliesseQr, setMode, shareField, startInvite, zeigeQr } from './ui-besetzen.js';
import { apply, partieFortsetzen, renderLocalOrHost } from './ui-spiellauf.js';
import { begriffeAufbauen, frageName, nameUebernehmen, schnellLosspielen, uebungsrunde } from './ui-einsteiger.js';
import { chatAnzeigen, chatSenden, fuelleSpruchMenue, loescheSprueche } from './ui-gespraech.js';
import { renderTable, resetAni, setStatus, tastenkuerzel } from './ui-tisch.js';
import { statistikAnzeigen, statistikEinrichten } from './ui-statistik.js';

// ---------- Verlassen ----------

export function leaveGame(goHome = true) {
  queueMicrotask(wachHalten); // nach dem Aufräumen prüfen, ob noch wach gehalten werden muss
  clearTimeout(state.botTimer);
  state.botTimer = null;
  state.game = null;
  state.revealed = null;
  resetAni();
  $('cover').hidden = true;
  if (state.host) {
    state.host.closeAll();
    state.host = null;
  }
  if (state.guest) {
    state.guest.close();
    state.guest = null;
  }
  state.guestView = null;
  state.tableShown = false;
  loescheSprueche();
  for (const seat of state.substituted) if (state.hostTypes[seat] === 'bot') state.hostTypes[seat] = 'remote';
  state.substituted.clear();
  netzAufraeumen();
  state.inviteSeat = null;
  state.zuschauer = {};
  $('einladung').hidden = true;
  $('qr-ansicht').hidden = true;
  $('answer-code').value = '';
  $('beitritt-antwort').hidden = true;
  $('guest-answer-out').value = '';
  if (state.mode === 'guest') state.mode = 'local';
  if (goHome) showScreen('start');
}

export function confirmLeave() {
  if (partyVisible() && state.mode === 'guest') return window.confirm('Die laufende Partie verlassen?');
  if (partyVisible()) return window.confirm('Die laufende Partie verlassen? Sie bleibt gespeichert, bis ein neues Spiel beginnt, und lässt sich auf der Startseite fortsetzen.');
  if ((state.host?.size ?? 0) > 0) return window.confirm('Die offenen Einladungen und Verbindungen verwerfen?');
  if (state.mode === 'guest' && state.guest) return window.confirm('Die Verbindung zum Gastgeber beenden?');
  return true;
}

// ---------- Startseite und Hilfe ----------

export function buildStartFan() {
  const fan = $('start-faecher');
  const ids = ['SO', 'HO', 'GO', 'EO'];
  ids.forEach((id, i) => {
    const c = cardFace(id);
    c.style.setProperty('rotate', `${(i - 1.5) * 13}deg`);
    fan.append(c);
  });
}

export function buildHelp() {
  $('hilfe-farben').replaceChildren(...['E', 'G', 'H', 'S'].map((suit) => {
    const f = el('figure');
    f.append(cardFace(`${suit}A`), el('figcaption', '', { E: 'Eichel', G: 'Grün', H: 'Herz', S: 'Schellen' }[suit]));
    return f;
  }));
  const augen = $('hilfe-augen');
  for (const r of ['A', '10', 'K', 'O', 'U', '9']) {
    const f = el('figure');
    f.append(cardFace(`E${r}`));
    f.append(el('figcaption', '', `${{ A: 'Ass', 10: 'Zehn', K: 'König', O: 'Ober', U: 'Unter', 9: 'Neun' }[r]}: ${POINTS[r]}`));
    augen.append(f);
  }
  for (const g of GAMES) $(`hilfe-${g}`).replaceChildren(...TRUMP_ORDER[g].map((id) => cardFace(id)));
}

// Hilfe in Reitern, damit jedes Kapitel ohne Scrollen auf eine Seite passt.
export function setupHelpTabs() {
  const tabs = [...document.querySelectorAll('.hilfe-reiter [role="tab"]')];
  const select = (tab, focus) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    }
    document.querySelector('.hilfe-inhalt').scrollTop = 0;
    if (tab.id === 'reiter-statistik') statistikAnzeigen(); // Stand aus einem anderen Tab übernehmen
    if (focus) tab.focus();
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab, false));
    tab.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (step) {
        e.preventDefault();
        select(tabs[(i + step + tabs.length) % tabs.length], true);
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        select(tabs[e.key === 'Home' ? 0 : tabs.length - 1], true);
      }
    });
  });
}

export function loadOptions() {
  const o = storeGet(OPT_KEY);
  if (o && typeof o === 'object') {
    if (typeof o.eck === 'boolean') state.opt.eck = o.eck;
    if (typeof o.trumpf === 'boolean') state.opt.trumpf = o.trumpf;
    if (typeof o.ton === 'boolean') state.opt.ton = o.ton;
    if (Number.isInteger(o.laut) && o.laut >= 0 && o.laut <= 200) state.opt.laut = o.laut;
    if (typeof o.fraenkisch === 'boolean') state.opt.fraenkisch = o.fraenkisch;
    if (typeof o.chat === 'boolean') state.opt.chat = o.chat;
    if (typeof o.tipps === 'boolean') state.opt.tipps = o.tipps;
    if (BOT_STUFEN.includes(o.bots)) state.opt.bots = o.bots;
  }
  $('bot-stufe').value = state.opt.bots;
  $('opt-chat').checked = state.opt.chat;
  $('opt-tipps').checked = state.opt.tipps;
  $('opt-eck').checked = state.opt.eck;
  $('opt-trumpf').checked = state.opt.trumpf;
  $('opt-ton').checked = state.opt.ton;
  $('opt-fraenkisch').checked = state.opt.fraenkisch;
  setFraenkisch(state.opt.fraenkisch);
  $('opt-laut').value = String(state.opt.laut);
  $('opt-laut').disabled = !state.opt.ton;
  Klang.setEnabled(state.opt.ton);
  Klang.setVolume(state.opt.laut / 100);
}

export function rerender() {
  if (state.mode === 'guest' && state.guestView) renderTable(state.guestView, state.guestView.seat ?? 0, true);
  else renderLocalOrHost();
}

// ---------- Start ----------

// In einem fremden Rahmen (iframe) nicht spielen: Eine fremde Seite könnte sonst Klicks
// unterschieben. GitHub Pages erlaubt dafür keinen HTTP-Header, daher hier im Skript.
export function eingebettet() {
  let fremd;
  try { fremd = window.top !== window.self; } catch { fremd = true; }
  if (!fremd) return false;
  const p = document.createElement('p');
  p.className = 'eingebettet';
  p.append('Mucken läuft nur direkt im Browser, nicht eingebettet in eine andere Seite. ');
  const a = document.createElement('a');
  a.href = location.href;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = 'Mucken in einem eigenen Fenster öffnen';
  p.append(a);
  document.body.replaceChildren(p);
  return true;
}

// Einladungslink geöffnet: Code übernehmen, auf die Beitreten-Seite gehen und den Code
// gleich wieder aus der Adresse nehmen (nicht in Lesezeichen oder Verlauf).
export function einladungAusAdresse() {
  const hash = location.hash;
  if (!hash.startsWith(`#${LINK_KEY}=`)) return;
  history.replaceState(null, '', location.pathname + location.search);
  // Ein Gast, dessen Verbindung abgerissen ist, darf mit dem neuen Link auf seinen Platz zurück.
  const gastOhneVerbindung = state.mode === 'guest' && state.guestLost;
  if (!gastOhneVerbindung && (partyVisible() || (state.host?.size ?? 0) > 0)) {
    setStatus('Einladung erhalten – erst die laufende Partie beenden, dann den Link erneut öffnen.');
    return;
  }
  if (state.guest) {
    if (!gastOhneVerbindung && !confirmLeave()) return;
    leaveGame(false);
  }
  $('offer-code').value = hash.slice(LINK_KEY.length + 2);
  $('beitritt-antwort').hidden = true;
  setText('guest-status', 'Einladung übernommen. Namen eintragen (freiwillig) und „Antwortcode erzeugen“ drücken.');
  setText('guest-error', '');
  showScreen('beitreten');
  $('gast-name').focus();
}

// Bildschirm wach halten, solange eine Partie läuft oder ein Gast verbunden ist:
// Ein gesperrtes Handy legt die Seite schlafen und die Verbindung bricht ab.
let wachSperre = null;
export async function wachHalten() {
  const noetig = document.visibilityState === 'visible'
    && (partyVisible() || (state.mode === 'guest' && !!state.guest) || (state.host?.size ?? 0) > 0);
  if (!noetig) {
    const s = wachSperre;
    wachSperre = null;
    try { await s?.release(); } catch { /* schon frei */ }
    return;
  }
  if (wachSperre && !wachSperre.released) return;
  try {
    wachSperre = await navigator.wakeLock?.request('screen') ?? null;
  } catch {
    wachSperre = null; // nicht unterstützt oder abgelehnt (z. B. Energiesparmodus)
  }
}

export function init() {
  if (eingebettet()) return;
  preloadCards();
  buildStartFan();
  buildHelp();
  fillTrumpRows();
  fillWerteTable();
  loadOptions();

  const initial = loadRules();
  writeRulesForm(initial);
  state.rules = initial;

  // Startseite
  $('start-neu').addEventListener('click', () => {
    if (!confirmLeave()) return;
    frageName(() => {
      leaveGame(false);
      writeRulesForm(state.rules);
      showScreen('regeln');
    });
  });
  $('start-schnell').addEventListener('click', () => {
    if (!confirmLeave()) return;
    frageName(schnellLosspielen);
  });
  $('name-ok').addEventListener('click', nameUebernehmen);
  $('name-zurueck').addEventListener('click', () => $('name-dialog').close());
  $('name-eingabe').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      nameUebernehmen();
    }
  });
  const gemerkt = cleanName(storeGet(NAME_KEY));
  if (gemerkt) {
    state.names[0] = gemerkt;
    $('gast-name').value = gemerkt;
  }
  $('start-beitreten').addEventListener('click', () => {
    // Ein noch wartender Gast darf auf seine Seite zurück; alles andere wird beendet.
    const waitingGuest = state.mode === 'guest' && state.guest && !state.guestView;
    if (waitingGuest) return showScreen('beitreten');
    if (!confirmLeave()) return;
    frageName(() => {
      leaveGame(false);
      showScreen('beitreten');
    });
  });
  $('start-hilfe').addEventListener('click', () => showScreen('hilfe'));
  $('start-fortsetzen').addEventListener('click', () => { if (confirmLeave()) partieFortsetzen(); });
  $('start-tisch').addEventListener('click', () => (partyVisible() ? zurueckZumTisch() : showScreen('besetzen')));
  $('nav-home').addEventListener('click', () => showScreen('start'));
  $('nav-tisch').addEventListener('click', zurueckZumTisch);
  $('nav-hilfe').addEventListener('click', () => showScreen('hilfe'));
  $('hilfe-zurueck').addEventListener('click', () => {
    const ziel = state.backFromHelp === 'hilfe' ? 'start' : state.backFromHelp;
    if (ziel === 'tisch') zurueckZumTisch();
    else showScreen(ziel);
  });
  setupHelpTabs();
  statistikEinrichten();

  // Hausregeln
  for (const id of ['g-muck', 'g-wenz', 'g-geier', 'schneider-on', 'schwarz-on', 'allpass', 'pflicht-gleichstand', 'kontra-on', 'haenger-on', 'geld-art']) {
    $(id).addEventListener('change', () => refreshRulesForm());
  }
  $('screen-regeln').addEventListener('input', () => markVorlage());
  $('screen-regeln').addEventListener('change', () => markVorlage());
  for (const b of document.querySelectorAll('[data-vorlage]')) {
    b.addEventListener('click', () => {
      writeRulesForm(VORLAGEN[b.dataset.vorlage]());
      setText('rule-errors', '');
    });
  }
  $('regeln-weiter').addEventListener('click', rulesNext);
  $('regeln-zurueck').addEventListener('click', () => showScreen('start'));

  // Tisch besetzen
  $('modus-lokal').addEventListener('click', () => setMode('local'));
  $('modus-host').addEventListener('click', () => setMode('host'));
  $('schritt-regeln').addEventListener('click', () => showScreen('regeln'));
  $('besetzen-zurueck').addEventListener('click', () => showScreen('regeln'));
  $('austeilen').addEventListener('click', deal);
  $('answer-apply').addEventListener('click', applyAnswer);
  $('invite-copy').addEventListener('click', () => copyField('invite-code', 'lobby-error'));
  $('invite-share').addEventListener('click', () => shareField('invite-code', 'lobby-error'));
  $('invite-qr').addEventListener('click', zeigeQr);
  $('zuschauer-einladen').addEventListener('click', () => {
    const platz = freierZuschauerPlatz();
    if (platz !== null) startInvite(platz);
  });
  $('qr-zu').addEventListener('click', schliesseQr);
  $('qr-ansicht').addEventListener('keydown', (e) => { if (e.key === 'Escape') schliesseQr(); });

  // Beitreten
  $('guest-answer').addEventListener('click', guestAnswer);
  $('guest-copy').addEventListener('click', () => copyField('guest-answer-out', 'guest-status'));
  $('guest-share').addEventListener('click', () => shareField('guest-answer-out', 'guest-error'));
  $('beitreten-zurueck').addEventListener('click', () => showScreen('start'));
  const canShare = typeof navigator.share === 'function';
  $('invite-share').hidden = !canShare;
  $('guest-share').hidden = !canShare;

  // Tisch
  $('leave').addEventListener('click', () => {
    if (!confirmLeave()) return;
    leaveGame(true);
  });
  $('zeige-plaetze').addEventListener('click', () => showScreen('besetzen'));
  $('zeige-verlauf').addEventListener('click', () => {
    state.logOpen = !state.logOpen;
    $('log').hidden = !state.logOpen;
    $('zeige-verlauf').setAttribute('aria-expanded', String(state.logOpen));
  });
  // Letzten Stich zeigen, solange gedrückt bzw. für zwei Sekunden nach Antippen.
  let peekTimer = null;
  $('zeige-letzten').addEventListener('click', () => {
    const view = state.mode === 'guest' ? state.guestView : state.game?.view(null);
    if (!view?.lastTrick) return;
    const box = $('stich');
    if (view.trick.length) {
      // Laufender Stich liegt in der Mitte: ihn kurz durch den letzten Stich ersetzen.
      state.peekLast = true;
      state.peekLaenge = view.trick.length + view.vor.length;
      rerender();
      clearTimeout(peekTimer);
      peekTimer = setTimeout(() => { state.peekLast = false; $('stich').classList.remove('zeigen'); rerender(); }, 2200);
      return;
    }
    box.classList.add('zeigen');
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => box.classList.remove('zeigen'), 2200);
  });
  $('opt-eck').addEventListener('change', () => {
    state.opt.eck = $('opt-eck').checked;
    storeSet(OPT_KEY, state.opt);
    rerender();
  });
  $('opt-trumpf').addEventListener('change', () => {
    state.opt.trumpf = $('opt-trumpf').checked;
    storeSet(OPT_KEY, state.opt);
    rerender();
  });
  $('opt-ton').addEventListener('change', () => {
    state.opt.ton = $('opt-ton').checked;
    storeSet(OPT_KEY, state.opt);
    Klang.setEnabled(state.opt.ton);
    $('opt-laut').disabled = !state.opt.ton;
    Klang.play('karte'); // Hörprobe beim Einschalten (ausgeschaltet bleibt es still)
  });
  $('opt-fraenkisch').addEventListener('change', () => {
    state.opt.fraenkisch = $('opt-fraenkisch').checked;
    storeSet(OPT_KEY, state.opt);
    setFraenkisch(state.opt.fraenkisch);
    fuelleSpruchMenue();
    rerender();
  });
  fuelleSpruchMenue();
  begriffeAufbauen();
  // STUN-Server des Gastgebers: voreingestellt, änderbar, leer = nur im selben WLAN.
  const stun = storeGet(STUN_KEY);
  $('stun').value = typeof stun === 'string' ? stun : STANDARD_STUN;
  $('stun').addEventListener('change', () => storeSet(STUN_KEY, $('stun').value.trim()));
  // TURN (freiwillig): Adresse und Benutzer werden gemerkt, das Passwort bewusst nicht.
  const turn = storeGet(TURN_KEY);
  if (turn && typeof turn === 'object') {
    $('turn').value = typeof turn.url === 'string' ? turn.url.slice(0, 120) : '';
    $('turn-user').value = typeof turn.user === 'string' ? turn.user.slice(0, 256) : '';
  }
  const turnMerken = () => {
    const url = $('turn').value.trim();
    storeSet(TURN_KEY, url ? { url, user: $('turn-user').value.trim() } : null);
  };
  $('turn').addEventListener('change', turnMerken);
  $('turn-user').addEventListener('change', turnMerken);
  document.addEventListener('keydown', tastenkuerzel);
  $('opt-tipps').addEventListener('change', () => {
    state.opt.tipps = $('opt-tipps').checked;
    storeSet(OPT_KEY, state.opt);
    rerender();
  });
  $('uebungsrunde').addEventListener('click', uebungsrunde);
  // Spielstärke der Bots: gilt sofort, auch mitten in der Partie (beim Gastgeber für alle Bots am Tisch).
  $('bot-stufe').addEventListener('change', () => {
    if (BOT_STUFEN.includes($('bot-stufe').value)) state.opt.bots = $('bot-stufe').value;
    storeSet(OPT_KEY, state.opt);
  });
  $('opt-chat').addEventListener('change', () => {
    state.opt.chat = $('opt-chat').checked;
    storeSet(OPT_KEY, state.opt);
    chatAnzeigen();
    rerender();
  });
  $('chat-senden').addEventListener('click', chatSenden);
  $('chat-eingabe').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      chatSenden();
    }
  });
  $('spruch-menue').addEventListener('toggle', () => {
    if ($('spruch-menue').open) {
      $('spruch-knopf').classList.remove('ungelesen');
      chatAnzeigen();
    }
  });
  $('opt-laut').addEventListener('input', () => Klang.setVolume(Number($('opt-laut').value) / 100));
  $('opt-laut').addEventListener('change', () => {
    state.opt.laut = Number($('opt-laut').value);
    storeSet(OPT_KEY, state.opt);
    Klang.play('karte'); // Hörprobe in der neuen Lautstärke
  });
  // Browser geben Ton erst nach einer Nutzeraktion frei.
  for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => Klang.unlock(), { capture: true, passive: true });

  setMode('local');
  showScreen('start');
  einladungAusAdresse();
  window.addEventListener('hashchange', einladungAusAdresse);
  // Offline spielbar und installierbar (nur über https bzw. localhost möglich).
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* ohne Offline-Betrieb weiter */ });
  }
  document.addEventListener('visibilitychange', wachHalten);
}

init();
