// Darstellung des Tisches: Plätze, Stich, Ansage, Hand, Abrechnung, Austeilen, Tastenkürzel. Alle Texte über textContent (kein innerHTML).
import { GAMES, GAME_NAME, KONTRA_NAME, LEVEL_NAME, MAX_MULT, POINTS, SUIT_NAME, announceName, announceRank, followSuit, spielErlaubt, verlaufText, isTrump, parseCard, sortHand } from './engine.js';
import { cardFace, cardLabel, erstGeladenZeigen } from './cards.js';
import { Klang } from './klang.js';
import { sag, spruchText } from './sprache.js';
import { $, SWEEP_DELAY_MS, ani, button, contractName, el, geldStand, pairNames, setText, state } from './ui-basis.js';
import { euro, tr } from './i18n.js';
import { rulesSummary } from './ui-regeln.js';
import { humanCount, nextRound, refresh, sendAction } from './ui-spiellauf.js';
import { begriff, berechneTipp } from './ui-einsteiger.js';
import { chatAktiv, chatAnzeigen } from './ui-gespraech.js';
import { rerender } from './app.js';
import { botUebernimmt, restzeit } from './ui-besetzen.js';
import { leuteKnopf, leuteTafel } from './ui-leute.js';

// ---------- Darstellung: Tisch ----------

export function setStatus(text, mine = false) {
  const s = $('status');
  s.textContent = text;
  s.classList.toggle('du', mine);
}

export function resetAni() {
  stopGeben();
  state.klangVorher = null; // neue Runde oder Partie: Austeilen klingt wieder
  clearTimeout(ani.timer);
  ani.seen = new Set();
  ani.sweepKey = null;
  ani.swept = null;
  ani.timer = null;
  ani.sweepStart = null;
  stopStichFlug();
  clearTimeout(state.ergebnisFokus);
  // Neue Partie: wieder richtig austeilen. Beim Gast bleibt der Schutz gegen zu schnelle Gastgeber-Ansichten.
  if (state.mode !== 'guest') state.gebenStart = null;
}

// Fortgesetzte Partie: Was schon in der Mitte liegt, gilt als gesehen und fliegt nicht noch einmal herein.
export function stichAlsGesehen(view) {
  for (const p of [...view.trick, ...view.vor, ...(view.lastTrick?.plays ?? [])]) ani.seen.add(p.id);
}

// Tastaturfokus über das Neuzeichnen retten: Knöpfe am Tisch werden jedes Mal neu gebaut.
function fokusMerken() {
  const a = document.activeElement;
  if (!a || a === document.body || !a.closest?.('#screen-tisch') || a.matches('input, textarea, select')) return null;
  return { karte: a.dataset?.karte ?? null, id: a.id || null, text: a.textContent, box: a.parentElement?.closest('[id]')?.id ?? null };
}

function fokusZurueck(m) {
  if (!m || (document.activeElement && document.activeElement !== document.body)) return;
  let ziel = null;
  if (m.karte) ziel = document.querySelector(`#hand [data-karte="${CSS.escape(m.karte)}"]`);
  else if (m.id) ziel = document.getElementById(m.id);
  else if (m.box) ziel = [...(document.getElementById(m.box)?.querySelectorAll('button, summary') ?? [])].find((b) => b.textContent === m.text);
  if (ziel && !ziel.disabled && ziel.isConnected) ziel.focus({ preventScroll: true });
}

export const rel = (seat, viewer) => (seat - viewer + 4) % 4;

// Vorsatz für ein Pflichtspiel: „Pflicht-Muck“ bzw. „compulsory Muck“.
const pflichtVor = (c) => (c?.pflicht ? tr('Pflicht-', 'compulsory ') : '');

export function renderTable(view, viewer, showHand) {
  const fokus = fokusMerken();
  state.tipp = showHand ? berechneTipp(view) : null;
  if (playSounds(view, viewer) === 'neue-runde') startGeben(view, viewer);
  renderStand(view, viewer);
  for (let k = 0; k < 4; k++) renderSeat(view, (viewer + k) % 4, k, viewer);
  renderStich(view, viewer);
  renderStatus(view, viewer, showHand);
  renderAnsage(view, showHand);
  renderHand(view, showHand);
  renderLog(view);
  renderResult(view, viewer);
  if ($('chat-teil').hidden === chatAktiv()) chatAnzeigen();
  ansageFuerBildschirmleser(view);
  fokusZurueck(fokus);
}

// Bildschirmleser: jede neu gespielte Karte einmal ansagen („Sepp: Herz-Ass“).
export function ansageFuerBildschirmleser(view) {
  const jetzt = view.trick.map((p) => `${p.seat}${p.id}`);
  const vorher = state.srStich ?? [];
  // Neuer Stich: Was im alten fehlte, steckt im letzten Stich.
  const neu = view.trick.filter((p) => !vorher.includes(`${p.seat}${p.id}`));
  state.srStich = jetzt;
  if (!neu.length || neu.length > 2) return; // Erstaufbau oder Sprung: nicht alles vorlesen
  setText('sr-ansage', neu.map((p) => `${view.names[p.seat]}: ${cardLabel(p.id)}`).join('. '));
}

// ---------- Tastenkürzel am Tisch ----------
// Nur am Tisch, nicht in Eingabefeldern, nicht mit Strg/Alt/Meta und nicht bei offenem Dialog.
export function tastenkuerzel(e) {
  if (state.screen !== 'tisch' || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]') || !$('cover').hidden || !$('qr-ansicht').hidden) return;
  const klick = (knopf) => {
    if (!knopf || knopf.disabled || knopf.closest('[hidden]')) return false;
    knopf.click();
    return true;
  };
  const taste = e.key.toLowerCase();
  let ok = false;
  if (/^[1-6]$/.test(taste)) ok = klick(document.querySelectorAll('#hand .karte-knopf')[Number(taste) - 1]);
  else if (taste === 'w') ok = klick(document.querySelector('#ansage:not([hidden]) .brett.weiter'));
  else if (taste === 'k') ok = klick(document.querySelector('#kontra-leiste .kontra-knopf')) || klick([...document.querySelectorAll('#ansage:not([hidden]) .brett:not(.weiter)')].find((b) => /!$/.test(b.textContent)));
  else if (taste === 'l') ok = klick($('zeige-letzten'));
  else if (taste === 'v') ok = klick($('zeige-verlauf'));
  else if (taste === 'n') ok = klick(document.getElementById('naechste-runde'));
  else if (taste === 's') {
    $('spruch-menue').open = true;
    (chatAktiv() && !$('chat-eingabe').closest('[hidden]') ? $('chat-eingabe') : $('spruch-liste').querySelector('button'))?.focus();
    ok = true;
  }
  if (ok) e.preventDefault();
}

