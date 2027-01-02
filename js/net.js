// Mehrspieler: WebRTC-Direktverbindung (DTLS-verschlüsselt).
// Den Verbindungsaufbau vermittelt, falls eingerichtet, ein kleiner Dienst (js/vermittlung.js);
// sonst tauschen die Spieler die Codes selbst aus (z. B. per Chat).
// Der Host führt die Partie; Gäste erhalten nur ihre eigene Hand.
import { tr } from './i18n.js';

const CHANNEL = 'mucken';
const MAX_CODE = 60000; // Zeichen
const MAX_MSG = 16384; // Bytes pro Nachricht
const ICE_TIMEOUT = 10000;
// Protokollversion der Codes: Gastgeber und Gast müssen dieselbe haben. Erhöhen, sobald sich
// Nachrichten oder Ansichten so ändern, dass eine ältere Seite sie nicht mehr versteht.
export const PROTOKOLL = 3; // 3: ein Link für alle, Geräte-Ausweis statt Platz-Schlüssel
// STUN-Server, die ein Gast aus einer Einladung übernimmt; bei anderen nimmt er den voreingestellten.
// (Ein fremder Server sähe sonst die IP-Adresse des Gastes.)
export const STUN_VORGABE = 'stun:stun.cloudflare.com:3478';
const STUN_ERLAUBT = /^stuns?:(stun\.cloudflare\.com|stun[0-4]?\.l\.google\.com|global\.stun\.twilio\.com|stun\.nextcloud\.com)(:\d{1,5})?$/;
export const stunErlaubt = (url) => typeof url === 'string' && STUN_ERLAUBT.test(url);

// Zufallszahlen nur aus crypto.getRandomValues, als Hex-Text.
function zufallsHex(bytes) {
  const b = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

// Zufällige Kennung je Einladung: der Antwortcode muss genau zu dieser Einladung passen.
const newInviteId = () => zufallsHex(8);

// ---------- Wiederverbinden: Entwurf ----------
// 1. Kurzer Aussetzer (Verbindung „disconnected“): Der Gastgeber startet nach kurzer Wartezeit
//    einen ICE-Neustart und tauscht die neue Verbindungsbeschreibung über den bestehenden
//    Datenkanal aus (Nachricht „ice“, nur intern in dieser Datei). Das klappt, solange der Kanal
//    noch Nachrichten durchlässt oder sich der Weg von selbst erholt; ein Code-Austausch entfällt.
// 2. Endgültig weg („failed“, Seite neu geladen): Der Gast klopft über denselben Tisch-Link neu an.
//    Der Gastgeber erkennt ihn am Geräte-Ausweis (ausweis.js) und setzt ihn auf seinen alten Platz.
//    Der Gastgeber benutzt für alle Verbindungen dasselbe Zertifikat; die Unterschrift des Gastes
//    gilt deshalb nur für genau diesen Gastgeber.

// DTLS-Fingerabdruck einer Verbindungsbeschreibung („sha-256 AB:CD:…“) oder null.
// Nur eindeutig: Stehen mehrere Zeilen mit verschiedenen Werten oder eine andere Hash-Art als sha-256
// darin, ist die Beschreibung verdächtig (ein vorgeschobener fremder Abdruck) – dann gibt es keinen.
export function fingerabdruck(sdp) {
  // Jede Zeile, die irgendwie „fingerprint“ enthält, zählt – auch in anderer Schreibweise oder mit
  // Leerraum davor (Firefox liest auch „a=FINGERPRINT:“ oder „ a=fingerprint:“) – und muss streng passen.
  const zeilen = String(sdp ?? '').split(/\r?\n/).filter((z) => /f\s*i\s*n\s*g\s*e\s*r\s*p\s*r\s*i\s*n\s*t/i.test(z));
  const werte = new Set();
  for (const z of zeilen) {
    const m = /^a=fingerprint:([A-Za-z0-9-]{1,16}) ([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){15,63})[ \t]*$/.exec(z);
    if (!m || m[1].toLowerCase() !== 'sha-256') return null;
    werte.add(`sha-256 ${m[2].toUpperCase()}`);
  }
  return werte.size === 1 ? [...werte][0] : null;
}

// Erlaubte STUN-Adressen: nur stun:/stuns: mit Rechnername und Port, nichts anderes.
export const STUN_MUSTER = /^stuns?:[A-Za-z0-9.-]{1,80}(:\d{1,5})?$/;
// TURN (Relay) für schwierige Netze: ebenso streng, dazu höchstens die Wahl des Transports.
export const TURN_MUSTER = /^turns?:[A-Za-z0-9.-]{1,80}(:\d{1,5})?(\?transport=(udp|tcp))?$/;
const ZUGANG_MUSTER = /^[\x21-\x7e]{1,256}$/; // Benutzer und Passwort: druckbares ASCII ohne Leerzeichen

// TURN-Eintrag prüfen. Gibt den Eintrag für iceServers zurück, null (leer) oder wirft mit Klartext.
export function turnEintrag(url, username, credential) {
  url = String(url ?? '').trim();
  if (!url) return null;
  if (!TURN_MUSTER.test(url)) throw new Error(tr('Die TURN-Adresse ist ungültig (Form: turn:server.example:3478).', 'The TURN address is invalid (form: turn:server.example:3478).'));
  username = String(username ?? '').trim();
  credential = String(credential ?? '');
  if (!ZUGANG_MUSTER.test(username) || !ZUGANG_MUSTER.test(credential)) {
    throw new Error(tr('Für den TURN-Server bitte Benutzer und Passwort eintragen.', 'Please enter a user name and password for the TURN server.'));
  }
  return { urls: url, username, credential };
}
const MAX_ENTPACKT = 65536; // Bytes: Obergrenze beim Entpacken (gegen „Zip-Bomben“)

function zuBase64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Verbindungsbeschreibung kürzen: Zeilen und Zusätze, die ein reiner Datenkanal nicht braucht.
// TCP-Kandidaten entfallen (WebRTC im Browser verbindet hier über UDP), ebenso die optionalen
// Angaben generation/network-id/network-cost hinter den Kandidaten.
export function schlankeSdp(sdp) {
  return sdp.split(/\r?\n/)
    .filter((z) => z && !/^a=(extmap-allow-mixed|msid-semantic)/.test(z) && !/^a=candidate:\S+ \d+ tcp /i.test(z))
    .map((z) => (z.startsWith('a=candidate:') ? z.replace(/ (generation|network-id|network-cost) \d+/g, '') : z))
    .join('\r\n') + '\r\n';
}

// Code = „z“ + base64url(deflate-raw(JSON)). Ältere Codes (reines base64url-JSON) beginnen
// immer mit „eyJ“ und werden weiter gelesen. Ohne CompressionStream: das alte Format.
async function toCode(obj) {
  obj = { ...obj, sdp: schlankeSdp(obj.sdp) };
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream !== 'function') return zuBase64url(bytes);
  try {
    const gepackt = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
    return `z${zuBase64url(new Uint8Array(gepackt))}`;
  } catch {
    return zuBase64url(bytes); // Browser kennt „deflate-raw“ nicht (ältere Safari): ungepackt
  }
}

