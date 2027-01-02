// Anzeige der eigenen Statistik im Reiter „Statistik“ der Hilfe. Alle Texte über textContent (kein innerHTML).
import { statistikLaden, statistikLoeschen } from './statistik.js';
import { euro, tr } from './i18n.js';

const NAME = { muck: 'Muck', wenz: 'Wenz', geier: 'Geier' };

function zelle(tag, text) {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
}

const prozent = (teil, ganz) => (ganz ? ` (${Math.round((100 * teil) / ganz)}${tr(' %', '%')})` : '');

// Zeilen [Bezeichnung, Wert] für die Tabelle; leere Bereiche entfallen.
export function statistikZeilen(s) {
  const zeilen = [];
  const gewertet = s.gewonnen + s.verloren;
  zeilen.push([tr('Runden gespielt', 'Rounds played'), String(s.runden)]);
  if (s.runden) {
    zeilen.push([tr('gewonnen', 'won'), `${s.gewonnen}${prozent(s.gewonnen, gewertet)}`]);
    zeilen.push([tr('verloren', 'lost'), String(s.verloren)]);
    if (s.ungewertet) zeilen.push([tr('nicht gewertet (60:60)', 'not scored (60:60)'), String(s.ungewertet)]);
  }
  for (const [g, sp] of Object.entries(s.spiele)) {
    if (sp.gespielt) zeilen.push([tr(`${NAME[g]} selbst angesagt`, `${NAME[g]} bid yourself`), `${sp.gespielt}${tr(', davon gewonnen ', ', won ')}${sp.gewonnen}${prozent(sp.gewonnen, sp.gespielt)}`]);
  }
  if (s.schneider.gewonnen || s.schneider.verloren) zeilen.push([tr('Schneider gemacht / bekommen', 'Schneider made / suffered'), `${s.schneider.gewonnen} / ${s.schneider.verloren}`]);
  if (s.schwarz.gewonnen || s.schwarz.verloren) zeilen.push([tr('Schwarz gemacht / bekommen', 'Schwarz made / suffered'), `${s.schwarz.gewonnen} / ${s.schwarz.verloren}`]);
  if (s.kontra.gesagt) zeilen.push([tr('Kontra, Re & Co. gesagt', 'Kontra, Re & co. said'), `${s.kontra.gesagt}${tr(', davon gewonnen ', ', won ')}${s.kontra.gewonnen}`]);
  if (s.bobbl.gewonnen || s.bobbl.verloren) zeilen.push([tr('Bobbl gewonnen / bekommen', 'Bobbl won / lost'), `${s.bobbl.gewonnen} / ${s.bobbl.verloren}`]);
  if (s.haenger.gewonnen || s.haenger.verloren) zeilen.push([tr('Hänger gewonnen / verloren', 'Hänger won / lost'), `${s.haenger.gewonnen} / ${s.haenger.verloren}`]);
  if (s.geldRunden) {
    const g = s.geldCent;
    zeilen.push([tr('Geld (dein Paar)', 'Money (your pair)'), g === 0 ? tr('ausgeglichen', 'all square') : g > 0 ? `+${euro(g)}` : `−${euro(-g)}`]);
  }
  return zeilen;
}

export function statistikAnzeigen() {
  const tabelle = document.getElementById('statistik-tabelle');
  if (!tabelle) return;
  const s = statistikLaden();
  tabelle.replaceChildren(...statistikZeilen(s).map(([a, b]) => {
    const reihe = document.createElement('tr');
    reihe.append(zelle('th', a), zelle('td', b));
    return reihe;
  }));
  document.getElementById('statistik-leer').hidden = s.runden > 0;
  document.getElementById('statistik-loeschen').disabled = s.runden === 0;
}

export function statistikEinrichten() {
  document.getElementById('statistik-loeschen').addEventListener('click', () => {
    if (!window.confirm(tr('Die Statistik auf diesem Gerät löschen? Das lässt sich nicht rückgängig machen.', 'Delete the statistics on this device? This can’t be undone.'))) return;
    statistikLoeschen();
    statistikAnzeigen();
    document.getElementById('reiter-statistik')?.focus(); // der Knopf ist jetzt gesperrt: Fokus nicht verlieren
  });
  statistikAnzeigen();
}
