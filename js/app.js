// Oberfläche und Spielablauf. Alle Texte werden über textContent gesetzt (kein innerHTML).
import {
  DEFAULT_RULES, GAMES, GAME_NAME, LEVEL_NAME, LEVEL_KEYS, KONTRA_NAME, POINTS, TRUMP_ORDER, MAX_MULT, Game, tableValue,
  announceRank, announceName, orderLabel, orderOptions, validateRules, checkView, isTrump, parseCard, sortHand, followSuit, SUIT_NAME,
} from './engine.js';
import { botAnnounce, botPflicht, botPlay, botDouble } from './bot.js';
import { cardFace, cardLabel, preloadCards } from './cards.js';
import { Host, Guest, LINK_KEY, nurLokal, cleanName, cleanChat, ERSTER_ZUSCHAUER, MAX_PLATZ } from './net.js';
import { Klang } from './klang.js';
import { qrSvg } from './qr.js';
import { sag, setFraenkisch, SPRUECHE, spruchText } from './sprache.js';

const $ = (id) => document.getElementById(id);
const STORE_KEY = 'mucken.regeln.v2'; // v2: Werte-Tabelle statt Grundwert und Zuschlag
const PARTIE_KEY = 'mucken.partie.v1'; // laufende Partie (Ein-Gerät oder Gastgeber)
const OPT_KEY = 'mucken.anzeige.v3';
const NAME_KEY = 'mucken.name.v1'; // eigener Name, nur in diesem Browser // v3: Eckzeichen im Druckstil, wieder standardmäßig an
const SCREENS = ['start', 'regeln', 'besetzen', 'beitreten', 'tisch', 'hilfe'];
const BOT_DELAY = { ansage: 900, karte: 750, nachStich: 1900, kontra: 1100 };
const KONTRA_BIS_TEXT = {
  'erste-karte': 'vor der ersten Karte',
  'eigene-karte': 'bis zur eigenen ersten Karte',
  'erster-stich': 'während des ersten Stichs',
};
const SWEEP_DELAY_MS = 1300;

const state = {
  screen: 'start',
  backFromHelp: 'start',
  mode: 'local', // 'local' | 'host' | 'guest'
  game: null, // Partie bei Ein-Gerät und Host
  // Sitzarten je Modus: Ein-Gerät human|bot, Host self|remote|bot
  localTypes: ['human', 'bot', 'bot', 'bot'],
  hostTypes: ['self', 'remote', 'remote', 'remote'],
  seatTypes: null, // zeigt auf localTypes oder hostTypes, siehe setMode
  substituted: new Set(), // Plätze, die nach einem Abbruch auf Bot gestellt wurden
  names: ['Toni', 'Sepp', 'Vroni', 'Hias'],
  rules: null,
  revealed: null, // Ein-Gerät: Sitz, dessen Hand gerade sichtbar ist
  lastViewer: 0,
  guestView: null, // Gast: letzte Sicht vom Host
  tableShown: false, // Gast: Tisch wurde bereits geöffnet
  inviteSeat: null,
  botTimer: null,
  host: null,
  guest: null,
  opt: { eck: true, trumpf: true, ton: true, laut: 100, fraenkisch: true, chat: true, tipps: false },
  chatLog: [], // letzte Chat-Zeilen { seat, name, text }
  zuschauer: {}, // Gastgeber: Zuschauerplatz -> { name, verbunden }
  klangVorher: null, // letzter Tischzustand, aus dem Klänge abgeleitet werden
  geben: null, // läuft das Austeilen? { viewer, dealt: Karten je Sitz, timers }
  logOpen: false,
  guestLost: false, // Gast: Verbindung zum Gastgeber verloren
  inviteBusy: false, // Einladung wird gerade erzeugt
  ansageMehrOpen: false, // Schneider/Schwarz-Knöpfe aufgeklappt
  sprueche: [null, null, null, null], // aktive Sprechblasen je Sitz { id, timer }
  spruchZuletzt: [-1e9, -1e9, -1e9, -1e9], // Zeitpunkt des letzten Spruchs je Sitz (Drossel)
  spruchStand: null, // letzter Stand für Bot-Sprüche { partie, stufe, fertig }
};

// Zustand der Stich-Animation (rein optisch).
const ani = { seen: new Set(), sweepKey: null, swept: null, timer: null };

// ---------- Hilfen ----------

// Zurück an einen laufenden Tisch (aus Hilfe oder Startseite): einen fälligen Sichtschutz,
// der außerhalb des Tisches zurückgehalten wurde, jetzt zeigen.
function zurueckZumTisch() {
  showScreen('tisch');
  if (state.mode === 'local' && state.game && !state.geben) refresh();
}

function showScreen(name) {
  if (!SCREENS.includes(name)) return;
  if (name === 'hilfe' && state.screen !== 'hilfe') state.backFromHelp = state.screen;
  state.screen = name;
  for (const s of SCREENS) $(`screen-${s}`).hidden = s !== name;
  const atTable = partyVisible();
  const preparing = !atTable && state.mode === 'host' && (state.host?.size ?? 0) > 0;
  $('nav-tisch').hidden = !atTable || name === 'tisch';
  $('start-tisch').hidden = !atTable && !preparing;
  $('start-tisch').textContent = atTable ? 'Zurück an den Tisch' : 'Zurück zur Einladung';
  $('start-fortsetzen').hidden = atTable || preparing || !gespeichertePartie();
  if (name === 'besetzen') refreshSeatingScreen();
  wachHalten();
  window.scrollTo(0, 0);
}

function setText(id, text) {
  $(id).textContent = text;
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(className, text, onClick) {
  const b = el('button', className, text);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

const pairNames = (t, names) => `${names[t]} & ${names[t + 2]}`;
const euro = (cent) => (cent / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });

// Geldstand aus Sicht eines Paares: positiv = das andere Paar schuldet ihm Geld.
function geldStand(view, team) {
  const g = view.rules.geld;
  if (g.art === 'aus') return null;
  const lost = g.art === 'bobbl' ? view.bobblLost : view.haengerLost;
  return (lost[1 - team] - lost[team]) * g.cent;
}
const contractName = (c) => announceName(c.game, c.level);

// Läuft eine Partie, zu der man zurückkehren kann?
function partyVisible() {
  return !!state.game || (state.mode === 'guest' && !!state.guestView);
}

function storeGet(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function storeSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Speicher blockiert (privater Modus o. Ä.): Einstellungen gelten nur für diese Sitzung.
  }
}

// ---------- Hausregeln ----------

const VORLAGEN = {
  standard: () => structuredClone(DEFAULT_RULES),
  geier: () => {
    const r = structuredClone(DEFAULT_RULES);
    r.games.geier.enabled = true;
    r.order = ['geier', 'wenz', 'muck'];
    return r;
  },
  muck: () => {
    const r = structuredClone(DEFAULT_RULES);
    r.games.wenz.enabled = false;
    r.games.geier.enabled = false;
    r.order = ['muck'];
    return r;
  },
};

// Zellen der Werte-Tabelle: [angesagt, erreicht]
const WERTE_ZELLEN = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]];
const ERREICHT_TEXT = ['gewonnen', 'Schneider erreicht', 'Schwarz erreicht'];
const werteId = (g, a, e) => `w-${g}-${a}${e}`;

// Werte-Tabelle: eine Zeile je Spiel, sechs Zahlenfelder.
function fillWerteTable() {
  $('werte-zeilen').replaceChildren(...GAMES.map((g) => {
    const tr = document.createElement('tr');
    tr.dataset.spiel = g;
    const th = el('th', '', GAME_NAME[g]);
    th.scope = 'row';
    tr.append(th);
    for (const [a, e] of WERTE_ZELLEN) {
      const td = document.createElement('td');
      if (e >= 1) td.classList.add('spalte-schneider');
      if (e === 2 || a === 2) td.classList.add('spalte-schwarz');
      const input = document.createElement('input');
      Object.assign(input, { type: 'number', id: werteId(g, a, e), min: '0', max: '50', inputMode: 'numeric' });
      input.setAttribute('aria-label', `${a ? announceName(g, a) : GAME_NAME[g]} angesagt, ${ERREICHT_TEXT[e]}`);
      if (a === 0 && e === 0) input.addEventListener('input', () => shiftWerte(g));
      td.append(input);
      tr.append(td);
    }
    return tr;
  }));
}

// Grundwert geändert: Die übrigen Werte der Zeile wandern um denselben Betrag mit (0–50).
// So bleiben die Abstände wie eingestellt; einzelne Felder lassen sich danach weiter von Hand ändern.
function shiftWerte(g) {
  const base = $(werteId(g, 0, 0));
  const neu = Number(base.value);
  const alt = Number(base.dataset.alt);
  if (base.value === '' || !Number.isInteger(neu) || !Number.isInteger(alt)) return;
  const delta = neu - alt;
  base.dataset.alt = String(neu);
  if (!delta) return;
  for (const [a, e] of WERTE_ZELLEN.slice(1)) {
    const f = $(werteId(g, a, e));
    const v = Number(f.value);
    if (f.value !== '' && Number.isInteger(v)) f.value = String(Math.min(50, Math.max(0, v + delta)));
  }
}

function readRulesForm() {
  const games = {};
  for (const g of GAMES) {
    const werte = { normal: [], schneider: [], schwarz: [] };
    for (const [a, e] of WERTE_ZELLEN) werte[LEVEL_KEYS[a]].push(Number($(werteId(g, a, e)).value));
    games[g] = { enabled: $(`g-${g}`).checked, werte };
  }
  return {
    games,
    order: $('order').value.split(',').filter(Boolean),
    schneider: { enabled: $('schneider-on').checked },
    schwarz: { enabled: $('schwarz-on').checked },
    verloren: $('verloren').value,
    partnerAbnehmen: $('partner-abnehmen').checked,
    bobbl: Number($('bobbl').value),
    haenger: $('haenger-on').checked,
    geld: { art: $('geld-art').value, cent: Number($('geld-cent').value) },
    allPass: $('allpass').value,
    pflicht: {
      spiel: $('pflicht').value,
      einPunkt: $('pflicht-einpunkt').checked,
      gleichstand: $('pflicht-gleichstand').value,
    },
    einwurfVerdoppelt: $('einwurf-doppelt').checked,
    kontra: {
      enabled: $('kontra-on').checked,
      stufen: Number($('kontra-stufen').value),
      bis: $('kontra-bis').value,
      uebernimmt: $('kontra-uebernimmt').value,
    },
  };
}