async function entpacken(bytes) {
  if (typeof DecompressionStream !== 'function') throw new Error('kein DecompressionStream');
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const teile = [];
  let laenge = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    laenge += value.length;
    if (laenge > MAX_ENTPACKT) {
      reader.cancel().catch(() => {});
      throw new Error('zu groß');
    }
    teile.push(value);
  }
  const out = new Uint8Array(laenge);
  let pos = 0;
  for (const t of teile) {
    out.set(t, pos);
    pos += t.length;
  }
  return out;
}

// Name eines Gastes aus dem Antwortcode: ohne Steuerzeichen, höchstens 20 Zeichen (UTF-16 wie checkView).
// Unsichtbare und steuernde Zeichen (Steuer-, Format- und Richtungszeichen, Tag-Zeichen) sowie
// Stapel aus mehr als drei kombinierenden Zeichen („Zalgo“) fallen weg.
// Ausgenommen sind die Verbinder U+200C/U+200D (Familien-Emoji, persische Schrift); dazu fallen
// unsichtbar wirkende Füllzeichen (Hangul-Füller, leeres Braille) weg.
const STEUERZEICHEN = /(?![\u200C\u200D])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\u115F\u1160\u2800\u3164\uFFA0]/gu;
const ZU_VIELE_ZEICHEN_DARAUF = /(\p{M}{3})\p{M}+/gu;
export function reinerText(text, ersatz = '') {
  return String(text).replace(STEUERZEICHEN, ersatz).replace(ZU_VIELE_ZEICHEN_DARAUF, '$1');
}

export function cleanName(name) {
  if (typeof name !== 'string') return '';
  let out = '';
  for (const ch of reinerText(name).trim()) {
    if (out.length + ch.length > 20) break;
    out += ch;
  }
  return out.trim();
}

// Chat-Zeile: ohne Steuer- und Richtungszeichen, Leerraum zusammengefasst, höchstens 140 Zeichen.
export const MAX_CHAT = 140;
export function cleanChat(text) {
  if (typeof text !== 'string') return '';
  const t = reinerText(text, ' ').replace(/\s+/g, ' ').trim();
  let out = '';
  for (const ch of t) {
    if (out.length + ch.length > MAX_CHAT) break;
    out += ch;
  }
  return out.trim();
}

