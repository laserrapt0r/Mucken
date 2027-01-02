// Oberfläche und Spielablauf: Einstieg. Alle Texte werden über textContent gesetzt (kein innerHTML).
import { GAMES, POINTS, SUIT_NAME, TRUMP_ORDER } from './engine.js';
import { BOT_STUFEN } from './bot.js';
import { cardFace, preloadCards } from './cards.js';
import { LINK_KEY, cleanName } from './net.js';
import { Klang } from './klang.js';
import { setMundart } from './sprache.js';
import { tr } from './i18n.js';
import { spracheStarten } from './seite-sprache.js';
import { $, NAME_KEY, OPT_KEY, STANDARD_STUN, STUN_KEY, TURN_KEY, el, partyVisible, setText, showScreen, state, storeGet, storeSet, zurueckZumTisch } from './ui-basis.js';
import { VORLAGEN, fillTrumpRows, fillWerteTable, loadRules, markVorlage, readRulesForm, refreshRulesForm, regelKurzZeigen, rulesNext, writeRulesForm } from './ui-regeln.js';
import { amTischHinweis, amTischVergessen, beitretenAnzeigen, copyField, deal, einladungAusSitzung, einladungUebernehmen, guestAnswer, lobbyMeldung, netzAufraeumen, refreshSeatingScreen, schliesseQr, setMode, shareField, sitzungMerken, zeigeQr } from './ui-besetzen.js';
import { gastgeberBeenden, gastgeberStarten, handAntwort, handEinladen, leuteAnzeigen, leuteOeffnen, nachfolgerName, neuerTischLink } from './ui-leute.js';
import { meinAusweis } from './ausweis.js';
import { TISCH_KEY } from './vermittlung.js';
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
  // Zuerst: Mit laufender Partie übergibt der Gastgeber an seinen Nachfolger (braucht noch state.game).
  if (state.mode === 'host' || state.host) gastgeberBeenden();
  state.game = null;
  if (state.uebung) {
    state.uebung = false;
    $('opt-tipps').checked = state.opt.tipps;
  }
  state.revealed = null;
  resetAni();
  $('cover').hidden = true;
  state.beitritt = null;
  state.nachfolgeGast = null;
  state.reserve = null;
  if (state.guest) {
    state.guest.close();
    state.guest = null;
  }
  state.guestView = null;
  state.tableShown = false;
  $('netz-hinweis').hidden = true;
  loescheSprueche();
  for (const seat of state.substituted) if (state.hostTypes[seat] === 'bot') state.hostTypes[seat] = 'remote';
  state.substituted.clear();
  netzAufraeumen();
  state.tischbuch = null;
  $('einladung').hidden = true;
  if ($('leute-dialog').open) $('leute-dialog').close();
  $('qr-ansicht').hidden = true;
  $('answer-code').value = '';
  $('beitritt-antwort').hidden = true;
  $('guest-answer-out').value = '';
  if (state.mode === 'guest') amTischVergessen(); // nach einem Neuladen nicht von selbst an den alten Tisch
  state.gastTisch = null;
  state.gastAngebot = null;
  state.gastAusLink = false;
  beitretenAnzeigen();
  leuteAnzeigen();
  if (state.mode === 'guest') state.mode = 'local';
  if (goHome) showScreen('start');
}

