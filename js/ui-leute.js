// Gastgeber: ein Link für alle, Wartebereich, Teilnehmer und Setzen. Alle Texte über textContent (kein innerHTML).
//
// Jeder, der den Tisch-Link öffnet, klopft beim Vermittlungsdienst an. Der Gastgeber schickt jedem
// Klopfer automatisch ein Angebot; steht die Verbindung, weist sich das Gerät mit seinem Ausweis aus
// (ausweis.js) und landet im Wartebereich. Der Gastgeber setzt es dann an einen Platz, lässt es
// zuschauen oder schickt es weg. Wer schon da war, kommt mit demselben Gerät von selbst auf seinen Platz.
// Ohne Dienst lädt der Gastgeber von Hand ein (Code hin, Antwortcode zurück); danach gilt dasselbe.
import { DEFAULT_RULES, Game, validateRules } from './engine.js';
import { Host, PROTOKOLL, cleanChat, cleanName, turnBisAus } from './net.js';
import { TID_MUSTER, ausweisPruefen, ausweisText, meinAusweis } from './ausweis.js';
import { angebotSenden, gastAblehnen, nachfolgeSetzen, neuerTisch, sha256Hex, tischLink, tischOeffnen, tischSchliessen, tischUebergeben, tischWarten, vermittlungAn, zufallHex } from './vermittlung.js';
import { neueKiste, reservePacken, stuecke, MAX_STUECKE } from './reserve.js';
import { tr } from './i18n.js';
import { SPRUECHE } from './sprache.js';
import { $, PARTIE_KEY, button, el, partyVisible, setText, showScreen, state, storeSet } from './ui-basis.js';
import { HALTE_MS, alleDaMelden, alsGastZurueck, amTischVergessen, buildSeatPlan, einladungsLink, freudenSignal, halteUhrStarten, lobbyMeldung, platzHalten, stunServers, turnServers, turnUhrStarten } from './ui-besetzen.js';
import { apply, partieSpeichern, refresh } from './ui-spiellauf.js';
import { resetAni, stichAlsGesehen } from './ui-tisch.js';
import { SPRUCH_ABSTAND, chatErlaubt, sprichAmTisch, spruchErlaubt, zeigeChat } from './ui-gespraech.js';
import { wachHalten } from './app.js';

export const MAX_LEUTE = 100; // Teilnehmer je Tisch, Gastgeber und Zuschauer eingeschlossen
const HALLO_MS = 8000; // so lange wartet der Gastgeber nach dem Verbinden auf den Ausweis
const ANGEBOT_MS = 150000; // so lange bleibt ein unbeantwortetes Angebot offen
const HAND_MS = 30 * 60 * 1000; // so lange gilt eine Einladung von Hand
const TURN_AUFFRISCHEN_MS = 65 * 60 * 1000;
const GLEICHZEITIG = 3; // Angebote, die gleichzeitig entstehen (Adresssuche dauert)
const BOT_NAMEN = ['Toni', 'Sepp', 'Vroni', 'Klaus', 'Resi', 'Schorsch', 'Wastl', 'Liesl'];
let beitrittZaehler = 0;

export const ich = () => state.leute.get(state.meinTid) ?? null;
const MAX_GESPERRT = 200;

