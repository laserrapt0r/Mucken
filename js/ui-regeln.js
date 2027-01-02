// Hausregeln: Formular lesen, schreiben und prüfen. Alle Texte über textContent (kein innerHTML).
import { DEFAULT_RULES, GAMES, GAME_NAME, KONTRA_NAME, LEVEL_KEYS, TRUMP_ORDER, announceName, orderLabel, orderOptions, sinnvolleRangfolge, tableValue, validateRules } from './engine.js';
import { cardFace } from './cards.js';
import { tr } from './i18n.js';
import { $, KONTRA_BIS_TEXT, STORE_KEY, el, euro, setText, showScreen, state, storeGet, storeSet } from './ui-basis.js';
import { setMode } from './ui-besetzen.js';

// Ohne Geld zählt der Betrag nicht: ein leeres oder ungültiges (gesperrtes) Feld macht die Regeln nicht ungültig.
function geldLesen() {
  const art = $('geld-art').value;
  const cent = Number($('geld-cent').value);
  const ok = Number.isInteger(cent) && cent >= 1 && cent <= 10000;
  return { art, cent: art === 'aus' && !ok ? DEFAULT_RULES.geld.cent : cent };
}

// ---------- Hausregeln ----------

export const VORLAGEN = {
  standard: () => structuredClone(DEFAULT_RULES),
  geier: () => {
    const r = structuredClone(DEFAULT_RULES);
    r.games.geier.enabled = true;
    r.order = ['geier', 'wenz', 'muck'];
    return r;
  },
  muck: () => {
    const r = structuredClone(DEFAULT_RULES);
    r.games.wenz.enabled = false;
    r.games.geier.enabled = false;
    r.order = ['muck'];
    return r;
  },
};

// Zellen der Werte-Tabelle: [angesagt, erreicht]
export const WERTE_ZELLEN = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]];
export const erreichtText = (e) => [tr('gewonnen', 'won'), tr('Schneider erreicht', 'Schneider made'), tr('Schwarz erreicht', 'Schwarz made')][e];
export const werteId = (g, a, e) => `w-${g}-${a}${e}`;

// Werte-Tabelle: eine Zeile je Spiel, sechs Zahlenfelder.
export function fillWerteTable() {
  $('werte-zeilen').replaceChildren(...GAMES.map((g) => {
    const zeile = document.createElement('tr');
    zeile.dataset.spiel = g;
    const th = el('th', '', GAME_NAME[g]);
    th.scope = 'row';
    zeile.append(th);
    for (const [a, e] of WERTE_ZELLEN) {
      const td = document.createElement('td');
      if (e >= 1) td.classList.add('spalte-schneider');
      if (e === 2 || a === 2) td.classList.add('spalte-schwarz');
      const input = document.createElement('input');
      Object.assign(input, { type: 'number', id: werteId(g, a, e), min: '0', max: '50', inputMode: 'numeric' });
      input.setAttribute('aria-label', `${a ? announceName(g, a) : GAME_NAME[g]} ${tr('angesagt', 'bid')}, ${erreichtText(e)}`);
      if (a === 0 && e === 0) input.addEventListener('input', () => shiftWerte(g));
      td.append(input);
      zeile.append(td);
    }
    return zeile;
  }));
}

// Grundwert geändert: Die übrigen Werte der Zeile wandern um denselben Betrag mit (0–50).
// So bleiben die Abstände wie eingestellt; einzelne Felder lassen sich danach weiter von Hand ändern.
export function shiftWerte(g) {
  const base = $(werteId(g, 0, 0));
  const neu = Number(base.value);
  const alt = Number(base.dataset.alt);
  if (base.value === '' || !Number.isInteger(neu) || !Number.isInteger(alt)) return;
  const delta = neu - alt;
  base.dataset.alt = String(neu);
  if (!delta) return;
  for (const [a, e] of WERTE_ZELLEN.slice(1)) {
    const f = $(werteId(g, a, e));
    const v = Number(f.value);
    if (f.value !== '' && Number.isInteger(v)) f.value = String(Math.min(50, Math.max(0, v + delta)));
  }
}

