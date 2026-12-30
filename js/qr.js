// QR-Code-Erzeuger für Einladungslinks, eigenständig geschrieben nach ISO/IEC 18004.
// Unterstützt nur den Byte-Modus (UTF-8), Versionen 1–40 und die Fehlerkorrektur-Stufen L, M, Q, H.
// qrMatrix() liefert die Modulmatrix, qrSvg() baut daraus ein SVG-Element (ohne innerHTML, ohne Inline-Stile).

// Fehlerkorrektur-Codewörter je Block und Anzahl der Blöcke, Index = Version (0 unbenutzt).
const EC_PRO_BLOCK = {
  L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
const BLOECKE = {
  L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};
// Kennbits der Stufen im Formatfeld.
const STUFEN_BITS = { L: 1, M: 0, Q: 3, H: 2 };

// --- Galois-Feld GF(256) mit dem Polynom x^8 + x^4 + x^3 + x^2 + 1 ---
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

// Erzeugerpolynom (x - α^0)(x - α^1)…(x - α^(n-1)), Koeffizienten ohne den führenden (immer 1).
const erzeugerCache = new Map();
function erzeuger(n) {
  if (erzeugerCache.has(n)) return erzeugerCache.get(n);
  let poly = [1];
  for (let i = 0; i < n; i++) {
    const neu = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      neu[j] ^= poly[j];
      neu[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = neu;
  }
  const ergebnis = poly.slice(1);
  erzeugerCache.set(n, ergebnis);
  return ergebnis;
}

// Reed-Solomon-Rest der Polynomdivision = Fehlerkorrektur-Codewörter.
function reedSolomon(daten, n) {
  const gen = erzeuger(n);
  const rest = new Array(n).fill(0);
  for (const byte of daten) {
    const faktor = byte ^ rest.shift();
    rest.push(0);
    if (faktor !== 0) for (let i = 0; i < n; i++) rest[i] ^= gfMul(gen[i], faktor);
  }
  return rest;
}

// --- Kenngrößen je Version ---
const seitenlaenge = (v) => 17 + 4 * v;

// Anzahl der Module, die für Daten- und Korrekturbits übrig bleiben.
function datenModule(v) {
  let n = (16 * v + 128) * v + 64; // Fläche abzüglich Finder, Trenner, Taktlinien, Formatfelder
  if (v >= 2) {
    const a = Math.floor(v / 7) + 2;
    n -= (25 * a - 10) * a - 55; // Ausrichtungsmuster (ohne Überlappung mit Taktlinien)
    if (v >= 7) n -= 36; // Versionsfelder
  }
  return n;
}
const codewoerterGesamt = (v) => Math.floor(datenModule(v) / 8);
const datenCodewoerter = (v, ecc) => codewoerterGesamt(v) - EC_PRO_BLOCK[ecc][v] * BLOECKE[ecc][v];

// Mittelpunkte der Ausrichtungsmuster (Zeilen- und Spaltenkoordinaten).
function ausrichtung(v) {
  if (v === 1) return [];
  const anzahl = Math.floor(v / 7) + 2;
  const groesse = seitenlaenge(v);
  const schritt = v === 32 ? 26 : Math.ceil((groesse - 13) / (anzahl * 2 - 2)) * 2;
  const pos = [6];
  for (let p = groesse - 7; pos.length < anzahl; p -= schritt) pos.splice(1, 0, p);
  return pos;
}

// BCH-Rest für Format- und Versionsinformation.
function bchRest(wert, poly, polyBits) {
  let r = wert << (polyBits - 1);
  for (let i = 31; i >= polyBits - 1; i--) if ((r >>> i) & 1) r ^= poly << (i - polyBits + 1);
  return r;
}
const formatBits = (ecc, maske) => {
  const d = (STUFEN_BITS[ecc] << 3) | maske;
  return ((d << 10) | bchRest(d, 0x537, 11)) ^ 0x5412;
};
const versionBits = (v) => (v << 12) | bchRest(v, 0x1f25, 13);

// --- Bitstrom ---
function datenBytes(bytes, v, ecc) {
  const bits = [];
  const schreibe = (wert, laenge) => {
    for (let i = laenge - 1; i >= 0; i--) bits.push((wert >>> i) & 1);
  };
  schreibe(0b0100, 4); // Byte-Modus
  schreibe(bytes.length, v <= 9 ? 8 : 16);
  for (const b of bytes) schreibe(b, 8);
  const kapazitaet = datenCodewoerter(v, ecc) * 8;
  schreibe(0, Math.min(4, kapazitaet - bits.length)); // Abschluss
  while (bits.length % 8) bits.push(0);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    out.push(b);
  }
  for (let fueller = 0xec; out.length < kapazitaet / 8; fueller ^= 0xec ^ 0x11) out.push(fueller);
  return out;
}

// Teilt in Blöcke, ergänzt die Korrektur und verschränkt alles zur endgültigen Codewortfolge.
function verschraenken(daten, v, ecc) {
  const anzahl = BLOECKE[ecc][v];
  const ecLaenge = EC_PRO_BLOCK[ecc][v];
  const gesamt = codewoerterGesamt(v);
  const kurze = anzahl - (gesamt % anzahl);
  const kurzLaenge = Math.floor(gesamt / anzahl) - ecLaenge;
  const bloecke = [];
  const korrektur = [];
  let pos = 0;
  for (let i = 0; i < anzahl; i++) {
    const laenge = kurzLaenge + (i < kurze ? 0 : 1);
    const block = daten.slice(pos, pos + laenge);
    pos += laenge;
    bloecke.push(block);
    korrektur.push(reedSolomon(block, ecLaenge));
  }
  const out = [];
  for (let i = 0; i <= kurzLaenge; i++) for (const b of bloecke) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ecLaenge; i++) for (const k of korrektur) out.push(k[i]);
  return out;
}