// Ersatz-Kennung für die anderen am Tisch: zufällig und nur an diesem Tisch gültig. Die echte
// Geräte-Kennung kennt nur der Gastgeber (und ein Nachfolger erst nach der Übernahme).
function kurzVon(p) {
  if (!p.kurz) {
    const b = crypto.getRandomValues(new Uint8Array(16));
    p.kurz = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  return p.kurz;
}
const kurzOk = (k) => (typeof k === 'string' && TID_MUSTER.test(k) ? k : undefined);

// Gesperrte aus Reserve oder gespeicherter Partie übernehmen.
function gesperrtLesen(liste) {
  state.gesperrt.clear();
  for (const x of Array.isArray(liste) ? liste.slice(0, MAX_GESPERRT) : []) {
    if (typeof x?.tid === 'string' && TID_MUSTER.test(x.tid)) state.gesperrt.set(x.tid, cleanName(x.name) || '?');
  }
}
const gesperrtListe = () => [...state.gesperrt].slice(-MAX_GESPERRT).map(([tid, name]) => ({ tid, name }));
export const meinName = () => (state.meinPlatz !== null ? state.names[state.meinPlatz] : ich()?.name) ?? '';

// Platz aus Sicht des Gastgebers (er sitzt „unten“). Schaut er zu: Platz 1–4.
export function platzWort(i, basis = state.meinPlatz) {
  if (basis === null || basis === undefined) return tr(`Platz ${i + 1}`, `seat ${i + 1}`);
  return [tr('unten', 'bottom'), tr('links', 'left'), tr('gegenüber', 'opposite'), tr('rechts', 'right')][(i - basis + 4) % 4];
}

// „Platz links“ bzw. beim Zuschauen „Platz 2“ (ohne doppeltes „Platz“).
const platzTitel = (i) => (state.meinPlatz === null || state.meinPlatz === undefined ? platzWort(i) : tr(`Platz ${platzWort(i)}`, `Seat ${platzWort(i)}`));
const grossAnfang = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Rolle eines Platzes aus Sicht des Gastgebers.
export function platzRolle(i) {
  const m = state.meinPlatz;
  if (m === null || m === undefined) return tr(`Platz ${i + 1}`, `seat ${i + 1}`);
  if (i === m) return tr('das bist du', 'that’s you');
  return (i - m + 4) % 4 === 2 ? tr('dein Partner', 'your partner') : tr('Gegner', 'opponent');
}

function namenVergeben(name, ausser) {
  for (const p of state.leute.values()) if (p.tid !== ausser && p.name === name) return true;
  return state.sitz.some((t, i) => t === null && state.names[i] === name);
}

function eindeutig(name, tid) {
  let n = name;
  for (let k = 2; namenVergeben(n, tid); k++) n = `${name.slice(0, 17)} ${k}`;
  return n;
}

export function botName(i) {
  const belegt = new Set(state.names.filter((_, j) => j !== i));
  for (const p of state.leute.values()) belegt.add(p.name);
  if (!belegt.has(BOT_NAMEN[i])) return BOT_NAMEN[i];
  return BOT_NAMEN.find((n) => !belegt.has(n)) ?? `Bot ${i + 1}`;
}

// Sitzarten aus der Sitzordnung ableiten: eigener Platz „self“, Menschen „remote“ (spielt für sie
// gerade ein Bot, bleibt das vermerkt), leere Plätze „bot“.
export function sitzeAbleiten() {
  for (let i = 0; i < 4; i++) {
    const tid = state.sitz[i];
    if (!tid || !state.leute.has(tid)) {
      state.sitz[i] = null;
      state.hostTypes[i] = 'bot';
      state.substituted.delete(i);
      delete state.gehalten[i];
    } else if (tid === state.meinTid) {
      state.hostTypes[i] = 'self';
      state.substituted.delete(i);
      delete state.gehalten[i];
    } else state.hostTypes[i] = state.substituted.has(i) ? 'bot' : 'remote';
  }
  const m = state.sitz.indexOf(state.meinTid);
  state.meinPlatz = m >= 0 ? m : null;
}

// Verbunden und ausgewiesen: Der Mensch auf diesem Platz darf Ansichten bekommen und Züge schicken.
export function sitzVerbunden(seat) {
  const p = state.leute.get(state.sitz[seat]);
  return !!p && p.tid !== state.meinTid && p.da && !!state.host?.isOpen(p.vid);
}

export function personAufPlatz(seat) {
  return state.leute.get(state.sitz[seat]) ?? null;
}

// ---------- Gastgeber starten, Tisch öffnen ----------

export async function gastgeberStarten() {
  if (state.mode !== 'host') return;
  state.host ??= new Host({ iceServers: [], onMessage: onHostMessage, onStatus: onHostStatus });
  if (!state.meinTid) {
    try {
      state.meinTid = (await meinAusweis()).tid;
    } catch {
      state.meinTid = `ich-${Math.random().toString(36).slice(2, 12)}`; // ohne WebCrypto: nur für diese Sitzung
    }
  }
  if (state.mode !== 'host') return;
  if (!state.leute.has(state.meinTid)) {
    const platz = state.sitz.includes(state.meinTid) ? state.sitz.indexOf(state.meinTid) : state.sitz.indexOf(null);
    state.leute.set(state.meinTid, { tid: state.meinTid, name: state.names[Math.max(0, platz)], pub: null, rolle: 'platz', vid: null, da: true, seit: 0 });
    if (!state.sitz.includes(state.meinTid)) state.sitz[platz >= 0 ? platz : 0] = state.meinTid;
  }
  sitzeAbleiten();
  if (vermittlungAn() && !state.tisch && !state.tischFehler) {
    const alt = state.tischAlt; // gespeicherter Tisch beim Fortsetzen einer Partie
    state.tischAlt = null;
    await tischAufmachen(alt);
  }
  aenderung();
}

const tischInfo = () => ({ host: cleanName(meinName()), v: PROTOKOLL });

// Neuen Tisch beim Dienst öffnen (oder einen gespeicherten wieder, alt = { id, schluessel, geheim }).
export async function tischAufmachen(alt = null) {
  const tisch = alt ? { ...alt } : neuerTisch();
  state.tisch = tisch;
  state.tischFehler = null;
  einladungZeigen();
  try {
    const r = await tischOeffnen(tisch, tischInfo());
    if (state.tisch !== tisch) return;
    tisch.epoche = r.epoche;
    tisch.offen = true;
    tischLauschen(tisch);
    for (const p of state.leute.values()) if (p.tischId !== tisch.id) linkSenden(p, tisch);
    if (state.mode === 'host') aenderung(); // Nachfolger für diesen Tisch hinterlegen
  } catch (e) {
    if (state.tisch !== tisch) return;
    state.tisch = null;
    state.tischFehler = e;
    // Gespeicherter Tisch: inzwischen von einem Nachfolger übernommen → als Gast dorthin; sonst neu.
    if (alt && e.code === 'abgeloest') {
      storeSet(PARTIE_KEY, null); // die Partie läuft beim Nachfolger weiter, nicht mehr hier
      return alsGastZurueck({ id: alt.id, schluessel: alt.schluessel }, meinName());
    }
    if (alt && e.art === 'beantwortet') return tischAufmachen();
    // Sonst (Netz, Grenze): den gespeicherten Tisch behalten. „Erneut“ öffnet ihn wieder, und er bleibt
    // gespeichert – die Gäste klopfen ja dort an.
    if (alt) state.tischAlt = alt;
  }
  einladungZeigen();
  partieSpeichern();
}

let infoUhr = null;
// Name des Gastgebers geändert: die Vorschau der Gäste auffrischen (gebündelt).
export function tischInfoAuffrischen() {
  const p = ich();
  if (p && state.meinPlatz !== null) p.name = state.names[state.meinPlatz];
  clearTimeout(infoUhr);
  infoUhr = setTimeout(() => {
    const t = state.tisch;
    if (t?.offen) tischOeffnen(t, tischInfo()).catch(() => {});
  }, 1500);
}

// „Neuer Link“: Der alte Tisch wird aufgelöst, alle Verbundenen bleiben und bekommen den neuen Link.
export async function neuerTischLink() {
  if (!window.confirm(tr('Neuen Link erzeugen? Der bisherige Link gilt dann nicht mehr. Wer schon da ist, bleibt und bekommt den neuen automatisch.', 'Create a new link? The previous link will stop working. Everyone already here stays and gets the new one automatically.'))) return;
  const alt = state.tisch;
  state.tisch = null;
  state.tischFehler = null;
  dienstPauseSetzen(false); // ohne offenen Tisch gibt es keinen Nachfolger, der übernehmen könnte
  alt?.ab?.abort();
  if (alt) tischSchliessen(alt);
  await tischAufmachen();
}

// Den gültigen Tisch-Link an Verbundene schicken. Nur wer ihn kennt, kann Nachfolger werden
// (die Übernahme läuft über diesen Tisch beim Dienst).
function linkSenden(p, t) {
  if (!p.vid || !p.da || p.tid === state.meinTid || !state.host?.isOpen(p.vid)) return;
  state.host.send(p.vid, { type: 'link', id: t.id, schluessel: t.schluessel });
  p.tischId = t.id;
}

// Tisch beim Dienst schließen und alles Netz des Gastgebers abbauen (Verlassen, Moduswechsel).
export function gastgeberBeenden() {
  const t = state.tisch;
  state.dienstPause = false;
  const uebergabe = uebergabeVorbereiten(t);
  state.tisch = null;
  state.tischAlt = null;
  state.tischFehler = null;
  clearTimeout(reserveUhr);
  reserveUhr = null;
  t?.ab?.abort();
  if (t && !uebergabe) tischSchliessen(t);
  if (!uebergabe) state.host?.closeAll();
  state.host = null;
  for (const n of state.neuVids.values()) clearTimeout(n.timer);
  state.neuVids.clear();
  state.vidTid.clear();
  state.handEinladung = null;
  warteschlange.length = 0;
  state.gesperrt.clear(); // Sperren gelten für diesen Tisch
  botNameFaellig.clear();
  const meiner = ich();
  const vorher = state.sitz.slice();
  const meinName_ = meinName();
  state.leute.clear();
  if (meiner) state.leute.set(meiner.tid, { ...meiner, vid: null, da: true, rolle: 'platz' });
  const m = Math.max(0, vorher.indexOf(state.meinTid));
  state.sitz = [null, null, null, null];
  if (meiner) state.sitz[m] = meiner.tid;
  // Plätze, auf denen andere Menschen saßen (auch mit Bot-Ersatz), wieder mit Bot-Namen
  if (meinName_) state.names[m] = meinName_;
  for (let i = 0; i < 4; i++) if (i !== m && vorher[i] && vorher[i] !== state.meinTid) state.names[i] = botName(i);
  sitzeAbleiten();
}

// Erreicht der Gastgeber den Dienst zu lange nicht, könnte ein Nachfolger den Tisch übernehmen (nach
// 45 s ohne Lebenszeichen), während hier über direkte Verbindungen weitergespielt wird. Deshalb hält
// er die Partie vorher an, bis das Warten wieder klappt.
const DIENST_PAUSE_MS = 38 * 1000;
function dienstPauseSetzen(an) {
  if (state.dienstPause === an) return;
  state.dienstPause = an;
  if (state.game) refresh();
}

// Lauscht während der ganzen Partie auf Klopfer und Antworten (das ist auch das Lebenszeichen).
async function tischLauschen(tisch) {
  const ab = new AbortController();
  tisch.ab = ab;
  let fehl = 0;
  tisch.leben = Date.now();
  const pruefer = setInterval(() => {
    if (state.tisch !== tisch || ab.signal.aborted) return void clearInterval(pruefer);
    dienstPauseSetzen(!!tisch.nachfolger?.length && Date.now() - tisch.leben > DIENST_PAUSE_MS);
  }, 2000);
  while (state.tisch === tisch && !ab.signal.aborted) {
    try {
      const { ereignisse } = await tischWarten(tisch, ab.signal);
      fehl = 0;
      // Der Dienst verbucht das Lebenszeichen unmittelbar vor seiner Antwort (auch nach 20 s Warten);
      // der Abschlag deckt die Laufzeit der Antwort ab.
      tisch.leben = Date.now() - 2000;
      dienstPauseSetzen(false);
      for (const e of ereignisse) {
        if (e.art === 'klopfen') angebotFuer(tisch, e.gast, e.anfrage);
        else antwortVon(e.gast, e.code);
      }
    } catch (e) {
      if (e.art === 'abbruch' || ab.signal.aborted || state.tisch !== tisch) return;
      // Abgelöst, oder das Geheimnis gilt nicht mehr (der Tisch gehört einem anderen): als Gast zurück.
      if (e.code === 'abgeloest' || e.code === 'geheim') return abgeloest(tisch);
      if (e.art === 'abgelaufen') {
        // Verfallen (etwa nach langem Schlaf des Geräts): mit demselben Geheimnis wieder öffnen.
        try {
          const r = await tischOeffnen(tisch, tischInfo());
          if (state.tisch !== tisch) return;
          if (r.epoche !== tisch.epoche) {
            // Neu angelegt: Der Dienst kennt die Nachfolger nicht mehr, also neu hinterlegen.
            tisch.epoche = r.epoche;
            tisch.nachfolger = null;
            aenderung();
          }
          continue;
        } catch (e2) {
          if (e2.code === 'abgeloest' || e2.code === 'geheim') return abgeloest(tisch);
        }
      }
      fehl++;
      const grenze = e.art === 'grenze';
      await new Promise((r) => setTimeout(r, Math.min(grenze ? 60000 : 15000, 1000 * fehl * (grenze ? 10 : 1))));
    }
  }
}

// Ein anderer hat den Tisch übernommen, während dieses Gerät weg war (Gastgeberwechsel).
// Dieses Gerät kommt über denselben Link als Gast zurück und sitzt dann wieder auf seinem Platz.
// Wer noch direkt mit diesem Gerät verbunden ist (etwa weil nur das Internet des Gastgebers weg war),
// wird zum neuen Gastgeber umgeleitet, damit nicht zwei Partien nebeneinander laufen.
function abgeloest(tisch) {
  if (state.tisch !== tisch) return;
  state.tisch = null; // nicht löschen: Der Tisch gehört jetzt dem Nachfolger
  state.tischFehler = null;
  state.dienstPause = false;
  storeSet(PARTIE_KEY, null); // die Partie läuft beim Nachfolger weiter
  // Bis zum Wechsel in die Gastrolle nichts mehr speichern: Sonst schrieben Abmeldungen der Gäste oder
  // Bot-Züge die alte Partie zurück, und die Startseite böte sie wieder zum Fortsetzen an.
  state.abgeloest = true;
  const host = state.host;
  let noch = 0;
  for (const p of state.leute.values()) if (p.vid && host?.isOpen(p.vid)) { host.send(p.vid, { type: 'wechsel' }); noch++; }
  const name = meinName();
  setTimeout(() => {
    storeSet(PARTIE_KEY, null);
    alsGastZurueck({ id: tisch.id, schluessel: tisch.schluessel }, name);
    state.abgeloest = false; // alsGastZurueck hat die Partie schon verlassen (vor seinem ersten await)
  }, noch ? 800 : 0);
}

// ---------- Angebote für Klopfer ----------

const warteschlange = [];
let laufend = 0;

function angebotFuer(tisch, gast, anfrage) {
  warteschlange.push({ tisch, gast, anfrage });
  naechstesAngebot();
}

function naechstesAngebot() {
  while (laufend < GLEICHZEITIG && warteschlange.length) {
    const a = warteschlange.shift();
    laufend++;
    angebotErzeugen(a).catch(() => {}).finally(() => {
      laufend--;
      naechstesAngebot();
    });
  }
}

function hostIceSetzen() {
  try {
    state.host.iceServers = [...stunServers('stun'), ...turnServers('turn')];
  } catch {
    state.host.iceServers = stunServers('stun'); // ungültiger eigener TURN-Eintrag: ohne ihn
  }
}

async function angebotErzeugen({ tisch, gast, anfrage }) {
  if (state.tisch !== tisch || !state.host) return;
  if (!anfrage) return gastAblehnen(tisch, gast, 'weg'); // ohne den Schlüssel aus dem Link: nicht von uns
  // Klopft derselbe Gast neu an (etwa nach einem Neuladen), gilt nur noch das neue Angebot.
  for (const [v, n] of state.neuVids) if (n.gast === gast) angebotVerfallen(v);
  const tid = typeof anfrage?.tid === 'string' && TID_MUSTER.test(anfrage.tid) ? anfrage.tid : null;
  if (!(tid && state.leute.has(tid)) && state.leute.size >= MAX_LEUTE) return gastAblehnen(tisch, gast);
  if (tid && tid === state.meinTid) return gastAblehnen(tisch, gast, 'selbst'); // der eigene Link im eigenen Browser
  if (tid && state.gesperrt.has(tid)) return gastAblehnen(tisch, gast, 'gesperrt');
  // TURN-Zugangsdaten erst beim ersten Gast holen und danach stündlich auffrischen.
  const ice = await turnHolen(tisch);
  const host = state.host;
  if (state.tisch !== tisch || !host) return;
  hostIceSetzen();
  const { vid, code } = await host.createInvite({ hostName: meinName(), extraIce: ice });
  if (state.tisch !== tisch || state.host !== host) return host.schliessen(vid);
  state.neuVids.set(vid, { gast, tischId: tisch.id, name: cleanName(anfrage?.name), timer: setTimeout(() => angebotVerfallen(vid), ANGEBOT_MS) });
  wachHalten();
  try {
    await angebotSenden(tisch, gast, code);
  } catch {
    angebotVerfallen(vid);
  }
}

function angebotVerfallen(vid) {
  if (!state.neuVids.has(vid) || state.host?.isOpen(vid)) return;
  clearTimeout(state.neuVids.get(vid).timer);
  state.neuVids.delete(vid);
  state.host?.schliessen(vid);
}

async function antwortVon(gast, code) {
  const vid = [...state.neuVids].filter(([, n]) => n.gast === gast).pop()?.[0]; // das neueste Angebot
  if (!vid || typeof code !== 'string' || !state.host) return;
  try {
    const r = await state.host.acceptAnswer(code, vid);
    state.nurMdns[vid] = r.nurMdns;
    state.ohneRelay[vid] = r.ohneRelay;
  } catch { /* unbrauchbar: Der Gast klopft nach einer Weile neu an */ }
}

// ---------- TURN-Zugangsdaten unbemerkt erneuern ----------
// Läuft eine Verbindung über das TURN-Relais, trennt Cloudflare sie, wenn die Zugangsdaten ablaufen.
// Vorher holt der Gastgeber frische (der Dienst gibt sie ihm höchstens stündlich), schickt sie dem Gast
// und handelt die Verbindung über den Datenkanal neu aus. Die Partie läuft dabei einfach weiter.
const TURN_ERNEUERN_VERSUCH_MS = 5 * 60 * 1000; // so oft höchstens ein Versuch je Verbindung

const TURN_FEHL_WARTEN_MS = 5 * 60 * 1000; // nach einem Fehlschlag (Netz, Tagesgrenze) erneut versuchen

// Noch gültige TURN-Einträge des Tisches (abgelaufene nie weitergeben).
function turnGueltig(t) {
  const ice = t?.ice ?? [];
  const bis = turnBisAus(ice);
  return bis && bis > Date.now() + 60 * 1000 ? ice : [];
}

// TURN-Einträge des Tisches, bei Bedarf frisch vom Dienst (der gibt höchstens stündlich neue aus).
// Die Stundenmarke gilt erst nach Erfolg; ein Fehlschlag sperrt nur fünf Minuten.
async function turnHolen(t) {
  const jetzt = Date.now();
  if (t?.offen && jetzt - (t.iceZeit ?? 0) > TURN_AUFFRISCHEN_MS && jetzt - (t.iceFehlZeit ?? 0) > TURN_FEHL_WARTEN_MS) {
    t.iceFehlZeit = jetzt;
    try {
      const r = await tischOeffnen(t, null, { turn: true });
      if (r.ice.length && state.tisch === t) { t.ice = r.ice; t.iceZeit = Date.now(); t.iceFehlZeit = 0; }
    } catch { /* dann mit dem, was noch gilt */ }
  }
  return turnGueltig(t);
}

const turnFrisch = () => turnHolen(state.tisch);

// → true, wenn die Verbindung jetzt mit Zugangsdaten läuft, die länger gelten.
// gastBis: Ablauf der Zugangsdaten des Gastes, wenn er selbst darum bittet (dann zählt seiner).
export async function turnErneuernFuer(vid, gastBis = null) {
  // Die Angabe des Gastes nur gelten lassen, wenn sie glaubhaft ist (bald ablaufend, nicht schon vorbei).
  if (gastBis !== null && !(gastBis > Date.now() && gastBis < Date.now() + 35 * 60 * 1000)) return false;
  const host = state.host;
  const peer = host?.peers.get(vid);
  if (!peer?.open || Date.now() - (peer.turnVersuch ?? 0) < TURN_ERNEUERN_VERSUCH_MS) return false;
  peer.turnVersuch = Date.now();
  const ice = await turnFrisch();
  const bis = turnBisAus(ice);
  // Nur, wenn die neuen wirklich länger gelten (sonst gäbe es nichts zu gewinnen).
  const altBis = Math.min(Number.isFinite(peer.turnBis) ? peer.turnBis : Infinity, Number.isFinite(gastBis) ? gastBis : Infinity);
  if (!ice.length || !bis || (Number.isFinite(altBis) && bis < altBis + 10 * 60 * 1000)) return false;
  if (state.host !== host) return false;
  return host.turnErneuern(vid, ice);
}

// ---------- Einladung von Hand (ohne Dienst) ----------

export async function handEinladen() {
  if (state.mode !== 'host') return;
  if (state.handBusy) return;
  state.handBusy = true;
  try {
    await gastgeberStarten();
    const host = state.host;
    const alt = state.handEinladung;
    if (alt && !host.isOpen(alt.vid)) host.schliessen(alt.vid);
    hostIceSetzen();
    lobbyMeldung(tr('Einladung wird erzeugt …', 'Creating invitation …'));
    const { vid, code } = await host.createInvite({ hostName: meinName() });
    if (state.host !== host) return host.schliessen(vid);
    clearTimeout(state.neuVids.get(vid)?.timer);
    state.neuVids.set(vid, { gast: null, tischId: '', timer: setTimeout(() => angebotVerfallen(vid), HAND_MS) });
    state.handEinladung = { vid, code, link: einladungsLink(code) };
    lobbyMeldung('');
    handKarteZeigen();
    wachHalten();
  } catch (e) {
    lobbyMeldung(e.message);
  } finally {
    state.handBusy = false;
  }
}

export function handKarteZeigen() {
  const h = state.handEinladung;
  $('einladung').hidden = !h;
  if (!h) return;
  $('invite-code').value = h.link;
  setText('einladung-titel', tr('Einladung von Hand (eine je Person)', 'Invitation by hand (one per person)'));
  setText('einladung-text1', tr('Diesen Link an eine Person schicken. Sie schickt dir einen Antwortcode zurück.', 'Send this link to one person. They send you a reply code back.'));
  setText('einladung-text2', tr('Antwortcode hier einfügen – das verbindet sofort:', 'Paste the reply code here – that connects straight away:'));
  $('antwort-schritt').hidden = false;
  $('invite-hinweis').hidden = true;
  setText('invite-warten', '');
  // Die Karte entsteht unten in der Tafel: ins Bild holen, sonst wirkt der Knopf wirkungslos.
  requestAnimationFrame(() => {
    $('einladung').scrollIntoView({ block: 'nearest' });
    $('invite-copy')?.focus({ preventScroll: true });
  });
}

export async function handAntwort() {
  const text = $('answer-code').value.trim();
  const h = state.handEinladung;
  if (!text) return;
  if (!h || !state.host) return lobbyMeldung(tr('Erst eine Einladung erzeugen.', 'Create an invitation first.'));
  try {
    await state.host.acceptAnswer(text, h.vid);
    $('answer-code').value = '';
    state.handEinladung = null;
    $('einladung').hidden = true;
    lobbyMeldung(tr('Antwort ist da – Verbindung wird aufgebaut …', 'Reply received – connecting …'), true);
  } catch (e) {
    lobbyMeldung(e.message);
  }
}

// ---------- Verbindungen und Ausweis ----------

export function onHostStatus(vid, status) {
  if (state.mode !== 'host') return;
  if (status === 'verbunden') {
    turnUhrStarten();
    const n = state.neuVids.get(vid);
    if (n) {
      clearTimeout(n.timer);
      n.timer = setTimeout(() => {
        if (state.vidTid.has(vid)) return;
        state.neuVids.delete(vid);
        state.host?.schliessen(vid);
      }, HALLO_MS);
    }
    return;
  }
  const n = state.neuVids.get(vid);
  if (n) {
    clearTimeout(n.timer);
    state.neuVids.delete(vid);
  }
  delete state.nurMdns[vid];
  delete state.ohneRelay[vid];
  const tid = state.vidTid.get(vid);
  state.vidTid.delete(vid);
  const p = tid ? state.leute.get(tid) : null;
  if (!p || p.vid !== vid) return;
  p.vid = null;
  p.da = false;
  if (p.rolle === 'warten') state.leute.delete(tid);
  else if (p.rolle === 'platz' && state.game) {
    const s = state.sitz.indexOf(tid);
    if (s >= 0 && state.hostTypes[s] === 'remote') platzHalten(s);
  }
  if (p.rolle === 'platz' && state.screen === 'besetzen' && !state.game) {
    lobbyMeldung(p.tischId && p.tischId === state.tisch?.id
      ? tr(`Die Verbindung zu ${p.name} ist abgerissen. Über den Link kommt ${p.name} wieder auf denselben Platz.`, `The connection to ${p.name} dropped. If ${p.name} comes back via the link, they get their seat back.`)
      : tr(`Die Verbindung zu ${p.name} ist abgerissen. Mit einer neuen Einladung kommt ${p.name} wieder auf denselben Platz.`, `The connection to ${p.name} dropped. With a new invitation, ${p.name} gets their seat back.`));
  }
  aenderung();
}

async function halloPruefen(vid, msg) {
  const n = state.neuVids.get(vid);
  if (!n || n.pruefe || !state.host?.fp) return; // ohne eigenen Fingerabdruck keinen Ausweis annehmen
  n.pruefe = true;
  const tid = await ausweisPruefen(msg.pub, ausweisText(n.tischId, state.host.fp), msg.sig);
  if (!state.host?.isOpen(vid) || state.neuVids.get(vid) !== n) return;
  clearTimeout(n.timer);
  state.neuVids.delete(vid);
  if (!tid || (typeof msg.tid === 'string' && msg.tid !== tid)) return wegschicken(vid, 'ausweis');
  if (tid === state.meinTid) return wegschicken(vid, 'selbst');
  if (state.gesperrt.has(tid)) return wegschicken(vid, 'gesperrt'); // auch mit falscher Kennung beim Anklopfen
  ankommen(vid, tid, msg.pub, cleanName(msg.name) || n.name || tr('Gast', 'Guest'), n.tischId);
}

function wegschicken(vid, grund) {
  state.host?.send(vid, { type: 'weg', grund });
  setTimeout(() => state.host?.schliessen(vid), 400); // die Nachricht noch ankommen lassen
}

function ankommen(vid, tid, pub, name, tischId) {
  let p = state.leute.get(tid);
  const neu = !p;
  if (neu) {
    if (state.leute.size >= MAX_LEUTE) return wegschicken(vid, 'voll');
    p = { tid, pub, name: eindeutig(name, tid), rolle: 'warten', vid: null, da: false, seit: ++beitrittZaehler };
    state.leute.set(tid, p);
  } else if (!(p.rolle === 'platz' && state.game)) {
    // Neuer Name (anderer Eintrag beim Wiederkommen): übernehmen, solange keine Partie die Namen festhält.
    p.name = eindeutig(name, tid);
    const s = state.sitz.indexOf(tid);
    if (s >= 0) state.names[s] = p.name;
  }
  if (p.vid && p.vid !== vid) {
    const alt = p.vid;
    state.vidTid.delete(alt);
    // Zweiter Tab desselben Geräts (oder ein Neuladen): Der alte bekommt Bescheid und klopft nicht
    // von selbst wieder an – sonst würfen sich zwei Tabs endlos gegenseitig hinaus.
    if (state.host.isOpen(alt)) {
      state.host.send(alt, { type: 'weg', grund: 'doppelt' });
      setTimeout(() => state.host?.schliessen(alt), 400);
    } else state.host.schliessen(alt);
  }
  p.vid = vid;
  p.da = true;
  p.pub = pub;
  p.tischId = tischId;
  state.vidTid.set(vid, tid);
  // Über einen alten Link gekommen (oder von Hand eingeladen): den gültigen Link nachreichen.
  if (state.tisch?.offen && tischId !== state.tisch.id) linkSenden(p, state.tisch);
  // Ein Nachfolger, der neu geladen hat, kennt sein Zeichen nicht mehr: erneut schicken, samt Stand.
  const rang = (state.tisch?.nachfolger ?? []).findIndex((x) => x.tid === tid);
  if (rang >= 0) {
    state.host.send(vid, { type: 'nachfolge', token: state.tisch.nachfolger[rang].token, rang });
    reserveBald(true);
  }
  if (p.rolle === 'platz') platzZurueck(state.sitz.indexOf(tid));
  freudenSignal();
  if (neu) {
    lobbyMeldung(tr(`${p.name} wartet im Wartebereich. Antippen, um ${p.name} zu setzen.`, `${p.name} is in the waiting area. Tap to seat ${p.name}.`), true);
    $('zeige-leute').classList.add('ungelesen');
  } else if (p.rolle === 'platz') lobbyMeldung(tr(`✓ ${p.name} sitzt wieder am Tisch.`, `✓ ${p.name} is back at the table.`), true);
  aenderung();
  if (!state.game && p.rolle === 'platz') alleDaMelden();
}

// Ein Mitspieler ist zurück: frei gehaltenen Platz freigeben, Bot-Ersatz beenden.
function platzZurueck(seat) {
  if (seat < 0) return;
  const warWeg = !!state.gehalten[seat] || state.substituted.has(seat);
  delete state.gehalten[seat];
  state.substituted.delete(seat);
  state.hostTypes[seat] = 'remote';
  if (state.game && warWeg) state.game.log({ k: 'wieder', seat });
}

// ---------- Nachrichten der Gäste ----------

export function onHostMessage(vid, msg) {
  const tid = state.vidTid.get(vid);
  if (!tid) {
    if (msg.type === 'hallo') halloPruefen(vid, msg);
    return; // vor dem Ausweis zählt nichts anderes
  }
  const p = state.leute.get(tid);
  if (!p || p.vid !== vid || state.mode !== 'host') return;
  // Nur wer am Tisch sitzt oder zuschaut (nicht im Wartebereich), bekommt nachgereichte Zugangsdaten.
  if (msg.type === 'turn-bitte') return void (['platz', 'zuschauer'].includes(p.rolle) && turnErneuernFuer(vid, Number.isFinite(msg.bis) ? msg.bis : null)); // der Gast nutzt sein Relais, sein Zugang läuft ab
  if (!state.game) return;
  const seat = p.rolle === 'platz' ? state.sitz.indexOf(tid) : -1;
  if (seat < 0 || state.hostTypes[seat] !== 'remote') return; // nur wer gerade selbst spielt
  if (msg.type === 'action') {
    const err = apply(seat, msg.action);
    if (err) state.host.send(vid, { type: 'error', text: err });
  } else if (msg.type === 'spruch') {
    if (SPRUECHE.includes(msg.id) && spruchErlaubt(seat, SPRUCH_ABSTAND)) sprichAmTisch(seat, msg.id);
  } else if (msg.type === 'chat') {
    const text = cleanChat(msg.text);
    if (text && chatErlaubt(seat)) zeigeChat(seat, text);
  }
}

// An alle am Tisch (Mitspieler und Zuschauer, nicht den Wartebereich).
export function anGaeste(msg) {
  if (state.mode !== 'host' || !state.host) return;
  for (const p of state.leute.values()) {
    if (p.vid && p.da && p.rolle !== 'warten') state.host.send(p.vid, msg);
  }
}

// Ansichten verschicken: Mitspieler ihre eigene, Zuschauer die ohne Handkarten.
export function sichtenSenden() {
  if (state.mode !== 'host' || !state.game || !state.host) return;
  // Rundenende sofort an die Nachfolger: sonst spielte ein Nachfolger nach einem Absturz genau in diesem
  // Moment die letzte Karte noch einmal (und die Runde zählte doppelt).
  reserveBald(state.game.phase === 'fertig');
  let offen = null;
  for (const p of state.leute.values()) {
    if (!p.vid || !p.da || p.rolle === 'warten') continue;
    const s = p.rolle === 'platz' ? state.sitz.indexOf(p.tid) : -1;
    if (s >= 0 && state.hostTypes[s] === 'remote') state.host.send(p.vid, { type: 'view', view: state.game.view(s) });
    else {
      offen ??= state.game.view(null);
      state.host.send(p.vid, { type: 'view', view: offen });
    }
  }
}

// ---------- Liste für alle ----------

const rollenFolge = { platz: 0, zuschauer: 1, warten: 2 };
export function sortierteLeute() {
  return [...state.leute.values()].sort((a, b) => rollenFolge[a.rolle] - rollenFolge[b.rolle]
    || (a.rolle === 'platz' ? state.sitz.indexOf(a.tid) - state.sitz.indexOf(b.tid) : a.seit - b.seit));
}

// Jeder Gast bekommt die Liste (ohne den Wartebereich) und seine eigene Rolle.
function tischbuchSenden() {
  if (!state.host) return;
  const liste = [];
  for (const p of sortierteLeute()) {
    if (p.rolle === 'warten') continue;
    liste.push({ t: kurzVon(p), n: p.name, r: p.rolle === 'platz' ? 'p' : 'z', ...(p.rolle === 'platz' ? { p: state.sitz.indexOf(p.tid) } : {}), ...(p.da ? {} : { w: 1 }), ...(p.tid === state.meinTid ? { g: 1 } : {}) });
  }
  const bots = [0, 1, 2, 3].filter((i) => !state.sitz[i]).map((i) => ({ p: i, n: state.names[i] }));
  // Wer im Wartebereich steht, erfährt nur, bei wem er wartet – nicht, wer sonst da ist.
  const gg = liste.filter((x) => x.g);
  for (const p of state.leute.values()) {
    if (!p.vid || !p.da) continue;
    const wartet = p.rolle === 'warten';
    state.host.send(p.vid, { type: 'tischbuch', leute: wartet ? gg : liste, bots: wartet ? [] : bots, du: { t: kurzVon(p), r: p.rolle === 'platz' ? 'p' : p.rolle === 'zuschauer' ? 'z' : 'w', ...(p.rolle === 'platz' ? { p: state.sitz.indexOf(p.tid) } : {}) } });
  }
}

let aenderungGeplant = false;
// Nach jeder Änderung an Teilnehmern oder Plätzen: ableiten, Liste schicken, neu zeichnen.
export function aenderung() {
  sitzeAbleiten();
  if (aenderungGeplant) return;
  aenderungGeplant = true;
  queueMicrotask(() => {
    aenderungGeplant = false;
    if (state.mode !== 'host') return;
    sitzeAbleiten();
    tischbuchSenden();
    nachfolgeAbgleichen();
    reserveBald(); // auch vor der Partie: Setzen und Sperren sollen beim Nachfolger ankommen
    if (state.game) refresh();
    if (state.screen === 'besetzen') buildSeatPlan();
    leuteAnzeigen();
    partieSpeichern();
  });
}

// ---------- Setzen (nur der Gastgeber) ----------

let frageEnde = null;
// Auswahl mit eigenen Knöpfen; liefert den Wert oder null (Abbrechen, Esc, neue Frage).
export function frage(titel, text, optionen) {
  const d = $('frage-dialog');
  frageEnde?.(null); // eine noch offene Frage endet ohne Antwort
  setText('frage-titel', titel);
  setText('frage-text', text ?? '');
  $('frage-text').hidden = !text;
  const box = $('frage-knoepfe');
  box.replaceChildren();
  $('frage-fuss').replaceChildren();
  return new Promise((resolve) => {
    let fertig = false;
    // Das close-Ereignis kommt verzögert: Ist der Dialog bis dahin schon wieder offen (nächste
    // Frage), gehört es nicht mehr zu dieser.
    const beimSchliessen = () => { if (!d.open) ende(null); };
    const ende = (wert) => {
      if (fertig) return;
      fertig = true;
      if (frageEnde === ende) frageEnde = null;
      d.removeEventListener('close', beimSchliessen);
      if (d.open) d.close();
      resolve(wert);
    };
    frageEnde = ende;
    for (const o of optionen) {
      box.append(button(`kreide-knopf frage-knopf${o.leise ? ' leise' : ''}${o.haupt ? ' haupt' : ''}`, o.text, () => ende(o.wert)));
    }
    // Außerhalb der scrollenden Liste: im niedrigen Querformat immer sichtbar.
    $('frage-fuss').append(button('text-knopf frage-abbrechen', optionen.length ? tr('Abbrechen', 'Cancel') : tr('OK', 'OK'), () => ende(null)));
    d.addEventListener('close', beimSchliessen);
    if (!d.open) d.showModal();
  });
}

// Darf jetzt umgesetzt werden? Vor der Partie und in der Abrechnung immer; in der Runde nur einen
// Bot-Platz an jemanden ohne Platz vergeben.
function setzenErlaubt(von, ziel) {
  if (!state.game || state.game.phase === 'fertig') return true;
  // Mitten in der Runde: einen Bot-Platz vergeben oder aus dem Wartebereich zuschauen lassen.
  return von === null && (ziel === 'zuschauer' || (typeof ziel === 'number' && state.hostTypes[ziel] === 'bot'));
}

export async function setzen(tid, ziel) {
  const p = state.leute.get(tid);
  if (state.mode !== 'host') return;
  if (!p) return leuteHinweis(tr('Die Person ist inzwischen gegangen.', 'That person has left in the meantime.'));
  const von = p.rolle === 'platz' ? state.sitz.indexOf(tid) : null;
  if (ziel === von || (ziel === 'zuschauer' && p.rolle === 'zuschauer')) return;
  if (!setzenErlaubt(von, ziel)) {
    lobbyMeldung(tr('Umsetzen geht erst nach der Runde (in der Abrechnung).', 'Seats can only be changed after the round (in the score sheet).'));
    leuteHinweis(tr('Umsetzen geht erst nach der Runde.', 'Seats can only be changed after the round.'));
    return;
  }
  const neu = state.sitz.slice();
  let verdraengt = null;
  if (typeof ziel === 'number') {
    const bisher = neu[ziel];
    neu[ziel] = tid;
    if (von !== null) neu[von] = bisher; // Tausch: niemand verliert seinen Platz
    else verdraengt = bisher; // wer ohne Platz kommt, verdrängt den Bisherigen zu den Zuschauern
  } else if (von !== null) neu[von] = null;
  // Wechselt ein Mensch das Paar, gehört der Stand nicht mehr zu denselben Leuten: fragen.
  let neuBeginnen = false;
  if (state.game && state.sitz.some((t, a) => t && neu.includes(t) && neu.indexOf(t) % 2 !== a % 2)) {
    const w = await frage(tr('Paare ändern sich', 'Pairs are changing'), tr('Mit dem Umsetzen spielen andere Leute zusammen. Der Stand gehört zu den Plätzen.', 'After this change different people play together. The score belongs to the seats.'), [
      { wert: 'behalten', text: tr('Stand behalten', 'Keep the score'), haupt: true },
      { wert: 'neu', text: tr('Neu beginnen (Stand auf null)', 'Start over (score to zero)') },
    ]);
    if (!w) return;
    neuBeginnen = w === 'neu';
    if (state.leute.get(tid) !== p || !setzenErlaubt(p.rolle === 'platz' ? state.sitz.indexOf(tid) : null, ziel)) return; // inzwischen geändert
  }
  for (let i = 0; i < 4; i++) {
    if (neu[i] === state.sitz[i]) continue;
    state.substituted.delete(i);
    delete state.gehalten[i];
  }
  const alt = state.sitz;
  state.sitz = neu;
  if (verdraengt && state.leute.has(verdraengt)) state.leute.get(verdraengt).rolle = 'zuschauer';
  if (ziel === 'zuschauer') p.rolle = 'zuschauer';
  for (const q of state.leute.values()) if (state.sitz.includes(q.tid)) q.rolle = 'platz';
  for (let i = 0; i < 4; i++) {
    if (state.sitz[i]) state.names[i] = state.leute.get(state.sitz[i]).name;
    else if (alt[i]) state.names[i] = botName(i); // hier saß ein Mensch: wieder ein Bot-Name
  }
  sitzeAbleiten();
  // Nicht verbundene Menschen auf einem Platz: in der Partie spielt für sie erst einmal ein Bot.
  if (state.game) {
    for (let i = 0; i < 4; i++) {
      const q = personAufPlatz(i);
      if (q && q.tid !== state.meinTid && !q.da) state.substituted.add(i);
    }
    sitzeAbleiten();
    if (neuBeginnen) state.game = new Game(state.rules, state.names, { dealer: (state.game.dealer + 1) % 4 });
    else state.game.names = state.names.slice();
  }
  aenderung();
  if (!state.game) alleDaMelden();
}

// sperren: kommt an diesem Tisch nicht wieder herein (auch mitten in der Runde; dann spielt ein Bot weiter).
export function wegschickenPerson(tid, sperren = false, nameFallback = '') {
  const p = state.leute.get(tid);
  if (tid === state.meinTid) return;
  if (!p) {
    // Inzwischen gegangen (etwa beim Neuladen aus dem Wartebereich): die Sperre trotzdem eintragen.
    if (!sperren) return;
    state.gesperrt.delete(tid);
    state.gesperrt.set(tid, nameFallback || '?');
    while (state.gesperrt.size > MAX_GESPERRT) state.gesperrt.delete(state.gesperrt.keys().next().value);
    lobbyMeldung(tr(`${nameFallback} ist an diesem Tisch gesperrt.`, `${nameFallback} is blocked at this table.`));
    aenderung();
    return;
  }
  const von = p.rolle === 'platz' ? state.sitz.indexOf(tid) : null;
  if (sperren) {
    state.gesperrt.delete(tid);
    state.gesperrt.set(tid, p.name);
    while (state.gesperrt.size > MAX_GESPERRT) state.gesperrt.delete(state.gesperrt.keys().next().value);
  } else if (von !== null && state.game && state.game.phase !== 'fertig' && p.da) {
    lobbyMeldung(tr('Wer gerade mitspielt, kann erst nach der Runde gehen.', 'Someone playing right now can only leave after the round.'));
    leuteHinweis(tr('Erst nach der Runde.', 'Only after the round.'));
    return;
  }
  if (p.vid) {
    state.vidTid.delete(p.vid);
    wegschicken(p.vid, sperren ? 'gesperrt' : 'weg');
  }
  state.leute.delete(tid);
  if (von !== null && state.game && state.game.phase !== 'fertig') state.game.log({ k: 'bot', seat: von });
  if (sperren) lobbyMeldung(tr(`${p.name} ist an diesem Tisch gesperrt. Aufheben über „Gesperrt“ (auch in der Liste „Leute“).`, `${p.name} is blocked at this table. Undo via ‘Blocked’ (also in the ‘People’ list).`));
  if (von !== null) {
    state.sitz[von] = null;
    // Mitten in der Runde behält der Platz den Namen (sonst stünde im Verlauf plötzlich der Bot),
    // den Bot-Namen bekommt er zur nächsten Runde.
    if (state.game && state.game.phase !== 'fertig') botNameFaellig.add(von);
    else {
      state.names[von] = botName(von);
      if (state.game) state.game.names = state.names.slice();
    }
  }
  aenderung();
}

// Vor der nächsten Runde: Plätze, von denen mitten in der Runde jemand gegangen ist, bekommen ihren
// Bot-Namen (aus der Sitzordnung abgeleitet, damit es auch nach einem Gastgeberwechsel stimmt), und
// Zuschauer ohne Verbindung verlassen die Liste.
// Eigene Namen, die der Gastgeber Bots gegeben hat, bleiben: Vorgemerkt sind nur frei gewordene Plätze.
const botNameFaellig = new Set();
const faelligLesen = (liste) => {
  botNameFaellig.clear();
  for (const i of Array.isArray(liste) ? liste : []) if (Number.isInteger(i) && i >= 0 && i < 4) botNameFaellig.add(i);
};
export function botNamenNachRunde() {
  let geaendert = false;
  for (const i of botNameFaellig) {
    if (state.sitz[i]) continue;
    state.names[i] = botName(i);
    geaendert = true;
  }
  botNameFaellig.clear();
  if (geaendert && state.game) state.game.names = state.names.slice();
  let weg = false;
  for (const [tid, p] of state.leute) {
    if (p.rolle === 'zuschauer' && !p.da && tid !== state.meinTid) {
      state.leute.delete(tid);
      weg = true;
    }
  }
  if (geaendert || weg) aenderung();
}

// ---------- Menüs ----------

export async function menuPerson(tid) {
  const p = state.leute.get(tid);
  if (!p || state.mode !== 'host') return;
  const von = p.rolle === 'platz' ? state.sitz.indexOf(tid) : null;
  const optionen = [];
  for (let i = 0; i < 4; i++) {
    if (i === von) continue;
    const q = personAufPlatz(i);
    const wer = q ? (von !== null ? tr(` – tauscht mit ${q.name}`, ` – swaps with ${q.name}`) : tr(` – ${q.name} schaut dann zu`, ` – ${q.name} then watches`)) : tr(` (statt Bot ${state.names[i]})`, ` (instead of bot ${state.names[i]})`);
    if (setzenErlaubt(von, i)) optionen.push({ wert: i, text: `${grossAnfang(platzTitel(i))}${wer}` });
  }
  if (p.rolle !== 'zuschauer' && setzenErlaubt(von, 'zuschauer')) optionen.push({ wert: 'zuschauer', text: von !== null ? tr('Zuschauen (ein Bot übernimmt den Platz)', 'Watch (a bot takes the seat)') : tr('Zuschauen lassen', 'Let them watch') });
  if (tid !== state.meinTid) {
    optionen.push({ wert: 'weg', text: tr('Wegschicken', 'Send away'), leise: true });
    optionen.push({ wert: 'sperren', text: tr('Sperren (kommt nicht wieder herein)', 'Block (can’t come back in)'), leise: true });
  }
  const stand = p.rolle === 'platz' ? platzWort(von) : p.rolle === 'zuschauer' ? tr('schaut zu', 'watching') : tr('im Wartebereich', 'in the waiting area');
  const titel = tid === state.meinTid ? tr(`Du (${p.rolle === 'zuschauer' ? 'schaust zu' : stand})`, `You (${stand})`) : `${p.name} (${stand}${p.da ? '' : tr(', gerade weg', ', currently away')})`;
  const hinweis = state.game && state.game.phase !== 'fertig' ? tr('Umsetzen geht nach der Runde; einen Bot-Platz vergeben oder zuschauen lassen geht schon jetzt.', 'Seats change after the round; giving away a bot seat or letting someone watch works right now.') : '';
  const w = await frage(titel, hinweis, optionen);
  if (w === null) return;
  if (w === 'weg') wegschickenPerson(tid);
  else if (w === 'sperren') {
    const sicher = await frage(tr(`${p.name} sperren?`, `Block ${p.name}?`),
      tr('Das Gerät fliegt raus und kommt über den Link nicht wieder an diesen Tisch. Spielt es gerade mit, übernimmt ein Bot den Platz. Aufheben geht jederzeit unter „Leute“. Mit einem anderen Browser landet die Person wieder im Wartebereich – hilft das nicht, gibt es unter „Tisch besetzen“ einen neuen Link.',
        'The device is removed and can’t get back to this table via the link. If it is playing right now, a bot takes the seat. You can undo this any time under ‘People’. With another browser the person lands in the waiting area again – if that keeps happening, create a new link under ‘Seat the table’.'),
      [{ wert: 'ja', text: tr('Sperren', 'Block'), haupt: true }]);
    if (sicher === 'ja') wegschickenPerson(tid, true, p.name);
  } else setzen(tid, w);
}

// Bot-Platz antippen: wer soll hier sitzen?
export async function menuPlatz(i) {
  const q = personAufPlatz(i);
  if (q) return menuPerson(q.tid);
  const kandidaten = sortierteLeute().filter((p) => p.rolle !== 'platz' && p.da).slice(0, 12);
  if (!kandidaten.length) {
    await frage(`${grossAnfang(platzTitel(i))}: ${tr('Bot', 'bot')} ${state.names[i]}`, tr('Noch niemand im Wartebereich. Wer den Tisch-Link öffnet, erscheint dort.', 'Nobody in the waiting area yet. Whoever opens the table link appears there.'), []);
    return;
  }
  const w = await frage(`${grossAnfang(platzTitel(i))}: ${tr('Wer sitzt hier?', 'who sits here?')}`, '', kandidaten.map((p) => ({ wert: p.tid, text: `${p.name}${p.rolle === 'zuschauer' ? tr(' (schaut zu)', ' (watching)') : ''}` })));
  if (w) setzen(w, i);
}

// ---------- Anzeige: Einladung, Wartebereich, Zuschauer ----------

// Einladungszeile auf der Besetzen-Seite (ein Link für alle).
export function einladungZeigen() {
  const box = $('tisch-einladung');
  if (!box) return;
  box.hidden = state.mode !== 'host';
  if (box.hidden) return;
  const t = state.tisch;
  const link = t?.offen ? tischLink(t.id, t.schluessel) : '';
  $('tisch-link').value = link;
  $('tisch-link').hidden = !link;
  for (const id of ['tisch-teilen', 'tisch-kopieren', 'tisch-qr', 'tisch-neu']) $(id).hidden = !link;
  $('tisch-teilen').hidden = !link || typeof navigator.share !== 'function';
  setText('tisch-einladung-text', link
    ? tr('Diesen Link an alle schicken. Wer ihn öffnet, wartet im Wartebereich, bis du ihn setzt.', 'Send this link to everyone. Whoever opens it waits in the waiting area until you seat them.')
    : t ? tr('Tisch wird geöffnet …', 'Opening the table …')
      : vermittlungAn()
        ? tr('Der Vermittlungsdienst ist gerade nicht erreichbar. Einladen geht trotzdem, von Hand mit Antwortcode:', 'The relay service cannot be reached right now. You can still invite by hand with a reply code:')
        : tr('Einladen von Hand: Jede Person bekommt einen eigenen Link und schickt einen Antwortcode zurück.', 'Invite by hand: each person gets their own link and sends a reply code back.'));
  $('tisch-erneut').hidden = !!t || !vermittlungAn();
}

function chip(p, klasse = '') {
  const b = button(`leute-chip${klasse}${p.da ? '' : ' weg'}`, p.name, () => menuPerson(p.tid));
  b.setAttribute('aria-label', tr(`${p.name} – setzen, zuschauen lassen, wegschicken oder sperren`, `${p.name} – seat, let watch, send away or block`));
  return b;
}

const MAX_CHIPS = 6;
// Wartebereich und Zuschauer als Reihen antippbarer Namen (Besetzen-Seite).
export function leuteReihen() {
  const box = $('leute-reihen');
  if (!box) return;
  box.hidden = state.mode !== 'host';
  if (box.hidden) return;
  box.replaceChildren();
  const alle = sortierteLeute();
  for (const [rolle, titel] of [['warten', tr('Wartebereich', 'Waiting area')], ['zuschauer', tr('Zuschauer', 'Spectators')]]) {
    const liste = alle.filter((p) => p.rolle === rolle && (p.da || rolle === 'zuschauer'));
    if (!liste.length) continue;
    const zeile = el('p', `leute-reihe reihe-${rolle}`);
    zeile.append(el('span', 'leute-reihe-titel', `${titel}:`));
    for (const p of liste.slice(0, MAX_CHIPS)) zeile.append(chip(p, rolle === 'warten' ? ' wartet' : ''));
    if (liste.length > MAX_CHIPS) zeile.append(button('text-knopf', `+${liste.length - MAX_CHIPS}`, leuteOeffnen));
    box.append(zeile);
  }
  // Gesperrte: auch vor der Partie erreichbar (Aufheben in der Liste „Leute“).
  if (state.gesperrt.size) {
    const zeile = el('p', 'leute-reihe reihe-gesperrt');
    zeile.append(el('span', 'leute-reihe-titel', tr('Gesperrt:', 'Blocked:')), button('text-knopf', tr(`${state.gesperrt.size} – anzeigen`, `${state.gesperrt.size} – show`), leuteOeffnen));
    box.append(zeile);
  }
}

// ---------- Liste am Tisch („Leute“) ----------

export function leuteAnzahl() {
  if (state.mode === 'host') return [...state.leute.values()].filter((p) => p.da || p.rolle === 'platz').length;
  return state.tischbuch?.leute?.length ?? 0;
}

// Knopf „Leute (n)“ am Tisch, mit Punkt, solange jemand im Wartebereich steht.
export function leuteKnopf() {
  const knopf = $('zeige-leute');
  const zeigen = (state.mode === 'host' && partyVisible()) || (state.mode === 'guest' && !!state.tischbuch && partyVisible());
  knopf.hidden = !zeigen;
  const n = leuteAnzahl();
  knopf.textContent = tr(`Leute (${n})`, `People (${n})`);
  const wartend = state.mode === 'host' && [...state.leute.values()].some((p) => p.rolle === 'warten' && p.da);
  if (!wartend) knopf.classList.remove('ungelesen');
}

export function leuteAnzeigen() {
  leuteKnopf();
  leuteTafel();
  if ($('leute-dialog').open) leuteListe();
  leuteReihen();
  einladungZeigen();
}

// Kurze Liste links auf der Tafel (Mehrgerät): wer spielt, wer zuschaut, wer wartet.
// Antippen öffnet „Leute“. Auf kleinen Bildschirmen blendet das CSS sie aus (dort gibt es den Knopf).
export function leuteTafel() {
  const box = $('stand-leute');
  if (!box) return;
  box.replaceChildren();
  const host = state.mode === 'host';
  const tb = state.tischbuch;
  box.hidden = !(host || (state.mode === 'guest' && tb));
  if (box.hidden) return;
  const spieler = [];
  const zusch = [];
  let warten = [];
  if (host) {
    for (let i = 0; i < 4; i++) {
      const p = personAufPlatz(i);
      spieler.push({ n: p ? p.name : state.names[i], g: p?.tid === state.meinTid, bot: !p || state.substituted.has(i), weg: !!p && p.tid !== state.meinTid && !p.da });
    }
    for (const p of sortierteLeute()) {
      if (p.rolle === 'zuschauer') zusch.push({ n: p.name, g: p.tid === state.meinTid, weg: !p.da });
    }
    warten = sortierteLeute().filter((p) => p.rolle === 'warten' && p.da);
  } else {
    for (let i = 0; i < 4; i++) {
      const p = tb.leute.find((x) => x.r === 'p' && x.p === i);
      const b = tb.bots.find((x) => x.p === i);
      if (p || b) spieler.push({ n: p ? p.n : b.n, g: !!p?.g, bot: !p, weg: !!p?.w, du: p?.t === tb.du?.t });
    }
    for (const p of tb.leute) if (p.r === 'z') zusch.push({ n: p.n, g: !!p.g, weg: !!p.w, du: p.t === tb.du?.t });
  }
  const knopf = button('stand-leute-knopf', '', leuteOeffnen);
  knopf.setAttribute('aria-label', tr('Leute am Tisch anzeigen', 'Show people at the table'));
  const name = (x) => `${x.g ? '🔑 ' : ''}${x.n}${x.du ? tr(' (du)', ' (you)') : ''}${x.weg ? tr(' (weg)', ' (away)') : ''}`;
  const kurz = (liste) => liste.slice(0, 3).map(name).join(', ') + (liste.length > 3 ? ` +${liste.length - 3}` : '');
  // Mitspieler in einer Zeile (die Namen stehen ohnehin am Tisch), Bots nur als Anzahl.
  const menschen = spieler.filter((x) => !x.bot);
  const bots = spieler.length - menschen.length;
  const zeile = (titel, text, klasse = '') => {
    const z = el('span', `stand-leute-zeile${klasse}`);
    z.append(el('span', 'stand-leute-titel', `${titel}: `), text);
    return z;
  };
  knopf.append(zeile(tr('Am Tisch', 'At the table'), `${menschen.map(name).join(', ')}${bots ? tr(` + ${bots} Bot${bots > 1 ? 's' : ''}`, ` + ${bots} bot${bots > 1 ? 's' : ''}`) : ''}`));
  if (zusch.length) knopf.append(zeile(tr('Zuschauer', 'Spectators'), kurz(zusch)));
  if (warten.length) knopf.append(zeile(tr('Wartebereich', 'Waiting area'), kurz(warten.map((p) => ({ n: p.name }))), ' wartet'));
  box.append(knopf);
}

let hinweisUhr = null;
function leuteHinweis(text) {
  const p = $('leute-hinweis');
  if (!p) return;
  p.textContent = text;
  clearTimeout(hinweisUhr);
  hinweisUhr = setTimeout(() => { p.textContent = ''; }, 5000);
}

export function leuteOeffnen() {
  $('zeige-leute').classList.remove('ungelesen');
  leuteListe();
  if (!$('leute-dialog').open) $('leute-dialog').showModal();
}

function zeile(name, was, { gastgeber = false, weg = false, tid = null } = {}) {
  const z = el('li', `leute-zeile${weg ? ' weg' : ''}`);
  const n = el('span', 'leute-name', `${gastgeber ? '🔑 ' : ''}${name}`);
  if (gastgeber) n.title = tr('Gastgeber', 'Host');
  const w = el('span', 'leute-was', was);
  if (tid && state.mode === 'host') {
    const b = button('leute-knopf', '', () => menuPerson(tid));
    b.append(n, w);
    z.append(b);
  } else z.append(n, w);
  return z;
}

// Inhalt des Leute-Dialogs: Plätze, Zuschauer, (für den Gastgeber) Wartebereich und Link.
export function leuteListe() {
  const box = $('leute-liste');
  box.replaceChildren();
  const host = state.mode === 'host';
  const plaetze = el('ul', 'leute-gruppe');
  const zusch = el('ul', 'leute-gruppe');
  const warten = el('ul', 'leute-gruppe');
  if (host) {
    for (let i = 0; i < 4; i++) {
      const p = personAufPlatz(i);
      const weg = p && p.tid !== state.meinTid && !p.da;
      const was = `${platzWort(i)}${p ? '' : tr(' · Bot', ' · bot')}${state.gehalten[i] ? tr(' · weg', ' · away') : state.substituted.has(i) ? tr(' · Bot spielt', ' · bot plays') : weg ? tr(' · weg', ' · away') : ''}`;
      plaetze.append(p ? zeile(p.name, was, { gastgeber: p.tid === state.meinTid, weg, tid: p.tid }) : zeileBot(i, was));
    }
    for (const p of sortierteLeute()) {
      if (p.rolle === 'zuschauer') zusch.append(zeile(p.name, p.da ? '' : tr('weg', 'away'), { gastgeber: p.tid === state.meinTid, weg: !p.da, tid: p.tid }));
      else if (p.rolle === 'warten' && p.da) warten.append(zeile(p.name, tr('wartet', 'waiting'), { tid: p.tid }));
    }
  } else {
    const tb = state.tischbuch;
    const basis = state.guestView?.seat ?? tb?.du?.p ?? null;
    for (let i = 0; i < 4; i++) {
      const p = tb?.leute.find((x) => x.r === 'p' && x.p === i);
      const bot = tb?.bots?.find((b) => b.p === i);
      const was = `${platzWort(i, basis)}${p ? '' : tr(' · Bot', ' · bot')}${p?.w ? tr(' · weg', ' · away') : ''}`;
      if (p) plaetze.append(zeile(`${p.n}${p.t === tb.du?.t ? tr(' (du)', ' (you)') : ''}`, was, { gastgeber: !!p.g, weg: !!p.w }));
      else if (bot) plaetze.append(zeile(bot.n, was));
    }
    for (const p of tb?.leute ?? []) if (p.r === 'z') zusch.append(zeile(`${p.n}${p.t === tb.du?.t ? tr(' (du)', ' (you)') : ''}`, p.w ? tr('weg', 'away') : '', { gastgeber: !!p.g, weg: !!p.w }));
  }
  box.append(el('h3', 'leute-titel', tr('Am Tisch', 'At the table')), plaetze);
  if (zusch.children.length) box.append(el('h3', 'leute-titel', tr(`Zuschauer (${zusch.children.length})`, `Spectators (${zusch.children.length})`)), zusch);
  if (warten.children.length) box.append(el('h3', 'leute-titel', tr(`Wartebereich (${warten.children.length})`, `Waiting area (${warten.children.length})`)), warten);
  if (host && state.gesperrt.size) {
    const gesperrt = el('ul', 'leute-gruppe');
    for (const [tid, name] of state.gesperrt) gesperrt.append(zeileGesperrt(tid, name));
    box.append(el('h3', 'leute-titel', tr(`Gesperrt (${state.gesperrt.size})`, `Blocked (${state.gesperrt.size})`)), gesperrt);
  }
  $('leute-link-zeile').hidden = !host;
  if (host) {
    const t = state.tisch;
    $('leute-link').value = t?.offen ? tischLink(t.id, t.schluessel) : '';
    $('leute-link').hidden = !t?.offen;
    $('leute-link-kopieren').hidden = !t?.offen;
    $('leute-link-teilen').hidden = !t?.offen || typeof navigator.share !== 'function';
    $('leute-hand').hidden = !!t?.offen;
    setText('leute-link-text', t?.offen
      ? tr('Tisch-Link (Neue warten im Wartebereich):', 'Table link (newcomers wait in the waiting area):')
      : tr('Ohne Vermittlungsdienst: jede Person von Hand einladen.', 'Without the relay service: invite each person by hand.'));
    setText('leute-regel', state.game && state.game.phase !== 'fertig'
      ? tr('Umsetzen geht nach der Runde; einen Bot-Platz vergeben oder zuschauen lassen geht schon jetzt.', 'Seats change after the round; giving away a bot seat or letting someone watch works right now.')
      : tr('Namen antippen zum Setzen.', 'Tap a name to seat them.'));
  } else setText('leute-regel', '');
}

function zeileGesperrt(tid, name) {
  const z = el('li', 'leute-zeile weg');
  const b = button('leute-knopf', '', async () => {
    const w = await frage(tr(`${name} ist gesperrt`, `${name} is blocked`), tr('Nach dem Aufheben kann das Gerät wieder über den Tisch-Link anklopfen und landet im Wartebereich.', 'Once unblocked, the device can knock again via the table link and lands in the waiting area.'),
      [{ wert: 'auf', text: tr('Sperre aufheben', 'Unblock') }]);
    if (w !== 'auf') return;
    state.gesperrt.delete(tid);
    aenderung();
    if ($('leute-dialog').open) leuteListe();
  });
  b.append(el('span', 'leute-name', name), el('span', 'leute-was', tr('gesperrt', 'blocked')));
  z.append(b);
  return z;
}

function zeileBot(i, was) {
  const z = el('li', 'leute-zeile bot');
  const b = button('leute-knopf', '', () => menuPlatz(i));
  b.append(el('span', 'leute-name', state.names[i]), el('span', 'leute-was', was));
  z.append(b);
  return z;
}

// ---------- Gastgeberwechsel ----------
// Der Gastgeber bestimmt bis zu drei Nachfolger (Mitspieler im Uhrzeigersinn, dann Zuschauer), gibt
// jedem ein eigenes Zeichen und hinterlegt beim Dienst nur dessen Hash samt der Kiste. Den vollen Stand
// bekommen die Nachfolger laufend verschlüsselt; lesen können sie ihn erst nach einer Übernahme.

const RESERVE_MS = 700; // Stand höchstens so oft schicken
let reserveUhr = null;
let reserveNr = 0;

function nachfolgerWaehlen() {
  const offen = (p) => p && p.tid !== state.meinTid && p.da && p.vid && state.host?.isOpen(p.vid) && p.tischId === state.tisch?.id;
  const aus = [];
  const start = state.meinPlatz ?? 0;
  for (let k = 1; k <= 4; k++) {
    const p = personAufPlatz((start + k) % 4);
    if (offen(p) && !aus.includes(p.tid)) aus.push(p.tid);
  }
  for (const p of sortierteLeute()) if (p.rolle === 'zuschauer' && offen(p)) aus.push(p.tid);
  return aus.slice(0, 3);
}

async function nachfolgeAbgleichen() {
  const t = state.tisch;
  if (!t?.offen || !state.host || t.nachfolgeLaeuft || t.nachfolgeUhr) return;
  t.kiste ??= neueKiste();
  const wahl = nachfolgerWaehlen();
  const alt = t.nachfolger ?? [];
  if (t.nachfolger && alt.length === wahl.length && alt.every((x, i) => x.tid === wahl[i])) return;
  t.nachfolgeLaeuft = true;
  let ok = false;
  try {
    const zeichen = new Map(alt.map((x) => [x.tid, x.token]));
    const liste = wahl.map((tid) => ({ tid, token: zeichen.get(tid) ?? zufallHex() }));
    await nachfolgeSetzen(t, await Promise.all(liste.map((x) => sha256Hex(x.token))), t.kiste);
    if (state.tisch !== t) return;
    t.nachfolger = liste;
    for (const x of alt) if (!wahl.includes(x.tid)) senden(x.tid, { type: 'nachfolge', token: null });
    liste.forEach((x, rang) => senden(x.tid, { type: 'nachfolge', token: x.token, rang }));
    reserveBald(true);
    ok = true;
    t.nachfolgeFehl = 0;
  } catch { /* gleich mit Pause noch einmal */ } finally {
    t.nachfolgeLaeuft = false;
  }
  if (state.tisch !== t) {
    nachfolgeAbgleichen(); // inzwischen ein neuer Tisch (neuer Link): dort abgleichen
    return;
  }
  if (!ok) {
    // Dienst nicht erreichbar oder Grenze: mit wachsender Pause wiederholen, nicht sofort.
    t.nachfolgeFehl = (t.nachfolgeFehl ?? 0) + 1;
    t.nachfolgeUhr = setTimeout(() => {
      t.nachfolgeUhr = null;
      nachfolgeAbgleichen();
    }, Math.min(60000, 2000 * 2 ** (t.nachfolgeFehl - 1)));
    return;
  }
  const jetzt = nachfolgerWaehlen();
  if (jetzt.join() !== t.nachfolger.map((x) => x.tid).join()) nachfolgeAbgleichen();
}

function senden(tid, msg) {
  const p = state.leute.get(tid);
  if (p?.vid) state.host?.send(p.vid, msg);
}

// Was ein Nachfolger braucht, um nahtlos weiterzumachen.
function reserveStand() {
  return {
    v: 1,
    altTid: state.meinTid,
    rules: state.rules,
    names: state.names.slice(),
    sitz: state.sitz.slice(),
    leute: [...state.leute.values()].filter((p) => p.rolle !== 'warten').slice(0, MAX_LEUTE).map((p) => ({ tid: p.tid, name: p.name, rolle: p.rolle, kurz: kurzVon(p) })),
    gesperrt: gesperrtListe(),
    faellig: [...botNameFaellig],
    substituted: [...state.substituted],
    game: state.game ? state.game.toJSON() : null,
  };
}

export function reserveBald(sofort = false) {
  if (state.mode !== 'host' || !state.tisch?.nachfolger?.length) return;
  if (reserveUhr && !sofort) return;
  clearTimeout(reserveUhr);
  reserveUhr = setTimeout(() => {
    reserveUhr = null;
    reserveSchicken(state.host, state.tisch, reserveStand(), nachfolgerVids(state.tisch)).catch(() => {});
  }, sofort ? 0 : RESERVE_MS);
}

const nachfolgerVids = (t) => (t?.nachfolger ?? []).map((x) => state.leute.get(x.tid)?.vid).filter(Boolean);

// vids vorab bestimmt: Beim Aufstehen ist die Teilnehmerliste schon geleert, wenn gepackt ist.
async function reserveSchicken(host, t, stand, vids) {
  if (!host || !t?.kiste || !vids.length) return;
  const teile = stuecke(await reservePacken(stand, t.kiste));
  if (teile.length > MAX_STUECKE) return;
  const id = ++reserveNr;
  for (const vid of vids) teile.forEach((teil, i) => host.send(vid, { type: 'reserve', id, i, n: teile.length, teil }));
}

// Bewusst aufstehen mitten in der Partie: Stand ein letztes Mal schicken, dann übergeben.
// Liefert true, wenn ein Nachfolger bereitsteht (dann wird der Tisch nicht gelöscht).
function uebergabeVorbereiten(t) {
  const host = state.host;
  if (!state.game || !t?.offen || !t.nachfolger?.length || !host) return false;
  // Nur an Nachfolger, die noch da und nicht gesperrt sind; lief der Abgleich noch, die Liste vorher frisch setzen.
  const gueltig = t.nachfolger.filter((x) => state.leute.has(x.tid) && !state.gesperrt.has(x.tid) && state.leute.get(x.tid).vid);
  if (!gueltig.length) return false;
  const neuSetzen = gueltig.length !== t.nachfolger.length || t.nachfolgeLaeuft || t.nachfolgeUhr;
  t.nachfolger = gueltig;
  const stand = reserveStand();
  const vids = nachfolgerVids(t);
  const alle = [...state.leute.values()].map((p) => p.vid).filter(Boolean);
  storeSet(PARTIE_KEY, null); // die Partie läuft beim Nachfolger weiter, nicht mehr hier
  (async () => {
    if (neuSetzen) {
      try {
        await nachfolgeSetzen(t, await Promise.all(gueltig.map((x) => sha256Hex(x.token))), t.kiste);
      } catch { /* dann gilt die alte Liste beim Dienst */ }
    }
    try { await reserveSchicken(host, t, stand, vids); } catch { /* dann mit dem letzten Stand */ }
    await tischUebergeben(t); // erst freigeben, dann Bescheid sagen: der Nachfolger darf sofort
    for (const vid of alle) host.send(vid, { type: 'wechsel' });
    await new Promise((r) => setTimeout(r, 800)); // Nachrichten noch ankommen lassen
    host.closeAll();
  })();
  return true;
}

// Wer übernimmt beim Aufstehen? (Für die Rückfrage.)
export function nachfolgerName() {
  const x = state.tisch?.nachfolger?.[0];
  return state.game && x ? state.leute.get(x.tid)?.name ?? null : null;
}

// Der Nachfolger übernimmt: aus dem Reserve-Stand wird dieses Gerät Gastgeber.
export async function gastgeberWerden(stand, tisch) {
  const game = stand.game ? Game.fromJSON(stand.game) : null;
  if (!Array.isArray(stand.sitz) || stand.sitz.length !== 4 || !Array.isArray(stand.leute) || !Array.isArray(stand.names)) throw new Error('Reserve unvollständig');
  state.guest?.close();
  state.guest = null;
  state.guestView = null;
  state.tableShown = false;
  state.tischbuch = null;
  state.beitritt = null;
  state.mode = 'host';
  state.seatTypes = state.hostTypes; // Bots und Fristen richten sich nach den Plätzen am Tisch
  amTischVergessen(); // Gast-Sitzung dieses Tabs: nach einem Neuladen nicht am eigenen Tisch anklopfen
  state.gastTisch = null;
  state.gastAngebot = null;
  state.gastAusLink = false;
  state.meinTid = (await meinAusweis()).tid;
  let rules = game?.rules ?? stand.rules;
  try {
    if (!game && validateRules(rules).length) rules = structuredClone(DEFAULT_RULES);
  } catch { rules = structuredClone(DEFAULT_RULES); }
  state.rules = rules;
  state.names = game ? game.names.slice(0, 4) : [0, 1, 2, 3].map((i) => cleanName(stand.names[i]) || BOT_NAMEN[i]);
  state.leute.clear();
  state.substituted.clear();
  state.gehalten = {};
  for (const p of stand.leute.slice(0, MAX_LEUTE)) {
    if (typeof p?.tid !== 'string' || !['platz', 'zuschauer'].includes(p.rolle)) continue;
    state.leute.set(p.tid, { tid: p.tid, name: cleanName(p.name) || '?', pub: null, rolle: p.rolle, vid: null, da: p.tid === state.meinTid, seit: ++beitrittZaehler, kurz: kurzOk(p.kurz) });
  }
  if (!state.leute.has(state.meinTid)) throw new Error('Nachfolger fehlt in der Reserve');
  gesperrtLesen(stand.gesperrt);
  faelligLesen(stand.faellig);
  state.sitz = stand.sitz.map((t) => (typeof t === 'string' && state.leute.has(t) ? t : null));
  sitzeAbleiten();
  state.host = new Host({ iceServers: [], onMessage: onHostMessage, onStatus: onHostStatus });
  state.tisch = { id: tisch.id, schluessel: tisch.schluessel, geheim: tisch.geheim, epoche: tisch.epoche, offen: true, ice: tisch.ice ?? [], iceZeit: tisch.ice?.length ? Date.now() : 0 };
  state.tischFehler = null;
  if (game) {
    // Auf dem Platz des alten Gastgebers spielt gleich ein Bot; die anderen kommen über den Link zurück
    // und bekommen bis dahin ihre Frist wie nach einem Abriss (ohne eigene Verlaufszeile).
    const ersetzt = new Set(Array.isArray(stand.substituted) ? stand.substituted : []);
    for (let i = 0; i < 4; i++) {
      const p = personAufPlatz(i);
      if (!p || p.tid === state.meinTid) continue;
      // Schon beim alten Gastgeber vertreten: gleich weiter mit Bot, ohne neue Frist.
      if (p.tid === stand.altTid || game.phase === 'fertig' || ersetzt.has(i)) state.substituted.add(i);
      else state.gehalten[i] = Date.now() + HALTE_MS;
    }
    sitzeAbleiten();
    game.log({ k: 'wechsel', seat: state.meinPlatz });
    halteUhrStarten();
  }
  state.game = game;
  state.revealed = null;
  resetAni();
  if (game) stichAlsGesehen(game.view(null));
  tischLauschen(state.tisch);
  tischOeffnen(state.tisch, tischInfo()).catch(() => {}); // Vorschau nennt jetzt diesen Gastgeber
  showScreen(game ? 'tisch' : 'besetzen');
  if (game) refresh();
  aenderung();
  wachHalten();
}

// ---------- Fortsetzen nach dem Neuladen des Gastgebers ----------

// Für die gespeicherte Partie: Tisch und Teilnehmer (ohne Verbindungen).
export function leuteSichern() {
  if (state.mode !== 'host') return null;
  const t = state.tisch ?? state.tischAlt;
  return {
    tisch: t ? { id: t.id, schluessel: t.schluessel, geheim: t.geheim } : null,
    meinTid: state.meinTid,
    sitz: state.sitz.slice(),
    leute: [...state.leute.values()].filter((p) => p.rolle !== 'warten').slice(0, MAX_LEUTE).map((p) => ({ tid: p.tid, name: p.name, pub: p.pub, rolle: p.rolle, kurz: kurzVon(p) })),
    gesperrt: gesperrtListe(),
    faellig: [...botNameFaellig],
  };
}

export function leuteWiederherstellen(d) {
  state.leute.clear();
  if (!d || typeof d !== 'object' || !Array.isArray(d.leute) || !Array.isArray(d.sitz) || d.sitz.length !== 4) return null;
  for (const p of d.leute.slice(0, MAX_LEUTE)) {
    if (typeof p?.tid !== 'string' || !['platz', 'zuschauer'].includes(p.rolle)) continue;
    state.leute.set(p.tid, { tid: p.tid, name: cleanName(p.name) || '?', pub: p.pub ?? null, rolle: p.rolle, vid: null, da: p.tid === state.meinTid, seit: ++beitrittZaehler, kurz: kurzOk(p.kurz) });
  }
  gesperrtLesen(d.gesperrt);
  faelligLesen(d.faellig);
  state.sitz = d.sitz.map((t) => (typeof t === 'string' && state.leute.has(t) ? t : null));
  const t = d.tisch;
  return t && typeof t.id === 'string' && typeof t.schluessel === 'string' && typeof t.geheim === 'string' ? t : null;
}