export function confirmLeave() {
  if (partyVisible() && state.mode === 'guest') return window.confirm(tr('Die laufende Partie verlassen?', 'Leave the current game?'));
  const nf = state.mode === 'host' && partyVisible() ? nachfolgerName() : null;
  if (nf) return window.confirm(tr(`Aufstehen? ${nf} führt dann den Tisch, die Partie läuft ohne dich weiter. Über den Tisch-Link kommst du als Gast zurück.`, `Leave? ${nf} will then run the table and the game goes on without you. You can come back as a guest via the table link.`));
  if (partyVisible()) return window.confirm(tr('Die laufende Partie verlassen? Sie bleibt gespeichert, bis ein neues Spiel beginnt, und lässt sich auf der Startseite fortsetzen.', 'Leave the current game? It stays saved until a new game starts and can be resumed from the start page.'));
  if (state.mode === 'host' && [...state.leute.values()].some((p) => p.tid !== state.meinTid && p.da)) return window.confirm(tr('Die Verbindungen zu den anderen trennen und den Tisch schließen?', 'Disconnect the others and close the table?'));
  if (state.mode === 'guest' && (state.guest || state.beitritt)) {
    return window.confirm(state.guestVerbunden
      ? (state.guestView?.seat === null ? tr('Das Zuschauen beenden?', 'Stop watching?') : tr('Die Verbindung zum Gastgeber beenden?', 'End the connection to the host?'))
      : tr('Das Beitreten abbrechen?', 'Stop joining?'));
  }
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
    f.append(cardFace(`${suit}A`), el('figcaption', '', SUIT_NAME[suit]));
    return f;
  }));
  const name = { A: tr('Ass', 'Ace'), 10: tr('Zehn', 'Ten'), K: tr('König', 'King'), O: 'Ober', U: 'Unter', 9: tr('Neun', 'Nine') };
  $('hilfe-augen').replaceChildren(...['A', '10', 'K', 'O', 'U', '9'].map((r) => {
    const f = el('figure');
    f.append(cardFace(`E${r}`));
    f.append(el('figcaption', '', `${name[r]}: ${POINTS[r]}`));
    return f;
  }));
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
  setMundart(state.opt.fraenkisch);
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
  const en = !/^de\b/i.test(navigator.language ?? '');
  p.append(en ? 'Mucken only runs directly in the browser, not embedded in another page. ' : 'Mucken läuft nur direkt im Browser, nicht eingebettet in eine andere Seite. ');
  const a = document.createElement('a');
  a.href = location.href;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = en ? 'Open Mucken in its own window' : 'Mucken in einem eigenen Fenster öffnen';
  p.append(a);
  document.body.replaceChildren(p);
  return true;
}

// Einladungslink geöffnet: Code übernehmen, auf die Beitreten-Seite gehen und den Code
// gleich wieder aus der Adresse nehmen (nicht in Lesezeichen oder Verlauf).
// Zwei Arten: …/#einladung=CODE (Code im Link) und …/#tisch=KENNUNG.SCHLÜSSEL (Vermittlungsdienst).
export function einladungAusAdresse() {
  const hash = location.hash;
  if (!hash.startsWith(`#${LINK_KEY}=`) && !hash.startsWith(`#${TISCH_KEY}=`)) return false;
  history.replaceState(null, '', location.pathname + location.search);
  // Ein Gast, dessen Verbindung abgerissen ist, darf mit dem neuen Link auf seinen Platz zurück.
  const gastOhneVerbindung = state.mode === 'guest' && state.guestLost;
  const eigenerTisch = state.mode === 'host' && [...state.leute.values()].some((p) => p.tid !== state.meinTid && p.da);
  if (!gastOhneVerbindung && (partyVisible() || eigenerTisch)) {
    const text = eigenerTisch && !partyVisible()
      ? tr('Das ist ein Einladungslink – den öffnet dein Mitspieler auf seinem Gerät, nicht du hier.', 'That is an invitation link – your player opens it on their device, not you here.')
      : tr('Einladung erhalten – erst die laufende Partie beenden, dann den Link erneut öffnen.', 'Invitation received – finish the current game first, then open the link again.');
    if (state.screen === 'besetzen') lobbyMeldung(text);
    else setStatus(text);
    return true;
  }
  if (state.guest || state.beitritt) {
    if (!gastOhneVerbindung && !confirmLeave()) return true;
    leaveGame(false);
  }
  $('beitritt-antwort').hidden = true;
  setText('guest-status', '');
  setText('guest-error', '');
  showScreen('beitreten');
  einladungUebernehmen(hash, { ausLink: true });
  $('gast-name').focus();
  return true;
}

