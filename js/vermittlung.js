// Verbindung zum Vermittlungsdienst (siehe vermittlung/worker.js).
// Der Dienst bekommt Angebot und Antwort nur verschlüsselt (AES-GCM, 128 Bit). Der Schlüssel steht im
// Tisch-Link hinter „#“ (…/#t=KENNUNG.SCHLÜSSEL) und wird nie an einen Server geschickt.
import { VERMITTLUNG } from './konfig.js';
import { tr } from './i18n.js';

// Tisch-Link: …/#t=KENNUNG.SCHLÜSSEL (ein Link für alle am Tisch).
export const TISCH_KEY = 't';
// Nur https – außer für Tests mit einem Dienst auf dem eigenen Rechner.
export const vermittlungAn = () => typeof VERMITTLUNG === 'string' && /^(https:\/\/[A-Za-z0-9.-]+|http:\/\/(127\.0\.0\.1|localhost))(:\d+)?$/.test(VERMITTLUNG);
const ZEITLIMIT_MS = 12000; // für gewöhnliche Anfragen
const WARTEN_MS = 30000; // der Dienst hält Warte-Anfragen bis 20 s offen

function zuB64(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function vonB64(text) {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const zufall = (n) => crypto.getRandomValues(new Uint8Array(n));
export const zufallHex = (n = 16) => [...zufall(n)].map((b) => b.toString(16).padStart(2, '0')).join('');

// Neuer Tisch: Kennung (für den Dienst), Schlüssel (nur im Link), Geheimnis (nur beim Gastgeber).
export function neuerTisch() {
  return { id: zuB64(zufall(16)), schluessel: zuB64(zufall(16)), geheim: zufallHex() };
}

export const tischLink = (id, schluessel) => `${location.origin}${location.pathname}#${TISCH_KEY}=${id}.${schluessel}`;

// „KENNUNG.SCHLÜSSEL“ aus einem Link oder Text herauslösen; null, wenn keiner darin steht.
export function tischAusText(text) {
  const m = String(text ?? '').match(new RegExp(`#${TISCH_KEY}=([A-Za-z0-9_-]{22})\\.([A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])`));
  return m ? { id: m[1], schluessel: m[2] } : null;
}

async function schluesselLaden(b64) {
  return crypto.subtle.importKey('raw', vonB64(b64), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function verschluesseln(schluessel, text) {
  const iv = zufall(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await schluesselLaden(schluessel), new TextEncoder().encode(text)));
  const alles = new Uint8Array(iv.length + ct.length);
  alles.set(iv);
  alles.set(ct, iv.length);
  return zuB64(alles);
}

export async function entschluesseln(schluessel, b64) {
  const alles = vonB64(b64);
  const klar = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: alles.slice(0, 12) }, await schluesselLaden(schluessel), alles.slice(12));
  return new TextDecoder('utf-8', { fatal: true }).decode(klar);
}

// Fehler des Dienstes mit Art: 'netz' (nicht erreichbar), 'abgelaufen', 'beantwortet', 'grenze', 'sonst'.
export class VermittlungsFehler extends Error {
  constructor(art, text, daten = null) {
    super(text);
    this.art = art;
    this.code = typeof daten?.fehler === 'string' ? daten.fehler : null; // genauer Grund des Dienstes
    this.daten = daten;
  }
}

async function anfrage(method, pfad, body, { signal, zeit = ZEITLIMIT_MS } = {}) {
  if (!vermittlungAn()) throw new VermittlungsFehler('netz', tr('Kein Vermittlungsdienst eingerichtet.', 'No relay service set up.'));
  const ab = new AbortController();
  const t = setTimeout(() => ab.abort(), zeit);
  const weiter = () => ab.abort();
  signal?.addEventListener('abort', weiter, { once: true });
  let r;
  try {
    r = await fetch(`${VERMITTLUNG}${pfad}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ab.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
  } catch {
    if (signal?.aborted) throw new VermittlungsFehler('abbruch', '');
    throw new VermittlungsFehler('netz', tr('Der Vermittlungsdienst ist gerade nicht erreichbar.', 'The relay service cannot be reached right now.'));
  } finally {
    clearTimeout(t);
    signal?.removeEventListener('abort', weiter);
  }
  if (r.status === 204) return null;
  let daten = null;
  try { daten = await r.json(); } catch { /* leer */ }
  if (r.ok) return daten ?? {};
  if (r.status === 404) throw new VermittlungsFehler('abgelaufen', tr('Dieser Tisch ist nicht mehr offen: Der Link wurde ersetzt oder der Tisch ist aufgelöst. Bitte den Gastgeber um den aktuellen Link.', 'This table is no longer open: the link was replaced or the table has closed. Please ask the host for the current link.'), daten);
  if (r.status === 409) throw new VermittlungsFehler('beantwortet', tr('Der Vermittlungsdienst hat die Anfrage zurückgewiesen (Tisch belegt oder inzwischen geändert).', 'The relay service turned the request down (table taken or changed in the meantime).'), daten);
  if (r.status === 403 && daten?.fehler === 'herkunft') throw new VermittlungsFehler('netz', tr('Der Vermittlungsdienst ist für diese Seite nicht freigegeben (ERLAUBT in wrangler.toml prüfen).', 'The relay service is not enabled for this page (check ERLAUBT in wrangler.toml).'), daten);
  if (r.status === 429) throw new VermittlungsFehler('grenze', daten?.fehler === 'voll'
    ? tr('Gerade wollen zu viele gleichzeitig an diesen Tisch. Bitte gleich noch einmal.', 'Too many people are trying to join this table at once. Please try again in a moment.')
    : tr('Zu viele Anfragen in kurzer Zeit. Bitte etwas später noch einmal.', 'Too many requests in a short time. Please try again a little later.'), daten);
  throw new VermittlungsFehler('sonst', tr('Der Vermittlungsdienst hat die Anfrage abgelehnt.', 'The relay service rejected the request.'), daten);
}

// TURN-Einträge aus einer Antwort des Dienstes streng übernehmen; null, wenn keine.
function iceAus(d) {
  if (!Array.isArray(d?.iceServers)) return null;
  // Ablaufzeit der Zugangsdaten (vom Dienst), für die Warnung kurz vorher; WebRTC übergeht das Feld.
  const bis = Number.isFinite(d.turnBis) ? { bis: d.turnBis } : {};
  const liste = d.iceServers
    .map((s) => ({
      urls: [].concat(s?.urls ?? []).filter((u) => typeof u === 'string' && /^(stun|turns?):[^\s]{1,200}$/.test(u)),
      ...(typeof s?.username === 'string' ? { username: s.username.slice(0, 512) } : {}),
      ...(typeof s?.credential === 'string' ? { credential: s.credential.slice(0, 512), ...bis } : {}),
    }))
    .filter((s) => s.urls.length)
    .slice(0, 4);
  return liste.length ? liste : null;
}

const lesbar = async (schluessel, b64) => {
  try { return await entschluesseln(schluessel, b64); } catch { return null; }
};
const jsonLesbar = async (schluessel, b64) => {
  try { return JSON.parse(await entschluesseln(schluessel, b64)); } catch { return null; }
};

// ---------- Gastgeber ----------

// Tisch öffnen oder auffrischen. info = { host, v } (verschlüsselt, Gäste sehen es vor dem Anklopfen).
// Liefert { epoche, ice } – ice sind TURN-Einträge, nur mit turn = true (höchstens stündlich neue, sonst []).
// Nur anfordern, wo die Einträge auch übernommen werden: Der Dienst gibt sie nur einmal je Stunde aus.
export async function tischOeffnen(tisch, info, { turn = false } = {}) {
  const d = await anfrage('PUT', `/v1/t/${tisch.id}`, { geheim: tisch.geheim, ...(turn ? { turn: true } : {}), ...(info ? { info: await verschluesseln(tisch.schluessel, JSON.stringify(info)) } : {}) });
  return { epoche: d?.epoche ?? null, ice: iceAus(d) ?? [] };
}

// Wartet bis 20 s auf Klopfer und Antworten (zugleich das Lebenszeichen des Gastgebers).
// → [{ art: 'klopfen', gast, anfrage: { name, tid } | null } | { art: 'antwort', gast, code | null }]
export async function tischWarten(tisch, signal) {
  const d = await anfrage('POST', `/v1/t/${tisch.id}/warten`, { geheim: tisch.geheim }, { signal, zeit: WARTEN_MS });
  const aus = [];
  for (const e of Array.isArray(d?.ereignisse) ? d.ereignisse.slice(0, 200) : []) {
    if (typeof e?.gast !== 'string' || !/^[0-9a-f]{32}$/.test(e.gast)) continue;
    if (e.art === 'klopfen' && typeof e.anfrage === 'string') aus.push({ art: 'klopfen', gast: e.gast, anfrage: await jsonLesbar(tisch.schluessel, e.anfrage) });
    else if (e.art === 'antwort' && typeof e.antwort === 'string') aus.push({ art: 'antwort', gast: e.gast, code: await lesbar(tisch.schluessel, e.antwort) });
  }
  return { epoche: d?.epoche ?? null, ereignisse: aus };
}

export async function angebotSenden(tisch, gast, code) {
  await anfrage('POST', `/v1/t/${tisch.id}/angebot`, { geheim: tisch.geheim, gast, angebot: await verschluesseln(tisch.schluessel, code) });
}

// grund: 'voll', 'gesperrt', 'selbst' oder 'weg' (unlesbares Klopfen ohne Schlüssel aus dem Link, der Dienst entfernt es gleich).
export async function gastAblehnen(tisch, gast, grund = 'voll') {
  const extra = grund === 'weg' ? { weg: true } : ['gesperrt', 'selbst'].includes(grund) ? { grund } : {};
  try { await anfrage('POST', `/v1/t/${tisch.id}/angebot`, { geheim: tisch.geheim, gast, abgelehnt: true, ...extra }); } catch { /* verfällt ohnehin */ }
}

// Nachfolger hinterlegen (nur Hashes der Token) samt der Kiste zum Reserve-Stand.
export async function nachfolgeSetzen(tisch, hashes, kiste) {
  await anfrage('POST', `/v1/t/${tisch.id}/nachfolge`, { geheim: tisch.geheim, liste: hashes, kiste });
}

// Der Gastgeber geht bewusst: Der erste Nachfolger darf sofort übernehmen.
export async function tischUebergeben(tisch) {
  try { await anfrage('POST', `/v1/t/${tisch.id}/uebergeben`, { geheim: tisch.geheim }); } catch { /* dann eben nach der Wartezeit */ }
}

export async function tischSchliessen(tisch) {
  try { await anfrage('DELETE', `/v1/t/${tisch.id}`, { geheim: tisch.geheim }); } catch { /* läuft ohnehin ab */ }
}

export async function sha256Hex(text) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Gast ----------

// Vorschau vor dem Anklopfen: { info: { host, v } | null, epoche, verwaist }.
export async function tischVorschau(id, schluessel) {
  const d = await anfrage('GET', `/v1/t/${id}`);
  if (typeof d?.info !== 'string') throw new VermittlungsFehler('sonst', tr('Der Vermittlungsdienst hat unerwartet geantwortet.', 'The relay service gave an unexpected answer.'));
  const info = await jsonLesbar(schluessel, d.info);
  if (!info || typeof info !== 'object') throw new VermittlungsFehler('sonst', tr('Der Link ist unvollständig oder verändert. Bitte den ganzen Link öffnen.', 'The link is incomplete or has been altered. Please open the whole link.'));
  return { info, epoche: d.epoche, verwaist: !!d.verwaist };
}

// Anklopfen: { name, tid } verschlüsselt ablegen. gast = Zeichen eines früheren Klopfens (oder null).
// → { gast, ice, epoche, verwaist }
export async function klopfen(id, schluessel, gast, wer) {
  const d = await anfrage('POST', `/v1/t/${id}/klopfen`, { ...(gast ? { gast } : {}), anfrage: await verschluesseln(schluessel, JSON.stringify(wer)) });
  if (typeof d?.gast !== 'string' || !/^[0-9a-f]{32}$/.test(d.gast)) throw new VermittlungsFehler('sonst', tr('Der Vermittlungsdienst hat unerwartet geantwortet.', 'The relay service gave an unexpected answer.'));
  return { gast: d.gast, ice: iceAus(d) ?? [], epoche: d.epoche, verwaist: !!d.verwaist };
}

// Wartet bis 20 s auf das Angebot des Gastgebers. → { code, ice } | { abgelehnt: true, grund } | { warte: true, verwaist }
// TURN-Zugangsdaten gibt es erst mit dem Angebot (ice; beim Anklopfen nicht mehr).
export async function angebotAbholen(id, schluessel, gast, signal) {
  const d = await anfrage('POST', `/v1/t/${id}/abholen`, { gast }, { signal, zeit: WARTEN_MS });
  if (d?.abgelehnt) return { abgelehnt: true, grund: ['gesperrt', 'selbst'].includes(d.grund) ? d.grund : 'voll' };
  if (typeof d?.angebot === 'string') {
    const code = await lesbar(schluessel, d.angebot);
    if (code === null) throw new VermittlungsFehler('sonst', tr('Der Link ist unvollständig oder verändert. Bitte den ganzen Link öffnen.', 'The link is incomplete or has been altered. Please open the whole link.'));
    return { code, ice: iceAus(d) ?? [] };
  }
  return { warte: true, verwaist: !!d?.verwaist };
}

export async function antwortSenden(id, schluessel, gast, code) {
  await anfrage('POST', `/v1/t/${id}/antwort`, { gast, antwort: await verschluesseln(schluessel, code) });
}

// Nachfolger übernimmt den verwaisten Tisch. → { epoche, ice, kiste }
export async function tischUebernehmen(id, token, geheimNeu, epoche) {
  const d = await anfrage('POST', `/v1/t/${id}/uebernehmen`, { token, geheimNeu, epoche });
  return { epoche: d?.epoche ?? null, ice: iceAus(d) ?? [], kiste: typeof d?.kiste === 'string' ? d.kiste : null };
}