// Einladungen werden als Link verschickt (…/#einladung=CODE); Eingabefelder nehmen Link oder Code.
// Großzügig beim Einfügen: Messenger setzen gern Text davor oder dahinter, brechen Zeilen um oder
// hängen Satzzeichen an. Es zählt das längste zusammenhängende Stück aus base64url-Zeichen.
export const LINK_KEY = 'einladung';
export function codeFromInput(text) {
  let t = String(text ?? '');
  const i = t.indexOf(`#${LINK_KEY}=`);
  if (i >= 0) t = t.slice(i + LINK_KEY.length + 2);
  // Zeilenumbrüche mitten im Code (Messenger, E-Mail) entfernen
  t = t.replace(/([A-Za-z0-9_-])[ \t]*\r?\n[ \t]*(?=[A-Za-z0-9_-])/g, '$1');
  let best = '';
  for (const m of t.matchAll(/[A-Za-z0-9_-]+/g)) if (m[0].length > best.length) best = m[0];
  return best.length >= 20 ? best : t.trim();
}

// Fehler wegen unterschiedlicher Versionen von Gastgeber und Gast.
function versionsFehler(code, expectType) {
  const v = Number.isInteger(code.v) ? code.v : 1;
  if (v === PROTOKOLL) return null;
  const neuer = v > PROTOKOLL;
  const text = expectType === 'offer'
    ? (neuer
      ? tr('Der Gastgeber hat eine neuere Mucken-Version. Bitte diese Seite neu laden (notfalls zweimal) und den Link erneut öffnen.', 'The host has a newer version of Mucken. Please reload this page (twice if needed) and open the link again.')
      : tr('Der Gastgeber hat eine ältere Mucken-Version. Er soll seine Seite neu laden (notfalls zweimal) und dich neu einladen.', 'The host has an older version of Mucken. Ask them to reload their page (twice if needed) and invite you again.'))
    : (neuer
      ? tr('Dein Gast hat eine neuere Mucken-Version. Bitte deine Seite neu laden (notfalls zweimal) und neu einladen.', 'Your guest has a newer version of Mucken. Please reload your page (twice if needed) and invite again.')
      : tr('Dein Gast hat eine ältere Mucken-Version. Er soll seine Seite neu laden (notfalls zweimal) und den Link erneut öffnen.', 'Your guest has an older version of Mucken. Ask them to reload their page (twice if needed) and open the link again.'));
  const e = new Error(text);
  e.version = true;
  return e;
}

const ungueltig = (expectType) => (expectType === 'offer'
  ? tr('Das ist kein gültiger Einladungslink. Bitte den ganzen Link kopieren, nicht nur einen Teil.', 'That is not a valid invitation link. Please copy the whole link, not just part of it.')
  : tr('Das ist kein gültiger Antwortcode. Bitte den ganzen Text kopieren, nicht nur einen Teil.', 'That is not a valid reply code. Please copy the whole text, not just part of it.'));

export async function fromCode(code, expectType) {
  code = codeFromInput(code);
  if (typeof code !== 'string' || code.length === 0 || code.length > MAX_CODE) {
    throw new Error(ungueltig(expectType));
  }
  let obj;
  try {
    code = code.trim();
    const gepackt = code.startsWith('z');
    const b64 = (gepackt ? code.slice(1) : code).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64);
    let bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    if (gepackt) bytes = await entpacken(bytes);
    obj = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error(ungueltig(expectType));
  }
  if (!obj || obj.t !== expectType || typeof obj.sdp !== 'string' || !obj.sdp.startsWith('v=0')) {
    throw new Error(obj?.t === 'answer' && expectType === 'offer'
      ? tr('Das ist ein Antwortcode – der gehört zum Gastgeber, nicht hierher.', 'That is a reply code – it belongs to the host, not here.')
      : obj?.t === 'offer' && expectType === 'answer'
        ? tr('Das ist ein Einladungslink, kein Antwortcode. Den bekommt dein Mitspieler, die Antwort kommt von ihm zurück.', 'That is an invitation link, not a reply code. Send it to your player; the reply comes back from them.')
        : ungueltig(expectType));
  }
  const vf = versionsFehler(obj, expectType);
  if (vf) throw vf;
  if (typeof obj.inv !== 'string' || !/^[0-9a-f]{16}$/.test(obj.inv)) {
    throw new Error(tr('Der Code ist unvollständig. Bitte den ganzen Text kopieren.', 'The code is incomplete. Please copy the whole text.'));
  }
  obj.name = cleanName(obj.name);
  obj.host = cleanName(obj.host);
  if (typeof obj.stun !== 'string' || !STUN_MUSTER.test(obj.stun)) delete obj.stun;
  return obj;
}

