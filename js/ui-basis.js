// Gemeinsame Grundlage der Oberfläche: Zustand, Speicher, DOM-Hilfen. Alle Texte über textContent (kein innerHTML).
import { announceName } from './engine.js';
import { euro as euroSprache, tr } from './i18n.js';
import { Host } from './net.js';
import { refreshSeatingScreen, setMode } from './ui-besetzen.js';
import { gespeichertePartie, refresh } from './ui-spiellauf.js';
import { wachHalten } from './app.js';

export const $ = (id) => document.getElementById(id);
export const STORE_KEY = 'mucken.regeln.v2'; // v2: Werte-Tabelle statt Grundwert und Zuschlag
export const PARTIE_KEY = 'mucken.partie.v1'; // laufende Partie (Ein-Gerät oder Gastgeber)
export const OPT_KEY = 'mucken.anzeige.v3'; // v3: Eckzeichen im Druckstil, wieder standardmäßig an
export const NAME_KEY = 'mucken.name.v1'; // eigener Name, nur in diesem Browser
export const STUN_KEY = 'mucken.stun.v1'; // STUN-Eintrag des Gastgebers ('' = keiner)
export const STANDARD_STUN = 'stun:stun.cloudflare.com:3478'; // frei nutzbarer STUN-Server von Cloudflare
export const TURN_KEY = 'mucken.turn.v1'; // TURN-Adresse und Benutzer des Gastgebers (das Passwort nie)
export const SCREENS = ['start', 'regeln', 'besetzen', 'beitreten', 'tisch', 'hilfe'];
export const BOT_DELAY = { ansage: 900, karte: 750, nachStich: 1900, kontra: 1100 };
export const KONTRA_BIS_TEXT = Object.freeze({
  get 'erste-karte'() { return tr('vor der ersten Karte', 'before the first card'); },
  get 'eigene-karte'() { return tr('bis zur eigenen ersten Karte', 'until your own first card'); },
  get 'erster-stich'() { return tr('während des ersten Stichs', 'during the first trick'); },
});
export const SWEEP_DELAY_MS = 1300;

