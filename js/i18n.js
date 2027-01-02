// Sprache der Oberfläche: Deutsch oder Englisch. Texte stehen paarweise direkt im Code: tr('Deutsch', 'English').
// Der Spielkern nutzt das auch (Fehlermeldungen, Regelnamen); ohne Browser (Tests) bleibt es bei Deutsch.

export const SPRACHEN = ['de', 'en'];
let sprache = 'de';

export function setSprache(s) {
  sprache = s === 'en' ? 'en' : 'de';
  if (typeof document !== 'undefined') document.documentElement.lang = sprache;
}

export const aktuelleSprache = () => sprache;
export const englisch = () => sprache === 'en';
export const tr = (de, en) => (sprache === 'en' ? en : de);

// Geldbeträge im Format der Sprache (0,50 € bzw. €0.50); gespielt wird in Euro.
export const euro = (cent) => (cent / 100).toLocaleString(sprache === 'en' ? 'en-GB' : 'de-DE', { style: 'currency', currency: 'EUR' });
