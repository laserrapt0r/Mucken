// Anzeige der eigenen Statistik im Reiter „Statistik“ der Hilfe. Alle Texte über textContent (kein innerHTML).
import { statistikLaden, statistikLoeschen } from './statistik.js';

const NAME = { muck: 'Muck', wenz: 'Wenz', geier: 'Geier' };

function zelle(tag, text) {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
}

const prozent = (teil, ganz) => (ganz ? ` (${Math.round((100 * teil) / ganz)} %)` : '');
const euro = (cent) => (cent / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });

// Zeilen [Bezeichnung, Wert] für die Tabelle; leere Bereiche entfallen.
export function statistikZeilen(s) {
  const zeilen = [];
  const gewertet = s.gewonnen + s.verloren;
  zeilen.push(['Runden gespielt', String(s.runden)]);
  if (s.runden) {
    zeilen.push(['gewonnen', `${s.gewonnen}${prozent(s.gewonnen, gewertet)}`]);
    zeilen.push(['verloren', String(s.verloren)]);
    if (s.ungewertet) zeilen.push(['nicht gewertet (60:60)', String(s.ungewertet)]);
  }
  for (const [g, sp] of Object.entries(s.spiele)) {
    if (sp.gespielt) zeilen.push([`${NAME[g]} selbst angesagt`, `${sp.gespielt}, davon gewonnen ${sp.gewonnen}${prozent(sp.gewonnen, sp.gespielt)}`]);
  }
  if (s.schneider.gewonnen || s.schneider.verloren) zeilen.push(['Schneider gemacht / bekommen', `${s.schneider.gewonnen} / ${s.schneider.verloren}`]);
  if (s.schwarz.gewonnen || s.schwarz.verloren) zeilen.push(['Schwarz gemacht / bekommen', `${s.schwarz.gewonnen} / ${s.schwarz.verloren}`]);
  if (s.kontra.gesagt) zeilen.push(['Kontra, Re & Co. gesagt', `${s.kontra.gesagt}, davon gewonnen ${s.kontra.gewonnen}`]);
  if (s.bobbl.gewonnen || s.bobbl.verloren) zeilen.push(['Bobbl gewonnen / bekommen', `${s.bobbl.gewonnen} / ${s.bobbl.verloren}`]);
  if (s.haenger.gewonnen || s.haenger.verloren) zeilen.push(['Hänger gewonnen / verloren', `${s.haenger.gewonnen} / ${s.haenger.verloren}`]);
  if (s.geldRunden) {
    const g = s.geldCent;
    zeilen.push(['Geld (dein Paar)', g === 0 ? 'ausgeglichen' : g > 0 ? `+${euro(g)}` : `−${euro(-g)}`]);
  }
  return zeilen;
}

export function statistikAnzeigen() {
  const tabelle = document.getElementById('statistik-tabelle');
  if (!tabelle) return;
  const s = statistikLaden();
  tabelle.replaceChildren(...statistikZeilen(s).map(([a, b]) => {
    const tr = document.createElement('tr');
    tr.append(zelle('th', a), zelle('td', b));
    return tr;
  }));
  document.getElementById('statistik-leer').hidden = s.runden > 0;
  document.getElementById('statistik-loeschen').disabled = s.runden === 0;
}

export function statistikEinrichten() {
  document.getElementById('statistik-loeschen').addEventListener('click', () => {
    if (!window.confirm('Die Statistik auf diesem Gerät löschen? Das lässt sich nicht rückgängig machen.')) return;
    statistikLoeschen();
    statistikAnzeigen();
    document.getElementById('reiter-statistik')?.focus(); // der Knopf ist jetzt gesperrt: Fokus nicht verlieren
  });
  statistikAnzeigen();
}