// Klänge aus dem Unterschied zur letzten Ansicht: So klingt es beim Gastgeber, am gemeinsamen
// Gerät und bei Gästen gleich, und ein bloßes Neuzeichnen (z. B. Anzeige-Optionen) bleibt still.
export function playSounds(view, viewer) {
  const prev = state.klangVorher;
  const now = {
    runde: `${view.dealer}|${view.einwuerfe}|${view.bobblLost.join()}|${view.scores.join()}`,
    phase: view.phase,
    calls: JSON.stringify(view.calls),
    karten: view.trick.length + view.vor.length + 4 * (view.tricks[0] + view.tricks[1]),
    kontra: view.kontra.stufe,
  };
  state.klangVorher = now;
  // Neue Runde ausgeteilt
  if (view.phase === 'ansage' && view.ansage.done === 0 && view.calls.every((c) => c === null)
    && (!prev || prev.runde !== now.runde || prev.phase !== 'ansage')) {
    return 'neue-runde'; // Klang und Bild kommen vom Austeilen (startGeben)
  }
  if (!prev) return;
  if (now.calls !== prev.calls && prev.phase === 'ansage') {
    // Nur ein angesagtes Spiel klingt, „weiter“ bleibt still.
    const neu = view.calls.some((c, i) => c && c !== 'weiter' && JSON.stringify(c) !== JSON.stringify(JSON.parse(prev.calls)[i]));
    if (neu) Klang.play('ansage');
  }
  if (now.kontra > prev.kontra) Klang.play('klopfen');
  if (now.karten > prev.karten) Klang.play('karte');
  if (view.phase === 'fertig' && prev.phase !== 'fertig' && view.result) {
    const res = view.result;
    const humanTeams = new Set(state.localTypes.map((t, i) => (t === 'human' ? i % 2 : null)).filter((t) => t !== null));
    const neutral = (state.mode === 'local' && humanTeams.size > 1) || (state.mode !== 'local' && (view.seat === null || view.seat === undefined)); // Zuschauer: kein Paar
    if (res.ungewertet) return;
    // Nach dem Einsammeln des letzten Stichs klingt das Ergebnis.
    // Per Zeitgeber statt im Voraus eingeplant: Aufstehen oder neues Austeilen bricht ihn ab.
    const name = neutral || res.winner === viewer % 2 ? 'sieg' : 'nein';
    clearTimeout(state.ergebnisKlang);
    state.ergebnisKlang = setTimeout(() => Klang.play(name), SWEEP_DELAY_MS + 300);
  }
}

// ---------- Austeilen sichtbar machen ----------
// Der Geber teilt reihum ab der Vorhand aus, zweimal je drei Karten. Jede Karte fliegt vom Geber
// zum Platz (bzw. in die eigene Hand) und erscheint dort erst bei der Ankunft. Solange ausgeteilt
// wird, warten Bots und die Ansage. Bei „Bewegung reduzieren“ entfällt die Animation.
export const GEBEN = { pakete: 2, proPaket: 3, kartenAbstand: 150, paketAbstand: 560, flug: 420, mischen: 750, ansehen: 450 };

export function stopGeben() {
  clearTimeout(state.ergebnisKlang);
  if (state.geben) for (const t of state.geben.timers) clearTimeout(t);
  state.geben = null;
  document.querySelectorAll('.flug-karte').forEach((n) => n.remove());
}

export function startGeben(view, viewer) {
  stopGeben();
  // Eine echte neue Runde kommt nie schneller als das Austeilen selbst. Kommt sie doch
  // (fehlerhafter oder böswilliger Gastgeber), ohne Animation und Klang weiterzeichnen.
  const jetzt = performance.now();
  const zuSchnell = jetzt - (state.gebenStart ?? -1e9) < 2500;
  state.gebenStart = jetzt;
  if (zuSchnell) return;
  if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    Klang.play('mischen');
    return;
  }
  const g = { viewer: viewer ?? 0, dealt: [0, 0, 0, 0], timers: [] };
  state.geben = g;
  // Am gemeinsamen Gerät erst austeilen, dann das Gerät weitergeben (Sichtschutz danach).
  if (state.mode === 'local') $('cover').hidden = true;
  Klang.play('mischen');
  const order = [1, 2, 3, 4].map((i) => (view.dealer + i) % 4);
  let t = GEBEN.mischen;
  for (let p = 0; p < GEBEN.pakete; p++) {
    for (const seat of order) {
      for (let i = 0; i < GEBEN.proPaket; i++) {
        g.timers.push(setTimeout(() => flyCard(g, view.dealer, seat), t + i * GEBEN.kartenAbstand));
      }
      t += GEBEN.paketAbstand;
    }
  }
  g.timers.push(setTimeout(() => {
    if (state.geben !== g) return;
    state.geben = null;
    state.einsortieren = true; // die Hand ordnet sich jetzt sichtbar
    if (state.mode === 'guest') rerender();
    else refresh(); // zeichnet neu, zeigt ggf. den Sichtschutz und startet die Bots
  }, t + GEBEN.flug + GEBEN.ansehen));
}