export function readRulesForm() {
  const games = {};
  for (const g of GAMES) {
    const werte = { normal: [], schneider: [], schwarz: [] };
    for (const [a, e] of WERTE_ZELLEN) werte[LEVEL_KEYS[a]].push(Number($(werteId(g, a, e)).value));
    games[g] = { enabled: $(`g-${g}`).checked, werte };
  }
  return {
    games,
    order: $('order').value.split(',').filter(Boolean),
    schneider: { enabled: $('schneider-on').checked },
    schwarz: { enabled: $('schwarz-on').checked },
    verloren: $('verloren').value,
    partnerAbnehmen: $('partner-abnehmen').checked,
    erhoehen: $('erhoehen').value,
    bobbl: Number($('bobbl').value),
    haenger: $('haenger-on').checked,
    geld: geldLesen(),
    allPass: $('allpass').value,
    pflicht: {
      spiel: $('pflicht').value,
      einPunkt: $('pflicht-einpunkt').checked,
      gleichstand: $('pflicht-gleichstand').value,
    },
    einwurfVerdoppelt: $('einwurf-doppelt').checked,
    kontra: {
      enabled: $('kontra-on').checked,
      stufen: Number($('kontra-stufen').value),
      bis: $('kontra-bis').value,
      uebernimmt: $('kontra-uebernimmt').value,
    },
  };
}

export function writeRulesForm(r) {
  for (const g of GAMES) {
    $(`g-${g}`).checked = !!r.games[g].enabled;
    for (const [a, e] of WERTE_ZELLEN) $(werteId(g, a, e)).value = String(tableValue(r, g, a, e));
    $(werteId(g, 0, 0)).dataset.alt = String(tableValue(r, g, 0, 0));
  }
  $('schneider-on').checked = r.schneider.enabled;
  $('schwarz-on').checked = r.schwarz.enabled;
  $('verloren').value = r.verloren;
  $('partner-abnehmen').checked = r.partnerAbnehmen;
  $('erhoehen').value = r.erhoehen;
  $('bobbl').value = String(r.bobbl);
  $('haenger-on').checked = r.haenger;
  $('geld-art').value = r.geld.art;
  $('geld-cent').value = String(r.geld.cent);
  $('allpass').value = r.allPass;
  $('einwurf-doppelt').checked = r.einwurfVerdoppelt;
  $('pflicht-einpunkt').checked = r.pflicht.einPunkt;
  $('pflicht-gleichstand').value = r.pflicht.gleichstand;
  $('kontra-on').checked = r.kontra.enabled;
  $('kontra-stufen').value = String(r.kontra.stufen);
  $('kontra-bis').value = r.kontra.bis;
  $('kontra-uebernimmt').value = r.kontra.uebernimmt;
  refreshRulesForm(r);
  $('order').value = r.order.join(',');
  $('pflicht').value = r.pflicht.spiel;
  refreshRulesForm();
}