// Enthält eine Verbindungsbeschreibung Adressen über das eigene Netz hinaus (STUN)?
// Ohne sie klappt die Verbindung nur im selben WLAN/LAN.
export async function nurLokal(code, expectType) {
  try {
    const { sdp } = await fromCode(code, expectType);
    return !/typ (srflx|relay)/.test(sdp);
  } catch {
    return false;
  }
}

// Nur verdeckte lokale Adressen (mDNS, „….local“) und keine über STUN? Dann müssen sich die Geräte
// per Multicast im WLAN finden – das blocken viele Router. Dient nur für einen besseren Hinweis.
export function nurMdnsAdressen(sdp) {
  const kandidaten = sdp.split(/\r?\n/).filter((z) => z.startsWith('a=candidate:'));
  return kandidaten.length > 0 && kandidaten.every((z) => /\.local \d+ typ host/.test(z));
}

// Ohne Relay-Kandidaten (TURN) auf beiden Seiten? Scheitert die Verbindung dann, ist ein
// TURN-Server oft der einzige Ausweg (etwa beide im Mobilfunk). Dient nur für einen Hinweis.
export function ohneRelay(...sdps) {
  return sdps.every((s) => !/ typ relay/.test(String(s ?? '')));
}

// Verbindungsabbruch erkennen (Channel schließt nicht immer sauber).
// „disconnected“ kann sich von selbst erholen (Netzaussetzer); erst nach einer Karenzzeit als verloren werten.
// Nach WACKEL_MS ohne Erholung meldet onWackelt (Gastgeber startet dann einen ICE-Neustart).
// In der Vorbereitung (vor dem Austeilen) darf ein Handy länger im Hintergrund sein.
const RECOVER_MS = 15000;
const RECOVER_LOBBY_MS = 45000;
let recoverMs = RECOVER_MS;
export function nachsicht(vorbereitung) {
  recoverMs = vorbereitung ? RECOVER_LOBBY_MS : RECOVER_MS;
}
const WACKEL_MS = 2000;
// Nach dem Eintreffen der Antwort muss die Verbindung in dieser Zeit stehen. Sonst hängt sie womöglich
// ewig in „connecting“ (etwa wenn der Gast gar keine erreichbare Adresse hat oder seine Seite zu ist).
const VERBINDUNGS_FRIST_MS = 30000;
// Gibt eine Funktion zurück, die die Überwachung beendet (Timer und Handler).
function watchConnection(pc, onLost, onWackelt) {
  let timer = null;
  let wackel = null;
  let warVerbunden = false;
  pc.onconnectionstatechange = () => {
    clearTimeout(timer);
    clearTimeout(wackel);
    timer = null;
    wackel = null;
    const z = pc.connectionState;
    if (z === 'connected') warVerbunden = true;
    if (z === 'failed' || z === 'closed') onLost();
    else if (z === 'disconnected' || (z === 'connecting' && warVerbunden)) {
      // auch „connecting“ nach einem ICE-Neustart darf nicht ewig hängen
      timer = setTimeout(() => {
        if (pc.connectionState !== 'connected') onLost();
      }, recoverMs);
      if (z === 'disconnected' && onWackelt) {
        wackel = setTimeout(() => {
          if (pc.connectionState === 'disconnected') onWackelt();
        }, WACKEL_MS);
      }
    }
  };
  return () => {
    clearTimeout(timer);
    clearTimeout(wackel);
    timer = null;
    pc.onconnectionstatechange = null;
  };
}

// Neue Verbindungsbeschreibung beim ICE-Neustart: nur ein Datenkanal, keine Ton- oder Bildspuren.
export function nurDatenkanal(sdp) {
  if (typeof sdp !== 'string' || sdp.length > MAX_MSG || !sdp.startsWith('v=0')) return false;
  const m = sdp.match(/^m=.*$/gm) ?? [];
  return m.length === 1 && m[0].startsWith('m=application ');
}

// Lokale Beschreibung setzen und auf das Ende der Adresssuche warten. Die Wächter hängen schon
// vor dem Setzen, damit ein schneller Abschluss nicht verpasst wird (wichtig beim Neustart).
async function beschreibenUndSammeln(pc, desc) {
  let fertig;
  const ende = new Promise((r) => { fertig = r; });
  const aufZustand = () => pc.iceGatheringState === 'complete' && fertig();
  const aufKandidat = (e) => !e.candidate && fertig();
  pc.addEventListener('icegatheringstatechange', aufZustand);
  pc.addEventListener('icecandidate', aufKandidat);
  const t = setTimeout(fertig, ICE_TIMEOUT);
  try {
    await pc.setLocalDescription(desc);
    await ende;
  } finally {
    clearTimeout(t);
    pc.removeEventListener('icegatheringstatechange', aufZustand);
    pc.removeEventListener('icecandidate', aufKandidat);
  }
}

