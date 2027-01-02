// Sprüche und Tischtexte, je Sprache wahlweise ohne oder mit Mundart:
// Deutsch / Oberfränkisch (gout, gsacht, dra, gucken) und Englisch / Yorkshire (ey up, nowt, summat, reet, aye).
// Hier lassen sich einzelne Sätze leicht anpassen; Regeln, Hilfe und Abrechnungsrechnung bleiben
// ohne Mundart, damit sie eindeutig sind. Namen und Spiele werden eingesetzt (alle Spiele sind
// männlich: „an Wenz“, „an Muck“, „an Geier“).
import { englisch } from './i18n.js';

let mundart = true;

export function setMundart(on) {
  mundart = !!on;
}

// hd = Hochdeutsch, fr = Fränkisch, en = Englisch, yk = Yorkshire
const t = (hd, fr, en, yk) => (englisch() ? (mundart ? yk : en) : (mundart ? fr : hd));

export const sag = {
  // Ansage
  wasSpielst: () => t('Was spielst du?', 'Wos spielst’n?', 'What will you bid?', 'What’s tha playin’?'),
  gehstDrueber: (name, spiel) => t(
    `${name} hat ${spiel} angesagt. Gehst du drüber?`, `${name} hat an ${spiel} gsacht. Gehst drüber?`,
    `${name} bid ${spiel}. Will you go higher?`, `${name} ’as bid ${spiel}. Goin’ over, are tha?`),
  mussAnsagen: () => t(
    'Alle weiter – du hast den Eichel-Ober und musst ein Spiel ansagen.', 'Alle weiter – du hast’n Eichel-Ober, etz mussd wos ansachn.',
    'Everyone passed – you hold the Ober of Acorns and must bid a game.', 'Nobody’s bid owt – tha’s got t’Ober of Acorns, so tha mun bid summat.'),
  eingeworfen: (faktor) => t(
    `Eingeworfen und neu gegeben${faktor > 1 ? ` – das Spiel zählt ${faktor}\u2011fach` : ''}.`,
    `Eigschmissn und nei gebn${faktor > 1 ? ` – des Spiel zählt ${faktor}\u2011fach` : ''}.`,
    `Thrown in and redealt${faktor > 1 ? ` – this game counts ${faktor} times` : ''}.`,
    `Chucked in an’ dealt again${faktor > 1 ? ` – this ’un counts ${faktor} times` : ''}.`,
  ),
  hoechste: (spiel, name) => t(`Höchste Ansage: ${spiel} (${name}).`, `Am höchsdn: ${spiel} vom ${name}.`,
    `Highest bid: ${spiel} (${name}).`, `Top bid: ${spiel} from ${name}.`),
  // Kontra
  gibstKontra: (name, spiel) => t(`${name} spielt ${spiel}. Gibst du Kontra?`, `${name} spielt an ${spiel}. Gibst Kontra?`,
    `${name} plays ${spiel}. Will you say Kontra?`, `${name}’s playin’ ${spiel}. Kontra, are tha?`),
  sagstDu: (name, gesagt, next) => t(`${name} sagt ${gesagt}! Sagst du ${next}?`, `${name} sagt ${gesagt}! Sagst ${next}?`,
    `${name} says ${gesagt}! Will you say ${next}?`, `${name} says ${gesagt}! Tha sayin’ ${next}?`),
  keinKontra: () => t('Gut', 'Bassd scho', 'Fine', 'Reet'),
  // Statuszeile
  gibtAus: (name) => t(`${name} gibt aus …`, `${name} gibt aus …`, `${name} deals …`, `${name}’s dealin’ …`),
  ueberlegt: (name) => t(`${name} überlegt …`, `${name} überlechd …`, `${name} is thinking …`, `${name}’s ’avin’ a think …`),
  ueberlegtStufe: (name, next) => t(`${name} überlegt: ${next}?`, `${name} überlechd: ${next}?`, `${name} is thinking: ${next}?`, `${name}’s mullin’ it: ${next}?`),
  mussWaehlen: (name) => t(
    `Alle weiter – ${name} hat den Eichel-Ober und muss ein Spiel ansagen …`, `Alle weiter – ${name} hat’n Eichel-Ober und muss wos ansachn …`,
    `Everyone passed – ${name} holds the Ober of Acorns and must bid a game …`, `Nobody bid – ${name}’s got t’Ober of Acorns an’ mun pick summat …`),
  pflichtDu: () => t('Alle weiter – Pflichtspiel: Du hast den Eichel-Ober.', 'Alle weiter – Pflichtspiel: Du hast’n Eichel-Ober.',
    'Everyone passed – compulsory game: you hold the Ober of Acorns.', 'Nobody bid – tha mun play: tha’s got t’Ober of Acorns.'),
  pflichtName: (name) => t(`Alle weiter – Pflichtspiel: ${name} hat den Eichel-Ober.`, `Alle weiter – Pflichtspiel: ${name} hat’n Eichel-Ober.`,
    `Everyone passed – compulsory game: ${name} holds the Ober of Acorns.`, `Nobody bid – ${name} mun play: they’ve t’Ober of Acorns.`),
  duStichst: (augen) => t(`Du stichst (${augen} Augen).`, `Dei Stich (${augen} Augen).`, `Your trick (${augen} points).`, `Tha’s ta’en it (${augen} points).`),
  nameSticht: (name, augen) => t(`${name} sticht (${augen} Augen).`, `${name} sticht (${augen} Augen).`, `${name} takes the trick (${augen} points).`, `${name} ’as it (${augen} points).`),
  duSpielstAus: () => t('Du spielst aus.', 'Etz spielst du raus.', 'Your lead.', 'Thy lead, then.'),
  duBistDran: () => t('Du bist dran.', 'Etz bist du dra!', 'Your turn.', 'Thy turn!'),
  nameIstDran: (name) => t(`${name} ist dran.`, `${name} is dra.`, `${name}’s turn.`, `${name}’s up.`),
  mussRaus: () => t('spielt als Erstes aus', 'muss als erstes raus', 'leads first', 'leads off'),
  mussRausKurz: () => t('beginnt', 'raus!', 'leads', 'off!'),
  nameSpieltAus: (name) => t(`${name} spielt aus.`, `${name} spielt raus.`, `${name} leads.`, `${name} leads off.`),
  // Ergebnis
  gewonnen: () => t('Gewonnen!', 'Gwunna!', 'Won!', 'Champion!'),
  verloren: () => t('Verloren!', 'Verlorn!', 'Lost!', 'Nowt doin’!'),
  paarGewinnt: (paar) => t(`${paar} gewinnen`, `${paar} ham gwunna`, `${paar} win`, `${paar} ’ave won it`),
  naechsteRunde: () => t('Nächste Runde – neu geben', 'Nu a Ründla – nei gebn', 'Next round – deal again', 'Another round – deal ’em again'),
  // Sichtschutz am gemeinsamen Gerät
  weitergeben: (name) => t(
    `Gerät an ${name} weitergeben. Nur ${name} darf jetzt hinschauen.`, `Gib’s Gerät an ${name} weiter. Nur ${name} derf etz hieguckn.`,
    `Pass the device to ${name}. Only ${name} may look now.`, `Pass t’device to ${name}. Only ${name} gets a look, mind.`),
  ichBin: (name) => t(`Ich bin ${name} – Karten zeigen`, `Ich bin’s, ${name} – Kartn her!`, `I’m ${name} – show my cards`, `It’s me, ${name} – gi’ us me cards!`),
};