// --- Matrix ---
const MASKEN = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function grundgeruest(v) {
  const n = seitenlaenge(v);
  const m = Array.from({ length: n }, () => new Array(n).fill(false));
  const fest = Array.from({ length: n }, () => new Array(n).fill(false));
  const setze = (x, y, dunkel) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    m[y][x] = dunkel;
    fest[y][x] = true;
  };
  // Taktlinien
  for (let i = 0; i < n; i++) {
    setze(6, i, i % 2 === 0);
    setze(i, 6, i % 2 === 0);
  }
  // Finder mit Trennern
  for (const [fx, fy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        setze(fx + dx, fy + dy, d !== 2 && d !== 4);
      }
    }
  }
  // Ausrichtungsmuster (nicht dort, wo Finder liegen)
  const pos = ausrichtung(v);
  const letzte = pos.length - 1;
  for (let i = 0; i < pos.length; i++) {
    for (let j = 0; j < pos.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === letzte) || (i === letzte && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) setze(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  // Formatfelder vorerst reservieren, dunkles Modul setzen
  for (let i = 0; i < 9; i++) {
    if (i === 6) continue; // dort liegen die Taktlinien
    setze(8, i, false);
    setze(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    setze(n - 1 - i, 8, false);
    setze(8, n - 1 - i, false);
  }
  setze(8, n - 8, true);
  // Versionsfelder
  if (v >= 7) {
    const bits = versionBits(v);
    for (let i = 0; i < 18; i++) {
      const dunkel = ((bits >>> i) & 1) === 1;
      const a = n - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setze(a, b, dunkel);
      setze(b, a, dunkel);
    }
  }
  return { n, m, fest };
}

// Schreibt die Codewörter im Zickzack von rechts unten nach oben/unten wechselnd.
function platziere(m, fest, codewoerter) {
  const n = m.length;
  const gesamtBits = codewoerter.length * 8;
  let i = 0;
  for (let rechts = n - 1; rechts >= 1; rechts -= 2) {
    if (rechts === 6) rechts = 5; // senkrechte Taktlinie überspringen
    const aufwaerts = ((rechts + 1) & 2) === 0;
    for (let k = 0; k < n; k++) {
      const y = aufwaerts ? n - 1 - k : k;
      for (let j = 0; j < 2; j++) {
        const x = rechts - j;
        if (fest[y][x]) continue;
        if (i < gesamtBits) m[y][x] = ((codewoerter[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
  }
}

function schreibeFormat(m, ecc, maske) {
  const n = m.length;
  const bits = formatBits(ecc, maske);
  const bit = (i) => ((bits >>> i) & 1) === 1;
  // Kopie um den Finder oben links
  for (let i = 0; i <= 5; i++) m[i][8] = bit(i);
  m[7][8] = bit(6);
  m[8][8] = bit(7);
  m[8][7] = bit(8);
  for (let i = 9; i < 15; i++) m[8][14 - i] = bit(i);
  // Zweite Kopie, aufgeteilt auf die beiden anderen Finder
  for (let i = 0; i < 8; i++) m[8][n - 1 - i] = bit(i);
  for (let i = 8; i < 15; i++) m[n - 15 + i][8] = bit(i);
  m[n - 8][8] = true;
}

function maskiere(m, fest, maske) {
  const f = MASKEN[maske];
  const n = m.length;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fest[y][x] && f(x, y)) m[y][x] = !m[y][x];
}

// Strafpunkte nach den vier Regeln der Norm.
function strafpunkte(m) {
  const n = m.length;
  let punkte = 0;
  const linie = (get) => {
    // Regel 1: fünf oder mehr gleiche Module in Folge
    let lauf = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && get(i) === get(i - 1)) lauf++;
      else {
        if (lauf >= 5) punkte += 3 + (lauf - 5);
        lauf = 1;
      }
    }
    // Regel 3: Muster 1:1:3:1:1 mit vier hellen Modulen davor oder danach (Ruhezone zählt als hell),
    // je Fundstelle einmal
    const hell = (von, bis) => {
      for (let k = Math.max(0, von); k < Math.min(n, bis); k++) if (get(k)) return false;
      return true;
    };
    for (let i = 0; i + 7 <= n; i++) {
      if (get(i) && !get(i + 1) && get(i + 2) && get(i + 3) && get(i + 4) && !get(i + 5) && get(i + 6)) {
        if (hell(i - 4, i) || hell(i + 7, i + 11)) punkte += 40;
      }
    }
  };
  for (let y = 0; y < n; y++) linie((x) => m[y][x]);
  for (let x = 0; x < n; x++) linie((y) => m[y][x]);
  // Regel 2: gleichfarbige 2×2-Blöcke
  for (let y = 0; y + 1 < n; y++) {
    for (let x = 0; x + 1 < n; x++) {
      const c = m[y][x];
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) punkte += 3;
    }
  }
  // Regel 4: Abweichung des Dunkelanteils von 50 %, in 5-%-Schritten
  let dunkel = 0;
  for (const zeile of m) for (const c of zeile) if (c) dunkel++;
  punkte += Math.floor(Math.abs((dunkel * 100) / (n * n) - 50) / 5) * 10;
  return punkte;
}

/**
 * Erzeugt die Modulmatrix eines QR-Codes für `text` (Byte-Modus, UTF-8).
 * @param {string} text
 * @param {{ecc?: 'L'|'M'|'Q'|'H'}} [optionen]
 * @returns {{ size: number, version: number, modules: boolean[][] }} modules[zeile][spalte], true = dunkel
 */
export function qrMatrix(text, { ecc = 'L' } = {}) {
  if (!(ecc in STUFEN_BITS)) throw new Error(`Unbekannte Fehlerkorrektur-Stufe „${ecc}“ (erlaubt: L, M, Q, H).`);
  const bytes = new TextEncoder().encode(String(text));
  let version = 0;
  for (let v = 1; v <= 40; v++) {
    const noetig = 4 + (v <= 9 ? 8 : 16) + bytes.length * 8;
    if (noetig <= datenCodewoerter(v, ecc) * 8) {
      version = v;
      break;
    }
  }
  if (!version) {
    const max = datenCodewoerter(40, ecc) - 3;
    throw new Error(`Der Text ist zu lang für einen QR-Code: ${bytes.length} Bytes, höchstens ${max} Bytes bei Fehlerkorrektur ${ecc}.`);
  }
  const codewoerter = verschraenken(datenBytes(bytes, version, ecc), version, ecc);
  const { m, fest } = grundgeruest(version);
  platziere(m, fest, codewoerter);

  let beste = null;
  let bestePunkte = Infinity;
  for (let maske = 0; maske < 8; maske++) {
    const versuch = m.map((zeile) => zeile.slice());
    maskiere(versuch, fest, maske);
    schreibeFormat(versuch, ecc, maske);
    const punkte = strafpunkte(versuch);
    if (punkte < bestePunkte) {
      bestePunkte = punkte;
      beste = versuch;
    }
  }
  return { size: beste.length, version, modules: beste };
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Erzeugt ein SVG-Element mit dem QR-Code. Alle dunklen Module stecken in einem einzigen <path>.
 * @param {string} text
 * @param {{ecc?: string, dunkel?: string, hell?: string, label?: string, groesse?: number, doc?: Document}} [optionen]
 * @returns {SVGSVGElement}
 */
export function qrSvg(text, { ecc = 'L', dunkel = '#000', hell = '#fff', label = 'QR-Code', groesse, doc = globalThis.document } = {}) {
  const { size, modules } = qrMatrix(text, { ecc });
  const rand = 4;
  const gesamt = size + 2 * rand;
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${gesamt} ${gesamt}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  if (groesse) {
    svg.setAttribute('width', String(groesse));
    svg.setAttribute('height', String(groesse));
  }
  const grund = doc.createElementNS(SVG_NS, 'rect');
  grund.setAttribute('width', String(gesamt));
  grund.setAttribute('height', String(gesamt));
  grund.setAttribute('fill', hell);
  svg.appendChild(grund);

  // Waagrechte Läufe dunkler Module zu Rechtecken zusammenfassen.
  let d = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; ) {
      if (!modules[y][x]) {
        x++;
        continue;
      }
      let ende = x;
      while (ende < size && modules[y][ende]) ende++;
      d += `M${x + rand} ${y + rand}h${ende - x}v1h${x - ende}z`;
      x = ende;
    }
  }
  const pfad = doc.createElementNS(SVG_NS, 'path');
  pfad.setAttribute('d', d);
  pfad.setAttribute('fill', dunkel);
  svg.appendChild(pfad);
  return svg;
}