function safeSend(channel, msg) {
  if (channel?.readyState !== 'open') return false;
  try {
    channel.send(JSON.stringify(msg));
    return true;
  } catch {
    return false; // Kanal schließt gerade
  }
}

function shutdown(pc, channel) {
  if (channel) {
    channel.onopen = null;
    channel.onclose = null;
    channel.onmessage = null;
    try { channel.close(); } catch { /* schon zu */ }
  }
  try { pc?.close(); } catch { /* schon zu */ }
}

function waitIce(pc) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const done = () => {
      if (pc.iceGatheringState === 'complete') {
        pc.removeEventListener('icegatheringstatechange', done);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', done);
    setTimeout(resolve, ICE_TIMEOUT); // notfalls mit bisher gefundenen Adressen
  });
}

function parseMessage(data) {
  if (typeof data !== 'string' || data.length > MAX_MSG) return null;
  try {
    const msg = JSON.parse(data);
    return msg && typeof msg.type === 'string' ? msg : null;
  } catch {
    return null;
  }
}

// Host: erstellt je Gast eine eigene Verbindung über einen Einladungscode.
// Ablauf der TURN-Zugangsdaten vom Vermittlungsdienst (Millisekunden seit 1970) oder null.
export function turnBisAus(ice) {
  const bis = ice.map((s) => s?.bis).filter((b) => Number.isFinite(b));
  return bis.length ? Math.min(...bis) : null;
}

// Vom Gastgeber nachgereichte TURN-Zugangsdaten streng prüfen: nur die Server des Vermittlungsdienstes
// (TURN von Cloudflare, bekannte STUN-Server), kurze Texte, höchstens vier Einträge, Ablauf in den nächsten
// Stunden. So kann ein Gastgeber seine Gäste nicht auf fremde Server umleiten.
const TURN_NACHGEREICHT = /^turns?:turn\.cloudflare\.com(:\d{1,5})?(\?transport=(udp|tcp))?$/;
function turnPruefen(liste, bis) {
  if (!Array.isArray(liste)) return null;
  const jetzt = Date.now();
  const ablauf = Number.isFinite(bis) && bis > jetzt && bis < jetzt + 12 * 3600 * 1000 ? bis : null;
  const aus = liste.slice(0, 4).map((s) => ({
    urls: [].concat(s?.urls ?? []).filter((u) => typeof u === 'string' && (TURN_NACHGEREICHT.test(u) || stunErlaubt(u))).slice(0, 8),
    ...(typeof s?.username === 'string' ? { username: s.username.slice(0, 512) } : {}),
    ...(typeof s?.credential === 'string' ? { credential: s.credential.slice(0, 512), ...(ablauf ? { bis: ablauf } : {}) } : {}),
  })).filter((s) => s.urls.length);
  return aus.length ? aus : null;
}

// Für die Leitung: nur die Felder, die WebRTC braucht (ohne „bis“, das reist getrennt).
// Verbindung auf neue ICE-Server umstellen. Die übrige Einstellung (auch die Zertifikate) muss genau
// gleich mitgegeben werden, sonst werfen Chrome und Firefox.
function serverTauschen(pc, iceServers) {
  pc.setConfiguration({ ...pc.getConfiguration(), iceServers });
}

const iceFuerLeitung = (ice) => ice.map((s) => ({ urls: s.urls, ...(s.username ? { username: s.username } : {}), ...(s.credential ? { credential: s.credential } : {}) }));

// Läuft die Verbindung über das eigene TURN-Relais? Nur dann trennt sie der Ablauf der eigenen
// Zugangsdaten.
export async function ueberEigenesRelais(pc) {
  try {
    const stats = await pc.getStats();
    for (const r of stats.values()) {
      if (r.type === 'transport' && r.selectedCandidatePairId) {
        const paar = stats.get(r.selectedCandidatePairId);
        return stats.get(paar?.localCandidateId)?.candidateType === 'relay';
      }
    }
    for (const r of stats.values()) {
      if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) return stats.get(r.localCandidateId)?.candidateType === 'relay';
    }
  } catch { /* geschlossen */ }
  return false;
}

export class Host {
  constructor({ iceServers = [], onMessage, onStatus }) {
    this.iceServers = iceServers;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.peers = new Map(); // Verbindungskennung (vid) -> { pc, channel, open, ... }
    this.fp = null; // eigener DTLS-Fingerabdruck (für den Geräte-Ausweis der Gäste)
  }