function writeRulesForm(r) {
  for (const g of GAMES) {
    $(`g-${g}`).checked = !!r.games[g].enabled;
    for (const [a, e] of WERTE_ZELLEN) $(werteId(g, a, e)).value = String(tableValue(r, g, a, e));
    $(werteId(g, 0, 0)).dataset.alt = String(tableValue(r, g, 0, 0));
  }
  $('schneider-on').checked = r.schneider.enabled;
  $('schwarz-on').checked = r.schwarz.enabled;
  $('verloren').value = r.verloren;
  $('partner-abnehmen').checked = r.partnerAbnehmen;
  $('bobbl').value = String(r.bobbl);
  $('haenger-on').checked = r.haenger;
  $('geld-art').value = r.geld.art;
  $('geld-cent').value = String(r.geld.cent);
  $('allpass').value = r.allPass;
  $('einwurf-doppelt').checked = r.einwurfVerdoppelt;
  $('pflicht-einpunkt').checked = r.pflicht.einPunkt;
  $('pflicht-gleichstand').value = r.pflicht.gleichstand;
  $('kontra-on').checked = r.kontra.enabled;
  $('kontra-stufen').value = String(r.kontra.stufen);
  $('kontra-bis').value = r.kontra.bis;
  $('kontra-uebernimmt').value = r.kontra.uebernimmt;
  refreshRulesForm(r);
  $('order').value = r.order.join(',');
  $('pflicht').value = r.pflicht.spiel;
  refreshRulesForm();
}

// Abhängige Felder: Rangfolge und Pflichtspiel folgen den aktiven Spielen, abgeschaltete Teile werden gesperrt.
function refreshRulesForm(r = readRulesForm()) {
  // Geld pro Hänger nur mit Hänger; ohne Geld kein Betrag.
  const haengerOpt = $('geld-art').querySelector('option[value="haenger"]');
  haengerOpt.disabled = !$('haenger-on').checked;
  if (haengerOpt.disabled && $('geld-art').value === 'haenger') $('geld-art').value = 'bobbl';
  $('geld-cent').disabled = $('geld-art').value === 'aus';
  const current = $('order').value;
  const opts = orderOptions(r.games);
  $('order').replaceChildren(...opts.map((o) => new Option(orderLabel(o), o.join(','))));
  if (opts.some((o) => o.join(',') === current)) $('order').value = current;
  $('order').disabled = opts.length < 2;

  const active = GAMES.filter((g) => r.games[g].enabled);
  const prevPflicht = $('pflicht').value;
  $('pflicht').replaceChildren(
    ...active.map((g) => new Option(GAME_NAME[g], g)),
    new Option('ein Spiel nach Wahl', 'frei'),
  );
  if (active.includes(prevPflicht) || prevPflicht === 'frei') $('pflicht').value = prevPflicht;

  const schneider = $('schneider-on').checked;
  const schwarz = $('schwarz-on').checked;
  for (const g of GAMES) {
    const on = r.games[g].enabled;
    for (const [a, e] of WERTE_ZELLEN) {
      // Nur Zellen, die vorkommen können: Stufen ohne Schneider bzw. Schwarz sind gesperrt.
      const levelOn = (l) => l === 0 || (l === 1 ? schneider : schwarz);
      $(werteId(g, a, e)).disabled = !on || !levelOn(a) || !levelOn(e);
    }
    document.querySelector(`.spiel-zeile[data-spiel="${g}"]`).classList.toggle('aus', !on);
    document.querySelector(`#werte-zeilen tr[data-spiel="${g}"]`).classList.toggle('aus', !on);
  }
  const pflicht = $('allpass').value === 'pflicht';
  for (const id of ['pflicht', 'pflicht-gleichstand', 'pflicht-einpunkt']) $(id).disabled = !pflicht;
  $('pflicht-teil').hidden = !pflicht;
  $('muss-hinweis').hidden = $('pflicht-gleichstand').value !== 'spieler';
  $('einwurf-doppelt').disabled = pflicht;
  $('doppelt-zeile').hidden = pflicht;
  const kontra = $('kontra-on').checked;
  for (const id of ['kontra-stufen', 'kontra-bis', 'kontra-uebernimmt']) $(id).disabled = !kontra;
  markVorlage();
}

function markVorlage() {
  const now = JSON.stringify(readRulesForm());
  for (const b of document.querySelectorAll('[data-vorlage]')) {
    b.classList.toggle('aktiv', JSON.stringify(VORLAGEN[b.dataset.vorlage]()) === now);
  }
}

// Gespeicherte Werte über die Vorgaben legen, auch in verschachtelten Teilen.
// Nur Schlüssel, die die Vorgaben kennen, werden übernommen; validateRules prüft danach alles.
function ergaenze(vorgabe, gespeichert) {
  const istObjekt = (x) => x && typeof x === 'object' && !Array.isArray(x);
  if (!istObjekt(gespeichert)) return vorgabe;
  for (const key of Object.keys(vorgabe)) {
    if (!Object.hasOwn(gespeichert, key)) continue;
    const g = gespeichert[key];
    vorgabe[key] = istObjekt(vorgabe[key]) ? ergaenze(vorgabe[key], g) : g;
  }
  return vorgabe;
}

function loadRules() {
  const stored = storeGet(STORE_KEY);
  // Gespeicherte Regeln kennen neuere Felder womöglich noch nicht: mit Vorgaben ergänzen.
  const parsed = stored && typeof stored === 'object' ? ergaenze(structuredClone(DEFAULT_RULES), stored) : null;
  if (parsed && validateRules(parsed).length === 0) return parsed;
  return structuredClone(DEFAULT_RULES);
}

function rulesNext() {
  const r = readRulesForm();
  // Leere Felder zählen sonst als 0 und ergäben eine irreführende Meldung.
  const leer = [...document.querySelectorAll('.werte input')].find((i) => !i.disabled && i.value.trim() === '');
  const errors = leer ? ['Bitte alle Werte in der Tabelle ausfüllen.'] : validateRules(r);
  setText('rule-errors', errors.join(' '));
  if (errors.length) {
    $('rule-errors').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    (leer ?? $('rule-errors')).focus?.({ preventScroll: true });
    return;
  }
  state.rules = r;
  storeSet(STORE_KEY, r);
  setText('regel-kurz', `Hausregeln: ${rulesSummary(r).join(' · ')}`);
  setMode(state.mode === 'host' ? 'host' : 'local');
  showScreen('besetzen');
}

function rulesSummary(r) {
  const levels = [0, 1, 2].filter((l) => l === 0 || (l === 1 ? r.schneider.enabled : r.schwarz.enabled));
  // Je Spiel die Werte so, wie sie angesagt und geschafft zählen, z. B. „Muck 3/5/10“.
  const games = GAMES.filter((g) => r.games[g].enabled)
    .map((g) => `${GAME_NAME[g]} ${levels.map((l) => tableValue(r, g, l, l)).join('/')}`).join(', ');
  const stufen = [r.schneider.enabled && 'Schneider', r.schwarz.enabled && 'Schwarz'].filter(Boolean);
  const p = r.pflicht;
  const pflicht = `alle weiter: Pflicht-${p.spiel === 'frei' ? 'Spiel nach Wahl' : GAME_NAME[p.spiel]}`
    + `${p.einPunkt ? ', 1 Punkt' : ''}`
    + `, 60:60 ${{ gegner: 'Gegner', spieler: 'Pflichtspieler', ungewertet: 'ungewertet' }[p.gleichstand]}`;
  return [
    games + (stufen.length ? ` (angesagt: normal/${stufen.join('/')})` : ''),
    orderLabel(r.order) + (r.partnerAbnehmen ? '' : ', Partner nimmt nicht ab'),
    stufen.length ? '' : 'ohne Schneider und Schwarz',
    `verloren: Gegner kriegen ${r.verloren === 'angesagt' ? 'den angesagten Wert' : 'den normalen Wert'}`,
    `Bobbl bei ${r.bobbl}${r.haenger ? ', mit Hänger' : ''}`,
    r.geld.art === 'aus' ? '' : `um ${euro(r.geld.cent)} pro ${r.geld.art === 'bobbl' ? 'Bobbl' : 'Hänger'}`,
    r.allPass === 'einwerfen'
      ? `alle weiter: einwerfen${r.einwurfVerdoppelt ? ' (doppelt)' : ''}`
      : pflicht,
    r.kontra.enabled
      ? `${KONTRA_NAME.slice(1, r.kontra.stufen + 1).join('/')} (${KONTRA_BIS_TEXT[r.kontra.bis]}`
        + `${{ aus: '', gleichstand: '', ganz: ', übernimmt ganz' }[r.kontra.uebernimmt]})`
      : 'ohne Kontra',
  ].filter(Boolean);
}

function fillTrumpRows() {
  for (const g of GAMES) {
    $(`trumpf-${g}`).replaceChildren(...TRUMP_ORDER[g].map((id) => cardFace(id)));
  }
}

// ---------- Tisch besetzen ----------