export function flyCard(g, from, to) {
  if (state.geben !== g) return;
  if (state.screen !== 'tisch') { g.dealt[to]++; return; } // Tisch nicht sichtbar: still weiterzählen
  const center = (node) => {
    const r = node.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const seatBox = (seat) => $(`platz-${rel(seat, g.viewer)}`);
  const src = seatBox(from).querySelector('.deckel') ?? seatBox(from);
  const k = rel(to, g.viewer);
  const dst = k === 0 ? $('hand') : (seatBox(to).querySelector('.ruecken') ?? seatBox(to));
  const a = center(src);
  const b = center(dst);
  const fly = el('div', 'flug-karte');
  fly.append(cardFace(null));
  erstGeladenZeigen(fly);
  fly.style.left = `${a.x}px`;
  fly.style.top = `${a.y}px`;
  document.body.append(fly);
  Klang.play('austeilen');
  const dreh = (Math.random() - 0.5) * 30;
  const anim = fly.animate([
    { transform: 'translate(-50%, -50%) rotate(0deg) scale(0.9)' },
    { transform: `translate(calc(-50% + ${b.x - a.x}px), calc(-50% + ${b.y - a.y}px)) rotate(${dreh + 360}deg) scale(1)` },
  ], { duration: GEBEN.flug, easing: 'cubic-bezier(0.25, 0.6, 0.3, 1)' });
  anim.onfinish = () => {
    fly.remove();
    if (state.geben !== g) return;
    g.dealt[to]++;
    rerender();
  };
}

export function renderSeat(view, seat, k, viewer) {
  const box = $(`platz-${k}`);
  box.replaceChildren();
  box.classList.toggle('dran', view.turn === seat && view.phase !== 'fertig');

  const deckel = el('div', 'deckel');
  deckel.append(el('span', 'deckel-name', view.names[seat]));
  const sub = k === 0 ? (state.mode === 'local' && humanCount() > 1 ? tr('am Zug', 'to play') : tr('du', 'you')) : k === 2 ? tr('Partner', 'partner') : tr('Gegner', 'opponent');
  const zuschauer = view.seat === null && state.mode !== 'local';
  if (!(k === 0 && state.mode === 'local' && humanCount() > 1) && !zuschauer) deckel.append(el('span', 'deckel-zeile', sub));
  if (view.dealer === seat) deckel.append(el('span', 'rolle geber', tr('gibt', 'deals')));
  // Wer die erste Karte spielt (Vorhand): während der Ansage und bis die erste Karte liegt.
  const vorDemErstenStich = view.phase === 'ansage'
    || (view.phase === 'spiel' && view.tricks[0] + view.tricks[1] === 0 && view.trick.length === 0);
  if (view.vorhand === seat && vorDemErstenStich) {
    // Auf schmalen Schirmen die Kurzform (CSS wählt), der volle Text bleibt für Bildschirmleser.
    const schild = el('span', 'rolle geber vorhand');
    schild.append(el('span', 'lang', sag.mussRaus()), el('span', 'kurz', sag.mussRausKurz()));
    schild.lastChild.setAttribute('aria-hidden', 'true');
    deckel.append(schild);
  }
  // Kontra-Stufen, die dieser Platz gesagt hat (z. B. „Kontra · Hirsch“)
  const kw = view.phase !== 'ansage' ? view.kontra.wer.map((x, i) => (x === seat ? KONTRA_NAME[i + 1] : null)).filter(Boolean) : [];
  const kText = kw.length ? ` · ${kw.join(' · ')}` : '';
  if (view.contract && view.phase !== 'ansage') {
    if (view.contract.seat === seat) deckel.append(el('span', 'rolle', `${tr('spielt', 'plays')} ${pflichtVor(view.contract)}${contractName(view.contract)}${kText}`));
    else if ((view.contract.seat + 2) % 4 === seat) deckel.append(el('span', 'rolle', `${tr('spielt mit', 'plays along')}${kText}`));
    else if (kw.length) deckel.append(el('span', 'rolle kontra', kw.join(' · ')));
  }
  box.append(deckel);

  // Gastgeber: Mitspieler ist weg, sein Platz wird frei gehalten. Er kommt über den Link von selbst zurück.
  if (state.mode === 'host' && !(k === 0 && state.meinPlatz !== null) && state.gehalten[seat]) {
    const schild = el('span', 'weg-schild');
    const zeile = el('span', 'weg-zeile', tr('weg · ', 'away · '));
    const zeit = el('span', '', restzeit(seat));
    zeit.dataset.haltePlatz = String(seat);
    zeile.append(zeit);
    const bot = button('weg-knopf', 'Bot', () => botUebernimmt(seat));
    bot.setAttribute('aria-label', tr(`Bot spielt für ${view.names[seat]}`, `Bot plays for ${view.names[seat]}`));
    schild.append(zeile, bot);
    box.append(schild);
  }

  if (k !== 0) {
    const backs = el('div', 'ruecken');
    const n = state.geben ? Math.min(view.handCounts[seat], state.geben.dealt[seat]) : view.handCounts[seat];
    for (let i = 0; i < n; i++) backs.append(cardFace(null));
    backs.setAttribute('role', 'img');
    const anzahl = view.handCounts[seat];
    backs.setAttribute('aria-label', `${view.names[seat]}: ${anzahl} ${anzahl === 1 ? tr('Karte', 'card') : tr('Karten', 'cards')}`);
    box.append(backs);
  }

  // Höchstens eine Sprechblase je Platz. Ein Spruch am Tisch verdrängt kurz die übrigen.
  let blase = null;
  const spruch = state.sprueche[seat];
  const kv = view.kontra;
  if (spruch) blase = { art: 'spruch', text: spruch.text ?? spruchText(spruch.id), schluessel: `spruch${spruch.timer}` };
  else if (view.phase === 'ansage' && view.calls?.[seat]) {
    const c = view.calls[seat];
    blase = c === 'weiter' ? { art: 'weiter', text: tr('Weiter!', 'Pass!') } : { art: 'spiel', text: `${announceName(c.game, c.level)}!` };
  } else if (view.phase === 'spiel' && kv.frage?.art === 'antwort' && kv.wer[kv.wer.length - 1] === seat) {
    // Während eine Antwort auf Kontra aussteht, ruft der Platz, der zuletzt gedoppelt hat.
    blase = { art: 'spiel', text: `${KONTRA_NAME[kv.stufe]}!` };
  }
  // Der Tisch wird oft neu gezeichnet (beim Austeilen nach jeder Karte). Eine Blase, die schon
  // stand, darf dabei nicht erneut aufpoppen – sonst blinkt sie.
  state.blasen ??= [null, null, null, null];
  const schluessel = blase ? (blase.schluessel ?? `${blase.art}:${blase.text}`) : null;
  if (blase) {
    const span = el('span', `sprechblase ${blase.art}`, blase.text);
    if (state.blasen[seat] === schluessel) span.classList.add('stehend');
    box.append(span);
  }
  state.blasen[seat] = schluessel;
}

export function renderStich(view, viewer) {
  const box = $('stich');
  $('zeige-letzten').disabled = !view.lastTrick;
  // Knopf „letzter Stich“ bei laufendem Stich: kurz den letzten Stich in die Mitte legen.
  // Sobald im laufenden Stich eine Karte dazukommt, endet das Zeigen.
  if (state.peekLast && view.trick.length + view.vor.length !== state.peekLaenge) state.peekLast = false;
  if (state.peekLast && view.lastTrick && view.trick.length) {
    stopStichFlug();
    box.replaceChildren();
    box.classList.remove('eingesammelt');
    box.classList.add('zeigen');
    for (const p of view.lastTrick.plays) {
      const slot = el('div', `stich-karte pos-${rel(p.seat, viewer)}`);
      slot.setAttribute('role', 'img');
      if (p.seat === view.lastTrick.winner) slot.classList.add('sieger');
      slot.append(cardFace(p.id, { eck: state.opt.eck }));
      slot.setAttribute('aria-label', `${view.names[p.seat]}: ${cardLabel(p.id)}`);
      box.append(slot);
    }
    return;
  }
  if (state.peekLast || view.trick.length) box.classList.remove('zeigen');
  state.peekLast = false;
  const showingLast = view.trick.length === 0 && !!view.lastTrick && view.phase !== 'ansage';
  // Vorgeworfene Karten liegen schon offen am Platz ihres Spielers.
  const plays = view.trick.length ? [...view.trick, ...view.vor] : showingLast ? view.lastTrick.plays : [];
  const vorSeats = new Set(view.vor.map((p) => p.seat));
  const key = plays.map((p) => p.id).join(',');

  // Herkunft neuer Karten merken, bevor die Hand neu gezeichnet wird (renderHand kommt danach):
  // die eigene Karte in der Hand bzw. der Kartenfächer am Platz des Mitspielers.
  const neu = plays.filter((p) => !ani.seen.has(p.id)).map((p) => [p, herkunft(p.id, rel(p.seat, viewer))]);

  box.replaceChildren();
  box.classList.remove('eingesammelt');
  const ids = new Set(plays.map((p) => p.id));
  for (const id of [...ani.flug.keys()]) if (!ids.has(id)) stopStichFlug(id); // Karte liegt nicht mehr in der Mitte
  for (const p of plays) {
    const k = rel(p.seat, viewer);
    const slot = el('div', `stich-karte pos-${k}`);
    slot.setAttribute('role', 'img');
    slot.dataset.karte = p.id;
    if (ani.flug.has(p.id)) slot.classList.add('unterwegs'); // fliegt noch: erst bei Ankunft zeigen
    if (view.trick.length && vorSeats.has(p.seat)) slot.classList.add('vorgeworfen');
    if (showingLast && p.seat === view.lastTrick.winner) slot.classList.add('sieger');
    slot.append(cardFace(p.id, { eck: state.opt.eck }));
    slot.setAttribute('aria-label', `${view.names[p.seat]}: ${cardLabel(p.id)}`);
    box.append(slot);
  }
  ani.seen = ids;
  for (const [p, f] of neu) stichFlug(p.id, f);

  $('zeige-letzten').disabled = !view.lastTrick;
  if (showingLast) {
    const zu = rel(view.lastTrick.winner, viewer);
    box.dataset.zu = String(zu);
    if (ani.swept === key) {
      // Neu gezeichnet, während eingesammelt wird: dort weitermachen, sonst gleich leer.
      const lauf = performance.now() - (ani.sweepStart ?? -1e9);
      if (lauf < STICH_FLUG.geht) einsammeln(key, zu, lauf);
      else box.classList.add('eingesammelt');
    } else if (ani.sweepKey !== key) {
      clearTimeout(ani.timer);
      ani.sweepKey = key;
      ani.timer = setTimeout(() => {
        ani.swept = key;
        ani.sweepStart = performance.now();
        einsammeln(key, Number($('stich').dataset.zu), 0);
        Klang.play('stich');
      }, SWEEP_DELAY_MS);
    }
  } else {
    clearTimeout(ani.timer);
    ani.sweepKey = null;
  }
}

// ---------- Stich in Bewegung ----------
// Eine gespielte Karte gleitet von ihrem Platz in die Mitte; ein voller Stich gleitet nach kurzem
// Liegen zum Platz des Gewinners und verschwindet dort. Rein optisch: Bots und Ablauf warten
// nicht darauf. Die fliegende Karte ist eine Kopie im Tisch-Bildschirm (die Hand liegt außerhalb
// des Tisches, der seinen Rand abschneidet); die echte Karte in der Mitte bleibt bis zur Ankunft
// unsichtbar. Bei „Bewegung reduzieren“ entfällt alles.
export const STICH_FLUG = { kommt: 320, geht: 380 };

const bewegungAus = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const mitte = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
// Drehung aus der CSS-Eigenschaft „rotate“ der Stichkarte (z. B. „4deg“).
const winkelVon = (node) => parseFloat(getComputedStyle(node).rotate) || 0;

// Wo kommt die Karte her? Eigene Karte: ihr Knopf in der Hand; sonst der Kartenfächer am Platz.
export function herkunft(id, k) {
  // Liegt der Sichtschutz (Gerät wird weitergereicht), fliegt nichts über ihn hinweg.
  if (state.screen !== 'tisch' || state.geben || bewegungAus() || !$('cover').hidden) return null;
  const box = $(`platz-${k}`);
  const knopf = k === 0 ? $('hand').querySelector(`.karte-knopf[data-karte="${CSS.escape(id)}"] .karte`) : null;
  const quelle = knopf ?? box?.querySelector('.ruecken .karte:last-child') ?? box?.querySelector('.deckel');
  const r = quelle?.getBoundingClientRect();
  if (!r?.width) return null;
  return { ...mitte(r), w: quelle.classList.contains('karte') ? quelle.offsetWidth : 0 };
}

// Fliegende Kopie von der Herkunft f zur Stichkarte mit dieser id.
export function stichFlug(id, f) {
  if (!f) return;
  const slot = $('stich').querySelector(`.stich-karte[data-karte="${CSS.escape(id)}"]`);
  const ziel = slot?.querySelector('.karte');
  const r = slot?.getBoundingClientRect();
  if (!ziel || !r.width) return;
  stopStichFlug(id);
  const b = mitte(r);
  const breite = ziel.offsetWidth;
  const winkel = winkelVon(slot);
  const s = f.w ? Math.min(1.8, Math.max(0.4, f.w / breite)) : 0.6;
  const node = el('div', 'flug-karte stich-flug');
  const karte = cardFace(id, { eck: state.opt.eck });
  karte.style.setProperty('--w', `${breite}px`);
  node.append(karte);
  erstGeladenZeigen(node);
  node.style.left = `${b.x}px`;
  node.style.top = `${b.y}px`;
  // In den Tisch-Bildschirm: Wechselt die Ansicht (Hilfe), verschwindet die Kopie mit.
  $('screen-tisch').append(node);
  slot.classList.add('unterwegs');
  const anim = node.animate([
    { transform: `translate(-50%, -50%) translate(${f.x - b.x}px, ${f.y - b.y}px) rotate(0deg) scale(${s})` },
    { transform: `translate(-50%, -50%) translate(0px, 0px) rotate(${winkel}deg) scale(1)` },
  ], { duration: STICH_FLUG.kommt, easing: 'cubic-bezier(0.25, 0.6, 0.3, 1)' });
  ani.flug.set(id, { node, anim });
  anim.onfinish = () => {
    if (ani.flug.get(id)?.anim === anim) stopStichFlug(id);
  };
}

// Flug beenden (eine Karte oder alle): Kopie weg, echte Karte zeigen.
export function stopStichFlug(id) {
  const ids = id === undefined ? [...ani.flug.keys()] : [id];
  for (const i of ids) {
    const f = ani.flug.get(i);
    if (!f) continue;
    ani.flug.delete(i);
    f.anim.onfinish = null;
    f.anim.cancel();
    f.node.remove();
    $('stich')?.querySelector(`.stich-karte[data-karte="${CSS.escape(i)}"]`)?.classList.remove('unterwegs');
  }
  if (id === undefined) document.querySelectorAll('.stich-flug').forEach((n) => n.remove());
}

// Voller Stich: alle Karten gleiten zum Platz des Gewinners (zu = Platz relativ zum Betrachter)
// und blenden dort aus. lauf: bereits verstrichene Zeit, falls neu gezeichnet wurde.
export function einsammeln(key, zu, lauf) {
  const box = $('stich');
  const slots = [...box.querySelectorAll('.stich-karte')];
  const platz = $(`platz-${zu}`);
  const r = (platz?.querySelector('.deckel') ?? platz)?.getBoundingClientRect();
  if (bewegungAus() || state.screen !== 'tisch' || !slots.length || !r?.width) {
    box.classList.add('eingesammelt');
    return;
  }
  stopStichFlug(); // eine noch fliegende letzte Karte sofort ablegen
  const ziel = mitte(r);
  const anims = slots.map((slot) => {
    const a = mitte(slot.getBoundingClientRect());
    const w = winkelVon(slot);
    // Die Stichkarte ist per CSS um w gedreht: Verschiebung im Bildschirm in ihr Bezugssystem drehen.
    const weg = `translate(${ziel.x - a.x}px, ${ziel.y - a.y}px)`;
    const anim = slot.animate([
      { transform: `rotate(${-w}deg) translate(0px, 0px) rotate(${w}deg) scale(1)`, opacity: 1 },
      { opacity: 1, offset: 0.55 },
      { transform: `rotate(${-w}deg) ${weg} rotate(${w}deg) scale(0.45)`, opacity: 0 },
    ], { duration: STICH_FLUG.geht, easing: 'cubic-bezier(0.45, 0, 0.7, 0.4)', fill: 'forwards' });
    anim.currentTime = lauf;
    return anim;
  });
  anims[0].onfinish = () => {
    if (ani.swept !== key || !slots[0].isConnected) return;
    box.classList.add('eingesammelt');
    for (const a of anims) a.cancel();
  };
}

export function trickPoints(plays) {
  return plays.reduce((sum, p) => sum + POINTS[parseCard(p.id).r], 0);
}

export function renderStatus(view, viewer, showHand) {
  if (state.mode === 'guest' && state.guestLost) {
    return setStatus(view.seat != null
      ? tr('Verbindung weg – den Gastgeber um einen neuen Link bitten. Dein Platz bleibt kurz frei.',
        'Connection lost – ask the host for a new link. Your seat is kept free for a while.')
      : tr('Verbindung zum Gastgeber verloren.', 'Lost the connection to the host.'));
  }
  const names = view.names;
  if (state.mode === 'host' && state.dienstPause) return setStatus(tr('Partie angehalten: Der Vermittlungsdienst ist gerade nicht erreichbar. Sonst übernähme ein Nachfolger und es liefen zwei Partien nebeneinander.', 'Game paused: the relay service can’t be reached right now. Otherwise a successor would take over and two games would run side by side.'));
  if (state.mode === 'host' && view.turn !== null && view.phase !== 'fertig' && state.gehalten[view.turn]) {
    return setStatus(tr(`Warte auf ${names[view.turn]} – Verbindung weg.`, `Waiting for ${names[view.turn]} – connection lost.`));
  }
  const mine = showHand && view.turn !== null && view.turn === view.seat;
  if (state.geben && view.phase === 'ansage') return setStatus(sag.gibtAus(names[view.dealer]));
  if (view.phase === 'ansage') {
    if (mine) return setStatus(''); // die Ansage-Tafel in der Mitte fragt selbst
    if (view.ansage.pflichtWahl !== null) {
      return setStatus(sag.mussWaehlen(names[view.turn]));
    }
    const ann = view.ansage?.ann;
    const ein = einwurfFaktor(view);
    const neu = view.einwuerfe > 0 && !ann ? `${sag.eingeworfen(ein)} ` : '';
    const prefix = ann ? `${sag.hoechste(announceName(ann.game, ann.level), names[ann.seat])} ` : neu;
    return setStatus(`${prefix}${sag.ueberlegt(names[view.turn])}`);
  }
  if (view.phase === 'spiel' && view.kontra.frage) {
    if (mine) return setStatus('');
    const k = view.kontra;
    const next = KONTRA_NAME[k.stufe + 1];
    const prefix = k.stufe ? `${names[k.wer[k.stufe - 1]]} ${tr('sagt', 'says')} ${KONTRA_NAME[k.stufe]}! ` : '';
    return setStatus(`${prefix}${sag.ueberlegtStufe(names[k.frage.seat], next)}`);
  }
  if (view.phase === 'spiel') {
    // Pflichtspiel: vor der ersten Karte sagen, wer es spielen muss und warum.
    if (view.contract?.pflicht && !view.lastTrick && view.trick.length === 0) {
      const p = view.contract.seat === view.seat && showHand ? sag.pflichtDu() : sag.pflichtName(names[view.contract.seat]);
      return setStatus(`${p}${mine ? ` ${sag.duSpielstAus()}` : ''}`, mine);
    }
    if (view.trick.length === 0 && view.lastTrick) {
      const w = view.lastTrick.winner;
      const pts = trickPoints(view.lastTrick.plays);
      const who = w === view.seat ? sag.duStichst(pts) : sag.nameSticht(names[w], pts);
      return setStatus(`${who}${mine ? ` ${sag.duSpielstAus()}` : ''}`, mine);
    }
    if (mine) return setStatus(view.trick.length ? sag.duBistDran() : sag.duSpielstAus(), true);
    return setStatus(view.trick.length ? sag.nameIstDran(names[view.turn]) : sag.nameSpieltAus(names[view.turn]));
  }
  return setStatus('');
}

export function einwurfFaktor(view) {
  return view.rules.einwurfVerdoppelt ? Math.min(2 ** view.einwuerfe, MAX_MULT) : 1;
}

// Beim Zeigen auf einen Ansage-Knopf die Trümpfe dieses Spiels in der eigenen Hand hervorheben.
export function trumpfVorschau(knopf, g) {
  const an = () => {
    for (const k of document.querySelectorAll('#hand .karte-knopf')) {
      k.classList.toggle('vorschau', isTrump(parseCard(k.dataset.karte), g));
    }
  };
  const aus = () => document.querySelectorAll('#hand .karte-knopf.vorschau').forEach((k) => k.classList.remove('vorschau'));
  knopf.addEventListener('pointerenter', an);
  knopf.addEventListener('focus', an);
  knopf.addEventListener('pointerleave', aus);
  knopf.addEventListener('blur', aus);
  knopf.addEventListener('click', aus);
}

export function renderAnsage(view, showHand) {
  const box = $('ansage');
  box.replaceChildren();
  box.classList.remove('im-spiel');
  renderKontraKnopf(view, showHand);
  const kFrage = showHand && view.phase === 'spiel' && view.kontra.frage && view.kontra.frage.seat === view.seat;
  if (kFrage) return renderKontraFrage(view, box);
  const myTurn = showHand && !state.geben && view.phase === 'ansage' && view.seat !== null && view.seat === view.turn;
  box.hidden = !myTurn;
  if (!myTurn) return;
  const r = view.rules;
  const cur = view.ansage.ann;
  const curRank = cur ? announceRank(r, cur.game, cur.level) : -1;
  // Freies Pflichtspiel: Wer den Eichel-Ober hat, muss ansagen; „Weiter“ gibt es nicht.
  const muss = view.ansage.pflichtWahl === view.seat;
  box.append(el('p', 'ansage-frage', muss
    ? sag.mussAnsagen()
    : cur
      ? sag.gehstDrueber(view.names[cur.seat], announceName(cur.game, cur.level))
      : sag.wasSpielst()));
  // Das Schild eines weggegangenen Mitspielers kann unter diesem Feld liegen: hier knapp wiederholen.
  if (state.mode === 'host') {
    for (const s of Object.keys(state.gehalten).map(Number)) {
      const zeile = el('p', 'kreide-klein ansage-weg', tr(`${view.names[s]} ist weg · `, `${view.names[s]} is away · `));
      const bot = button('weg-knopf', 'Bot', () => botUebernimmt(s));
      zeile.append(bot);
      box.append(zeile);
    }
  }
  if (view.einwuerfe > 0 && !cur && !muss) {
    const ein = einwurfFaktor(view);
    box.append(el('p', 'kreide-klein ansage-hinweis', sag.eingeworfen(ein)));
  }
  // Stärkste Spiele zuerst
  // Mit der Hausregel „nur das eigene Spiel“ bleibt, wer schon angesagt hat, bei seinem Spiel.
  const eigenes = view.ansage.eigenes?.[view.seat] ?? null;
  const games = GAMES.filter((g) => r.games[g].enabled && spielErlaubt(r, eigenes, g)).sort((a, b) => r.order.indexOf(b) - r.order.indexOf(a));
  const higher = el('details', 'ansage-mehr');
  higher.open = state.ansageMehrOpen;
  higher.addEventListener('toggle', () => { state.ansageMehrOpen = higher.open; });
  higher.append(el('summary', '', tr('Schneider oder Schwarz ansagen …', 'Bid Schneider or Schwarz …')));
  for (let level = 0; level <= 2; level++) {
    if (level === 1 && !r.schneider.enabled) continue;
    if (level === 2 && !r.schwarz.enabled) continue;
    const row = el('div', 'ansage-reihe');
    for (const g of games) {
      if (announceRank(r, g, level) <= curRank) continue;
      const knopf = button('brett', announceName(g, level), () => sendAction({ type: 'ansage', game: g, level }));
      trumpfVorschau(knopf, g);
      if (state.tipp?.art === 'ansage' && state.tipp.game === g && state.tipp.level === level) {
        knopf.classList.add('tipp');
        if (level > 0) higher.open = true;
      }
      row.append(knopf);
    }
    if (!row.childElementCount) continue;
    if (level === 0) box.append(row);
    else higher.append(row);
    // Hilfe bei der Wahl: wie viele Trümpfe die eigene Hand im jeweiligen Spiel hätte.
    if (level === 0 && view.hand) {
      const zahl = (g) => view.hand.filter((c) => isTrump(c, g)).length;
      const text = games.filter((g) => announceRank(r, g, 0) > curRank)
        .map((g) => `${GAME_NAME[g]} ${zahl(g)}`).join(' · ');
      if (text) box.append(el('p', 'kreide-klein ansage-hinweis', tr(`Deine Trümpfe: ${text} (Knopf berühren zeigt sie)`, `Your trumps: ${text} (touch a button to see them)`)));
    }
  }
  if (higher.childElementCount > 1) {
    // Bei nur Schneider/Schwarz-Möglichkeiten gleich aufklappen
    if (!box.querySelector('.ansage-reihe')) higher.open = true;
    box.append(higher);
  }
  if (muss) return;
  const last = el('div', 'ansage-reihe ansage-weiter');
  const weiter = button('brett weiter', tr('Weiter', 'Pass'), () => sendAction({ type: 'ansage', game: null, level: 0 }));
  if (state.tipp?.art === 'ansage' && state.tipp.game === null) weiter.classList.add('tipp');
  last.append(weiter);
  box.append(last);
  // Hält ein Gegner die höchste Ansage, kurz sagen, wann Kontra möglich ist: erst wenn die Ansage steht.
  if (r.kontra.enabled && cur && cur.seat % 2 !== view.seat % 2) {
    const wann = {
      'erste-karte': tr('vor der ersten Karte wirst du gefragt', 'you’ll be asked before the first card'),
      'eigene-karte': tr('bis zu deiner ersten Karte mit dem Kontra-Knopf', 'with the Kontra button until your first card'),
      'erster-stich': tr('während des ersten Stichs mit dem Kontra-Knopf', 'with the Kontra button during the first trick'),
    }[r.kontra.bis];
    box.append(el('p', 'kreide-klein ansage-hinweis', tr(`Kontra geht erst, wenn die Ansage steht – ${wann}.`, `Kontra only once bidding is over – ${wann}.`)));
  }
}

// Offene Kontra-Frage an mich: nächste Stufe sagen oder „Gut“.
export function renderKontraFrage(view, box) {
  const k = view.kontra;
  const c = view.contract;
  const next = k.stufe + 1;
  const frage = k.stufe === 0
    ? sag.gibstKontra(view.names[c.seat], `${pflichtVor(c)}${contractName(c)}`)
    : sag.sagstDu(view.names[k.wer[k.stufe - 1]], KONTRA_NAME[k.stufe], KONTRA_NAME[next]);
  box.append(el('p', 'ansage-frage', frage));
  // Gesamtfaktor samt Einwurf, damit die Zahl zur Abrechnung passt.
  const r = view.rules;
  const ein = r.einwurfVerdoppelt ? Math.min(2 ** view.einwuerfe, MAX_MULT) : 1;
  if (k.stufe || ein > 1) box.append(el('p', 'kreide-klein ansage-hinweis', tr(`Das Spiel zählt jetzt ${ein * 2 ** k.stufe}-fach, mit ${KONTRA_NAME[next]} ${ein * 2 ** next}-fach.`,
    `The game now counts ×${ein * 2 ** k.stufe}, with ${KONTRA_NAME[next]} ×${ein * 2 ** next}.`)));
  const row = el('div', 'ansage-reihe');
  const ja = view.kontra.darf ? button('brett', `${KONTRA_NAME[next]}!`, () => sendAction({ type: 'kontra' })) : null;
  const nein = button('brett weiter', sag.keinKontra(), () => sendAction({ type: 'gut' }));
  if (state.tipp?.art === 'kontra') (state.tipp.ja && ja ? ja : nein).classList.add('tipp');
  if (ja) row.append(ja);
  row.append(nein);
  box.append(row);
  box.classList.add('im-spiel'); // am unteren Tischrand, damit der Stich sichtbar bleibt
  box.hidden = false;
}

// Kontra ohne Frage: im erlaubten Zeitraum jederzeit, solange keine Frage offen ist.
// Am gemeinsamen Gerät bekommen auch die anderen Menschen am Tisch einen eigenen Knopf
// (mit Namen), damit sie Kontra geben können, ohne am Zug zu sein.
export function renderKontraKnopf(view, showHand) {
  const bar = $('kontra-leiste');
  bar.replaceChildren();
  const k = view.kontra;
  if (view.phase !== 'spiel' || k.frage) return;
  if (showHand && k.darf > 0) {
    bar.append(button('brett kontra-knopf', `${KONTRA_NAME[k.darf]}!`, () => sendAction({ type: 'kontra' })));
  }
}

export function renderHand(view, showHand) {
  const hand = $('hand');
  // Lage der Karten vor dem Neuzeichnen, damit sie nach dem Austeilen sichtbar an ihren Platz rücken.
  const vorher = new Map([...hand.querySelectorAll('.karte-knopf')].map((b) => [b.dataset.karte, b.getBoundingClientRect()]));
  hand.replaceChildren();
  const einsortieren = state.einsortieren && !state.geben;
  state.einsortieren = false;
  if (!showHand || !view.hand) {
    const text = state.mode === 'local' ? tr('Die Karten liegen verdeckt. Wer dran ist, bekommt das Gerät.', 'The cards are face down. Whoever’s turn it is gets the device.')
      : view.seat === null ? tr('Du schaust zu.', 'You’re watching.') : '';
    hand.append(el('p', 'hand-leer', text));
    return;
  }
  const legal = new Set(view.legal);
  const myTurnPlay = view.phase === 'spiel' && view.turn === view.seat && !view.kontra.frage;
  // Vorwerfen: Wer noch nicht dran ist, darf nach der ersten Karte im Stich schon legen.
  const vorLegal = new Set(myTurnPlay ? [] : view.vorLegal);
  const game = view.contract?.game;
  // Vor dem Spiel nach Muck-Art sortieren (Ober, Unter, Herz vorn), sonst nach dem stärksten Spiel.
  const r = view.rules;
  const preview = r.games.muck.enabled ? 'muck' : r.order[r.order.length - 1];
  let cards = view.phase === 'ansage' ? sortHand(view.hand, preview) : view.hand;
  if (state.geben) {
    // Beim Austeilen kommen die Karten ungeordnet an, so wie sie fallen; einsortiert wird danach.
    const folge = Array.isArray(view.eingang) ? view.eingang.map(parseCard) : cards;
    cards = folge.slice(0, state.geben.dealt[view.seat]); // erst angekommene Karten zeigen
  }
  for (const c of cards) {
    const id = c.s + c.r;
    const ok = myTurnPlay && legal.has(id);
    const vor = vorLegal.has(id);
    const b = button('karte-knopf');
    b.dataset.karte = id;
    b.append(cardFace(id, { eck: state.opt.eck }));
    b.setAttribute('aria-label', cardLabel(id) + (ok ? tr(' – ausspielen', ' – play') : vor ? tr(' – vorwerfen', ' – play early') : ''));
    if (ok) b.classList.add('erlaubt');
    else if (vor) b.classList.add('vorwurf');
    else if (myTurnPlay || vorLegal.size) b.classList.add('gesperrt');
    if (ok && state.tipp?.art === 'karte' && state.tipp.id === id) b.classList.add('tipp');
    if (state.opt.trumpf && game && view.phase !== 'ansage' && isTrump(c, game)) b.classList.add('trumpf');
    b.disabled = !ok && !vor && !myTurnPlay;
    if (ok) b.addEventListener('click', () => sendAction({ type: 'karte', id }));
    else if (vor) b.addEventListener('click', () => sendAction({ type: 'vor', id }));
    else if (myTurnPlay) {
      // Gesperrte Karte: Antippen erklärt kurz in der Statuszeile, warum. Ohne Ton, ohne Fenster.
      b.setAttribute('aria-disabled', 'true');
      b.addEventListener('click', () => setStatus(warumGesperrt(view)));
    }
    hand.append(b);
  }
  if (einsortieren && vorher.size && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    for (const b of hand.querySelectorAll('.karte-knopf')) {
      const alt = vorher.get(b.dataset.karte);
      if (!alt) continue;
      const neu = b.getBoundingClientRect();
      const dx = alt.left - neu.left;
      const dy = alt.top - neu.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      b.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
        { duration: 450, easing: 'cubic-bezier(0.3, 0.7, 0.3, 1)', composite: 'add' });
    }
  }
}

