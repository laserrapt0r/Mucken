// Reserve-Stand für den Gastgeberwechsel: Der Gastgeber schickt seinen Nachfolgern laufend den vollen
// Spielstand, gepackt und mit einem Schlüssel (der „Kiste“) verschlüsselt, den nur der Vermittlungsdienst
// kennt. Erst wer den Tisch dort wirklich übernimmt, bekommt die Kiste und kann den Stand lesen – vorher
// sieht ein Nachfolger keine fremden Karten.

const MAX_ENTPACKT = 1024 * 1024;
export const STUECK = 12000; // Zeichen je Nachricht (Datenkanal-Grenze 16 KB)
export const MAX_STUECKE = 24;

function zuB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function vonB64(text) {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// Neue Kiste: 16 Zufallsbytes als base64url (22 Zeichen).
export const neueKiste = () => zuB64(crypto.getRandomValues(new Uint8Array(16)));
export const KISTE_MUSTER = /^[A-Za-z0-9_-]{22}$/;

const schluessel = (kiste) => crypto.subtle.importKey('raw', vonB64(kiste), 'AES-GCM', false, ['encrypt', 'decrypt']);

async function durch(bytes, strom) {
  const reader = new Blob([bytes]).stream().pipeThrough(strom).getReader();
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

// Stand → Text („z…“ gepackt, „j…“ ungepackt, falls der Browser nicht packen kann).
export async function reservePacken(stand, kiste) {
  let bytes = new TextEncoder().encode(JSON.stringify(stand));
  let art = 'j';
  if (typeof CompressionStream === 'function') {
    try {
      bytes = await durch(bytes, new CompressionStream('deflate-raw'));
      art = 'z';
    } catch { /* ungepackt */ }
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await schluessel(kiste), bytes));
  const alles = new Uint8Array(12 + ct.length);
  alles.set(iv);
  alles.set(ct, 12);
  return art + zuB64(alles);
}

// Text → Stand; wirft bei falscher Kiste oder verändertem Text.
export async function reserveLesen(text, kiste) {
  if (typeof text !== 'string' || !/^[zj][A-Za-z0-9_-]+$/.test(text) || !KISTE_MUSTER.test(kiste ?? '')) throw new Error('Reserve unbrauchbar');
  const alles = vonB64(text.slice(1));
  let bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: alles.slice(0, 12) }, await schluessel(kiste), alles.slice(12)));
  if (text[0] === 'z') bytes = await durch(bytes, new DecompressionStream('deflate-raw'));
  if (bytes.length > MAX_ENTPACKT) throw new Error('zu groß');
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function stuecke(text) {
  const out = [];
  for (let i = 0; i < text.length; i += STUECK) out.push(text.slice(i, i + STUECK));
  return out;
}

// Sammelt die Stücke beim Nachfolger; liefert den ganzen Text, sobald eine Lieferung vollständig ist.
export class ReserveSammler {
  constructor() {
    this.id = null;
    this.teile = [];
    this.fertig = null; // zuletzt vollständig empfangener Text
  }

  nimm(msg) {
    const { id, i, n, teil } = msg ?? {};
    if (!Number.isInteger(id) || !Number.isInteger(n) || n < 1 || n > MAX_STUECKE || !Number.isInteger(i) || i < 0 || i >= n
      || typeof teil !== 'string' || teil.length > STUECK || !/^[A-Za-z0-9_-]*$/.test(teil.slice(i === 0 ? 1 : 0))) return null;
    if (id !== this.id) {
      this.id = id;
      this.teile = new Array(n).fill(null);
    }
    if (this.teile.length !== n) return null;
    this.teile[i] = teil;
    if (this.teile.some((t) => t === null)) return null;
    this.fertig = this.teile.join('');
    this.teile = [];
    this.id = null;
    return this.fertig;
  }
}
