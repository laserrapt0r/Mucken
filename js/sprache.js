// Sprüche am Spieltisch, wahlweise Hochdeutsch oder Fränkisch (oberfränkisch gefärbt: gout, gsacht, dra, ich, gucken).
// Hier lassen sich einzelne Sätze leicht anpassen; Regeln, Hilfe und Abrechnungsrechnung bleiben
// Hochdeutsch, damit sie eindeutig sind. Namen und Spiele werden eingesetzt (alle Spiele sind
// männlich: „an Wenz“, „an Muck“, „an Geier“).

let fraenkisch = true;

export function setFraenkisch(on) {
  fraenkisch = !!on;
}

const t = (hd, fr) => (fraenkisch ? fr : hd);

export const sag = {
  // Ansage
  wasSpielst: () => t('Was spielst du?', 'Wos spielst’n?'),
  gehstDrueber: (name, spiel) => t(`${name} hat ${spiel} angesagt. Gehst du drüber?`, `${name} hat an ${spiel} gsacht. Gehst drüber?`),
  mussAnsagen: () => t('Alle weiter – du hast den Eichel-Ober und musst ein Spiel ansagen.', 'Alle weiter – du hast’n Eichel-Ober, etz mussd wos ansachn.'),
  eingeworfen: (faktor) => t(
    `Eingeworfen und neu gegeben${faktor > 1 ? ` – das Spiel zählt ${faktor}\u2011fach` : ''}.`,
    `Eigschmissn und nei gebn${faktor > 1 ? ` – des Spiel zählt ${faktor}\u2011fach` : ''}.`,
  ),
  hoechste: (spiel, name) => t(`Höchste Ansage: ${spiel} (${name}).`, `Am höchsdn: ${spiel} vom ${name}.`),
  // Kontra
  gibstKontra: (name, spiel) => t(`${name} spielt ${spiel}. Gibst du Kontra?`, `${name} spielt an ${spiel}. Gibst Kontra?`),
  sagstDu: (name, gesagt, next) => t(`${name} sagt ${gesagt}! Sagst du ${next}?`, `${name} sagt ${gesagt}! Sagst ${next}?`),
  keinKontra: () => t('Gut', 'Bassd scho'),
  // Statuszeile
  gibtAus: (name) => t(`${name} gibt aus …`, `${name} gibt aus …`),
  ueberlegt: (name) => t(`${name} überlegt …`, `${name} überlechd …`),
  ueberlegtStufe: (name, next) => t(`${name} überlegt: ${next}?`, `${name} überlechd: ${next}?`),
  mussWaehlen: (name) => t(`Alle weiter – ${name} hat den Eichel-Ober und muss ein Spiel ansagen …`, `Alle weiter – ${name} hat’n Eichel-Ober und muss wos ansachn …`),
  pflichtDu: () => t('Alle weiter – Pflichtspiel: Du hast den Eichel-Ober.', 'Alle weiter – Pflichtspiel: Du hast’n Eichel-Ober.'),
  pflichtName: (name) => t(`Alle weiter – Pflichtspiel: ${name} hat den Eichel-Ober.`, `Alle weiter – Pflichtspiel: ${name} hat’n Eichel-Ober.`),
  duStichst: (augen) => t(`Du stichst (${augen} Augen).`, `Dei Stich (${augen} Augen).`),
  nameSticht: (name, augen) => t(`${name} sticht (${augen} Augen).`, `${name} sticht (${augen} Augen).`),
  duSpielstAus: () => t('Du spielst aus.', 'Etz spielst du raus.'),
  duBistDran: () => t('Du bist dran.', 'Etz bist du dra!'),
  nameIstDran: (name) => t(`${name} ist dran.`, `${name} is dra.`),
  mussRaus: () => t('spielt als Erstes aus', 'muss als erstes raus'),
  mussRausKurz: () => t('beginnt', 'raus!'),
  nameSpieltAus: (name) => t(`${name} spielt aus.`, `${name} spielt raus.`),
  // Ergebnis
  gewonnen: () => t('Gewonnen!', 'Gwunna!'),
  verloren: () => t('Verloren!', 'Verlorn!'),
  paarGewinnt: (paar) => t(`${paar} gewinnen`, `${paar} ham gwunna`),
  naechsteRunde: () => t('Nächste Runde – neu geben', 'Nu a Ründla – nei gebn'),
  // Sichtschutz am gemeinsamen Gerät
  weitergeben: (name) => t(`Gerät an ${name} weitergeben. Nur ${name} darf jetzt hinschauen.`, `Gib’s Gerät an ${name} weiter. Nur ${name} derf etz hieguckn.`),
  ichBin: (name) => t(`Ich bin ${name} – Karten zeigen`, `Ich bin’s, ${name} – Kartn her!`),
};

// Feste Sprüche am Tisch. Über das Netz geht nur die Kennung, nie freier Text:
// So kann niemand Beleidigungen oder fremde Inhalte an den Tisch schicken.
const SPRUCH_TEXTE = {
  servus: ['Grüß euch!', 'Grüß eich!'],
  gut: ['Gut gespielt!', 'Gout gspielt!'],
  glueck: ['Glück gehabt.', 'Massl ghabt.'],
  schmier: ['Schmier mir was!', 'Schmier mer fei wos nei!'],
  kontra: ['Da geb ich Kontra!', 'Dou geb ich Kontra!'],
  oha: ['Schau einer an!', 'Etz guck amol!'],
  schneider: ['Den Schneider haben wir!', 'Den Schneider hammer!'],
  mist: ['So ein Mist!', 'Allmächd!'],
  besser: ['Die nächste Runde wird besser.', 'Des nächste Ründla wird fei besser.'],
  zahlen: ['Wer zahlt die nächste Runde?', 'Wer zahlt etz a Seidla?'],
  schnell: ['Spiel schon aus!', 'Etz spiel hald raus!'],
  prost: ['Zum Wohl!', 'Prost!'],
};

export const SPRUECHE = Object.freeze(Object.keys(SPRUCH_TEXTE));

export function spruchText(id) {
  const s = Object.hasOwn(SPRUCH_TEXTE, id) ? SPRUCH_TEXTE[id] : null;
  return s ? t(s[0], s[1]) : '';
}