export function warumGesperrt(view) {
  const led = view.trick[0] ? parseCard(view.trick[0].id) : null;
  const game = view.contract?.game;
  if (!led || !game) return tr('Diese Karte darf jetzt nicht gespielt werden.', 'You can’t play this card now.');
  const farbe = followSuit(led, game);
  if (farbe === 'T') return tr('Trumpf ist ausgespielt – du musst Trumpf zugeben.', 'Trumps were led – you must follow with a trump.');
  const truempfe = { muck: tr('Ober und Unter', 'Obers and Unters'), wenz: tr('Unter', 'Unters'), geier: tr('Ober', 'Obers') }[game];
  const f = SUIT_NAME[farbe];
  return tr(`${f} ist ausgespielt – du musst ${f} zugeben (${truempfe} sind Trumpf, nicht ${f}).`,
    `${f} were led – you must follow with ${f} (${truempfe} are trumps, not ${f}).`);
}

// Strichliste wie am Stammtisch: je fünf Striche ein Bündel.
export function tally(n) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.classList.add('strichliste');
  const shown = Math.min(n, 60);
  const groups = Math.ceil(shown / 5);
  const width = Math.max(1, groups * 30);
  svg.setAttribute('viewBox', `0 0 ${width} 26`);
  svg.style.width = `${width / 16}rem`; // wächst wie alles andere mit der Grundschrift
  svg.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < shown; i++) {
    const g = Math.floor(i / 5);
    const j = i % 5;
    const line = document.createElementNS(NS, 'line');
    const x0 = g * 30 + 3;
    if (j < 4) {
      const x = x0 + j * 5 + ((i * 7) % 3) * 0.4;
      line.setAttribute('x1', String(x));
      line.setAttribute('x2', String(x + 0.8));
      line.setAttribute('y1', '3');
      line.setAttribute('y2', '23');
    } else {
      line.setAttribute('x1', String(x0 - 2));
      line.setAttribute('x2', String(x0 + 19));
      line.setAttribute('y1', '20');
      line.setAttribute('y2', '6');
    }
    svg.append(line);
  }
  return svg;
}