  // Ein Zertifikat für alle Verbindungen dieses Gastgebers: Der DTLS-Fingerabdruck bleibt gleich,
  // und die Unterschrift eines Gastes gilt nur für diesen Gastgeber.
  zertifikat() {
    this.zertP ??= (async () => {
      try {
        return await RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' });
      } catch {
        return null; // ohne festes Zertifikat: Wiedereinstieg klappt nur innerhalb einer Verbindung
      }
    })();
    return this.zertP;
  }

  // Neues Angebot für einen Gast. extraIce: zusätzliche Server nur für diese Verbindung (TURN vom Dienst).
  // → { vid, code }
  async createInvite({ hostName = '', extraIce = [] } = {}) {
    const zert = await this.zertifikat();
    const pc = new RTCPeerConnection({ iceServers: [...this.iceServers, ...extraIce], ...(zert ? { certificates: [zert] } : {}) });
    const channel = pc.createDataChannel(CHANNEL, { ordered: true });
    const vid = newInviteId();
    const peer = { pc, channel, open: false, inv: vid, vid, turnBis: turnBisAus(extraIce) };
    this.peers.set(vid, peer);
    this.wire(peer);
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitIce(pc);
    } catch {
      this.schliessen(vid);
      throw new Error(tr('Einladung konnte nicht erzeugt werden. Bitte erneut versuchen.', 'Could not create the invitation. Please try again.'));
    }
    if (this.peers.get(vid) !== peer) {
      const e = new Error(tr('Einladung wurde inzwischen ersetzt.', 'The invitation has been replaced in the meantime.'));
      e.stale = true;
      throw e;
    }
    // Der STUN-Server des Gastgebers reist mit, damit Gäste nichts eintragen müssen.
    // Eigene TURN-Zugangsdaten stehen nicht in der Einladung; Gäste am Tisch bekommen ihre vom Dienst
    // (beim Anklopfen) und nachgereichte erst über die fertige Verbindung (siehe turnErneuern).
    const stun = this.iceServers.find((s) => typeof s.urls === 'string' && STUN_MUSTER.test(s.urls))?.urls;
    peer.erstellt = Date.now();
    this.fp ??= fingerabdruck(pc.localDescription.sdp);
    const host = cleanName(hostName);
    const code = await toCode({ t: 'offer', v: PROTOKOLL, inv: vid, sdp: pc.localDescription.sdp, ...(host ? { host } : {}), ...(STUN_MUSTER.test(stun ?? '') ? { stun } : {}) });
    return { vid, code };
  }

  // Die Zuordnung läuft über die Einladungskennung im Antwortcode.
  // vid: die Verbindung, zu der die Antwort gehören muss (sonst könnte ein Gast eine fremde übernehmen).
  async acceptAnswer(code, vid) {
    const obj = await fromCode(code, 'answer');
    const peer = this.peers.get(obj.inv);
    if (!peer || (vid !== undefined && obj.inv !== vid)) {
      throw new Error(tr('Dieser Antwortcode gehört zu einer Einladung, die nicht mehr gilt. Bitte eine neue erzeugen.', 'This reply code belongs to an invitation that is no longer valid. Please create a new one.'));
    }
    if (peer.open) {
      const e = new Error(tr('Diese Einladung wurde schon benutzt, die Verbindung steht.', 'This invitation has already been used; the connection is up.'));
      e.doppelt = true;
      throw e;
    }
    if (peer.pc.signalingState !== 'have-local-offer') {
      throw new Error(tr('Für diese Einladung ist schon eine Antwort eingetroffen, die Verbindung wird gerade aufgebaut. Einen Moment warten.', 'A reply for this invitation has already arrived and the connection is being set up. Please wait a moment.'));
    }
    try {
      await peer.pc.setRemoteDescription({ type: 'answer', sdp: obj.sdp });
    } catch {
      throw new Error(tr('Verbindung konnte nicht aufgebaut werden. Bitte neu einladen.', 'Could not set up the connection. Please invite again.'));
    }
    setTimeout(() => { if (!peer.open) peer.aufgeben?.(); }, VERBINDUNGS_FRIST_MS);
    const eigene = peer.pc.localDescription?.sdp ?? '';
    return { vid: peer.vid, name: obj.name, nurMdns: nurMdnsAdressen(obj.sdp) && nurMdnsAdressen(eigene), ohneRelay: ohneRelay(obj.sdp, eigene) };
  }

  // Verlorene Verbindungen werden aktiv geschlossen, damit auch der Gast den Abbruch sicher bemerkt.
  wire(peer) {
    const lost = () => {
      if (peer.lost) return;
      peer.lost = true;
      peer.open = false;
      peer.unwatch();
      shutdown(peer.pc, peer.channel);
      if (this.peers.get(peer.vid) === peer) this.peers.delete(peer.vid);
      this.onStatus?.(peer.vid, 'getrennt');
    };
    peer.aufgeben = lost;
    peer.unwatch = watchConnection(peer.pc, lost, () => this.iceNeustart(peer.vid));
    peer.channel.onopen = () => {
      peer.open = true;
      this.onStatus?.(peer.vid, 'verbunden');
    };
    peer.channel.onclose = lost;
    peer.channel.onmessage = (e) => {
      const msg = parseMessage(e.data);
      if (!msg) return;
      if (msg.type === 'ice') return this.iceAntwort(peer, msg);
      this.onMessage?.(peer.vid, msg);
    };
  }

  // ICE-Neustart über den bestehenden Datenkanal (ohne Code-Austausch). Gibt zurück, ob der Gast
  // die neue Beschreibung beantwortet hat. Nur der Gastgeber beginnt, damit sich nichts kreuzt.
  async iceNeustart(vid) {
    const peer = this.peers.get(vid);
    if (!peer?.open || peer.neustart) return false;
    peer.neustart = true;
    const { pc } = peer;
    try {
      const offer = await pc.createOffer({ iceRestart: true });
      await beschreibenUndSammeln(pc, offer);
      if (peer.lost || !safeSend(peer.channel, { type: 'ice', sdp: pc.localDescription.sdp })) return false;
      const ok = await new Promise((res) => {
        peer.neustartFertig = res;
        // Der Gast sammelt bis zu ICE_TIMEOUT lang (mit neuen TURN-Servern dauert das): großzügig warten,
        // damit seine Antwort nicht erst nach dem Zurücksetzen ankommt.
        setTimeout(() => res(false), 2 * ICE_TIMEOUT + 5000);
      });
      if (!ok && !peer.lost && pc.signalingState === 'have-local-offer') {
        await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      }
      return ok;
    } catch {
      return false;
    } finally {
      peer.neustart = false;
      peer.neustartFertig = null;
    }
  }

  // Neue TURN-Zugangsdaten für eine laufende Verbindung, ohne dass die Spielenden etwas merken:
  // eintragen, dem Gast schicken, dann über den Datenkanal neu aushandeln (die Verbindung bleibt stehen).
  async turnErneuern(vid, ice) {
    const peer = this.peers.get(vid);
    const bis = turnBisAus(ice);
    if (!peer?.open || peer.neustart || !ice.length) return false;
    try {
      serverTauschen(peer.pc, [...this.iceServers, ...ice]);
    } catch {
      return false; // Browser kann die Server nicht tauschen: dann bleibt es beim Neuverbinden nach dem Ablauf
    }
    if (!safeSend(peer.channel, { type: 'turn', ice: iceFuerLeitung(ice), bis })) return false;
    const ok = await this.iceNeustart(vid);
    if (ok) {
      peer.turnBis = bis;
      safeSend(peer.channel, { type: 'turn-ok', bis }); // erst jetzt zählt beim Gast der neue Ablauf
    }
    return ok;
  }

  async iceAntwort(peer, msg) {
    const fertig = peer.neustartFertig;
    if (!fertig || peer.pc.signalingState !== 'have-local-offer' || !nurDatenkanal(msg.sdp)) return;
    peer.neustartFertig = null;
    try {
      await peer.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
      fertig(true);
    } catch {
      fertig(false);
    }
  }

  isOpen(vid) {
    return !!this.peers.get(vid)?.open;
  }

  // Seit wann die (unbeantwortete) Einladung besteht; null, wenn keine.
  einladungSeit(vid) {
    const peer = this.peers.get(vid);
    return peer && !peer.open && peer.pc.signalingState === 'have-local-offer' ? peer.erstellt ?? null : null;
  }

  // Einladung erzeugt, aber noch nicht verbunden.
  isPending(vid) {
    const peer = this.peers.get(vid);
    return !!peer && !peer.open;
  }

  get size() {
    return this.peers.size;
  }

  send(vid, msg) {
    const peer = this.peers.get(vid);
    return peer?.open ? safeSend(peer.channel, msg) : false;
  }

  // Schließt still, ohne „getrennt“ zu melden (gewolltes Schließen).
  schliessen(vid) {
    const peer = this.peers.get(vid);
    if (!peer) return;
    peer.lost = true;
    peer.open = false;
    peer.unwatch?.();
    shutdown(peer.pc, peer.channel);
    this.peers.delete(vid);
  }

  closeAll() {
    for (const vid of [...this.peers.keys()]) this.schliessen(vid);
  }
}