// Feste Sprüche am Tisch. Über das Netz geht nur die Kennung, nie freier Text:
// So kann niemand Beleidigungen oder fremde Inhalte an den Tisch schicken.
// Jeder Spruch erscheint in der Sprache dessen, der ihn liest.
const SPRUCH_TEXTE = {
  servus: ['Grüß euch!', 'Grüß eich!', 'Hello all!', 'Ey up!'],
  gut: ['Gut gespielt!', 'Gout gspielt!', 'Well played!', 'Grand job, that!'],
  glueck: ['Glück gehabt.', 'Massl ghabt.', 'Lucky there.', 'Jammy beggar.'],
  schmier: ['Schmier mir was!', 'Schmier mer fei wos nei!', 'Give me some points!', 'Chuck us summat fat!'],
  kontra: ['Da geb ich Kontra!', 'Dou geb ich Kontra!', 'Kontra from me!', 'Kontra, I reckon!'],
  oha: ['Schau einer an!', 'Etz guck amol!', 'Well, look at that!', 'Eee, look at that!'],
  schneider: ['Den Schneider haben wir!', 'Den Schneider hammer!', 'We’ve got Schneider!', 'Schneider’s ours, lads!'],
  mist: ['So ein Mist!', 'Allmächd!', 'Oh, rubbish!', 'Ee by gum!'],
  besser: ['Die nächste Runde wird besser.', 'Des nächste Ründla wird fei besser.', 'Next round will be better.', 'Next ’un’ll be better, tha’ll see.'],
  zahlen: ['Wer zahlt die nächste Runde?', 'Wer zahlt etz a Seidla?', 'Whose round is it?', 'Whose shout is it, then?'],
  schnell: ['Spiel schon aus!', 'Etz spiel hald raus!', 'Go on, play!', 'Get on wi’ it!'],
  prost: ['Zum Wohl!', 'Prost!', 'Cheers!', 'Cheers, love!'],
};

export const SPRUECHE = Object.freeze(Object.keys(SPRUCH_TEXTE));

export function spruchText(id) {
  const s = Object.hasOwn(SPRUCH_TEXTE, id) ? SPRUCH_TEXTE[id] : null;
  return s ? t(...s) : '';
}
