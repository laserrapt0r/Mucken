// Mehrspieler ohne eigenen Server: WebRTC-Direktverbindung (DTLS-verschlüsselt).
// Der Verbindungsaufbau erfolgt über Codes, die die Spieler selbst kopieren (z. B. per Chat).
// Der Host führt die Partie; Gäste erhalten nur ihre eigene Hand.

const CHANNEL = 'mucken';
const MAX_CODE = 60000; // Zeichen
const MAX_MSG = 16384; // Bytes pro Nachricht
const ICE_TIMEOUT = 10000;

// Zufällige Kennung je Einladung: der Antwortcode muss genau zu dieser Einladung passen.
function newInviteId() {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

// Erlaubte STUN-Adressen: nur stun:/stuns: mit Rechnername und Port, nichts anderes.
export const STUN_MUSTER = /^stuns?:[A-Za-z0-9.-]{1,80}(:\d{1,5})?$/;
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
  const gepackt = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
  return `z${zuBase64url(new Uint8Array(gepackt))}`;
}

async function entpacken(bytes) {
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
export function cleanName(name) {
  if (typeof name !== 'string') return '';
  let out = '';
  for (const ch of name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').trim()) {
    if (out.length + ch.length > 20) break;
    out += ch;
  }
  return out.trim();
}

// Chat-Zeile: ohne Steuer- und Richtungszeichen, Leerraum zusammengefasst, höchstens 140 Zeichen.
export const MAX_CHAT = 140;
export function cleanChat(text) {
  if (typeof text !== 'string') return '';
  const t = text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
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

// Verbindungsabbruch erkennen (Channel schließt nicht immer sauber).
// „disconnected“ kann sich von selbst erholen (Netzaussetzer); erst nach einer Karenzzeit als verloren werten.
const RECOVER_MS = 15000;
// Gibt eine Funktion zurück, die die Überwachung beendet (Timer und Handler).
function watchConnection(pc, onLost) {
  let timer = null;
  pc.onconnectionstatechange = () => {
    clearTimeout(timer);
    timer = null;
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') onLost();
    else if (pc.connectionState === 'disconnected') {
      timer = setTimeout(() => {
        if (pc.connectionState !== 'connected') onLost();
      }, RECOVER_MS);
    }
  };
  return () => {
    clearTimeout(timer);
    timer = null;
    pc.onconnectionstatechange = null;
  };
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

  async createInvite(seat) {
    this.closeSeat(seat);
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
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
    const stun = this.iceServers[0]?.urls;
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
    return { seat: peer.seat, name: obj.name, nurMdns: nurMdnsAdressen(obj.sdp) && nurMdnsAdressen(peer.pc.localDescription?.sdp ?? '') };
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
    peer.unwatch = watchConnection(peer.pc, lost);
    peer.channel.onopen = () => {
      peer.open = true;
      this.onStatus?.(peer.seat, 'verbunden');
    };
    peer.channel.onclose = lost;
    peer.channel.onmessage = (e) => {
      const msg = parseMessage(e.data);
      if (msg) this.onMessage?.(peer.seat, msg);
    };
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
  constructor({ iceServers = [], onMessage, onStatus }) {
    this.iceServers = iceServers;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.pc = null;
    this.channel = null;
  }

  async answer(code, name = '') {
    const { sdp, seat, inv, stun } = await fromCode(code, 'offer');
    this.angebotNurMdns = nurMdnsAdressen(sdp);
    this.close();
    // Ohne eigenen Eintrag nimmt der Gast den STUN-Server aus der Einladung.
    const iceServers = this.iceServers.length ? this.iceServers : stun ? [{ urls: stun }] : [];
    this.pc = new RTCPeerConnection({ iceServers });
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
        if (msg) this.onMessage?.(msg);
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
    if (cleanName(name)) obj.name = cleanName(name);
    return toCode(obj);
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