export function renderStand(view, viewer) {
  const box = $('stand');
  box.replaceChildren();
  const r = view.rules;
  box.append(el('h2', 'stand-titel', tr(`Bobbl bis ${r.bobbl}`, `Bobbl to ${r.bobbl}`)));
  const myTeam = viewer % 2;
  const zuschauer = state.mode !== 'local' && (view.seat === null || view.seat === undefined); // dann gibt es kein „wir“
  for (const t of [myTeam, 1 - myTeam]) {
    const pair = el('div', 'stand-paar');
    pair.append(el('span', 'stand-zahl', String(view.scores[t])));
    pair.append(el('div', `stand-namen${t === myTeam && !zuschauer ? ' wir' : ''}`, pairNames(t, view.names)));
    pair.append(tally(view.scores[t]));
    const b = el('div', `stand-bobbl${view.bobblLost[t] === 0 ? ' leer' : ''}`);
    b.append(begriff('Bobbl', 'bobbl'), ': ');
    if (view.bobblLost[t] === 0) b.append('–');
    // Bis 8 Bobbl als Kugeln, darüber eine Kugel mit Anzahl (sonst liest man 12 Kugeln + „13“ als 25).
    if (view.bobblLost[t] <= 8) {
      for (let i = 0; i < view.bobblLost[t]; i++) b.append(el('span', 'bobbl-kugel'));
    } else {
      b.append(el('span', 'bobbl-kugel'), ` × ${view.bobblLost[t]}`);
    }
    pair.append(b);
    if (r.haenger) {
      const h = el('div', 'stand-bobbl');
      h.append(begriff('Hänger', 'haenger'), `: ${view.haengerLost[t] || '–'}`);
      if (view.haengerBobbl[t]) h.append(tr(` (im Hänger ${view.haengerBobbl[t]} Bobbl gewonnen)`, ` (${view.haengerBobbl[t]} Bobbl won in the Hänger)`));
      pair.append(h);
    }
    box.append(pair);
  }
  const geld = geldStand(view, myTeam);
  if (geld !== null) {
    const zahlen = (t, cent) => tr(`Geld: ${pairNames(t, view.names)} zahlen ${euro(cent)}`, `Money: ${pairNames(t, view.names)} pay ${euro(cent)}`);
    const text = geld === 0 ? tr('Geld: ausgeglichen', 'Money: all square')
      : geld > 0 ? zahlen(1 - myTeam, geld) : zahlen(myTeam, -geld);
    box.append(el('div', 'stand-geld', text));
  }

  // Eigenes Schild unter dem Stand: was gerade angesagt bzw. gespielt wird und von wem.
  const spiel = el('div', 'stand-spiel');
  const mult = r.einwurfVerdoppelt ? Math.min(2 ** view.einwuerfe, MAX_MULT) : 1;
  if (view.phase === 'ansage') {
    spiel.append(el('div', 'stand-spiel-titel', tr('Ansage', 'Bidding')));
    const hoechste = view.ansage?.ann;
    if (hoechste) {
      spiel.append(el('div', 'stand-spiel-name', announceName(hoechste.game, hoechste.level)));
      spiel.append(el('div', 'stand-spiel-wer', tr(`bisher höchste – ${view.names[hoechste.seat]}`, `highest so far – ${view.names[hoechste.seat]}`)));
    }
    // Wer was gesagt hat, in Sitzreihenfolge ab der Vorhand; wer gerade überlegt, steht mit „…“ dabei.
    const liste = el('ul', 'stand-ansagen');
    for (let i = 0; i < 4; i++) {
      const s = (view.vorhand + i) % 4;
      const c = view.calls[s];
      if (c === null) {
        if (s === view.turn) liste.append(el('li', 'dran', `${view.names[s]} …`));
        continue;
      }
      const hoch = hoechste && hoechste.seat === s && c !== 'weiter';
      const li = el('li', c === 'weiter' ? 'weiter' : hoch ? 'hoch' : '');
      li.append(el('span', 'stand-ansage-wer', view.names[s]), el('span', 'stand-ansage-was', c === 'weiter' ? tr('weiter', 'pass') : announceName(c.game, c.level)));
      liste.append(li);
    }
    if (liste.childElementCount) spiel.append(liste);
    if (view.einwuerfe > 0) spiel.append(el('div', 'stand-spiel-zusatz', `${tr('Eingeworfen', 'Thrown in')}: ${view.einwuerfe}×${mult > 1 ? tr(` – zählt ${mult}\u2011fach`, ` – counts ×${mult}`) : ''}`));
  } else if (view.contract) {
    spiel.append(el('div', 'stand-spiel-titel', tr('Gespielt wird', 'Being played')));
    spiel.append(el('div', 'stand-spiel-name', `${pflichtVor(view.contract)}${contractName(view.contract)}`));
    const s = view.contract.seat;
    // „angesagt“ fällt bei wenig Platz weg (Handy quer), dann steht nur „von Kunni“.
    const wer = el('div', 'stand-spiel-wer');
    wer.append(el('span', 'stand-spiel-lang', tr('angesagt ', 'called ')), tr(`von ${view.names[s]}`, `by ${view.names[s]}`));
    spiel.append(wer);
    const zusatz = [];
    if (mult > 1) zusatz.push(tr(`zählt ${mult}\u2011fach`, `counts ×${mult}`));
    zusatz.push(`${tr('Stiche', 'Tricks')} ${view.tricks[myTeam]} : ${view.tricks[1 - myTeam]}`);
    spiel.append(el('div', 'stand-spiel-zusatz', zusatz.join(' · ')));
    if (view.kontra.stufe) spiel.append(el('div', 'stand-kontra', `${KONTRA_NAME[view.kontra.stufe]} – ×${2 ** view.kontra.stufe}`));
  }
  if (spiel.childElementCount) box.append(spiel);

  const regeln = el('details', 'stand-regeln');
  regeln.append(el('summary', '', tr('Hausregeln', 'House rules')));
  const ul = el('ul');
  for (const line of rulesSummary(r)) ul.append(el('li', '', line));
  regeln.append(ul);
  box.append(regeln);
  box.append(el('div', 'stand-leute'));
  box.lastChild.id = 'stand-leute';
  leuteTafel();
}

