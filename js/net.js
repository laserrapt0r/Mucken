// Mehrspieler ohne eigenen Server: WebRTC-Direktverbindung (DTLS-verschlüsselt).
// Der Verbindungsaufbau erfolgt über Codes, die die Spieler selbst kopieren (z. B. per Chat).
// Der Host führt die Partie; Gäste erhalten nur ihre eigene Hand.

const CHANNEL = 'mucken';
const MAX_CODE = 60000; // Zeichen
const MAX_MSG = 16384; // Bytes pro Nachricht
const ICE_TIMEOUT = 10000;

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
// 2. Endgültig weg („failed“, Seite neu geladen): Der Gastgeber hält den Platz eine Weile frei
//    (ui-besetzen.js) und kann am Bierdeckel neu einladen. Damit niemand Fremdes den Platz
//    übernimmt, bekommt jeder Gast beim Beitritt einen geheimen Platz-Schlüssel („platz“), den er
//    lokal speichert, zusammen mit dem DTLS-Fingerabdruck des Gastgebers. Der Gastgeber benutzt
//    für alle Einladungen dasselbe Zertifikat; der Gast schickt den Schlüssel („hallo“) deshalb nur
//    an genau diesen Gastgeber zurück. Fehlt der Schlüssel, entscheidet der Gastgeber per Rückfrage.
//    Schlüssel reisen nie in den kopierten Codes, nur im verschlüsselten Datenkanal.
export const SCHLUESSEL_MUSTER = /^[0-9a-f]{32}$/;
export const neuerSchluessel = () => zufallsHex(16);

// Vergleich ohne frühen Abbruch (gleich lange Hex-Texte).
export function gleicherSchluessel(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !SCHLUESSEL_MUSTER.test(a) || !SCHLUESSEL_MUSTER.test(b)) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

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
  if (!TURN_MUSTER.test(url)) throw new Error('Die TURN-Adresse ist ungültig (Form: turn:server.example:3478).');
  username = String(username ?? '').trim();
  credential = String(credential ?? '');
  if (!ZUGANG_MUSTER.test(username) || !ZUGANG_MUSTER.test(credential)) {
    throw new Error('Für den TURN-Server bitte Benutzer und Passwort eintragen.');
  }
  return { urls: url, username, credential };
}
export const ERSTER_ZUSCHAUER = 4; // Plätze 4–6 sind Zuschauer
export const MAX_PLATZ = 6;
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
export const LINK_KEY = 'einladung';
export function codeFromInput(text) {
  const t = String(text ?? '').trim();
  const i = t.indexOf(`#${LINK_KEY}=`);
  return i >= 0 ? t.slice(i + LINK_KEY.length + 2).trim() : t;
}

export async function fromCode(code, expectType) {
  code = codeFromInput(code);
  if (typeof code !== 'string' || code.length === 0 || code.length > MAX_CODE) {
    throw new Error('Der Code ist ungültig.');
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
    throw new Error('Der Code ist ungültig.');
  }
  if (!obj || obj.t !== expectType || typeof obj.sdp !== 'string' || !obj.sdp.startsWith('v=0')) {
    throw new Error(expectType === 'offer' ? 'Das ist kein Einladungscode.' : 'Das ist kein Antwortcode.');
  }
  // Jeder Code gehört zu einem Platz (1–3) oder einem Zuschauerplatz (4–6).
  if (!Number.isInteger(obj.seat) || obj.seat < 1 || obj.seat > MAX_PLATZ) {
    throw new Error('Der Code gehört zu keinem Platz.');
  }
  if (typeof obj.inv !== 'string' || !/^[0-9a-f]{16}$/.test(obj.inv)) {
    throw new Error('Der Code ist unvollständig.');
  }
  obj.name = cleanName(obj.name);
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
const RECOVER_MS = 15000;
const WACKEL_MS = 2000;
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
      }, RECOVER_MS);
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
export class Host {
  constructor({ iceServers = [], onMessage, onStatus }) {
    this.iceServers = iceServers;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.peers = new Map(); // seat -> { pc, channel, open }
  }

