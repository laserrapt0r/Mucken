// Verbindung zum Vermittlungsdienst (siehe vermittlung/worker.js).
// Der Dienst bekommt Angebot und Antwort nur verschlüsselt (AES-GCM, 128 Bit). Der Schlüssel steht im
// Einladungslink hinter „#“ (…/#tisch=KENNUNG.SCHLÜSSEL) und wird nie an einen Server geschickt.
import { VERMITTLUNG } from './konfig.js';
import { tr } from './i18n.js';

export const TISCH_KEY = 'tisch';
// Nur https – außer für Tests mit einem Dienst auf dem eigenen Rechner.
export const vermittlungAn = () => typeof VERMITTLUNG === 'string' && /^(https:\/\/[A-Za-z0-9.-]+|http:\/\/(127\.0\.0\.1|localhost))(:\d+)?$/.test(VERMITTLUNG);
const ZEITLIMIT_MS = 12000; // für gewöhnliche Anfragen
const WARTEN_MS = 30000; // der Dienst hält Warte-Anfragen bis 25 s offen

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

// Neue Einladung: Kennung (für den Dienst), Schlüssel (nur im Link), Geheimnis (nur beim Gastgeber).
export function neueEinladung() {
  return {
    id: zuB64(zufall(16)),
    schluessel: zuB64(zufall(16)),
    geheim: [...zufall(16)].map((b) => b.toString(16).padStart(2, '0')).join(''),
  };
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
  constructor(art, text) {
    super(text);
    this.art = art;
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
  if (r.status === 404) throw new VermittlungsFehler('abgelaufen', tr('Dieser Link gilt nicht mehr: Er wurde schon benutzt, durch einen neuen ersetzt oder ist abgelaufen. Bitte den Gastgeber um einen neuen Link.', 'This link no longer works: it has already been used, was replaced by a new one or has expired. Please ask the host for a new link.'));
  if (r.status === 409) throw new VermittlungsFehler('beantwortet', tr('Dieser Link wird gerade schon von einem anderen Gerät benutzt.', 'This link is already being used by another device.'));
  if (r.status === 403 && daten?.fehler === 'herkunft') throw new VermittlungsFehler('netz', tr('Der Vermittlungsdienst ist für diese Seite nicht freigegeben (ERLAUBT in wrangler.toml prüfen).', 'The relay service is not enabled for this page (check ERLAUBT in wrangler.toml).'));
  if (r.status === 429) throw new VermittlungsFehler('grenze', tr('Zu viele Einladungen in kurzer Zeit. Bitte etwas später noch einmal.', 'Too many invitations in a short time. Please try again a little later.'));
  throw new VermittlungsFehler('sonst', tr('Der Vermittlungsdienst hat die Anfrage abgelehnt.', 'The relay service rejected the request.'));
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

// Gastgeber: Kennung reservieren, bevor das Angebot entsteht; liefert TURN-Einträge (oder []).
export async function reservieren(einl) {
  const d = await anfrage('PUT', `/v1/e/${einl.id}`, { geheim: einl.geheim, turn: true });
  return iceAus(d) ?? [];
}

export async function angebotAblegen(einl, code) {
  await anfrage('PUT', `/v1/e/${einl.id}`, { angebot: await verschluesseln(einl.schluessel, code), geheim: einl.geheim });
}

// Gast: Angebot lesen (ohne es zu nehmen). vergeben = ein anderes Gerät hat es gerade genommen.
export async function angebotHolen(id, schluessel) {
  const d = await anfrage('GET', `/v1/e/${id}`);
  if (typeof d?.angebot !== 'string') throw new VermittlungsFehler('sonst', tr('Die Einladung ist unvollständig.', 'The invitation is incomplete.'));
  try {
    return { code: await entschluesseln(schluessel, d.angebot), vergeben: !!d.vergeben };
  } catch {
    throw new VermittlungsFehler('sonst', tr('Der Link ist unvollständig oder verändert. Bitte den ganzen Link öffnen.', 'The link is incomplete or has been altered. Please open the whole link.'));
  }
}

// Gast: die Einladung für sich nehmen, bevor die Verbindung entsteht (nur ein Gerät bekommt sie).
// gast = Zeichen einer früheren Einlösung desselben Geräts (nach Neuladen). → { gast, ice }
export async function einloesen(id, gast) {
  const d = await anfrage('POST', `/v1/e/${id}/einloesen`, gast ? { gast } : {});
  if (typeof d?.gast !== 'string' || !/^[0-9a-f]{32}$/.test(d.gast)) throw new VermittlungsFehler('sonst', tr('Der Vermittlungsdienst hat unerwartet geantwortet.', 'The relay service gave an unexpected answer.'));
  return { gast: d.gast, ice: iceAus(d) ?? [] };
}

export async function antwortAblegen(id, schluessel, gast, code) {
  await anfrage('POST', `/v1/e/${id}/antwort`, { gast, antwort: await verschluesseln(schluessel, code) });
}

// Wartet (wiederholt), bis der Gast geantwortet hat; gibt den entschlüsselten Antwortcode zurück.
// Bricht ab, wenn signal ausgelöst wird oder die Einladung abläuft.
export async function aufAntwortWarten(einl, signal) {
  let fehlversuche = 0;
  while (!signal.aborted) {
    try {
      const d = await anfrage('POST', `/v1/e/${einl.id}/warten`, { geheim: einl.geheim }, { signal, zeit: WARTEN_MS });
      fehlversuche = 0;
      if (typeof d?.antwort === 'string') return entschluesseln(einl.schluessel, d.antwort);
    } catch (e) {
      if (e.art === 'abbruch' || signal.aborted) break;
      // Netzaussetzer, Überlast (429) oder Serverfehler: mit wachsender Pause weiter lauschen.
      if (!['netz', 'grenze', 'sonst'].includes(e.art) || ++fehlversuche > 20) throw e;
      await new Promise((r) => setTimeout(r, Math.min(e.art === 'grenze' ? 60000 : 15000, 1000 * fehlversuche * (e.art === 'grenze' ? 10 : 1))));
    }
  }
  throw new VermittlungsFehler('abbruch', '');
}

export async function einladungLoeschen(einl) {
  try { await anfrage('DELETE', `/v1/e/${einl.id}`, { geheim: einl.geheim }); } catch { /* läuft ohnehin ab */ }
}