// Abhängige Felder: Rangfolge und Pflichtspiel folgen den aktiven Spielen, abgeschaltete Teile werden gesperrt.
export function refreshRulesForm(r = readRulesForm()) {
  // Geld pro Hänger nur mit Hänger; ohne Geld kein Betrag.
  const haengerOpt = $('geld-art').querySelector('option[value="haenger"]');
  haengerOpt.disabled = !$('haenger-on').checked;
  if (haengerOpt.disabled && $('geld-art').value === 'haenger') $('geld-art').value = 'bobbl';
  $('geld-cent').disabled = $('geld-art').value === 'aus';
  const current = $('order').value;
  const opts = orderOptions(r.games);
  $('order').replaceChildren(...opts.map((o) => new Option(orderLabel(o), o.join(','))));
  $('order').value = opts.some((o) => o.join(',') === current) ? current : sinnvolleRangfolge(r.games, current).join(',');
  $('order').disabled = opts.length < 2;

  const active = GAMES.filter((g) => r.games[g].enabled);
  const prevPflicht = $('pflicht').value;
  $('pflicht').replaceChildren(
    ...active.map((g) => new Option(GAME_NAME[g], g)),
    new Option(tr('ein Spiel nach Wahl', 'a game of their choice'), 'frei'),
  );
  if (active.includes(prevPflicht) || prevPflicht === 'frei') $('pflicht').value = prevPflicht;

  const schneider = $('schneider-on').checked;
  const schwarz = $('schwarz-on').checked;
  for (const g of GAMES) {
    const on = r.games[g].enabled;
    for (const [a, e] of WERTE_ZELLEN) {
      // Nur Zellen, die vorkommen können: Stufen ohne Schneider bzw. Schwarz sind gesperrt.
      const levelOn = (l) => l === 0 || (l === 1 ? schneider : schwarz);
      $(werteId(g, a, e)).disabled = !on || !levelOn(a) || !levelOn(e);
    }
    document.querySelector(`.spiel-zeile[data-spiel="${g}"]`).classList.toggle('aus', !on);
    document.querySelector(`#werte-zeilen tr[data-spiel="${g}"]`).classList.toggle('aus', !on);
  }
  const pflicht = $('allpass').value === 'pflicht';
  for (const id of ['pflicht', 'pflicht-gleichstand', 'pflicht-einpunkt']) $(id).disabled = !pflicht;
  $('pflicht-teil').hidden = !pflicht;
  $('muss-hinweis').hidden = $('pflicht-gleichstand').value !== 'spieler';
  $('einwurf-doppelt').disabled = pflicht;
  $('doppelt-zeile').hidden = pflicht;
  const kontra = $('kontra-on').checked;
  for (const id of ['kontra-stufen', 'kontra-bis', 'kontra-uebernimmt']) $(id).disabled = !kontra;
  markVorlage();
}

// Vergleich unabhängig von der Reihenfolge der Schlüssel (Formular und Vorgaben listen sie verschieden).
const geordnet = (x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, geordnet(x[k])]))
  : Array.isArray(x) ? x.map(geordnet) : x);

export function markVorlage() {
  const now = JSON.stringify(geordnet(readRulesForm()));
  for (const b of document.querySelectorAll('[data-vorlage]')) {
    b.classList.toggle('aktiv', JSON.stringify(geordnet(VORLAGEN[b.dataset.vorlage]())) === now);
  }
}

// Gespeicherte Werte über die Vorgaben legen, auch in verschachtelten Teilen.
// Nur Schlüssel, die die Vorgaben kennen, werden übernommen; validateRules prüft danach alles.
export function ergaenze(vorgabe, gespeichert) {
  const istObjekt = (x) => x && typeof x === 'object' && !Array.isArray(x);
  if (!istObjekt(gespeichert)) return vorgabe;
  for (const key of Object.keys(vorgabe)) {
    if (!Object.hasOwn(gespeichert, key)) continue;
    const g = gespeichert[key];
    vorgabe[key] = istObjekt(vorgabe[key]) ? ergaenze(vorgabe[key], g) : g;
  }
  return vorgabe;
}

export function loadRules() {
  const stored = storeGet(STORE_KEY);
  // Gespeicherte Regeln kennen neuere Felder womöglich noch nicht: mit Vorgaben ergänzen.
  const parsed = stored && typeof stored === 'object' ? ergaenze(structuredClone(DEFAULT_RULES), stored) : null;
  if (parsed && validateRules(parsed).length === 0) return parsed;
  return structuredClone(DEFAULT_RULES);
}

export function rulesNext() {
  const r = readRulesForm();
  // Leere Felder zählen sonst als 0 und ergäben eine irreführende Meldung.
  const leer = [...document.querySelectorAll('.werte input')].find((i) => !i.disabled && i.value.trim() === '');
  const errors = leer ? [tr('Bitte alle Werte in der Tabelle ausfüllen.', 'Please fill in every value in the table.')] : validateRules(r);
  setText('rule-errors', errors.join(' '));
  if (errors.length) {
    $('rule-errors').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    (leer ?? $('rule-errors')).focus?.({ preventScroll: true });
    return;
  }
  state.rules = r;
  storeSet(STORE_KEY, r);
  regelKurzZeigen(r);
  setMode('host'); // Standard: jeder am eigenen Gerät (freie Plätze spielen Bots)
  showScreen('besetzen');
}