  // Ein Zertifikat für alle Einladungen dieses Gastgebers: Der DTLS-Fingerabdruck bleibt gleich,
  // und Gäste erkennen beim Wiedereinstieg, dass es derselbe Gastgeber ist.
  zertifikat() {
    this.zertP ??= (async () => {
      try {
        return await RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' });
      } catch {
        return null; // ohne festes Zertifikat: Wiedereinstieg nur mit Rückfrage beim Gastgeber
      }
    })();
    return this.zertP;
  }

  async createInvite(seat) {
    this.closeSeat(seat);
    const zert = await this.zertifikat();
    const pc = new RTCPeerConnection({ iceServers: this.iceServers, ...(zert ? { certificates: [zert] } : {}) });
    const channel = pc.createDataChannel(CHANNEL, { ordered: true });
    const peer = { pc, channel, open: false, inv: newInviteId(), seat };
    this.peers.set(seat, peer);
    this.wire(seat, peer);
    const stale = () => {
      const e = new Error('Einladung wurde inzwischen ersetzt.');
      e.stale = true;
      return e;
    };
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitIce(pc);
    } catch {
      if (this.peers.get(seat) !== peer) throw stale();
      this.closeSeat(seat);
      throw new Error('Einladung konnte nicht erzeugt werden. Bitte erneut versuchen.');
    }
    // Während des Wartens neu eingeladen oder geschlossen: dieser Code ist nicht mehr gültig.
    if (this.peers.get(seat) !== peer) throw stale();
    // Der STUN-Server des Gastgebers reist mit, damit Gäste nichts eintragen müssen.
    // TURN-Zugangsdaten bleiben dagegen auf diesem Gerät.
    const stun = this.iceServers.find((s) => typeof s.urls === 'string' && STUN_MUSTER.test(s.urls))?.urls;
    return toCode({ t: 'offer', seat, inv: peer.inv, sdp: pc.localDescription.sdp, ...(STUN_MUSTER.test(stun ?? '') ? { stun } : {}) });
  }

  // Die Zuordnung läuft über die Einladungskennung: Wurden die Plätze inzwischen getauscht,
  // landet die Antwort trotzdem bei der richtigen Verbindung.
  async acceptAnswer(code) {
    const obj = await fromCode(code, 'answer');
    const peer = [...this.peers.values()].find((p) => p.inv === obj.inv);
    if (!peer) throw new Error('Zu diesem Antwortcode gibt es keine offene Einladung.');
    if (peer.pc.signalingState !== 'have-local-offer') {
      throw new Error('Diese Einladung wurde schon beantwortet. Bitte eine neue Einladung erzeugen.');
    }
    try {
      await peer.pc.setRemoteDescription({ type: 'answer', sdp: obj.sdp });
    } catch {
      throw new Error('Verbindung konnte nicht aufgebaut werden. Bitte eine neue Einladung erzeugen.');
    }
    const eigene = peer.pc.localDescription?.sdp ?? '';
    return { seat: peer.seat, name: obj.name, nurMdns: nurMdnsAdressen(obj.sdp) && nurMdnsAdressen(eigene), ohneRelay: ohneRelay(obj.sdp, eigene) };
  }

  // Verlorene Verbindungen werden aktiv geschlossen, damit auch der Gast den Abbruch sicher bemerkt
  // und ein Wiedereinstieg nur über eine neue Einladung läuft.
  // Der Platz steht in peer.seat, nicht in der Schließung: So bleibt die Zuordnung beim Tauschen richtig.
  wire(seat, peer) {
    const lost = () => {
      if (peer.lost) return;
      peer.lost = true;
      peer.open = false;
      peer.unwatch();
      shutdown(peer.pc, peer.channel);
      if (this.peers.get(peer.seat) === peer) this.peers.delete(peer.seat);
      this.onStatus?.(peer.seat, 'getrennt');
    };
    peer.unwatch = watchConnection(peer.pc, lost, () => this.iceNeustart(peer.seat));
    peer.channel.onopen = () => {
      peer.open = true;
      this.onStatus?.(peer.seat, 'verbunden');
    };
    peer.channel.onclose = lost;
    peer.channel.onmessage = (e) => {
      const msg = parseMessage(e.data);
      if (!msg) return;
      if (msg.type === 'ice') return this.iceAntwort(peer, msg);
      this.onMessage?.(peer.seat, msg);
    };
  }

  // ICE-Neustart über den bestehenden Datenkanal (ohne Code-Austausch). Gibt zurück, ob der Gast
  // die neue Beschreibung beantwortet hat. Nur der Gastgeber beginnt, damit sich nichts kreuzt.
  async iceNeustart(seat) {
    const peer = this.peers.get(seat);
    if (!peer?.open || peer.neustart) return false;
    peer.neustart = true;
    const { pc } = peer;
    try {
      const offer = await pc.createOffer({ iceRestart: true });
      await beschreibenUndSammeln(pc, offer);
      if (peer.lost || !safeSend(peer.channel, { type: 'ice', sdp: pc.localDescription.sdp })) return false;
      const ok = await new Promise((res) => {
        peer.neustartFertig = res;
        setTimeout(() => res(false), ICE_TIMEOUT + 5000);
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

  // Zwei Plätze tauschen (vor Spielbeginn): Verbindungen wandern mit.
  tauscheSitze(a, b) {
    const pa = this.peers.get(a);
    const pb = this.peers.get(b);
    this.peers.delete(a);
    this.peers.delete(b);
    if (pa) {
      pa.seat = b;
      this.peers.set(b, pa);
    }
    if (pb) {
      pb.seat = a;
      this.peers.set(a, pb);
    }
  }

  isOpen(seat) {
    return !!this.peers.get(seat)?.open;
  }

  // Einladung erzeugt, aber noch nicht verbunden.
  isPending(seat) {
    const peer = this.peers.get(seat);
    return !!peer && !peer.open;
  }

  get size() {
    return this.peers.size;
  }

  send(seat, msg) {
    const peer = this.peers.get(seat);
    if (peer?.open) safeSend(peer.channel, msg);
  }

  // Schließt still, ohne „getrennt“ zu melden (gewolltes Schließen).
  closeSeat(seat) {
    const peer = this.peers.get(seat);
    if (!peer) return;
    peer.lost = true;
    peer.open = false;
    peer.unwatch?.();
    shutdown(peer.pc, peer.channel);
    this.peers.delete(seat);
  }

  closeAll() {
    for (const seat of [...this.peers.keys()]) this.closeSeat(seat);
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

  async answer(code, name = '') {
    const { sdp, seat, inv, stun } = await fromCode(code, 'offer');
    this.angebotNurMdns = nurMdnsAdressen(sdp);
    this.close();
    this.hostFp = fingerabdruck(sdp); // für den Platz-Schlüssel: nur an denselben Gastgeber
    this.zuschauer = seat >= ERSTER_ZUSCHAUER; // nur für die Anzeige; die Rechte vergibt der Gastgeber
    // Ohne eigenen Eintrag nimmt der Gast den STUN-Server aus der Einladung.
    const stunListe = this.iceServers.length ? this.iceServers : stun ? [{ urls: stun }] : [];
    this.pc = new RTCPeerConnection({ iceServers: [...stunListe, ...this.turnServers] });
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
        this.onMessage?.(msg);
      };
    };
    try {
      await this.pc.setRemoteDescription({ type: 'offer', sdp });
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      await waitIce(this.pc);
    } catch {
      throw new Error('Antwortcode konnte nicht erzeugt werden. Bitte den Einladungscode prüfen.');
    }
    const obj = { t: 'answer', seat, inv, sdp: this.pc.localDescription.sdp };
    this.ohneRelay = ohneRelay(sdp, obj.sdp);
    if (cleanName(name)) obj.name = cleanName(name);
    return toCode(obj);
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