// Gast: nimmt die Einladung an und erzeugt den Antwortcode.
export class Guest {
  // iceServers: eigener STUN-Eintrag (leer = den aus der Einladung), turnServers: eigener TURN-Eintrag.
  constructor({ iceServers = [], turnServers = [], onMessage, onStatus }) {
    this.iceServers = iceServers;
    this.turnServers = turnServers;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.pc = null;
    this.channel = null;
  }

  // extraIce: zusätzliche Server für diese Verbindung (TURN vom Vermittlungsdienst).
  async answer(code, name = '', extraIce = []) {
    const { sdp, inv, stun, host } = await fromCode(code, 'offer');
    this.angebotNurMdns = nurMdnsAdressen(sdp);
    this.close();
    this.hostFp = fingerabdruck(sdp); // für den Geräte-Ausweis: die Unterschrift gilt nur diesem Gastgeber
    this.hostName = host;
    // Ohne eigenen Eintrag nimmt der Gast den STUN-Server aus der Einladung, aber nur einen bekannten.
    // Ein Gastgeber ohne STUN (nur im selben WLAN) bleibt so.
    const stunListe = this.iceServers.length ? this.iceServers : stun ? [{ urls: stunErlaubt(stun) ? stun : STUN_VORGABE }] : [];
    this.basisIce = [...stunListe, ...this.turnServers];
    this.pc = new RTCPeerConnection({ iceServers: [...this.basisIce, ...extraIce] });
    this.turnBis = turnBisAus(extraIce);
    const pc = this.pc;
    let done = false;
    const lost = () => {
      if (done || this.pc !== pc) return;
      done = true;
      this.unwatch?.();
      shutdown(pc, this.channel);
      this.onStatus?.('getrennt');
    };
    this.unwatch = watchConnection(this.pc, lost);
    this.pc.ondatachannel = (e) => {
      this.channel = e.channel;
      this.channel.onopen = () => this.onStatus?.('verbunden');
      this.channel.onclose = lost;
      this.channel.onmessage = (ev) => {
        const msg = parseMessage(ev.data);
        if (!msg) return;
        if (msg.type === 'ice') return this.iceAntwort(pc, msg);
        if (msg.type === 'turn') return this.turnUebernehmen(pc, msg);
        if (msg.type === 'turn-ok') { if (this.pc === pc && this.turnBisNeu && msg.bis === this.turnBisNeu) this.turnBis = this.turnBisNeu; return; }
        this.onMessage?.(msg);
      };
    };
    try {
      await this.pc.setRemoteDescription({ type: 'offer', sdp });
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      await waitIce(this.pc);
    } catch {
      throw new Error(tr('Die Verbindung konnte nicht vorbereitet werden. Bitte den Link prüfen oder die Seite neu laden.', 'Could not prepare the connection. Please check the link or reload the page.'));
    }
    const obj = { t: 'answer', v: PROTOKOLL, inv, sdp: this.pc.localDescription.sdp };
    this.ohneRelay = ohneRelay(sdp, obj.sdp);
    if (cleanName(name)) obj.name = cleanName(name);
    return toCode(obj);
  }

