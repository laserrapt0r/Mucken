// Sprachwahl für die Seite: feste Texte aus index.html über die Wortliste übersetzen, Flaggen-Knopf und
// Abfrage beim ersten Aufruf (nur wenn der Browser nicht auf Deutsch eingestellt ist).
// Alle Texte über nodeValue/setAttribute, nie innerHTML.
import { TEXTE_EN } from './text-en.js';
import { aktuelleSprache, setSprache } from './i18n.js';

export const SPRACH_KEY = 'mucken.sprache.v1';
const ATTRIBUTE = ['aria-label', 'title', 'placeholder', 'alt'];
const norm = (s) => s.replace(/\s+/g, ' ').trim();

// Ursprüngliche (deutsche) Texte, einmal beim Start eingesammelt.
const knoten = []; // [Textknoten, deutscher Text]
const attribute = []; // [Element, Attribut, deutscher Text]
let titelDe = '';

function einsammeln() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!/\p{L}/u.test(n.nodeValue) || n.parentElement.closest('script,style,[data-nicht-uebersetzen]')) continue;
    knoten.push([n, n.nodeValue]);
  }
  for (const el of document.querySelectorAll(ATTRIBUTE.map((a) => `[${a}]`).join(','))) {
    if (el.closest('[data-nicht-uebersetzen]')) continue;
    for (const a of ATTRIBUTE) {
      const v = el.getAttribute(a);
      if (v && /\p{L}/u.test(v)) attribute.push([el, a, v]);
    }
  }
  titelDe = document.title;
}

// Übersetzung eines festen Textes; der Leerraum davor und danach bleibt stehen.
function uebersetzt(de) {
  const en = TEXTE_EN[norm(de)];
  if (en === undefined) return de;
  const vorne = de.match(/^\s*/)[0];
  const hinten = de.match(/\s*$/)[0];
  return vorne + en + hinten;
}

function seiteAnwenden(sprache) {
  const en = sprache === 'en';
  for (const [n, de] of knoten) {
    // Hat die Anzeige den Text inzwischen selbst ersetzt, bleibt er, wie er ist.
    if (!n.isConnected) continue;
    n.nodeValue = en ? uebersetzt(de) : de;
  }
  for (const [el, a, de] of attribute) el.setAttribute(a, en ? uebersetzt(de) : de);
  document.title = en ? uebersetzt(titelDe) : titelDe;
  const knopf = document.getElementById('nav-sprache');
  if (knopf) {
    // Der Knopf zeigt die Flagge der Sprache, zu der er wechselt.
    const ziel = en ? 'de' : 'en';
    knopf.dataset.ziel = ziel;
    knopf.setAttribute('aria-label', ziel === 'de' ? 'Deutsch' : 'English');
    knopf.title = ziel === 'de' ? 'Auf Deutsch spielen' : 'Play in English';
    knopf.querySelector('img').src = ziel === 'de' ? 'img/flagge-de.svg' : 'img/flagge-gb.svg';
  }
}

let beiWechsel = () => {};

// Sprache setzen, Seite übersetzen, merken (wenn gewünscht) und die Anzeige neu aufbauen lassen.
export function spracheWechseln(sprache, { merken = true } = {}) {
  setSprache(sprache);
  seiteAnwenden(aktuelleSprache());
  if (merken) {
    try { localStorage.setItem(SPRACH_KEY, JSON.stringify(aktuelleSprache())); } catch { /* privater Modus */ }
  }
  beiWechsel();
}

function gemerkteSprache() {
  try {
    const s = JSON.parse(localStorage.getItem(SPRACH_KEY));
    return s === 'de' || s === 'en' ? s : null;
  } catch {
    return null;
  }
}

const browserDeutsch = () => (navigator.languages?.length ? navigator.languages : [navigator.language ?? ''])
  .some((l, i) => i === 0 && /^de\b/i.test(l));

// Start: gemerkte Wahl, sonst Deutsch bei deutschem Browser, sonst Englisch vorläufig und Flaggen-Abfrage.
// neuAufbauen wird nach jedem späteren Wechsel aufgerufen.
export function spracheStarten(neuAufbauen) {
  einsammeln();
  beiWechsel = neuAufbauen;
  const gemerkt = gemerkteSprache();
  const start = gemerkt ?? (browserDeutsch() ? 'de' : 'en');
  setSprache(start);
  seiteAnwenden(start);
  document.getElementById('nav-sprache')?.addEventListener('click', (e) => spracheWechseln(e.currentTarget.dataset.ziel));
  const dialog = document.getElementById('sprach-dialog');
  if (!gemerkt && start !== 'de' && dialog?.showModal) {
    for (const b of dialog.querySelectorAll('[data-sprache]')) {
      b.addEventListener('click', () => {
        dialog.close();
        spracheWechseln(b.dataset.sprache);
      });
    }
    // Schließen ohne Wahl (Esc): vorläufige Sprache bleiben lassen und merken, damit nicht ständig gefragt wird.
    dialog.addEventListener('cancel', () => spracheWechseln(aktuelleSprache()));
    dialog.showModal();
  }
}

// Für den Browser-Test: feste deutsche Texte ohne Eintrag in der englischen Wortliste.
export function fehlendeTexte() {
  const alle = [...knoten.map(([, de]) => de), ...attribute.map(([, , de]) => de), titelDe].map(norm);
  return [...new Set(alle.filter((de) => de && TEXTE_EN[de] === undefined))];
}