function setMode(mode) {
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

function seatStatus(i) {
  if (state.mode !== 'host' || i === 0) return null;
  const t = state.seatTypes[i];
  if (state.host?.isPending(i)) return { text: t === 'bot' ? 'Bot spielt, Einladung offen' : 'Einladung offen', ok: false };
  if (t === 'bot') return { text: 'Bot spielt', ok: true };
  if (state.host?.isOpen(i)) return { text: 'verbunden!', ok: true };
  return { text: state.host?.isPending(i) ? 'Einladung offen' : 'noch nicht eingeladen', ok: false };
}

function buildSeatPlan() {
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

function changeSeatType(i, select) {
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
function substituteDisconnected() {
  if (state.mode !== 'host') return;
  for (let seat = 1; seat < 4; seat++) {
    if (state.seatTypes[seat] === 'remote' && !state.host?.isOpen(seat)) {
      state.seatTypes[seat] = 'bot';
      state.substituted.add(seat);
    }
  }
}

// Tisch besetzen während einer laufenden Partie (Gastgeber holt einen Mitspieler zurück).
function refreshSeatingScreen() {
  const running = partyVisible();
  $('austeilen').textContent = running ? 'Zurück an den Tisch' : 'Austeilen!';
  $('besetzen-zurueck').hidden = running;
  $('schritt-regeln').disabled = running;
  $('modus-lokal').disabled = running;
  $('modus-host').disabled = running;
  buildSeatPlan();
}

function deal() {
  if (partyVisible()) return zurueckZumTisch();
  if (!state.rules) return showScreen('regeln');
  if (state.mode === 'host') return startHostGame();
  return startLocalGame();
}

function startLocalGame() {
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

function startHostGame() {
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
function einladungsLink(code) {
  return `${location.origin}${location.pathname}#${LINK_KEY}=${code}`;
}

function stunServers(inputId) {
  const url = $(inputId).value.trim();
  return url && /^stuns?:[A-Za-z0-9.\-:]+$/.test(url) ? [{ urls: url }] : [];
}

async function startInvite(seat) {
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
    setText('invite-hinweis', lokal ? 'Hinweis: Dieser Link funktioniert nur, wenn der Mitspieler im selben WLAN ist. Für Mitspieler über das Internet unten einen STUN-Server eintragen und neu einladen.' : '');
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
async function applyAnswer() {
  if (!state.host) return setText('lobby-error', 'Erst eine Einladung erzeugen.');
  try {
    const { seat, name } = await state.host.acceptAnswer($('answer-code').value.trim());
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

function platzName(seat) {
  return seat >= ERSTER_ZUSCHAUER ? (state.zuschauer[seat]?.name ?? 'Zuschauer') : state.names[seat];
}

function freierZuschauerPlatz() {
  for (let s = ERSTER_ZUSCHAUER; s <= MAX_PLATZ; s++) {
    if (!state.zuschauer[s] && !state.host?.isPending(s) && !state.host?.isOpen(s)) return s;
  }
  return null;
}

function zuschauerStatus(seat, status) {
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

function zuschauerAnzeigen() {
  const teil = $('zuschauer-teil');
  teil.hidden = state.mode !== 'host';
  if (teil.hidden) return;
  const namen = Object.values(state.zuschauer).filter((z) => z.verbunden).map((z) => z.name);
  setText('zuschauer-liste', namen.length ? `Zuschauer: ${namen.join(', ')}` : 'Noch keine Zuschauer.');
  $('zuschauer-einladen').disabled = freierZuschauerPlatz() === null;
}

// Plätze tauschen, solange keine Partie läuft (z. B. wer mit wem zusammenspielt).
function tauscheSitze(a, b) {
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
const URSACHEN = 'Häufige Ursachen: nicht im selben WLAN (dann brauchen beide Seiten denselben STUN-Server) · Gäste-WLAN, in dem sich die Geräte nicht sehen · beide im Mobilfunknetz (ohne Relay-Server klappt das oft nicht).';

// Verbindungsstatus eines Gastes. Bricht während einer Partie ein Gast ab, übernimmt ein Bot.
function onHostStatus(seat, status) {
  if (state.mode !== 'host') return;
  if (seat >= ERSTER_ZUSCHAUER) return zuschauerStatus(seat, status);
  if (state.inviteSeat === seat) {
    state.inviteSeat = null;
    $('einladung').hidden = true;
    setText('lobby-error', status === 'verbunden'
      ? ''
      : `Die Verbindung zu ${state.names[seat]} ist nicht zustande gekommen. ${URSACHEN} Bitte neu einladen.`);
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

function onHostMessage(seat, msg) {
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

async function copyField(id, okTarget) {
  const text = $(id).value;
  try {
    await navigator.clipboard.writeText(text);
    setText(okTarget, 'Kopiert.');
  } catch {
    $(id).select();
    setText(okTarget, 'Bitte von Hand kopieren (Text ist markiert).');
  }
}

async function shareField(id, errTarget) {
  try {
    const wert = $(id).value;
    const istLink = wert.includes(`#${LINK_KEY}=`);
    await navigator.share(istLink ? { title: 'Mucken', text: 'Komm an den Mucken-Tisch:', url: wert } : { text: wert });
  } catch (e) {
    if (e?.name !== 'AbortError') setText(errTarget, 'Teilen hat nicht geklappt. Bitte kopieren.');
  }
}

// QR-Code des Einladungslinks, groß über der Seite.
function zeigeQr() {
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

function schliesseQr() {
  $('qr-ansicht').hidden = true;
  $('qr-bild').replaceChildren();
  $('invite-qr').focus();
}

// ---------- Beitreten (Gast) ----------

async function guestAnswer() {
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

function onGuestStatus(status) {
  if (state.mode !== 'guest') return;
  if (status === 'verbunden') {
    state.guestVerbunden = true;
    wachHalten();
    setText('guest-status', 'Verbunden! Warte, bis der Gastgeber austeilt … Tipp: Seite offen lassen, nicht wegwischen.');
  } else {
    state.guestLost = true;
    setText('guest-status', state.guestVerbunden
      ? 'Verbindung zum Gastgeber getrennt. Für einen Wiedereinstieg eine neue Einladung erbitten.'
      : `Die Verbindung ist nicht zustande gekommen. ${URSACHEN} Bitte um eine neue Einladung.`);
    if (state.guestView) renderTable(state.guestView, state.guestView.seat ?? 0, true);
  }
}

const GAST_ABSTAND = 40; // ms zwischen zwei gezeichneten Ansichten
const GAST_PUFFER = 12; // mehr wartende Ansichten gibt es im normalen Spiel nicht

function drawGuestView() {
  state.guestTimer = null;
  const queue = state.guestQueue ?? [];
  const view = queue.shift();
  if (!view || state.mode !== 'guest') { state.guestQueue = []; return; }
  if (queue.length) state.guestTimer = setTimeout(drawGuestView, GAST_ABSTAND);
  state.guestDrawn = performance.now();
  if (state.guestView?.phase === 'fertig' && view.phase !== 'fertig') resetAni(); // neue Runde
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

function onGuestMessage(msg) {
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

// ---------- Spiellauf ----------

// Wendet eine Aktion für einen Sitz an. Gibt eine Fehlermeldung zurück oder null.
function apply(seat, action) {
  if (!state.game) return 'Kein Spiel aktiv.';
  try {
    if (action?.type === 'ansage') {
      const game = action.game ?? null;
      const level = action.level ?? 0;
      if (game !== null && typeof game !== 'string') throw new Error('Ungültige Ansage.');
      state.game.announce(seat, game, level);
    } else if (action?.type === 'karte') {
      if (typeof action.id !== 'string') throw new Error('Ungültige Karte.');
      state.game.play(seat, action.id);
    } else if (action?.type === 'vor') {
      if (typeof action.id !== 'string') throw new Error('Ungültige Karte.');
      state.game.vorwerfen(seat, action.id);
    } else if (action?.type === 'kontra') {
      state.game.double(seat);
    } else if (action?.type === 'gut') {
      state.game.kontraGut(seat);
    } else {
      throw new Error('Unbekannte Aktion.');
    }
  } catch (e) {
    return e.message;
  }
  refresh();
  return null;
}

function humanCount() {
  return state.localTypes.filter((t) => t === 'human').length;
}

function refresh() {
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

// ---------- Partie speichern und fortsetzen ----------
// Nach jedem Zug liegt die Partie im Speicher des Browsers. Wird der Tab geschlossen oder
// lädt das Handy die Seite neu, geht es über „Partie fortsetzen“ weiter. Mitspieler über das
// Netz werden dabei zu Bots und lassen sich über „Mitspieler“ neu einladen.

function partieSpeichern() {
  const g = state.game;
  if (!g || (state.mode !== 'local' && state.mode !== 'host')) return;
  const types = state.mode === 'host'
    ? state.hostTypes.map((t, i) => (state.substituted.has(i) ? 'remote' : t))
    : state.localTypes.slice();
  storeSet(PARTIE_KEY, { mode: state.mode, types, game: g.toJSON() });
}

// Gespeicherte Partie lesen und vollständig prüfen; null, wenn keine (brauchbare) da ist.
function gespeichertePartie() {
  const d = storeGet(PARTIE_KEY);
  if (!d || typeof d !== 'object' || !Array.isArray(d.types) || d.types.length !== 4) return null;
  const erlaubt = d.mode === 'host' ? ['self', 'remote', 'bot'] : d.mode === 'local' ? ['human', 'bot'] : null;
  if (!erlaubt || !d.types.every((t) => erlaubt.includes(t))) return null;
  if (d.mode === 'host' && d.types[0] !== 'self') return null;
  if (d.mode === 'local' && !d.types.includes('human')) return null;
  try {
    const game = Game.fromJSON(d.game);
    return { mode: d.mode, types: d.types, game };
  } catch {
    return null;
  }
}

function partieFortsetzen() {
  const d = gespeichertePartie();
  if (!d) {
    $('start-fortsetzen').hidden = true;
    return;
  }
  leaveGame(false);
  setMode(d.mode);
  state.rules = d.game.rules;
  state.names = d.game.names.slice();
  if (d.mode === 'host') {
    state.hostTypes = d.types.slice();
    state.seatTypes = state.hostTypes;
    for (let i = 1; i < 4; i++) {
      if (state.hostTypes[i] === 'remote') {
        state.hostTypes[i] = 'bot';
        state.substituted.add(i);
      }
    }
    if (state.substituted.size) {
      d.game.history.push({ type: 'info', text: 'Partie fortgesetzt. Bots halten die Plätze der Mitspieler frei – über „Mitspieler“ neu einladen.' });
    }
  } else {
    state.localTypes = d.types.slice();
    state.seatTypes = state.localTypes;
  }
  state.game = d.game;
  state.revealed = null;
  state.lastViewer = 0;
  resetAni();
  showScreen('tisch');
  refresh();
}

// ---------- Name beim Spielstart ----------
// Vor jedem neuen Spiel fragt ein kleiner Dialog nach dem eigenen Namen, vorausgefüllt mit dem
// zuletzt benutzten. Bestätigen genügt; „Zurück“ oder Esc bricht ab.

function frageName(weiter) {
  const d = $('name-dialog');
  state.nameWeiter = weiter;
  $('name-eingabe').value = cleanName(storeGet(NAME_KEY)) || '';
  $('name-eingabe').placeholder = state.names[0];
  d.showModal();
  $('name-eingabe').select();
}

function nameUebernehmen() {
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
function schnellLosspielen() {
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

function berechneTipp(view) {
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

function uebungsrunde() {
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

const BEGRIFFE = {
  bobbl: 'Ein Bobbl ist eine Partie bis zur eingestellten Punktzahl (21 oder 31). Wer zuerst dort ist, gewinnt; das andere Paar bekommt einen Bobbl angeschrieben.',
  haenger: 'Ein Hänger geht über mehrere Bobbl: Wer zuerst zwei Bobbl gewinnt, gewinnt den Hänger. Steht es 1:1, „geht es in den Hänger“.',
  einwurf: 'Sagen alle „weiter“, wird eingeworfen und neu gegeben. Je nach Hausregel zählt das nächste Spiel dann doppelt, nach mehreren Einwürfen in Folge 4-, 8- oder 16-fach.',
  pflicht: 'Sagen alle „weiter“, muss beim Pflichtspiel spielen, wer den Eichel-Ober hat – zusammen mit seinem Partner.',
  schneider: 'Schneider: Die Verlierer haben höchstens 30 Augen. Das zählt mehr als ein einfaches Spiel.',
  schwarz: 'Schwarz: Die Verlierer haben keinen einzigen Stich gemacht.',
  kontra: 'Kontra verdoppelt das Spiel. Darauf kann Re folgen, dann Hirsch und Supra – jede Stufe verdoppelt noch einmal.',
  augen: 'Augen sind die Kartenpunkte: Ass 11, Zehn 10, König 4, Ober 3, Unter 2, Neun 0 – zusammen 120. Gewonnen hat, wer mehr als 60 hat.',
};

function begriff(wort, schluessel) {
  const b = el('button', 'begriff', wort);
  b.type = 'button';
  b.dataset.begriff = schluessel;
  return b;
}

function zeigeBegriff(knopf) {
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

function schliesseBegriff() {
  $('begriff-tipp').hidden = true;
  state.begriffKnopf?.setAttribute('aria-expanded', 'false');
  state.begriffKnopf = null;
}

// Statische Begriffe im HTML (<span data-begriff="…">) werden zu Knöpfen.
function begriffeAufbauen() {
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

// ---------- Sprüche am Tisch ----------
// Nur feste Sprüche aus sprache.js; über das Netz geht allein die Kennung.

const SPRUCH_DAUER = 3500;
const SPRUCH_ABSTAND = 2500;

function spruchErlaubt(seat, abstand) {
  const jetzt = performance.now();
  if (jetzt - state.spruchZuletzt[seat] < abstand) return false;
  state.spruchZuletzt[seat] = jetzt;
  return true;
}

function zeigeSpruch(seat, id, text = null) {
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
function anGaeste(msg) {
  if (state.mode !== 'host' || !state.host) return;
  for (let s = 1; s <= MAX_PLATZ; s++) {
    if ((s >= ERSTER_ZUSCHAUER || state.seatTypes[s] === 'remote') && state.host.isOpen(s)) state.host.send(s, msg);
  }
}

// ---------- Chat (nur beim Spiel über das Netz) ----------
// Freier Text, aber nur als reiner Text (textContent), höchstens 140 Zeichen, gedrosselt.
// Der Gastgeber prüft und verteilt; Gäste prüfen erneut.

const CHAT_ABSTAND = 1000;
const CHAT_MAX_ZEILEN = 30;

function chatAktiv() {
  return state.mode === 'guest' ? !!state.guestView : state.mode === 'host' && !!state.game;
}

function chatErlaubt(seat, abstand = CHAT_ABSTAND) {
  const jetzt = performance.now();
  state.chatZuletzt ??= [-1e9, -1e9, -1e9, -1e9];
  if (jetzt - state.chatZuletzt[seat] < abstand) return false;
  state.chatZuletzt[seat] = jetzt;
  return true;
}

function chatSenden() {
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

function zeigeChat(seat, text) {
  anGaeste({ type: 'chat', seat, text });
  const names = state.mode === 'guest' ? state.guestView?.names : state.game?.names;
  const eigener = seat === eigenerSpruchSitz();
  if (!state.opt.chat && !eigener) return;
  state.chatLog.push({ seat, name: names?.[seat] ?? `Platz ${seat + 1}`, text });
  if (state.chatLog.length > CHAT_MAX_ZEILEN) state.chatLog.splice(0, state.chatLog.length - CHAT_MAX_ZEILEN);
  if (!eigener && !$('spruch-menue').open) $('spruch-knopf').classList.add('ungelesen');
  chatAnzeigen();
  zeigeSpruch(seat, null, text.length > 60 ? `${text.slice(0, 58)}…` : text); // ganz steht er im Chat-Verlauf
}

function chatAnzeigen() {
  const an = chatAktiv();
  const zuschauer = state.mode === 'guest' && state.guestView?.seat === null;
  $('chat-teil').hidden = !an;
  $('spruch-knopf').textContent = zuschauer ? 'Chat' : an ? 'Sagen' : 'Spruch';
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

function loescheSprueche() {
  for (const s of state.sprueche) if (s) clearTimeout(s.timer);
  state.sprueche = [null, null, null, null];
  state.spruchZuletzt = [-1e9, -1e9, -1e9, -1e9];
  state.spruchStand = null;
  state.chatLog = [];
  state.srStich = null;
  state.chatZuletzt = null;
  $('spruch-knopf').classList.remove('ungelesen');
}

// Wer spricht am eigenen Gerät? Gastgeber: Platz 0; Ein-Gerät: wer gerade die Karten sieht.
function eigenerSpruchSitz() {
  if (state.mode === 'guest') return state.guestView?.seat ?? null;
  if (!state.game) return null;
  if (state.mode === 'host') return 0;
  if (humanCount() <= 1) return state.localTypes.indexOf('human');
  return state.revealed ?? null;
}

function sagSpruch(id) {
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
function sprichAmTisch(seat, id) {
  anGaeste({ type: 'spruch', seat, id });
  zeigeSpruch(seat, id);
}

function fuelleSpruchMenue() {
  $('spruch-liste').replaceChildren(...SPRUECHE.map((id) => button('brett brett-mini', spruchText(id), () => sagSpruch(id))));
}

// Bots reden gelegentlich: bei eigenem Kontra und am Rundenende. Zufall reicht hier,
// es ist nur Beiwerk.
function botSprueche(g) {
  if (!g) return;
  const vorher = state.spruchStand;
  const jetzt = { partie: g, stufe: g.kontra.stufe, fertig: g.phase === 'fertig' };
  state.spruchStand = jetzt;
  if (!vorher || vorher.partie !== g) return;
  const istBot = (s) => state.seatTypes[s] === 'bot';
  if (jetzt.stufe > vorher.stufe) {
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
    else if (gewonnen && res.erreicht > 0 && Math.random() < 0.6) id = 'schneider';
    else if (Math.random() < 0.35) {
      const wahl = gewonnen ? ['gut', 'glueck', 'prost'] : ['mist', 'besser'];
      id = wahl[Math.floor(Math.random() * wahl.length)];
    }
    if (id) botSagt(wer, id, SWEEP_DELAY_MS + 500);
  }
}

function botSagt(seat, id, verzoegerung) {
  const g = state.game;
  setTimeout(() => {
    if (state.game !== g || state.seatTypes[seat] !== 'bot') return;
    if (spruchErlaubt(seat, SPRUCH_ABSTAND)) sprichAmTisch(seat, id);
  }, verzoegerung);
}

function renderLocalOrHost() {
  const g = state.game;
  if (!g) return;
  let viewer;
  if (state.mode === 'host') viewer = 0;
  else viewer = state.revealed; // Ein-Gerät: nur der Sitz, der gerade dran ist, sieht seine Hand
  if (viewer !== null && viewer !== undefined) state.lastViewer = viewer;
  const view = g.view(viewer ?? null);
  renderTable(view, viewer ?? state.lastViewer, viewer !== null && viewer !== undefined);
}

function broadcast() {
  if (state.mode !== 'host' || !state.game) return;
  for (let seat = 1; seat < 4; seat++) {
    if (state.seatTypes[seat] === 'remote' && state.host?.isOpen(seat)) {
      state.host.send(seat, { type: 'view', view: state.game.view(seat) });
    }
  }
  const zuschauen = Object.keys(state.zuschauer).map(Number).filter((s) => state.host?.isOpen(s));
  if (zuschauen.length) {
    const sicht = state.game.view(null);
    for (const s of zuschauen) state.host.send(s, { type: 'view', view: sicht });
  }
}

function scheduleBot() {
  clearTimeout(state.botTimer);
  state.botTimer = null;
  const g = state.game;
  if (!g || g.phase === 'fertig' || g.turnSeat === null) return;
  const seat = g.turnSeat;
  if (state.seatTypes[seat] !== 'bot') return;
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

function botAction(g, seat) {
  if (g.phase === 'ansage') return botAnnounceAction(seat);
  const next = g.canDouble(seat);
  if (g.kontra.frage) return next && botDouble(g, seat, next) ? { type: 'kontra' } : { type: 'gut' };
  // Vor der eigenen Karte darf ein Bot Kontra geben, wenn die Hausregel es zulässt.
  if (next && botDouble(g, seat, next)) return { type: 'kontra' };
  return { type: 'karte', id: botPlay(g, seat) };
}

function botAnnounceAction(seat) {
  const a = state.game.pflichtWahl === seat ? botPflicht(state.game, seat) : botAnnounce(state.game, seat);
  return { type: 'ansage', game: a ? a.game : null, level: a ? a.level ?? 0 : 0 };
}

// Sichtschutz am gemeinsamen Gerät.
function showCover(seat) {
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
function fillCoverKontra(seat) {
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
function sendAction(action) {
  if (state.mode === 'guest') {
    if (!state.guest?.isOpen()) return setStatus('Verbindung zum Gastgeber verloren – die Partie ist für dich unterbrochen.');
    state.guest.send({ type: 'action', action });
    return;
  }
  const seat = state.mode === 'host' ? 0 : state.revealed;
  if (seat === null || seat === undefined) return;
  const err = apply(seat, action);
  if (err) {
    setStatus(err);
    Klang.play('nein');
  }
}

function nextRound() {
  if (!state.game || state.game.phase !== 'fertig') return;
  substituteDisconnected();
  state.game.nextRound();
  state.revealed = null;
  resetAni();
  refresh();
}

// ---------- Darstellung: Tisch ----------

function setStatus(text, mine = false) {
  const s = $('status');
  s.textContent = text;
  s.classList.toggle('du', mine);
}

function resetAni() {
  stopGeben();
  state.klangVorher = null; // neue Runde oder Partie: Austeilen klingt wieder
  clearTimeout(ani.timer);
  ani.seen = new Set();
  ani.sweepKey = null;
  ani.swept = null;
  ani.timer = null;
}

const rel = (seat, viewer) => (seat - viewer + 4) % 4;

function renderTable(view, viewer, showHand) {
  state.tipp = showHand ? berechneTipp(view) : null;
  if (playSounds(view, viewer) === 'neue-runde') startGeben(view, viewer);
  renderStand(view, viewer);
  for (let k = 0; k < 4; k++) renderSeat(view, (viewer + k) % 4, k, viewer);
  renderStich(view, viewer);
  renderStatus(view, viewer, showHand);
  renderAnsage(view, showHand);
  renderHand(view, showHand);
  renderLog(view);
  renderResult(view, viewer);
  if ($('chat-teil').hidden === chatAktiv()) chatAnzeigen();
  ansageFuerBildschirmleser(view);
}

// Bildschirmleser: jede neu gespielte Karte einmal ansagen („Sepp: Herz-Ass“).
function ansageFuerBildschirmleser(view) {
  const jetzt = view.trick.map((p) => `${p.seat}${p.id}`);
  const vorher = state.srStich ?? [];
  // Neuer Stich: Was im alten fehlte, steckt im letzten Stich.
  const neu = view.trick.filter((p) => !vorher.includes(`${p.seat}${p.id}`));
  state.srStich = jetzt;
  if (!neu.length || neu.length > 2) return; // Erstaufbau oder Sprung: nicht alles vorlesen
  setText('sr-ansage', neu.map((p) => `${view.names[p.seat]}: ${cardLabel(p.id)}`).join('. '));
}

// ---------- Tastenkürzel am Tisch ----------
// Nur am Tisch, nicht in Eingabefeldern, nicht mit Strg/Alt/Meta und nicht bei offenem Dialog.
function tastenkuerzel(e) {
  if (state.screen !== 'tisch' || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]') || $('name-dialog').open || !$('cover').hidden || !$('qr-ansicht').hidden) return;
  const klick = (knopf) => {
    if (!knopf || knopf.disabled || knopf.closest('[hidden]')) return false;
    knopf.click();
    return true;
  };
  const taste = e.key.toLowerCase();
  let ok = false;
  if (/^[1-6]$/.test(taste)) ok = klick(document.querySelectorAll('#hand .karte-knopf')[Number(taste) - 1]);
  else if (taste === 'w') ok = klick(document.querySelector('#ansage:not([hidden]) .brett.weiter'));
  else if (taste === 'k') ok = klick(document.querySelector('#kontra-leiste .kontra-knopf')) || klick([...document.querySelectorAll('#ansage:not([hidden]) .brett:not(.weiter)')].find((b) => /!$/.test(b.textContent)));
  else if (taste === 'l') ok = klick($('zeige-letzten'));
  else if (taste === 'v') ok = klick($('zeige-verlauf'));
  else if (taste === 'n') ok = klick(document.getElementById('naechste-runde'));
  else if (taste === 's') {
    $('spruch-menue').open = true;
    (chatAktiv() && !$('chat-eingabe').closest('[hidden]') ? $('chat-eingabe') : $('spruch-liste').querySelector('button'))?.focus();
    ok = true;
  }
  if (ok) e.preventDefault();
}

// Klänge aus dem Unterschied zur letzten Ansicht: So klingt es beim Gastgeber, am gemeinsamen
// Gerät und bei Gästen gleich, und ein bloßes Neuzeichnen (z. B. Anzeige-Optionen) bleibt still.
function playSounds(view, viewer) {
  const prev = state.klangVorher;
  const now = {
    runde: `${view.dealer}|${view.einwuerfe}|${view.bobblLost.join()}|${view.scores.join()}`,
    phase: view.phase,
    calls: JSON.stringify(view.calls),
    karten: view.trick.length + view.vor.length + 4 * (view.tricks[0] + view.tricks[1]),
    kontra: view.kontra.stufe,
  };
  state.klangVorher = now;
  // Neue Runde ausgeteilt
  if (view.phase === 'ansage' && view.ansage.done === 0 && view.calls.every((c) => c === null)
    && (!prev || prev.runde !== now.runde || prev.phase !== 'ansage')) {
    return 'neue-runde'; // Klang und Bild kommen vom Austeilen (startGeben)
  }
  if (!prev) return;
  if (now.calls !== prev.calls && prev.phase === 'ansage') {
    // Nur ein angesagtes Spiel klingt, „weiter“ bleibt still.
    const neu = view.calls.some((c, i) => c && c !== 'weiter' && JSON.stringify(c) !== JSON.stringify(JSON.parse(prev.calls)[i]));
    if (neu) Klang.play('ansage');
  }
  if (now.kontra > prev.kontra) Klang.play('klopfen');
  if (now.karten > prev.karten) Klang.play('karte');
  if (view.phase === 'fertig' && prev.phase !== 'fertig' && view.result) {
    const res = view.result;
    const humanTeams = new Set(state.localTypes.map((t, i) => (t === 'human' ? i % 2 : null)).filter((t) => t !== null));
    const neutral = state.mode === 'local' && humanTeams.size > 1;
    if (res.ungewertet) return;
    // Nach dem Einsammeln des letzten Stichs klingt das Ergebnis.
    // Per Zeitgeber statt im Voraus eingeplant: Aufstehen oder neues Austeilen bricht ihn ab.
    const name = neutral || res.winner === viewer % 2 ? 'sieg' : 'nein';
    clearTimeout(state.ergebnisKlang);
    state.ergebnisKlang = setTimeout(() => Klang.play(name), SWEEP_DELAY_MS + 300);
  }
}

// ---------- Austeilen sichtbar machen ----------
// Der Geber teilt reihum ab der Vorhand aus, zweimal je drei Karten. Jede Karte fliegt vom Geber
// zum Platz (bzw. in die eigene Hand) und erscheint dort erst bei der Ankunft. Solange ausgeteilt
// wird, warten Bots und die Ansage. Bei „Bewegung reduzieren“ entfällt die Animation.
const GEBEN = { pakete: 2, proPaket: 3, kartenAbstand: 150, paketAbstand: 560, flug: 420, mischen: 750 };

function stopGeben() {
  clearTimeout(state.ergebnisKlang);
  if (state.geben) for (const t of state.geben.timers) clearTimeout(t);
  state.geben = null;
  document.querySelectorAll('.flug-karte').forEach((n) => n.remove());
}

function startGeben(view, viewer) {
  stopGeben();
  // Eine echte neue Runde kommt nie schneller als das Austeilen selbst. Kommt sie doch
  // (fehlerhafter oder böswilliger Gastgeber), ohne Animation und Klang weiterzeichnen.
  const jetzt = performance.now();
  const zuSchnell = jetzt - (state.gebenStart ?? -1e9) < 2500;
  state.gebenStart = jetzt;
  if (zuSchnell) return;
  if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    Klang.play('mischen');
    return;
  }
  const g = { viewer: viewer ?? 0, dealt: [0, 0, 0, 0], timers: [] };
  state.geben = g;
  // Am gemeinsamen Gerät erst austeilen, dann das Gerät weitergeben (Sichtschutz danach).
  if (state.mode === 'local') $('cover').hidden = true;
  Klang.play('mischen');
  const order = [1, 2, 3, 4].map((i) => (view.dealer + i) % 4);
  let t = GEBEN.mischen;
  for (let p = 0; p < GEBEN.pakete; p++) {
    for (const seat of order) {
      for (let i = 0; i < GEBEN.proPaket; i++) {
        g.timers.push(setTimeout(() => flyCard(g, view.dealer, seat), t + i * GEBEN.kartenAbstand));
      }
      t += GEBEN.paketAbstand;
    }
  }
  g.timers.push(setTimeout(() => {
    if (state.geben !== g) return;
    state.geben = null;
    if (state.mode === 'guest') rerender();
    else refresh(); // zeichnet neu, zeigt ggf. den Sichtschutz und startet die Bots
  }, t + GEBEN.flug + 150));
}

function flyCard(g, from, to) {
  if (state.geben !== g) return;
  if (state.screen !== 'tisch') { g.dealt[to]++; return; } // Tisch nicht sichtbar: still weiterzählen
  const center = (node) => {
    const r = node.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const seatBox = (seat) => $(`platz-${rel(seat, g.viewer)}`);
  const src = seatBox(from).querySelector('.deckel') ?? seatBox(from);
  const k = rel(to, g.viewer);
  const dst = k === 0 ? $('hand') : (seatBox(to).querySelector('.ruecken') ?? seatBox(to));
  const a = center(src);
  const b = center(dst);
  const fly = el('div', 'flug-karte');
  fly.append(cardFace(null));
  fly.style.left = `${a.x}px`;
  fly.style.top = `${a.y}px`;
  document.body.append(fly);
  Klang.play('austeilen');
  const dreh = (Math.random() - 0.5) * 30;
  const anim = fly.animate([
    { transform: 'translate(-50%, -50%) rotate(0deg) scale(0.9)' },
    { transform: `translate(calc(-50% + ${b.x - a.x}px), calc(-50% + ${b.y - a.y}px)) rotate(${dreh + 360}deg) scale(1)` },
  ], { duration: GEBEN.flug, easing: 'cubic-bezier(0.25, 0.6, 0.3, 1)' });
  anim.onfinish = () => {
    fly.remove();
    if (state.geben !== g) return;
    g.dealt[to]++;
    rerender();
  };
}

function renderSeat(view, seat, k, viewer) {
  const box = $(`platz-${k}`);
  box.replaceChildren();
  box.classList.toggle('dran', view.turn === seat && view.phase !== 'fertig');

  const deckel = el('div', 'deckel');
  deckel.append(el('span', 'deckel-name', view.names[seat]));
  const sub = k === 0 ? (state.mode === 'local' && humanCount() > 1 ? 'am Zug' : 'du') : k === 2 ? 'Partner' : 'Gegner';
  const zuschauer = view.seat === null && state.mode === 'guest';
  if (!(k === 0 && state.mode === 'local' && humanCount() > 1) && !zuschauer) deckel.append(el('span', 'deckel-zeile', sub));
  if (view.dealer === seat) deckel.append(el('span', 'rolle geber', 'gibt'));
  // Kontra-Stufen, die dieser Platz gesagt hat (z. B. „Kontra · Hirsch“)
  const kw = view.phase !== 'ansage' ? view.kontra.wer.map((x, i) => (x === seat ? KONTRA_NAME[i + 1] : null)).filter(Boolean) : [];
  const kText = kw.length ? ` · ${kw.join(' · ')}` : '';
  if (view.contract && view.phase !== 'ansage') {
    if (view.contract.seat === seat) deckel.append(el('span', 'rolle', `spielt ${view.contract.pflicht ? 'Pflicht-' : ''}${contractName(view.contract)}${kText}`));
    else if ((view.contract.seat + 2) % 4 === seat) deckel.append(el('span', 'rolle', `spielt mit${kText}`));
    else if (kw.length) deckel.append(el('span', 'rolle kontra', kw.join(' · ')));
  }
  box.append(deckel);

  if (k !== 0) {
    const backs = el('div', 'ruecken');
    const n = state.geben ? Math.min(view.handCounts[seat], state.geben.dealt[seat]) : view.handCounts[seat];
    for (let i = 0; i < n; i++) backs.append(cardFace(null));
    backs.setAttribute('aria-label', `${view.names[seat]}: ${view.handCounts[seat]} Karten`);
    box.append(backs);
  }

  // Ein Spruch am Tisch verdrängt für kurze Zeit die übrigen Sprechblasen.
  const spruch = state.sprueche[seat];
  if (spruch) {
    box.append(el('span', 'sprechblase spruch', spruch.text ?? spruchText(spruch.id)));
    return;
  }
  // Sprechblase während der Ansage
  if (view.phase === 'ansage' && view.calls) {
    const c = view.calls[seat];
    if (c === 'weiter') box.append(el('span', 'sprechblase weiter', 'Weiter!'));
    else if (c) box.append(el('span', 'sprechblase spiel', `${announceName(c.game, c.level)}!`));
  }
  // Während eine Antwort auf Kontra aussteht, ruft der Platz, der zuletzt gedoppelt hat.
  const kv = view.kontra;
  if (view.phase === 'spiel' && kv.frage?.art === 'antwort' && kv.wer[kv.wer.length - 1] === seat) {
    box.append(el('span', 'sprechblase spiel', `${KONTRA_NAME[kv.stufe]}!`));
  }
}

function renderStich(view, viewer) {
  const box = $('stich');
  $('zeige-letzten').disabled = !view.lastTrick;
  // Knopf „letzter Stich“ bei laufendem Stich: kurz den letzten Stich in die Mitte legen.
  // Sobald im laufenden Stich eine Karte dazukommt, endet das Zeigen.
  if (state.peekLast && view.trick.length + view.vor.length !== state.peekLaenge) state.peekLast = false;
  if (state.peekLast && view.lastTrick && view.trick.length) {
    box.replaceChildren();
    box.classList.remove('einsammeln', 'eingesammelt');
    box.classList.add('zeigen');
    for (const p of view.lastTrick.plays) {
      const slot = el('div', `stich-karte pos-${rel(p.seat, viewer)}`);
      if (p.seat === view.lastTrick.winner) slot.classList.add('sieger');
      slot.append(cardFace(p.id, { eck: state.opt.eck }));
      slot.setAttribute('aria-label', `${view.names[p.seat]}: ${cardLabel(p.id)}`);
      box.append(slot);
    }
    return;
  }
  if (state.peekLast || view.trick.length) box.classList.remove('zeigen');
  state.peekLast = false;
  const showingLast = view.trick.length === 0 && !!view.lastTrick && view.phase !== 'ansage';
  // Vorgeworfene Karten liegen schon offen am Platz ihres Spielers.
  const plays = view.trick.length ? [...view.trick, ...view.vor] : showingLast ? view.lastTrick.plays : [];
  const vorSeats = new Set(view.vor.map((p) => p.seat));
  const key = plays.map((p) => p.id).join(',');

  box.replaceChildren();
  box.classList.remove('einsammeln', 'eingesammelt');
  for (const p of plays) {
    const k = rel(p.seat, viewer);
    const slot = el('div', `stich-karte pos-${k}`);
    if (!ani.seen.has(p.id)) slot.classList.add('neu');
    if (view.trick.length && vorSeats.has(p.seat)) slot.classList.add('vorgeworfen');
    if (showingLast && p.seat === view.lastTrick.winner) slot.classList.add('sieger');
    slot.append(cardFace(p.id, { eck: state.opt.eck }));
    slot.setAttribute('aria-label', `${view.names[p.seat]}: ${cardLabel(p.id)}`);
    box.append(slot);
  }
  ani.seen = new Set(plays.map((p) => p.id));

  $('zeige-letzten').disabled = !view.lastTrick;
  if (showingLast) {
    box.dataset.zu = String(rel(view.lastTrick.winner, viewer));
    if (ani.swept === key) {
      box.classList.add('eingesammelt');
    } else if (ani.sweepKey !== key) {
      clearTimeout(ani.timer);
      ani.sweepKey = key;
      ani.timer = setTimeout(() => {
        ani.swept = key;
        $('stich').classList.add('einsammeln');
        Klang.play('stich');
      }, SWEEP_DELAY_MS);
    }
  } else {
    clearTimeout(ani.timer);
    ani.sweepKey = null;
  }
}

function trickPoints(plays) {
  return plays.reduce((sum, p) => sum + POINTS[parseCard(p.id).r], 0);
}

function renderStatus(view, viewer, showHand) {
  if (state.mode === 'guest' && state.guestLost) {
    return setStatus('Verbindung zum Gastgeber verloren – die Partie ist für dich unterbrochen.');
  }
  const names = view.names;
  const mine = showHand && view.turn !== null && view.turn === view.seat;
  if (state.geben && view.phase === 'ansage') return setStatus(sag.gibtAus(names[view.dealer]));
  if (view.phase === 'ansage') {
    if (mine) return setStatus(''); // die Ansage-Tafel in der Mitte fragt selbst
    if (view.ansage.pflichtWahl !== null) {
      return setStatus(sag.mussWaehlen(names[view.turn]));
    }
    const ann = view.ansage?.ann;
    const ein = einwurfFaktor(view);
    const neu = view.einwuerfe > 0 && !ann ? `${sag.eingeworfen(ein)} ` : '';
    const prefix = ann ? `${sag.hoechste(announceName(ann.game, ann.level), names[ann.seat])} ` : neu;
    return setStatus(`${prefix}${sag.ueberlegt(names[view.turn])}`);
  }
  if (view.phase === 'spiel' && view.kontra.frage) {
    if (mine) return setStatus('');
    const k = view.kontra;
    const next = KONTRA_NAME[k.stufe + 1];
    const prefix = k.stufe ? `${names[k.wer[k.stufe - 1]]} sagt ${KONTRA_NAME[k.stufe]}! ` : '';
    return setStatus(`${prefix}${sag.ueberlegtStufe(names[k.frage.seat], next)}`);
  }
  if (view.phase === 'spiel') {
    // Pflichtspiel: vor der ersten Karte sagen, wer es spielen muss und warum.
    if (view.contract?.pflicht && !view.lastTrick && view.trick.length === 0) {
      const p = view.contract.seat === view.seat && showHand ? sag.pflichtDu() : sag.pflichtName(names[view.contract.seat]);
      return setStatus(`${p}${mine ? ` ${sag.duSpielstAus()}` : ''}`, mine);
    }
    if (view.trick.length === 0 && view.lastTrick) {
      const w = view.lastTrick.winner;
      const pts = trickPoints(view.lastTrick.plays);
      const who = w === view.seat ? sag.duStichst(pts) : sag.nameSticht(names[w], pts);
      return setStatus(`${who}${mine ? ` ${sag.duSpielstAus()}` : ''}`, mine);
    }
    if (mine) return setStatus(view.trick.length ? sag.duBistDran() : sag.duSpielstAus(), true);
    return setStatus(view.trick.length ? sag.nameIstDran(names[view.turn]) : sag.nameSpieltAus(names[view.turn]));
  }
  return setStatus('');
}

function einwurfFaktor(view) {
  return view.rules.einwurfVerdoppelt ? Math.min(2 ** view.einwuerfe, MAX_MULT) : 1;
}

// Beim Zeigen auf einen Ansage-Knopf die Trümpfe dieses Spiels in der eigenen Hand hervorheben.
function trumpfVorschau(knopf, g) {
  const an = () => {
    for (const k of document.querySelectorAll('#hand .karte-knopf')) {
      k.classList.toggle('vorschau', isTrump(parseCard(k.dataset.karte), g));
    }
  };
  const aus = () => document.querySelectorAll('#hand .karte-knopf.vorschau').forEach((k) => k.classList.remove('vorschau'));
  knopf.addEventListener('pointerenter', an);
  knopf.addEventListener('focus', an);
  knopf.addEventListener('pointerleave', aus);
  knopf.addEventListener('blur', aus);
  knopf.addEventListener('click', aus);
}

function renderAnsage(view, showHand) {
  const box = $('ansage');
  box.replaceChildren();
  box.classList.remove('im-spiel');
  renderKontraKnopf(view, showHand);
  const kFrage = showHand && view.phase === 'spiel' && view.kontra.frage && view.kontra.frage.seat === view.seat;
  if (kFrage) return renderKontraFrage(view, box);
  const myTurn = showHand && !state.geben && view.phase === 'ansage' && view.seat !== null && view.seat === view.turn;
  box.hidden = !myTurn;
  if (!myTurn) return;
  const r = view.rules;
  const cur = view.ansage.ann;
  const curRank = cur ? announceRank(r, cur.game, cur.level) : -1;
  // Freies Pflichtspiel: Wer den Eichel-Ober hat, muss ansagen; „Weiter“ gibt es nicht.
  const muss = view.ansage.pflichtWahl === view.seat;
  box.append(el('p', 'ansage-frage', muss
    ? sag.mussAnsagen()
    : cur
      ? sag.gehstDrueber(view.names[cur.seat], announceName(cur.game, cur.level))
      : sag.wasSpielst()));
  if (view.einwuerfe > 0 && !cur && !muss) {
    const ein = einwurfFaktor(view);
    box.append(el('p', 'kreide-klein ansage-hinweis', sag.eingeworfen(ein)));
  }
  // Stärkste Spiele zuerst
  const games = GAMES.filter((g) => r.games[g].enabled).sort((a, b) => r.order.indexOf(b) - r.order.indexOf(a));
  const higher = el('details', 'ansage-mehr');
  higher.open = state.ansageMehrOpen;
  higher.addEventListener('toggle', () => { state.ansageMehrOpen = higher.open; });
  higher.append(el('summary', '', 'Schneider oder Schwarz ansagen …'));
  for (let level = 0; level <= 2; level++) {
    if (level === 1 && !r.schneider.enabled) continue;
    if (level === 2 && !r.schwarz.enabled) continue;
    const row = el('div', 'ansage-reihe');
    for (const g of games) {
      if (announceRank(r, g, level) <= curRank) continue;
      const knopf = button('brett', announceName(g, level), () => sendAction({ type: 'ansage', game: g, level }));
      trumpfVorschau(knopf, g);
      if (state.tipp?.art === 'ansage' && state.tipp.game === g && state.tipp.level === level) {
        knopf.classList.add('tipp');
        if (level > 0) higher.open = true;
      }
      row.append(knopf);
    }
    if (!row.childElementCount) continue;
    if (level === 0) box.append(row);
    else higher.append(row);
    // Hilfe bei der Wahl: wie viele Trümpfe die eigene Hand im jeweiligen Spiel hätte.
    if (level === 0 && view.hand) {
      const zahl = (g) => view.hand.filter((c) => isTrump(c, g)).length;
      const text = games.filter((g) => announceRank(r, g, 0) > curRank)
        .map((g) => `${GAME_NAME[g]} ${zahl(g)}`).join(' · ');
      if (text) box.append(el('p', 'kreide-klein ansage-hinweis', `Deine Trümpfe: ${text} (Knopf berühren zeigt sie)`));
    }
  }
  if (higher.childElementCount > 1) {
    // Bei nur Schneider/Schwarz-Möglichkeiten gleich aufklappen
    if (!box.querySelector('.ansage-reihe')) higher.open = true;
    box.append(higher);
  }
  if (muss) return;
  const last = el('div', 'ansage-reihe');
  const weiter = button('brett weiter', 'Weiter', () => sendAction({ type: 'ansage', game: null, level: 0 }));
  if (state.tipp?.art === 'ansage' && state.tipp.game === null) weiter.classList.add('tipp');
  last.append(weiter);
  box.append(last);
  // Hält ein Gegner die höchste Ansage, kurz sagen, wann Kontra möglich ist: erst wenn die Ansage steht.
  if (r.kontra.enabled && cur && cur.seat % 2 !== view.seat % 2) {
    const wann = {
      'erste-karte': 'vor der ersten Karte wirst du gefragt',
      'eigene-karte': 'bis zu deiner ersten Karte mit dem Kontra-Knopf',
      'erster-stich': 'während des ersten Stichs mit dem Kontra-Knopf',
    }[r.kontra.bis];
    box.append(el('p', 'kreide-klein ansage-hinweis', `Kontra geht erst, wenn die Ansage steht – ${wann}.`));
  }
}

// Offene Kontra-Frage an mich: nächste Stufe sagen oder „Gut“.
function renderKontraFrage(view, box) {
  const k = view.kontra;
  const c = view.contract;
  const next = k.stufe + 1;
  const frage = k.stufe === 0
    ? sag.gibstKontra(view.names[c.seat], `${c.pflicht ? 'Pflicht-' : ''}${contractName(c)}`)
    : sag.sagstDu(view.names[k.wer[k.stufe - 1]], KONTRA_NAME[k.stufe], KONTRA_NAME[next]);
  box.append(el('p', 'ansage-frage', frage));
  // Gesamtfaktor samt Einwurf, damit die Zahl zur Abrechnung passt.
  const r = view.rules;
  const ein = r.einwurfVerdoppelt ? Math.min(2 ** view.einwuerfe, MAX_MULT) : 1;
  if (k.stufe || ein > 1) box.append(el('p', 'kreide-klein ansage-hinweis', `Das Spiel zählt jetzt ${ein * 2 ** k.stufe}-fach, mit ${KONTRA_NAME[next]} ${ein * 2 ** next}-fach.`));
  const row = el('div', 'ansage-reihe');
  const ja = view.kontra.darf ? button('brett', `${KONTRA_NAME[next]}!`, () => sendAction({ type: 'kontra' })) : null;
  const nein = button('brett weiter', sag.keinKontra(), () => sendAction({ type: 'gut' }));
  if (state.tipp?.art === 'kontra') (state.tipp.ja && ja ? ja : nein).classList.add('tipp');
  if (ja) row.append(ja);
  row.append(nein);
  box.append(row);
  box.classList.add('im-spiel'); // am unteren Tischrand, damit der Stich sichtbar bleibt
  box.hidden = false;
}

// Kontra ohne Frage: im erlaubten Zeitraum jederzeit, solange keine Frage offen ist.
// Am gemeinsamen Gerät bekommen auch die anderen Menschen am Tisch einen eigenen Knopf
// (mit Namen), damit sie Kontra geben können, ohne am Zug zu sein.
function renderKontraKnopf(view, showHand) {
  const bar = $('kontra-leiste');
  bar.replaceChildren();
  const k = view.kontra;
  if (view.phase !== 'spiel' || k.frage) return;
  if (showHand && k.darf > 0) {
    bar.append(button('brett kontra-knopf', `${KONTRA_NAME[k.darf]}!`, () => sendAction({ type: 'kontra' })));
  }
}

function renderHand(view, showHand) {
  const hand = $('hand');
  hand.replaceChildren();
  if (!showHand || !view.hand) {
    const text = state.mode === 'local' ? 'Die Karten liegen verdeckt. Wer dran ist, bekommt das Gerät.'
      : view.seat === null ? 'Du schaust zu.' : '';
    hand.append(el('p', 'hand-leer', text));
    return;
  }
  const legal = new Set(view.legal);
  const myTurnPlay = view.phase === 'spiel' && view.turn === view.seat && !view.kontra.frage;
  // Vorwerfen: Wer noch nicht dran ist, darf nach der ersten Karte im Stich schon legen.
  const vorLegal = new Set(myTurnPlay ? [] : view.vorLegal);
  const game = view.contract?.game;
  // Vor dem Spiel nach Muck-Art sortieren (Ober, Unter, Herz vorn), sonst nach dem stärksten Spiel.
  const r = view.rules;
  const preview = r.games.muck.enabled ? 'muck' : r.order[r.order.length - 1];
  let cards = view.phase === 'ansage' ? sortHand(view.hand, preview) : view.hand;
  if (state.geben) cards = cards.slice(0, state.geben.dealt[view.seat]); // erst angekommene Karten zeigen
  for (const c of cards) {
    const id = c.s + c.r;
    const ok = myTurnPlay && legal.has(id);
    const vor = vorLegal.has(id);
    const b = button('karte-knopf');
    b.dataset.karte = id;
    b.append(cardFace(id, { eck: state.opt.eck }));
    b.setAttribute('aria-label', cardLabel(id) + (ok ? ' – ausspielen' : vor ? ' – vorwerfen' : ''));
    if (ok) b.classList.add('erlaubt');
    if (ok && state.tipp?.art === 'karte' && state.tipp.id === id) b.classList.add('tipp');
    else if (vor) b.classList.add('vorwurf');
    else if (myTurnPlay || vorLegal.size) b.classList.add('gesperrt');
    if (state.opt.trumpf && game && view.phase !== 'ansage' && isTrump(c, game)) b.classList.add('trumpf');
    b.disabled = !ok && !vor && !myTurnPlay;
    if (ok) b.addEventListener('click', () => sendAction({ type: 'karte', id }));
    else if (vor) b.addEventListener('click', () => sendAction({ type: 'vor', id }));
    else if (myTurnPlay) {
      // Gesperrte Karte: Antippen erklärt kurz in der Statuszeile, warum. Ohne Ton, ohne Fenster.
      b.setAttribute('aria-disabled', 'true');
      b.addEventListener('click', () => setStatus(warumGesperrt(view)));
    }
    hand.append(b);
  }
}

function warumGesperrt(view) {
  const led = view.trick[0] ? parseCard(view.trick[0].id) : null;
  const game = view.contract?.game;
  if (!led || !game) return 'Diese Karte darf jetzt nicht gespielt werden.';
  const farbe = followSuit(led, game);
  if (farbe === 'T') return 'Trumpf ist ausgespielt – du musst Trumpf zugeben.';
  const truempfe = { muck: 'Ober und Unter', wenz: 'Unter', geier: 'Ober' }[game];
  return `${SUIT_NAME[farbe]} ist ausgespielt – du musst ${SUIT_NAME[farbe]} zugeben (${truempfe} sind Trumpf, nicht ${SUIT_NAME[farbe]}).`;
}

// Strichliste wie am Stammtisch: je fünf Striche ein Bündel.
function tally(n) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.classList.add('strichliste');
  const shown = Math.min(n, 60);
  const groups = Math.ceil(shown / 5);
  const width = Math.max(1, groups * 30);
  svg.setAttribute('viewBox', `0 0 ${width} 26`);
  svg.setAttribute('width', String(width));
  svg.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < shown; i++) {
    const g = Math.floor(i / 5);
    const j = i % 5;
    const line = document.createElementNS(NS, 'line');
    const x0 = g * 30 + 3;
    if (j < 4) {
      const x = x0 + j * 5 + ((i * 7) % 3) * 0.4;
      line.setAttribute('x1', String(x));
      line.setAttribute('x2', String(x + 0.8));
      line.setAttribute('y1', '3');
      line.setAttribute('y2', '23');
    } else {
      line.setAttribute('x1', String(x0 - 2));
      line.setAttribute('x2', String(x0 + 19));
      line.setAttribute('y1', '20');
      line.setAttribute('y2', '6');
    }
    svg.append(line);
  }
  return svg;
}

function renderStand(view, viewer) {
  const box = $('stand');
  box.replaceChildren();
  const r = view.rules;
  box.append(el('h2', 'stand-titel', `Bobbl bis ${r.bobbl}`));
  const myTeam = viewer % 2;
  for (const t of [myTeam, 1 - myTeam]) {
    const pair = el('div', 'stand-paar');
    pair.append(el('span', 'stand-zahl', String(view.scores[t])));
    pair.append(el('div', `stand-namen${t === myTeam ? ' wir' : ''}`, pairNames(t, view.names)));
    pair.append(tally(view.scores[t]));
    const b = el('div', 'stand-bobbl');
    b.append(begriff('Bobbl', 'bobbl'), ': ');
    if (view.bobblLost[t] === 0) b.append('–');
    // Bis 8 Bobbl als Kugeln, darüber eine Kugel mit Anzahl (sonst liest man 12 Kugeln + „13“ als 25).
    if (view.bobblLost[t] <= 8) {
      for (let i = 0; i < view.bobblLost[t]; i++) b.append(el('span', 'bobbl-kugel'));
    } else {
      b.append(el('span', 'bobbl-kugel'), ` × ${view.bobblLost[t]}`);
    }
    pair.append(b);
    if (r.haenger) {
      const h = el('div', 'stand-bobbl');
      h.append(begriff('Hänger', 'haenger'), `: ${view.haengerLost[t] || '–'}`);
      if (view.haengerBobbl[t]) h.append(` (im Hänger ${view.haengerBobbl[t]} Bobbl)`);
      pair.append(h);
    }
    box.append(pair);
  }
  const geld = geldStand(view, myTeam);
  if (geld !== null) {
    const text = geld === 0 ? 'Geld: ausgeglichen'
      : geld > 0 ? `Geld: ${pairNames(1 - myTeam, view.names)} zahlen ${euro(geld)}`
        : `Geld: ${pairNames(myTeam, view.names)} zahlen ${euro(-geld)}`;
    box.append(el('div', 'stand-geld', text));
  }

  const spiel = el('div', 'stand-spiel');
  const mult = r.einwurfVerdoppelt ? Math.min(2 ** view.einwuerfe, MAX_MULT) : 1;
  if (view.phase === 'ansage') {
    spiel.append('Ansage läuft');
    if (view.einwuerfe > 0) spiel.append(el('div', '', `Eingeworfen: ${view.einwuerfe}×${mult > 1 ? ` – zählt ${mult}\u2011fach` : ''}`));
  } else if (view.contract) {
    spiel.append(el('strong', '', `${view.contract.pflicht ? 'Pflicht-' : ''}${contractName(view.contract)}`));
    spiel.append(` – ${pairNames(view.contract.seat % 2, view.names)}`);
    if (mult > 1) spiel.append(el('div', '', `zählt ${mult}\u2011fach`));
    if (view.kontra.stufe) spiel.append(el('div', 'stand-kontra', `${KONTRA_NAME[view.kontra.stufe]} – ×${2 ** view.kontra.stufe}`));
    spiel.append(el('div', '', `Stiche ${view.tricks[myTeam]} : ${view.tricks[1 - myTeam]}`));
  }
  box.append(spiel);

  const regeln = el('details', 'stand-regeln');
  regeln.append(el('summary', '', 'Hausregeln'));
  const ul = el('ul');
  for (const line of rulesSummary(r)) ul.append(el('li', '', line));
  regeln.append(ul);
  box.append(regeln);
}

function renderLog(view) {
  $('zeige-plaetze').hidden = state.mode !== 'host';
  const log = $('log');
  log.replaceChildren();
  for (const h of view.history.slice().reverse()) {
    log.append(el('p', h.type === 'ergebnis' ? 'ergebnis' : '', h.text));
  }
  log.hidden = !state.logOpen;
}

function renderResult(view, viewer) {
  const wrap = $('result');
  const box = $('result-tafel');
  box.replaceChildren();
  const done = view.phase === 'fertig' && view.result;
  if (!done) {
    wrap.hidden = true;
    return;
  }
  const wasHidden = wrap.hidden;
  wrap.hidden = false;
  const res = view.result;
  const r = view.rules;
  const names = view.names;
  const myTeam = viewer % 2;
  // Sitzen Menschen aus beiden Paaren am selben Gerät, gibt es kein „wir“.
  const humanTeams = new Set(state.localTypes.map((t, i) => (t === 'human' ? i % 2 : null)).filter((t) => t !== null));
  const neutral = (state.mode === 'local' && humanTeams.size > 1) || view.seat === null;
  const weWon = res.winner === myTeam;
  const declName = announceName(res.game, res.level);
  const d = res.declarerTeam;

  let title = neutral ? sag.paarGewinnt(pairNames(res.winner, names)) : weWon ? sag.gewonnen() : sag.verloren();
  if (res.ungewertet) title = '60:60 – nicht gewertet';
  const h = el('h2', neutral || weWon || res.ungewertet ? 'gewonnen' : '', title);
  h.id = 'result-titel';
  box.append(h);
  // Warum gewonnen oder verloren, wo es nicht offensichtlich ist.
  const kontraGanz = res.kontraStufe > 0 && r.kontra.uebernimmt === 'ganz' && res.level > 0;
  let why = '';
  if (res.ungewertet) why = ' – beim Pflichtspiel zählt das nicht';
  else if (kontraGanz) {
    // „Kontra übernimmt“ ganz: Das Kontra-Paar musste das angesagte Ziel selbst schaffen.
    if (res.level === 2) why = res.declarerWins ? ' – nach Kontra reicht ihnen ein Stich' : ' – nach Kontra ohne einen Stich';
    else why = res.declarerWins ? ' – nach Kontra reichen ihnen mehr als 30 Augen' : ' – nach Kontra höchstens 30 Augen';
  } else if (!res.declarerWins) {
    if (res.level === 2) why = ' – die Gegner haben mindestens einen Stich gemacht';
    else if (res.level === 1) {
      why = res.pflicht && r.pflicht.gleichstand === 'spieler'
        ? ' – die Gegner haben 30 Augen oder mehr (Muss-Spiel: höchstens 29)'
        : ' – die Gegner haben mehr als 30 Augen';
    }
    else if (res.points[d] === 60) why = ' – 60 Augen reichen nicht';
    else {
      const reicht60 = res.kontraStufe > 0 || (res.pflicht && r.pflicht.gleichstand === 'spieler');
      why = ` – nötig ${reicht60 ? 'waren 60' : 'waren 61'} Augen`;
    }
  } else if (res.level === 0 && res.points[d] === 60) {
    why = res.kontraStufe ? ' – nach Kontra reichen 60 Augen' : ' – beim Muss-Spiel reichen 60 Augen';
  }
  const ausgang = res.ungewertet ? '60:60' : res.declarerWins ? 'gewonnen' : 'verloren';
  box.append(el('p', '', `${pairNames(d, names)} spielten ${res.pflicht ? 'Pflicht-' : ''}${declName}: ${ausgang}${why}.`));
  const order = neutral ? [0, 1] : [myTeam, 1 - myTeam];
  for (const t of order) {
    const zeile = el('p', 'abrechnung-paar', `${pairNames(t, names)}: ${res.points[t]} `);
    zeile.append(begriff('Augen', 'augen'), `, ${res.tricks[t]} ${res.tricks[t] === 1 ? 'Stich' : 'Stiche'}`);
    box.append(zeile);
  }

  const table = el('table', 'abrechnung-zeilen');
  const row = (a, b, cls, schluessel) => {
    const tr = el('tr', cls);
    const zelle = el('td', '', schluessel ? undefined : a);
    if (schluessel) zelle.append(begriff(a, schluessel));
    tr.append(zelle, el('td', '', b));
    table.append(tr);
  };
  // Reihenfolge wie gerechnet: Wert aus der Tabelle × Einwurf × Kontra
  if (res.ungewertet) {
    row('Pflichtspiel 60:60', '0', 'summe');
    box.append(table);
    return renderResultEnd(box, res, names, wasHidden);
  }
  if (res.einPunkt) row(`Pflicht-${declName}`, '1');
  else {
    const erreicht = res.erreicht > res.wertAngesagt ? `, ${LEVEL_NAME[res.erreicht]} erreicht` : '';
    const wer = res.winner === d ? '' : 'Gegner: ';
    row(`${wer}Wert ${announceName(res.game, res.wertAngesagt)}${erreicht}`, String(res.basis));
  }
  if (res.einwurfMult > 1) row('verdoppelt nach Einwurf', `× ${res.einwurfMult}`, '', 'einwurf');
  if (res.kontraStufe) {
    row(KONTRA_NAME.slice(1, res.kontraStufe + 1).join(', '), `× ${2 ** res.kontraStufe}`, '', 'kontra');
  }
  row(`für ${pairNames(res.winner, names)}`, String(res.value), 'summe');
  box.append(table);
  // Wie weit ist es noch bis zum Bobbl? Eine knappe Zeile, nur solange keiner voll ist.
  if (!res.bobblEnded) {
    const vorn = view.scores[0] >= view.scores[1] ? 0 : 1;
    const rest = r.bobbl - view.scores[vorn];
    if (view.scores[vorn] > 0) {
      const zeile = el('p', 'abrechnung-paar', `${pairNames(vorn, names)} fehlen noch ${rest} bis zum `);
      zeile.append(begriff('Bobbl', 'bobbl'), '.');
      box.append(zeile);
    }
  }
  renderResultEnd(box, res, names, wasHidden);
}

function renderResultEnd(box, res, names, wasHidden) {
  if (res.bobblEnded) {
    let text = `Bobbl voll! ${pairNames(1 - res.winner, names)} bekommen den Bobbl.`;
    const view = state.mode === 'guest' ? state.guestView : state.game?.view(null);
    if (res.haengerEnded) text += ` Damit haben ${pairNames(res.winner, names)} den Hänger gewonnen.`;
    else if (view?.rules.haenger && view.haengerBobbl[0] === 1 && view.haengerBobbl[1] === 1) text += ' Es geht in den Hänger!';
    box.append(el('p', 'bobbl-meldung', text));
  }

  if (state.mode !== 'guest') {
    const next = button('brett', sag.naechsteRunde(), nextRound);
    next.id = 'naechste-runde';
    box.append(next);
    if (wasHidden) setTimeout(() => { next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest' }); }, 1600);
  } else {
    box.append(el('p', 'kreide-klein', state.guestLost ? 'Die Verbindung zum Gastgeber ist getrennt.' : 'Der Gastgeber gibt gleich neu.'));
  }
}

// ---------- Verlassen ----------

function leaveGame(goHome = true) {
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

function confirmLeave() {
  if (partyVisible() && state.mode === 'guest') return window.confirm('Die laufende Partie verlassen?');
  if (partyVisible()) return window.confirm('Die laufende Partie verlassen? Sie bleibt gespeichert, bis ein neues Spiel beginnt, und lässt sich auf der Startseite fortsetzen.');
  if ((state.host?.size ?? 0) > 0) return window.confirm('Die offenen Einladungen und Verbindungen verwerfen?');
  if (state.mode === 'guest' && state.guest) return window.confirm('Die Verbindung zum Gastgeber beenden?');
  return true;
}

// ---------- Startseite und Hilfe ----------

function buildStartFan() {
  const fan = $('start-faecher');
  const ids = ['SO', 'HO', 'GO', 'EO'];
  ids.forEach((id, i) => {
    const c = cardFace(id);
    c.style.setProperty('rotate', `${(i - 1.5) * 13}deg`);
    fan.append(c);
  });
}

function buildHelp() {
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
function setupHelpTabs() {
  const tabs = [...document.querySelectorAll('.hilfe-reiter [role="tab"]')];
  const select = (tab, focus) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    }
    document.querySelector('.hilfe-inhalt').scrollTop = 0;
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

function loadOptions() {
  const o = storeGet(OPT_KEY);
  if (o && typeof o === 'object') {
    if (typeof o.eck === 'boolean') state.opt.eck = o.eck;
    if (typeof o.trumpf === 'boolean') state.opt.trumpf = o.trumpf;
    if (typeof o.ton === 'boolean') state.opt.ton = o.ton;
    if (Number.isInteger(o.laut) && o.laut >= 0 && o.laut <= 200) state.opt.laut = o.laut;
    if (typeof o.fraenkisch === 'boolean') state.opt.fraenkisch = o.fraenkisch;
    if (typeof o.chat === 'boolean') state.opt.chat = o.chat;
    if (typeof o.tipps === 'boolean') state.opt.tipps = o.tipps;
  }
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

function rerender() {
  if (state.mode === 'guest' && state.guestView) renderTable(state.guestView, state.guestView.seat ?? 0, true);
  else renderLocalOrHost();
}

// ---------- Start ----------

// In einem fremden Rahmen (iframe) nicht spielen: Eine fremde Seite könnte sonst Klicks
// unterschieben. GitHub Pages erlaubt dafür keinen HTTP-Header, daher hier im Skript.
function eingebettet() {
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
function einladungAusAdresse() {
  const hash = location.hash;
  if (!hash.startsWith(`#${LINK_KEY}=`)) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (partyVisible() || (state.host?.size ?? 0) > 0) {
    setStatus('Einladung erhalten – erst die laufende Partie beenden, dann den Link erneut öffnen.');
    return;
  }
  if (state.guest) leaveGame(false);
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
async function wachHalten() {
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

function init() {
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
  $('start-fortsetzen').addEventListener('click', partieFortsetzen);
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
  document.addEventListener('keydown', tastenkuerzel);
  $('opt-tipps').addEventListener('change', () => {
    state.opt.tipps = $('opt-tipps').checked;
    storeSet(OPT_KEY, state.opt);
    rerender();
  });
  $('uebungsrunde').addEventListener('click', uebungsrunde);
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
