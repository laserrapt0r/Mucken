// Kartenbilder: Fränkisches Bild von G. M. Neumann, Würzburg 1860 (bayerische Kolorierung),
// gemeinfrei, Scans aus Wikimedia Commons (Sammlung Dr. Jürgen Kranich, Inv.-Nr. K 278).
// Alle Elemente entstehen über die DOM-API, nie über innerHTML.
import { SUIT_NAME, RANK_NAME } from './engine.js';

const ID_RE = /^[EGHS](A|10|K|O|U|9)$/;
const SUIT_CLASS = { E: 'eichel', G: 'gruen', H: 'herz', S: 'schellen' };
const RANK_SHORT = { A: 'A', '10': '10', K: 'K', O: 'O', U: 'U', '9': '9' };

export const BACK_SRC = 'img/karten/rueckseite.webp';

export function cardSrc(id) {
  if (!ID_RE.test(id)) throw new Error('Unbekannte Karte.');
  return `img/karten/${id}.webp`;
}

// „Herz-Ober“, „Eichel-Ass“, „Grün-10“
export function cardLabel(id) {
  if (!ID_RE.test(id)) return 'Karte';
  return `${SUIT_NAME[id[0]]}-${RANK_NAME[id.slice(1)]}`;
}

// Kartenbild. id === null zeigt die Rückseite. eck: kleines Eckzeichen als Lesehilfe.
export function cardFace(id, { eck = false } = {}) {
  const wrap = document.createElement('span');
  wrap.className = 'karte';
  const img = document.createElement('img');
  img.src = id === null ? BACK_SRC : cardSrc(id);
  img.alt = id === null ? 'verdeckte Karte' : cardLabel(id);
  img.draggable = false;
  img.decoding = 'async';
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

// Lädt alle Bilder vor, damit beim ersten Austeilen nichts flackert.
export function preloadCards() {
  const ids = [];
  for (const s of 'EGHS') for (const r of ['A', '10', 'K', 'O', 'U', '9']) ids.push(s + r);
  for (const src of [...ids.map(cardSrc), BACK_SRC]) {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
  }
}