export function regelKurzZeigen(r) {
  setText('regel-kurz', `${tr('Hausregeln', 'House rules')}: ${rulesSummary(r).join(' · ')}`);
}

export function rulesSummary(r) {
  const levels = [0, 1, 2].filter((l) => l === 0 || (l === 1 ? r.schneider.enabled : r.schwarz.enabled));
  // Je Spiel die Werte so, wie sie angesagt und geschafft zählen, z. B. „Muck 3/5/10“.
  const games = GAMES.filter((g) => r.games[g].enabled)
    .map((g) => `${GAME_NAME[g]} ${levels.map((l) => tableValue(r, g, l, l)).join('/')}`).join(', ');
  const stufen = [r.schneider.enabled && 'Schneider', r.schwarz.enabled && 'Schwarz'].filter(Boolean);
  const p = r.pflicht;
  const pflicht = tr(`alle weiter: Pflicht${p.spiel === 'frei' ? 'spiel nach Wahl' : `-${GAME_NAME[p.spiel]}`}`,
    `all pass: compulsory ${p.spiel === 'frei' ? 'game of choice' : GAME_NAME[p.spiel]}`)
    + `${p.einPunkt ? tr(', 1 Punkt', ', 1 point') : ''}`
    + `, 60:60 ${{ gegner: tr('Gegner', 'opponents'), spieler: tr('Pflichtspieler', 'compulsory pair'), ungewertet: tr('ungewertet', 'not scored') }[p.gleichstand]}`;
  return [
    games + (stufen.length ? ` (${tr('angesagt', 'bid')}: normal/${stufen.join('/')})` : ''),
    orderLabel(r.order) + (r.partnerAbnehmen ? '' : tr(', Partner nimmt nicht ab', ', partner does not outbid'))
      + (r.erhoehen === 'eigenes' ? tr(', erhöhen nur im eigenen Spiel', ', raise only in your own game') : ''),
    stufen.length ? '' : tr('ohne Schneider und Schwarz', 'no Schneider or Schwarz'),
    tr(`verloren: Gegner kriegen ${r.verloren === 'angesagt' ? 'den angesagten Wert' : 'den normalen Wert'}`,
      `lost: opponents get ${r.verloren === 'angesagt' ? 'the bid value' : 'the normal value'}`),
    tr(`Bobbl bei ${r.bobbl}`, `Bobbl at ${r.bobbl}`) + (r.haenger ? tr(', mit Hänger', ', with Hänger') : ''),
    r.geld.art === 'aus' ? '' : tr(`um ${euro(r.geld.cent)} pro ${r.geld.art === 'bobbl' ? 'Bobbl' : 'Hänger'}`,
      `for ${euro(r.geld.cent)} per ${r.geld.art === 'bobbl' ? 'Bobbl' : 'Hänger'}`),
    r.allPass === 'einwerfen'
      ? tr('alle weiter: einwerfen', 'all pass: throw in') + (r.einwurfVerdoppelt ? tr(' (doppelt)', ' (doubled)') : '')
      : pflicht,
    r.kontra.enabled
      ? `${KONTRA_NAME.slice(1, r.kontra.stufen + 1).join('/')} (${KONTRA_BIS_TEXT[r.kontra.bis]}`
        + `${{ aus: tr(', übernimmt nicht', ', does not take over'), gleichstand: '', ganz: tr(', übernimmt ganz', ', takes over fully') }[r.kontra.uebernimmt]})`
      : tr('ohne Kontra', 'no Kontra'),
  ].filter(Boolean);
}

export function fillTrumpRows() {
  for (const g of GAMES) {
    $(`trumpf-${g}`).replaceChildren(...TRUMP_ORDER[g].map((id) => cardFace(id)));
  }
}
