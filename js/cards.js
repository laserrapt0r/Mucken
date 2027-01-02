// Kartenbilder: Fränkisches Bild von G. M. Neumann, Würzburg 1860 (bayerische Kolorierung),
// gemeinfrei, Scans aus Wikimedia Commons (Sammlung Dr. Jürgen Kranich, Inv.-Nr. K 278).
// Alle Elemente entstehen über die DOM-API, nie über innerHTML.
import { SUIT_NAME, RANK_NAME } from './engine.js';
import { tr } from './i18n.js';

const ID_RE = /^[EGHS](A|10|K|O|U|9)$/;
const SUIT_CLASS = { E: 'eichel', G: 'gruen', H: 'herz', S: 'schellen' };
const RANK_SHORT = { A: 'A', '10': '10', K: 'K', O: 'O', U: 'U', '9': '9' };

export const BACK_SRC = 'img/karten/rueckseite.webp';

export function cardSrc(id) {
  if (!ID_RE.test(id)) throw new Error(tr('Unbekannte Karte.', 'Unknown card.'));
  return `img/karten/${id}.webp`;
}

// „Herz-Ober“, „Eichel-Ass“, „Grün-10“ bzw. „Ober of Hearts“, „Ace of Acorns“, „10 of Leaves“
export function cardLabel(id) {
  if (!ID_RE.test(id)) return tr('Karte', 'card');
  return tr(`${SUIT_NAME[id[0]]}-${RANK_NAME[id.slice(1)]}`, `${RANK_NAME[id.slice(1)]} of ${SUIT_NAME[id[0]]}`);
}

// Kartenbild. id === null zeigt die Rückseite. eck: kleines Eckzeichen als Lesehilfe.
export function cardFace(id, { eck = false } = {}) {
  const wrap = document.createElement('span');
  wrap.className = 'karte';
  const img = document.createElement('img');
  img.src = id === null ? BACK_SRC : cardSrc(id);
  img.alt = id === null ? tr('verdeckte Karte', 'face-down card') : cardLabel(id);
  img.draggable = false;
  // Kleine Bilder (300×520), vorab geladen: gleich mit dem ersten Bild zeichnen, nie erst weiß.
  img.decoding = 'sync';
  wrap.append(img);
  if (id !== null && eck) {
    // oben links und unten rechts (auf dem Kopf), wie bei Karten mit Eckzeichen üblich
    for (const lage of ['', ' unten']) {
      const e = document.createElement('span');
      e.className = `eck${lage} farbe-${SUIT_CLASS[id[0]]}`;
      e.textContent = RANK_SHORT[id.slice(1)];
      e.setAttribute('aria-hidden', 'true');
      wrap.append(e);
    }
  }
  return wrap;
}

// Lädt alle Bilder vor und entschlüsselt sie, damit beim Austeilen nichts flackert. Die Bilder
// bleiben hier festgehalten: So wirft der Browser sie nicht wieder aus dem Speicher.
const vorrat = [];
export function preloadCards() {
  if (vorrat.length) return;
  const ids = [];
  for (const s of 'EGHS') for (const r of ['A', '10', 'K', 'O', 'U', '9']) ids.push(s + r);
  for (const src of [...ids.map(cardSrc), BACK_SRC]) {
    const img = new Image();
    img.src = src;
    img.decode().catch(() => {});
    vorrat.push(img);
  }
}

// Für fliegende Karten: Ist das Bild noch nicht geladen (etwa beim allerersten Austeilen),
// bleibt die Karte unsichtbar, bis es da ist – statt weiß zu fliegen.
export function erstGeladenZeigen(node) {
  const img = node.querySelector('img');
  if (!img) return;
  if (img.complete && img.naturalWidth) return;
  node.style.visibility = 'hidden';
  const zeigen = () => { node.style.visibility = ''; };
  img.decode().then(zeigen, () => img.addEventListener('load', zeigen, { once: true }));
}