  // Neue TURN-Zugangsdaten vom Gastgeber: vor seinem Neustart-Angebot eintragen (der Kanal ist geordnet).
  turnUebernehmen(pc, msg) {
    const ice = turnPruefen(msg.ice, msg.bis);
    if (this.pc !== pc || !ice) return;
    try {
      serverTauschen(pc, [...(this.basisIce ?? []), ...ice]);
      // Vormerken: Gilt erst, wenn der Gastgeber den gelungenen Neustart bestätigt ('turn-ok').
      this.turnBisNeu = turnBisAus(ice);
    } catch { /* dann bleibt es beim Neuverbinden nach dem Ablauf */ }
  }

  // ICE-Neustart des Gastgebers beantworten (kommt über den bestehenden Datenkanal).
  async iceAntwort(pc, msg) {
    if (this.pc !== pc || this.neustart || pc.signalingState !== 'stable' || !nurDatenkanal(msg.sdp)) return;
    this.neustart = true;
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
      await beschreibenUndSammeln(pc, await pc.createAnswer());
      if (this.pc === pc) safeSend(this.channel, { type: 'ice', sdp: pc.localDescription.sdp });
    } catch {
      // misslungen: Die Überwachung meldet den Abbruch, falls die Verbindung nicht zurückkommt.
    } finally {
      this.neustart = false;
    }
  }

  isOpen() {
    return this.channel?.readyState === 'open';
  }

  send(msg) {
    return safeSend(this.channel, msg);
  }

  // Schließt still (gewolltes Verlassen).
  close() {
    this.unwatch?.();
    this.unwatch = null;
    const pc = this.pc;
    this.pc = null;
    shutdown(pc, this.channel);
    this.channel = null;
  }
}