export const state = {
  screen: 'start',
  backFromHelp: 'start',
  mode: 'local', // 'local' | 'host' | 'guest'
  game: null, // Partie bei Ein-Gerät und Host
  // Sitzarten je Modus: Ein-Gerät human|bot, Host self|remote|bot
  localTypes: ['human', 'bot', 'bot', 'bot'],
  hostTypes: ['self', 'bot', 'bot', 'bot'], // abgeleitet aus state.sitz (ui-leute.js)
  seatTypes: null, // zeigt auf localTypes oder hostTypes, siehe setMode
  substituted: new Set(), // Plätze, die nach einem Abbruch auf Bot gestellt wurden
  gehalten: {}, // Gastgeber: Platz -> Zeitpunkt, bis zu dem er nach einem Abbruch frei bleibt
  gesperrt: new Map(), // Gastgeber: an diesem Tisch gesperrte Geräte (tid -> Name)
  abgeloest: false, // Gastgeber wurde abgelöst, der Wechsel in die Gastrolle läuft: nichts mehr speichern
  dienstPause: false, // Gastgeber erreicht den Dienst nicht: Partie angehalten (ui-leute.js)
  uebung: false, // Übungsrunde läuft: Tipps nur für diese Partie
  leute: new Map(), // Gastgeber: Geräte-Kennung (tid) -> { tid, name, pub, rolle, vid, da, seit }
  sitz: [null, null, null, null], // Gastgeber: Platz -> tid (null = Bot)
  meinTid: null, // eigene Geräte-Kennung (Gastgeber)
  meinPlatz: 0, // Gastgeber: eigener Platz (null = schaut zu)
  tisch: null, // Gastgeber: Tisch beim Vermittlungsdienst { id, schluessel, geheim, ice, iceZeit, epoche, offen, ab }
  tischFehler: null, // Gastgeber: Tisch ließ sich nicht öffnen
  tischAlt: null, // Gastgeber: gespeicherter Tisch, der beim Fortsetzen wieder geöffnet wird
  neuVids: new Map(), // Gastgeber: Verbindung ohne Ausweis -> { gast, tischId, name, timer }
  vidTid: new Map(), // Gastgeber: Verbindung -> Geräte-Kennung
  handEinladung: null, // Gastgeber: { vid, code, link } einer Einladung von Hand
  tischbuch: null, // Gast: Liste vom Gastgeber { leute, bots, du }
  beitritt: null, // Gast: laufendes Anklopfen
  weggeschickt: false, // Gast: vom Gastgeber weggeschickt (kein automatischer Wiedereinstieg)
  nachfolgeGast: null, // Gast: { tischId, token, rang }, wenn dieses Gerät den Tisch übernehmen soll
  reserve: null, // Gast als Nachfolger: ReserveSammler mit dem verschlüsselten Stand
  names: ['Toni', 'Sepp', 'Vroni', 'Klaus'],
  rules: null,
  revealed: null, // Ein-Gerät: Sitz, dessen Hand gerade sichtbar ist
  lastViewer: 0,
  guestView: null, // Gast: letzte Sicht vom Host
  tableShown: false, // Gast: Tisch wurde bereits geöffnet
  botTimer: null,
  host: null,
  guest: null,
  opt: { eck: true, trumpf: true, ton: true, laut: 100, fraenkisch: true, chat: true, tipps: false, bots: 'stammtisch' },
  chatLog: [], // letzte Chat-Zeilen { seat, name, text }
  nurMdns: {}, // Gastgeber: Verbindung -> nur mDNS-Adressen ausgetauscht (für die Fehlermeldung)
  ohneRelay: {}, // Gastgeber: Verbindung -> ohne Relay-Kandidaten (für den TURN-Hinweis)
  gastTisch: null, // Gast: { id, schluessel } des Tisch-Links
  gastAngebot: null, // Gast: { host, dienst, code? } der geöffneten Einladung
  gastAusLink: false, // Gast: Einladung kam über die Adresse (Einfügefeld ausgeblendet)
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
// flug: Karten, die gerade in die Mitte gleiten (Karte -> { node, anim }); sweepStart: Beginn des Einsammelns.
export const ani = { seen: new Set(), sweepKey: null, swept: null, timer: null, flug: new Map(), sweepStart: null };

// ---------- Hilfen ----------

// Zurück an einen laufenden Tisch (aus Hilfe oder Startseite): einen fälligen Sichtschutz,
// der außerhalb des Tisches zurückgehalten wurde, jetzt zeigen.
export function zurueckZumTisch() {
  showScreen('tisch');
  if (state.mode === 'local' && state.game && !state.geben) refresh();
}

export function showScreen(name) {
  if (!SCREENS.includes(name)) return;
  if (name === 'hilfe' && state.screen !== 'hilfe') state.backFromHelp = state.screen;
  state.screen = name;
  for (const s of SCREENS) $(`screen-${s}`).hidden = s !== name;
  if (name !== 'start') $('start-hinweis').hidden = true; // Wiedereinstiegs-Hinweis nur bis zur nächsten Wahl
  const atTable = partyVisible();
  const preparing = !atTable && state.mode === 'host' && [...state.leute.values()].some((p) => p.tid !== state.meinTid && p.da);
  $('nav-tisch').hidden = !atTable || name === 'tisch';
  $('start-tisch').hidden = !atTable && !preparing;
  $('start-tisch').textContent = atTable ? tr('Zurück an den Tisch', 'Back to the table') : tr('Zurück zur Einladung', 'Back to the invitation');
  $('start-fortsetzen').hidden = atTable || preparing || !gespeichertePartie();
  if (name === 'besetzen') refreshSeatingScreen();
  wachHalten();
  window.scrollTo(0, 0);
  // Tastatur und Bildschirmleser: Steht der Fokus nicht schon im neuen Bildschirm, geht er an dessen
  // Überschrift (am Tisch an die Hand bzw. bleibt, wo er ist).
  const box = $(`screen-${name}`);
  const a = document.activeElement;
  if (name !== 'tisch' && !(a && a !== document.body && box.contains(a)) && !document.querySelector('dialog[open]')) {
    // Ohne Überschrift (Startseite) an den ersten sichtbaren Knopf.
    const ziel = box.querySelector('h1, h2') ?? [...box.querySelectorAll('button')].find((b) => !b.hidden && !b.disabled && b.offsetParent);
    if (ziel) {
      if (ziel.matches('h1, h2') && !ziel.hasAttribute('tabindex')) ziel.setAttribute('tabindex', '-1');
      ziel.focus({ preventScroll: true });
    }
  }
}

export function setText(id, text) {
  $(id).textContent = text;
}

export function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function button(className, text, onClick) {
  const b = el('button', className, text);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

export const pairNames = (t, names) => `${names[t]} & ${names[t + 2]}`;
export const euro = euroSprache;

// Geldstand aus Sicht eines Paares: positiv = das andere Paar schuldet ihm Geld.
export function geldStand(view, team) {
  const g = view.rules.geld;
  if (g.art === 'aus') return null;
  const lost = g.art === 'bobbl' ? view.bobblLost : view.haengerLost;
  return (lost[1 - team] - lost[team]) * g.cent;
}
export const contractName = (c) => announceName(c.game, c.level);

// Läuft eine Partie, zu der man zurückkehren kann?
export function partyVisible() {
  return !!state.game || (state.mode === 'guest' && !!state.guestView);
}

export function storeGet(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

export function storeSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Speicher blockiert (privater Modus o. Ä.): Einstellungen gelten nur für diese Sitzung.
  }
}