export function renderLog(view) {
  leuteKnopf();
  const log = $('log');
  log.replaceChildren();
  for (const h of view.history.slice().reverse()) {
    // In der Sprache des Lesers; ältere oder unbekannte Einträge zeigen ihren mitgeschickten Text.
    log.append(el('p', h.type === 'ergebnis' ? 'ergebnis' : '', verlaufText(h.d, view.names) ?? h.text));
  }
  log.hidden = !state.logOpen;
}

export function renderResult(view, viewer) {
  const wrap = $('result');
  const box = $('result-tafel');
  box.replaceChildren();
  const done = view.phase === 'fertig' && view.result;
  if (!done) {
    wrap.hidden = true;
    return;
  }
  const wasHidden = wrap.hidden;
  wrap.hidden = false;
  const res = view.result;
  const r = view.rules;
  const names = view.names;
  const myTeam = viewer % 2;
  // Sitzen Menschen aus beiden Paaren am selben Gerät, gibt es kein „wir“.
  const humanTeams = new Set(state.localTypes.map((t, i) => (t === 'human' ? i % 2 : null)).filter((t) => t !== null));
  const neutral = (state.mode === 'local' && humanTeams.size > 1) || view.seat === null;
  const weWon = res.winner === myTeam;
  const declName = announceName(res.game, res.level);
  const d = res.declarerTeam;

  let title = neutral ? sag.paarGewinnt(pairNames(res.winner, names)) : weWon ? sag.gewonnen() : sag.verloren();
  if (res.ungewertet) title = tr('60:60 – nicht gewertet', '60:60 – not scored');
  const h = el('h2', neutral || weWon || res.ungewertet ? 'gewonnen' : '', title);
  h.id = 'result-titel';
  box.append(h);
  // Warum gewonnen oder verloren, wo es nicht offensichtlich ist.
  const kontraGanz = res.kontraStufe > 0 && r.kontra.uebernimmt === 'ganz' && res.level > 0;
  let why = '';
  if (res.ungewertet) why = tr(' – beim Pflichtspiel zählt das nicht', ' – that doesn’t count in a compulsory game');
  else if (kontraGanz) {
    // „Kontra übernimmt“ ganz: Das Kontra-Paar musste das angesagte Ziel selbst schaffen.
    if (res.level === 2) why = res.declarerWins ? tr(' – nach Kontra reicht ihnen ein Stich', ' – after Kontra one trick was enough for them') : tr(' – nach Kontra ohne einen Stich', ' – after Kontra without a single trick');
    else why = res.declarerWins ? tr(' – nach Kontra reichen ihnen mehr als 30 Augen', ' – after Kontra more than 30 points were enough for them') : tr(' – nach Kontra höchstens 30 Augen', ' – after Kontra 30 points at most');
  } else if (!res.declarerWins) {
    if (res.level === 2) why = tr(' – die Gegner haben mindestens einen Stich gemacht', ' – the opponents took at least one trick');
    else if (res.level === 1) {
      why = res.pflicht && r.pflicht.gleichstand === 'spieler'
        ? tr(' – die Gegner haben 30 Augen oder mehr (Muss-Spiel: höchstens 29)', ' – the opponents have 30 points or more (Muss-Spiel: 29 at most)')
        : tr(' – die Gegner haben mehr als 30 Augen', ' – the opponents have more than 30 points');
    }
    else if (res.points[d] === 60) why = tr(' – 60 Augen reichen nicht', ' – 60 points aren’t enough');
    else {
      const reicht60 = (res.kontraStufe > 0 && r.kontra.uebernimmt !== 'aus') || (res.pflicht && r.pflicht.gleichstand === 'spieler');
      const noetig = reicht60 ? 60 : 61;
      why = tr(` – nötig waren ${noetig} Augen`, ` – ${noetig} points were needed`);
    }
  } else if (res.level === 0 && res.points[d] === 60) {
    why = res.kontraStufe && r.kontra.uebernimmt !== 'aus' ? tr(' – nach Kontra reichen 60 Augen', ' – after Kontra 60 points are enough') : tr(' – beim Muss-Spiel reichen 60 Augen', ' – in a Muss-Spiel 60 points are enough');
  }
  const ausgang = res.ungewertet ? '60:60' : res.declarerWins ? tr('gewonnen', 'won') : tr('verloren', 'lost');
  box.append(el('p', '', `${pairNames(d, names)} ${tr('spielten', 'played')} ${pflichtVor(res)}${declName}: ${ausgang}${why}.`));
  const order = neutral ? [0, 1] : [myTeam, 1 - myTeam];
  for (const t of order) {
    const zeile = el('p', 'abrechnung-paar', `${pairNames(t, names)}: ${res.points[t]} `);
    zeile.append(begriff(tr('Augen', 'points'), 'augen'), `, ${res.tricks[t]} ${res.tricks[t] === 1 ? tr('Stich', 'trick') : tr('Stiche', 'tricks')}`);
    box.append(zeile);
  }

  const table = el('table', 'abrechnung-zeilen');
  const row = (a, b, cls, schluessel) => {
    const tr = el('tr', cls);
    const zelle = el('td', '', schluessel ? undefined : a);
    if (schluessel) zelle.append(begriff(a, schluessel));
    tr.append(zelle, el('td', '', b));
    table.append(tr);
  };
  // Reihenfolge wie gerechnet: Wert aus der Tabelle × Einwurf × Kontra
  if (res.ungewertet) {
    row(tr('Pflichtspiel 60:60', 'Compulsory game 60:60'), '0', 'summe');
    box.append(table);
    return renderResultEnd(box, res, names, wasHidden);
  }
  if (res.einPunkt) row(tr(`Pflicht-${declName}`, `Compulsory ${declName}`), '1');
  else {
    const erreicht = res.erreicht > res.wertAngesagt ? tr(`, ${LEVEL_NAME[res.erreicht]} erreicht`, `, ${LEVEL_NAME[res.erreicht]} made`) : '';
    const wer = res.winner === d ? '' : tr('Gegner: ', 'Opponents: ');
    row(`${wer}${tr('Wert', 'Value')} ${announceName(res.game, res.wertAngesagt)}${erreicht}`, String(res.basis));
  }
  if (res.einwurfMult > 1) row(tr('verdoppelt nach Einwurf', 'doubled after throw-in'), `× ${res.einwurfMult}`, '', 'einwurf');
  if (res.kontraStufe) {
    row(KONTRA_NAME.slice(1, res.kontraStufe + 1).join(', '), `× ${2 ** res.kontraStufe}`, '', 'kontra');
  }
  row(`${tr('für', 'for')} ${pairNames(res.winner, names)}`, String(res.value), 'summe');
  box.append(table);
  // Wie weit ist es noch bis zum Bobbl? Eine knappe Zeile, nur solange keiner voll ist.
  if (!res.bobblEnded) {
    const vorn = view.scores[0] >= view.scores[1] ? 0 : 1;
    const rest = r.bobbl - view.scores[vorn];
    if (view.scores[vorn] > 0) {
      const zeile = el('p', 'abrechnung-paar', tr(`${pairNames(vorn, names)} fehlen noch ${rest} bis zum `, `${pairNames(vorn, names)} are ${rest} short of the `));
      zeile.append(begriff('Bobbl', 'bobbl'), '.');
      box.append(zeile);
    }
  }
  renderResultEnd(box, res, names, wasHidden);
}