// Bildschirm wach halten, solange eine Partie läuft oder ein Gast verbunden ist:
// Ein gesperrtes Handy legt die Seite schlafen und die Verbindung bricht ab.
let wachSperre = null;
let wachAnfrage = null; // laufende Anfrage: nie zwei gleichzeitig (sonst bliebe eine Sperre liegen)
const wachNoetig = () => document.visibilityState === 'visible'
  && (partyVisible() || (state.mode === 'guest' && (!!state.guest || !!state.beitritt)) || (state.host?.size ?? 0) > 0 || !!state.tisch?.offen);
export async function wachHalten() {
  if (!wachNoetig()) {
    const s = wachSperre;
    wachSperre = null;
    try { await s?.release(); } catch { /* schon frei */ }
    return;
  }
  if ((wachSperre && !wachSperre.released) || wachAnfrage) return;
  let neu = null;
  try {
    wachAnfrage = navigator.wakeLock?.request('screen') ?? null;
    neu = await wachAnfrage;
  } catch {
    neu = null; // nicht unterstützt oder abgelehnt (z. B. Energiesparmodus)
  } finally {
    wachAnfrage = null;
  }
  if (!neu) return;
  // Inzwischen nicht mehr nötig (Partie verlassen, während die Anfrage lief): gleich wieder freigeben.
  if (!wachNoetig() || (wachSperre && !wachSperre.released)) {
    try { await neu.release(); } catch { /* schon frei */ }
    return;
  }
  wachSperre = neu;
}

// Nach einem Sprachwechsel: alles, was die Skripte mit Text aufgebaut haben, neu aufbauen.
// Laufende Verbindungen, Eingaben und der Spielstand bleiben dabei erhalten.
function neuAufbauen() {
  beitretenAnzeigen();
  buildHelp();
  const regeln = readRulesForm();
  fillWerteTable();
  writeRulesForm(regeln);
  if (state.rules) regelKurzZeigen(state.rules);
  begriffeAufbauen();
  fuelleSpruchMenue();
  chatAnzeigen();
  statistikAnzeigen();
  if (state.screen === 'start') showScreen('start');
  if (state.screen === 'besetzen') refreshSeatingScreen();
  if (partyVisible()) rerender();
}

