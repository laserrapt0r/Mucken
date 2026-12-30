// Klangeffekte, ohne Audiodateien: jeder Klang wird mit der Web Audio API erzeugt.
// Übernommen aus adFreeCell (js/audio.js, MIT-Lizenz, © 2026 laserrapt0r) und für Mucken
// um Austeilen in Runden, Ansage und Klopfen (Kontra) ergänzt.
//
// Karten: kurzes, bandpassgefiltertes Rauschen in den unteren Mitten – das papierne „Patsch“
// einer Karte, mit weichem Einsatz –, dazu ein leiser tiefer Ton für das „Tock“ auf dem Tisch.
// Rückmeldungen (Sieg, Niederlage) bleiben weiche Sinustöne hinter einem warmen Tiefpass.

let ctx = null;
let volume = null; // Lautstärkeregler vor dem Begrenzer
let level = 1;
let master = null;
let bright = null;
let noiseBuf = null;
let enabled = true;

function ensure() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return true;
  }
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return false;
  try {
    ctx = new AC();
    // Ausgang: Lautstärke, dann ein Begrenzer, damit lautere Einstellungen nicht verzerren.
    volume = ctx.createGain();
    volume.gain.value = level;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 4;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.15;
    volume.connect(limiter);
    limiter.connect(ctx.destination);
    // Rund fünfmal so laut wie in adFreeCell (dort 0.42 bzw. 0.5): am Spieltisch war es zu leise.
    master = ctx.createGain();
    master.gain.value = 2.0;
    // Ein sanfter Tiefpass nimmt jede Schärfe: warm und weich.
    const warm = ctx.createBiquadFilter();
    warm.type = 'lowpass';
    warm.frequency.value = 2200;
    warm.Q.value = 0.2;
    master.connect(warm);
    warm.connect(volume);
    // Eigene Schiene für Kartenklänge: mehr Präsenz, aber ohne harte Höhen.
    bright = ctx.createGain();
    bright.gain.value = 2.6;
    const brightLp = ctx.createBiquadFilter();
    brightLp.type = 'lowpass';
    brightLp.frequency.value = 3600;
    brightLp.Q.value = 0.4;
    bright.connect(brightLp);
    brightLp.connect(volume);
    // Ein kleiner Puffer weißes Rauschen für alle Kartenklänge.
    const len = Math.floor(ctx.sampleRate * 0.25);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;
  } catch {
    ctx = null;
    return false;
  }
  return true;
}

// Ein weicher Ton: sanfter Einsatz (kein Knacken), gleichmäßiges Ausklingen.
function tone(freq, t0, dur, peak = 0.14, type = 'sine') {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g);
  g.connect(master);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

// Kurzes gefiltertes Rauschen = papierenes „Patsch“ einer Karte.
// freq bestimmt den Charakter; kleines Q = breites „Schhh“, großes Q = gezieltes Tippen.
// toFreq: Filter gleitet während des Klangs dorthin (für das Schleifen einer Karte über den Tisch);
// attack: Einschwingzeit (lang = weiches Anschieben statt Patsch).
function noise(t0, dur, peak = 0.12, freq = 850, type = 'bandpass', q = 1, toFreq = null, attack = 0.004) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t0);
  if (toFreq) f.frequency.exponentialRampToValueAtTime(toFreq, t0 + dur);
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f);
  f.connect(g);
  g.connect(bright);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

const SOUNDS = {
  // Ansage: ein leichter Kartenzupfer (wie „pick“ in adFreeCell)
  ansage: (t) => noise(t, 0.035, 0.08, 750, 'bandpass', 1.1),
  // Karte ausspielen: erst über den Tisch schleifen, dann satt aufsetzen – Patsch und „Tock“
  // (aus „place“ in adFreeCell, mit vorgeschaltetem Schleifen und längerem Ausklang).
  // Das Aufsetzen fällt mit dem Ende der Flug-Animation zusammen (0,45 s, siehe CSS).
  karte: (t) => {
    noise(t, 0.36, 0.06, 1500, 'bandpass', 0.7, 650, 0.12);
    noise(t + 0.36, 0.11, 0.13, 780, 'bandpass', 0.9);
    tone(130, t + 0.36, 0.16, 0.15);
  },
  // Austeilen: eine einzelne Karte fliegt vom Geber zum Platz – kurzes Schnippen, dann leises Landen.
  austeilen: (t) => {
    noise(t, 0.12, 0.07 + Math.random() * 0.03, 900 + Math.random() * 300, 'bandpass', 0.8, 550, 0.02);
    noise(t + 0.2, 0.05, 0.07, 700, 'bandpass', 1.1);
  },
  // Mischen vor dem Austeilen: Rascheln
  mischen: (t) => {
    for (let i = 0; i < 9; i++) noise(t + i * 0.07, 0.06, 0.05 + Math.random() * 0.03, 1200 + Math.random() * 500, 'bandpass', 0.6);
  },
  // Stich einsammeln: kurzes Schieben, das sich setzt (wie „cell“)
  stich: (t) => {
    noise(t, 0.075, 0.07, 1000, 'bandpass', 0.5);
    noise(t + 0.06, 0.035, 0.09, 720, 'bandpass', 1.2);
  },
  // Kontra, Re …: zweimal auf den Tisch klopfen
  klopfen: (t) => {
    for (const at of [t, t + 0.16]) {
      noise(at, 0.05, 0.13, 320, 'bandpass', 1.4);
      tone(110, at, 0.09, 0.16);
    }
  },
  // Nicht erlaubt / Runde verloren: leises, tiefes „Nö“ (wie „bad“)
  nein: (t) => {
    tone(196, t, 0.18, 0.11);
    tone(155.56, t + 0.09, 0.22, 0.09);
  },
  // Runde gewonnen: warmer Grundton unter einer pentatonischen Blüte (wie „win“)
  sieg: (t) => {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    tone(261.63, t, 0.95, 0.09);
    notes.forEach((n, i) => tone(n, t + i * 0.12, 0.6, 0.14));
  },
};

export const Klang = {
  // Browser erlauben Ton erst nach einer Nutzeraktion: beim ersten Tippen/Klicken aufrufen.
  unlock() {
    if (enabled) ensure();
  },
  setEnabled(on) {
    enabled = !!on;
  },
  // 0 … 2 (1 = Vorgabe)
  setVolume(v) {
    level = Math.min(2, Math.max(0, Number(v) || 0));
    if (volume) volume.gain.value = level;
  },
  play(name, delay = 0) {
    if (!enabled || !ensure()) return;
    const fn = SOUNDS[name];
    if (!fn) return;
    try {
      fn(ctx.currentTime + delay);
    } catch {
      /* Ton ist Beiwerk: Fehler ignorieren */
    }
  },
};