export function renderResultEnd(box, res, names, wasHidden) {
  if (res.bobblEnded) {
    let text = tr(`Bobbl voll! ${pairNames(1 - res.winner, names)} bekommen den Bobbl.`, `Bobbl complete! ${pairNames(1 - res.winner, names)} get the Bobbl.`);
    const view = state.mode === 'guest' ? state.guestView : state.game?.view(null);
    if (res.haengerEnded) text += tr(` Damit haben ${pairNames(res.winner, names)} den Hänger gewonnen.`, ` That wins ${pairNames(res.winner, names)} the Hänger.`);
    else if (view?.rules.haenger && view.haengerBobbl[0] === 1 && view.haengerBobbl[1] === 1) text += tr(' Es geht in den Hänger!', ' On to the Hänger!');
    box.append(el('p', 'bobbl-meldung', text));
  }

  if (state.mode !== 'guest') {
    const next = button('brett', sag.naechsteRunde(), nextRound);
    next.id = 'naechste-runde';
    box.append(next);
    if (wasHidden) {
      // Nur in den Knopf springen, wenn niemand gerade woanders tippt oder bedient (Chat, Anzeige-Haken).
      clearTimeout(state.ergebnisFokus);
      state.ergebnisFokus = setTimeout(() => {
        const knopf = $('naechste-runde');
        const a = document.activeElement;
        if (!knopf?.isConnected || (a && a !== document.body && !a.closest('#result'))) return;
        knopf.focus({ preventScroll: true }); // nicht hinscrollen: das Ergebnis oben bleibt sichtbar
      }, 1600);
    }
  } else {
    box.append(el('p', 'kreide-klein', state.guestLost ? tr('Die Verbindung zum Gastgeber ist getrennt.', 'The connection to the host has been lost.') : tr('Der Gastgeber gibt gleich neu.', 'The host will deal again shortly.')));
  }
}