export function init() {
  if (eingebettet()) return;
  spracheStarten(neuAufbauen);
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
  $('answer-apply').addEventListener('click', handAntwort);
  // Einfügen genügt: Der Antwortcode wird sofort übernommen.
  $('answer-code').addEventListener('paste', () => setTimeout(handAntwort, 0));
  $('invite-copy').addEventListener('click', () => copyField('invite-code', 'invite-rueckmeldung'));
  $('invite-share').addEventListener('click', () => shareField('invite-code', 'invite-rueckmeldung'));
  $('invite-neu').addEventListener('click', handEinladen);
  $('invite-qr').addEventListener('click', () => zeigeQr('invite-code', tr('Einladung von Hand', 'Invitation by hand')));
  $('netz-hinweis-zu').addEventListener('click', () => { $('netz-hinweis').hidden = true; });
  // Ein Link für alle
  $('tisch-kopieren').addEventListener('click', () => copyField('tisch-link', 'tisch-rueckmeldung'));
  $('tisch-teilen').addEventListener('click', () => shareField('tisch-link', 'tisch-rueckmeldung'));
  $('tisch-qr').addEventListener('click', () => zeigeQr('tisch-link'));
  $('tisch-neu').addEventListener('click', neuerTischLink);
  $('tisch-erneut').addEventListener('click', () => {
    state.tischFehler = null;
    gastgeberStarten();
  });
  $('hand-einladen').addEventListener('click', handEinladen);
  $('leute-zu').addEventListener('click', () => $('leute-dialog').close());
  $('leute-link-kopieren').addEventListener('click', () => copyField('leute-link', 'leute-hinweis'));
  $('leute-link-teilen').addEventListener('click', () => shareField('leute-link', 'leute-hinweis'));
  // Ohne Dienst: zum Einladen von Hand auf die Besetzen-Seite (die Partie läuft weiter).
  $('leute-hand').addEventListener('click', () => {
    $('leute-dialog').close();
    showScreen('besetzen');
    handEinladen();
  });
  $('qr-zu').addEventListener('click', schliesseQr);
  $('qr-ansicht').addEventListener('keydown', (e) => { if (e.key === 'Escape') schliesseQr(); });

  // Beitreten
  $('guest-answer').addEventListener('click', guestAnswer);
  $('guest-copy').addEventListener('click', () => copyField('guest-answer-out', 'guest-rueckmeldung'));
  $('guest-share').addEventListener('click', () => shareField('guest-answer-out', 'guest-rueckmeldung'));
  $('beitreten-zurueck').addEventListener('click', () => {
    if (!state.guest && !state.beitritt) sitzungMerken(null); // bewusst gegangen: nach einem Neuladen nicht zurück zur Einladung
    showScreen('start');
  });
  // Eingefügter Link oder Code: gleich lesen und die Einladung zeigen.
  let einfuegeUhr = null;
  $('offer-code').addEventListener('input', () => {
    clearTimeout(einfuegeUhr);
    einfuegeUhr = setTimeout(() => { if (!state.guest) einladungUebernehmen($('offer-code').value); }, 250);
  });
  $('anderer-link').addEventListener('click', () => {
    state.gastAusLink = false;
    beitretenAnzeigen();
    $('offer-code').focus();
  });
  const canShare = typeof navigator.share === 'function';
  $('invite-share').hidden = !canShare;
  $('guest-share').hidden = !canShare;
  $('tisch-teilen').hidden = !canShare;

  // Tisch
  $('leave').addEventListener('click', () => {
    if (!confirmLeave()) return;
    if (state.mode === 'guest') amTischVergessen(); // bewusst gegangen: kein Wiedereinstieg nach Neuladen
    leaveGame(true);
  });
  $('zeige-leute').addEventListener('click', leuteOeffnen);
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
    setMundart(state.opt.fraenkisch);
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
    if (!state.opt.tipps) state.uebung = false;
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
  // Aufklappmenüs der Werkzeugleiste ganz im Bild halten (auf dem Handy bricht die Leiste je nach
  // Knöpfen und Sprache anders um, das Menü hängt am Knopf und ragte sonst seitlich hinaus).
  for (const d of document.querySelectorAll('.werkzeug details.anzeige')) {
    d.addEventListener('toggle', () => {
      const inhalt = d.querySelector('.anzeige-inhalt');
      inhalt.style.translate = '';
      if (!d.open) return;
      const r = inhalt.getBoundingClientRect();
      const rand = 8;
      const rechts = document.documentElement.clientWidth - rand;
      const dx = r.left < rand ? rand - r.left : r.right > rechts ? Math.max(rand - r.left, rechts - r.right) : 0;
      if (dx) inhalt.style.translate = `${Math.round(dx)}px 0`;
    });
  }
  $('opt-laut').addEventListener('input', () => Klang.setVolume(Number($('opt-laut').value) / 100));
  $('opt-laut').addEventListener('change', () => {
    state.opt.laut = Number($('opt-laut').value);
    storeSet(OPT_KEY, state.opt);
    Klang.play('karte'); // Hörprobe in der neuen Lautstärke
  });
  // Browser geben Ton erst nach einer Nutzeraktion frei.
  for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => Klang.unlock(), { capture: true, passive: true });

  meinAusweis().then((a) => { state.meinTid ??= a.tid; }).catch(() => { /* ohne WebCrypto kein Netzspiel */ });
  setMode('local');
  showScreen('start');
  beitretenAnzeigen();
  if (!einladungAusAdresse() && !einladungAusSitzung() && amTischHinweis()) amTischVergessen(); // Hinweis nur einmal
  window.addEventListener('hashchange', einladungAusAdresse);
  // Offline spielbar und installierbar (nur über https bzw. localhost möglich).
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* ohne Offline-Betrieb weiter */ });
  }
  document.addEventListener('visibilitychange', wachHalten);
}

init();
