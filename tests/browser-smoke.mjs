// Browser-Test mit echtem Chromium (Playwright). Läuft im Container, siehe README.
//  1. Ablauf Start → Hausregeln → Tisch besetzen → Austeilen; Ein-Gerät-Partie mit Bots bis zum Rundenende.
//  2. Mehrgerät: Host und Gast in getrennten Browser-Kontexten, Einladung von Hand (ohne Dienst),
//     danach eine Runde gemeinsam gespielt.
//  3.–5. Abbruch eines Gastes, Wiedereinstieg nach Neuladen (Geräte-Ausweis), ICE-Neustart,
//     Wartebereich, Setzen, Umsetzen zwischen den Runden und Zuschauer.
//  6. WebKit (Safari-Engine) als Gast bzw. Gastgeber gegen Chromium.
// Aufruf (Beispiel): sh -c 'cd /tmp/pw && npm i playwright-core@1.66.1 && NODE_PATH=/tmp/pw/node_modules node /app/tests/browser-smoke.mjs'
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, webkit } from 'playwright-core';

const ROOT = process.env.APP_ROOT ?? '/app';
const SHOTS = process.env.SHOT_DIR ?? null;
const PORT = 8080;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json',
};

const server = http.createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try {
    let data = await fs.readFile(file);
    // Der Rauchtest prüft den Weg ohne Vermittlungsdienst und fragt nie den echten Dienst an
    // (der Ende-zu-Ende-Test tests/vermittlung-e2e.mjs prüft den Dienst lokal).
    if (p === '/js/konfig.js') data = "export const VERMITTLUNG = '';\n";
    if (p === '/index.html') data = data.toString().replace(/connect-src [^;]*/, "connect-src 'none'");
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' }).end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const URL_APP = `http://127.0.0.1:${PORT}/`;

const browser = await chromium.launch({
  args: ['--no-sandbox', '--mute-audio', '--disable-features=WebRtcHideLocalIpsWithMdns', '--autoplay-policy=no-user-gesture-required'],
});

const failures = [];
const check = (cond, msg) => { if (!cond) failures.push(msg); console.log(`${cond ? 'OK  ' : 'FEHLER'} ${msg}`); };

function watchErrors(page, label) {
  page.on('pageerror', (e) => failures.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') failures.push(`${label} console: ${m.text()}`); });
}

const visible = (page, sel) => page.locator(sel).first().isVisible().catch(() => false);
// Gezählte Runden der Statistik in diesem Browser (null = nichts gespeichert).
const statRunden = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('mucken.statistik.v1') ?? 'null')?.runden ?? null);

// Klick direkt am DOM: Hintergrund-Tabs liefern kein requestAnimationFrame, Playwright-Klicks würden hängen.
const domClick = (loc) => loc.first().evaluate((el) => el.click());

// Spielt, solange der Sitz des Betrachters am Zug ist. Gibt zurück, ob das Ergebnis erscheint.
let shotTaken = false;
let saidKontra = false;
let sawPflichtWahl = false;
let sawVorwerfen = false;
let vorwerfenSichtbar = false;
async function playUntilResult(page, { maxSteps = 800, pickMuck = false, shotName = null, sayKontra = false } = {}) {
  for (let i = 0; i < maxSteps; i++) {
    if (await visible(page, '#cover:not([hidden])')) { await domClick(page.locator('#cover-ok')); continue; }
    if (await visible(page, '#result:not([hidden])')) return true;
    const ansage = page.locator('#ansage:not([hidden]) button');
    if (await ansage.count()) {
      const labels = await ansage.allTextContents();
      if (labels.includes('Gut') || labels.includes('Bassd scho')) {
        // Kontra-Frage: einmal Kontra geben (falls gewünscht), sonst „Gut“
        const sayIt = sayKontra && !saidKontra && labels.includes('Kontra!');
        if (sayIt) {
          saidKontra = true;
          if (SHOTS) await page.screenshot({ path: `${SHOTS}/kontra-frage.png` }).catch(() => {});
        }
        await domClick(ansage.filter({ hasText: sayIt ? /^Kontra!$/ : /^(Gut|Bassd scho)$/ }));
        await page.waitForTimeout(100);
        continue;
      }
      // Freies Pflichtspiel: Ohne „Weiter“ muss ein Spiel gewählt werden.
      const muss = !labels.includes('Weiter');
      if (muss) sawPflichtWahl = true;
      const pick = (pickMuck || muss) && labels.includes('Muck') ? 'Muck' : 'Weiter';
      await domClick(ansage.filter({ hasText: new RegExp(`^${pick}$`) }));
      await page.waitForTimeout(100);
      continue;
    }
    // Einmal pro Partie vorwerfen, wenn es geht (ausgespielt, aber noch nicht dran).
    const vor = page.locator('#hand .karte-knopf.vorwurf');
    if (!sawVorwerfen && (await vor.count())) {
      sawVorwerfen = true;
      await domClick(vor);
      await page.waitForTimeout(150);
      vorwerfenSichtbar = (await page.locator('#stich .stich-karte.vorgeworfen').count()) > 0
        || (await page.locator('#stich .stich-karte').count()) > 0;
      continue;
    }
    const legal = page.locator('#hand .karte-knopf.erlaubt');
    if (await legal.count()) {
      // Spielbare Karten dürfen nie abgedunkelt sein.
      if (await page.locator('#hand .karte-knopf.erlaubt.gesperrt').count()) failures.push('Spielbare Karte ist abgedunkelt (erlaubt und gesperrt)');
      if (SHOTS && shotName && !shotTaken && (await page.locator('#stich .stich-karte').count()) >= 2) {
        shotTaken = true;
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${SHOTS}/${shotName}.png` }).catch(() => {});
      }
      await domClick(legal);
      await page.waitForTimeout(100);
      continue;
    }
    await page.waitForTimeout(150);
  }
  return false;
}


// Keine verwaisten Flug-Kopien, keine versteckten Stichkarten, keine laufende Stich-Bewegung.
async function keineFluege(page) {
  return page.evaluate(() => document.querySelectorAll('.flug-karte, .stich-karte.unterwegs').length === 0
    && document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('#stich, .flug-karte')).length === 0);
}

// Laufende Flüge markieren; später prüfen, dass genau diese sauber angekommen sind
// (Bots spielen derweil weiter, neue Flüge sind erlaubt).
async function markiereFluege(page) {
  return page.evaluate(() => {
    document.querySelectorAll('.stich-flug').forEach((n) => { n.dataset.alt = '1'; });
    window.__alt = [...document.querySelectorAll('#stich .stich-karte.unterwegs')].map((n) => n.dataset.karte);
    return window.__alt.length;
  });
}
async function markierteAngekommen(page) {
  return page.evaluate(() => document.querySelectorAll('.stich-flug[data-alt]').length === 0
    && !window.__alt.some((id) => document.querySelector(`#stich .stich-karte.unterwegs[data-karte="${id}"]`)));
}
async function zeitlupe(cdp, rate) { await cdp.send('Animation.setPlaybackRate', { playbackRate: rate }); }

async function shot(page, name, opts = {}) {
  // Nicht in WebKit: Dort fügt Playwright fürs Foto ein Stylesheet ein, das die CSP (zu Recht) ablehnt.
  if (!SHOTS || page.context().browser()?.browserType().name() === 'webkit') return;
  await page.screenshot({ path: `${SHOTS}/${name}.png`, ...opts }).catch(() => {});
}

// Alle sichtbaren Kartenbilder müssen geladen sein.
async function imagesOk(page) {
  return page.evaluate(() => [...document.querySelectorAll('img')].every((i) => i.complete && i.naturalWidth > 0));
}

// Die Seite selbst darf nie scrollen; Formulare und Tisch passen ins Fenster.
async function fits(page) {
  return page.evaluate(() => {
    const d = document.documentElement;
    const main = document.querySelector('main:not([hidden])');
    return d.scrollHeight <= innerHeight + 1 && d.scrollWidth <= innerWidth + 1 && main.scrollHeight <= main.clientHeight + 1;
  });
}

// Namensdialog beim Spielstart ausfüllen.
async function nameDialog(page, name) {
  await page.waitForSelector('#name-dialog[open]');
  await page.fill('#name-eingabe', name);
  await domClick(page.locator('#name-ok'));
}

// Startseite → Hausregeln → Tisch besetzen.
async function toSeating(page) {
  await page.goto(URL_APP);
  await page.waitForSelector('#screen-start:not([hidden])');
  await domClick(page.locator('#start-neu'));
  await nameDialog(page, 'Wirtin');
  await page.waitForSelector('#screen-regeln:not([hidden])');
  await domClick(page.locator('#regeln-weiter'));
  await page.waitForSelector('#screen-besetzen:not([hidden])');
}

// ---------- 1. Ein Gerät ----------
for (const size of [{ name: 'breit', width: 1280, height: 720 }, { name: 'handy', width: 390, height: 844 }]) {
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.name === 'handy' ? 2 : 1 });
  const page = await ctx.newPage();
  // Klänge zählen: jeder erzeugte Ton bzw. jedes Rauschen ist ein Knoten der Web Audio API.
  await page.addInitScript(() => {
    window.__klaenge = 0;
    const AC = window.AudioContext;
    if (!AC) return;
    for (const m of ['createOscillator', 'createBufferSource']) {
      const orig = AC.prototype[m];
      AC.prototype[m] = function (...a) { window.__klaenge++; return orig.apply(this, a); };
    }
  });
  watchErrors(page, `lokal-${size.name}`);
  await page.goto(URL_APP);
  await page.waitForSelector('#screen-start:not([hidden])');
  await page.waitForTimeout(500);
  check(await imagesOk(page), `[${size.name}] Startseite: Kartenbilder geladen`);
  check(await fits(page), `[${size.name}] Startseite passt ohne Scrollen ins Fenster`);
  await shot(page, `${size.name}-1-start`);

  await domClick(page.locator('#start-neu'));
  check(await visible(page, '#name-dialog[open]'), `[${size.name}] Namensdialog erscheint beim Spielstart`);
  await nameDialog(page, '  Kunni ');
  await page.waitForSelector('#screen-regeln:not([hidden])');
  check(await visible(page, '#screen-regeln'), `[${size.name}] „Neues Spiel“ beginnt mit den Hausregeln`);
  // Vorlage mit Geier wählen, Geier-Wert ändern
  await domClick(page.locator('[data-vorlage="geier"]'));
  check(await page.isChecked('#g-geier'), `[${size.name}] Vorlage „Muck, Wenz & Geier“ setzt Geier`);
  check(await page.locator('[data-vorlage="geier"]').evaluate((b) => b.classList.contains('aktiv')),
    `[${size.name}] Gewählte Vorlage ist markiert`);
  check(await page.inputValue('#erhoehen') === 'jedes', `[${size.name}] Erhöhen: Vorgabe „jedes höhere Spiel“`);
  await page.fill('#w-geier-00', '3');
  check(await page.inputValue('#w-geier-01') === '4' && await page.inputValue('#w-geier-22') === '9',
    `[${size.name}] Grundwert +1: die übrigen Geier-Werte wandern mit`);
  check(await page.isDisabled('#w-geier-22') === false, `[${size.name}] Werte-Tabelle: Schwarz-Geier ist einstellbar`);
  await domClick(page.locator('#schwarz-on'));
  check(await page.isDisabled('#w-geier-22'), `[${size.name}] Ohne Schwarz sind die Schwarz-Felder gesperrt`);
  await domClick(page.locator('#schwarz-on'));
  // Handy: Kontra in einer Fragerunde vor der ersten Karte; der Mensch sagt immer „weiter“,
  // nach „alle weiter“ muss der Eichel-Ober-Besitzer ein Spiel wählen.
  if (size.name === 'handy') {
    await page.selectOption('#kontra-bis', 'erste-karte');
    await page.selectOption('#allpass', 'pflicht');
    await page.selectOption('#pflicht', 'frei');
    check(await visible(page, '#pflicht-gleichstand'), `[${size.name}] Pflichtspiel-Varianten erscheinen`);
  }
  await page.waitForTimeout(300);
  check(await imagesOk(page), `[${size.name}] Hausregeln: Trumpfbilder geladen`);
  check(await fits(page), `[${size.name}] Seite mit den Hausregeln scrollt nicht`);
  await shot(page, `${size.name}-2-regeln`, { fullPage: true });
  await domClick(page.locator('#regeln-weiter'));
  await page.waitForSelector('#screen-besetzen:not([hidden])');
  const kurz = await page.textContent('#regel-kurz');
  check(/Geier 3\//.test(kurz), `[${size.name}] Hausregeln werden übernommen: „${kurz.slice(0, 60)}…“`);
  check(await fits(page), `[${size.name}] „Tisch besetzen“ scrollt nicht`);
  await shot(page, `${size.name}-3-besetzen`, { fullPage: true });
  // Vorgabe ist „jeder am eigenen Gerät“; Platztausch gibt es auf einem Gerät.
  check(await page.getAttribute('#modus-host', 'aria-pressed') === 'true', `[${size.name}] Vorgabe: jeder am eigenen Gerät`);
  check(await visible(page, '#tisch-einladung') && await visible(page, '#hand-einladen'), `[${size.name}] Ohne Dienst: Einladen von Hand wird angeboten`);
  await domClick(page.locator('#modus-lokal'));
  // Platz tauschen: Der linke Nachbar wird Partner, und zurück.
  const links = await page.inputValue('#deckel-1 input');
  const partner = await page.inputValue('#deckel-2 input');
  await domClick(page.locator('#deckel-1 .tausch-knopf'));
  check(await page.inputValue('#deckel-2 input') === links && await page.inputValue('#deckel-1 input') === partner, `[${size.name}] „als Partner“ tauscht die Plätze`);
  await domClick(page.locator('#deckel-1 .tausch-knopf'));
  // Spielstärke der Bots: Vorgabe Stammtisch, die Wahl wird gespeichert (auf dem Handy spielen sie gemütlich).
  check(await page.inputValue('#bot-stufe') === 'stammtisch', `[${size.name}] Bots spielen als Vorgabe „wie am Stammtisch“`);
  if (size.name === 'handy') {
    await page.selectOption('#bot-stufe', 'gemuetlich');
    const opt = await page.evaluate(() => JSON.parse(localStorage.getItem('mucken.anzeige.v3')));
    check(opt?.bots === 'gemuetlich', `[${size.name}] Wahl „gemütlich“ wird gespeichert`);
  }

  await domClick(page.locator('#austeilen'));
  await page.waitForSelector('#screen-tisch:not([hidden])');
  await page.waitForTimeout(400);
  await shot(page, `${size.name}-4-ansage`);
  check(await fits(page), `[${size.name}] Spieltisch passt ohne Scrollen ins Fenster`);
  shotTaken = false;
  saidKontra = false;
  const handy = size.name === 'handy';
  let done = await playUntilResult(page, { pickMuck: !handy, sayKontra: handy, shotName: `${size.name}-5-spiel` });
  check(done, `[${size.name}] Ein-Gerät-Runde mit Bots endet mit Abrechnung`);
  if (done) {
    await page.waitForTimeout(2300);
    check(await keineFluege(page), `[${size.name}] Nach der Runde keine Flug-Elemente und keine laufende Stich-Bewegung`);
    check(await statRunden(page) === 1, `[${size.name}] Statistik zählt die erste Runde genau einmal`);
    const text = await page.textContent('#result');
    check(/für .+\d|nicht gewertet/.test(text), `[${size.name}] Abrechnung vorhanden: „${text.trim().slice(0, 70)}…“`);
    check(await imagesOk(page), `[${size.name}] Tisch: Kartenbilder geladen`);
    await shot(page, `${size.name}-6-abrechnung`);
    // Begriffe: Erklärung nur auf Antippen, nächstes Tippen schließt sie.
    check(!(await visible(page, '#begriff-tipp')), `[${size.name}] Keine Erklärung ohne Antippen`);
    await domClick(page.locator('#result .begriff'));
    check(await visible(page, '#begriff-tipp'), `[${size.name}] Begriff erklärt sich beim Antippen`);
    await domClick(page.locator('#result h2'));
    check(!(await visible(page, '#begriff-tipp')), `[${size.name}] Erklärung schließt beim nächsten Tippen`);
    await domClick(page.locator('#naechste-runde'));
    if (saidKontra) {
      check(/Kontra/.test(text), `[${size.name}] Abrechnung zeigt das gegebene Kontra`);
    }
    const done2 = await playUntilResult(page, { sayKontra: handy });
    check(done2, `[${size.name}] Zweite Runde nach „Nächste Runde“ endet ebenfalls`);
    check(!done2 || await statRunden(page) === 2, `[${size.name}] Statistik zählt die zweite Runde`);
    if (handy) {
      // Bis zur ersten Kontra-Frage weiterspielen (die Bots sagen an, der Mensch ist mal Gegner).
      for (let i = 0; i < 8 && !saidKontra; i++) {
        await domClick(page.locator('#naechste-runde'));
        await playUntilResult(page, { sayKontra: true });
        await page.waitForTimeout(2300);
      }
      check(saidKontra, `[${size.name}] Kontra-Frage erscheint für den Gegner und lässt sich beantworten`);
      const log = await page.evaluate(() => document.querySelector('#log').textContent);
      check(!saidKontra || /Kontra!/.test(log), `[${size.name}] Kontra steht im Verlauf`);
      check(sawVorwerfen && vorwerfenSichtbar, `[${size.name}] Vorwerfen: Karte liegt sofort im Stich`);
      const klaenge = await page.evaluate(() => window.__klaenge);
      check(klaenge > 20, `[${size.name}] Klänge werden erzeugt (${klaenge} Tonbausteine)`);
      // Abgeschaltet bleibt es still.
      await domClick(page.locator('#opt-ton'));
      check(!(await page.isChecked('#opt-ton')), `[${size.name}] Klänge lassen sich abschalten`);
      const vorher = await page.evaluate(() => window.__klaenge);
      await domClick(page.locator('#naechste-runde'));
      await playUntilResult(page, {});
      check(await page.evaluate(() => window.__klaenge) === vorher, `[${size.name}] Ohne Klänge wird kein Ton erzeugt`);
      await domClick(page.locator('#opt-ton'));
      console.log(`[${size.name}] Freies Pflichtspiel für den Menschen ${sawPflichtWahl ? 'vorgekommen und gewählt' : 'nicht vorgekommen (Eichel-Ober lag bei Bots)'}`);
    }
  }
  // Partie überlebt das Neuladen der Seite und lässt sich fortsetzen.
  const standVorher = await page.textContent('#stand');
  const statVorher = await statRunden(page);
  await page.reload();
  await page.waitForSelector('#screen-start:not([hidden])');
  check(await visible(page, '#start-fortsetzen'), `[${size.name}] Startseite bietet „Partie fortsetzen“ an`);
  await domClick(page.locator('#start-fortsetzen'));
  await page.waitForSelector('#screen-tisch:not([hidden])');
  await page.waitForTimeout(300);
  check(await page.textContent('#stand') === standVorher, `[${size.name}] Fortgesetzte Partie hat denselben Spielstand`);
  check(await fits(page), `[${size.name}] Fortgesetzter Tisch scrollt nicht`);
  check(await statRunden(page) === statVorher, `[${size.name}] Fortsetzen zählt keine Runde doppelt (${statVorher})`);
  // Ein Spruch erscheint als Sprechblase am eigenen Platz.
  await domClick(page.locator('#spruch-menue summary'));
  await domClick(page.locator('#spruch-liste button').first());
  check(await visible(page, '#platz-0 .sprechblase.spruch'), `[${size.name}] Spruch erscheint am eigenen Platz`);
  await domClick(page.locator('#opt-eck')); // zeichnet den Tisch neu
  check(await visible(page, '#platz-0 .sprechblase.spruch.stehend'), `[${size.name}] Spruch blinkt beim Neuzeichnen nicht erneut auf`);
  await domClick(page.locator('#opt-eck'));
  check(!(await page.locator('#spruch-menue').evaluate((d) => d.open)), `[${size.name}] Spruch-Menü schließt nach der Wahl`);
  await domClick(page.locator('#nav-hilfe'));
  await page.waitForSelector('#screen-hilfe:not([hidden])');
  check(await fits(page), `[${size.name}] Hilfeseite scrollt nicht`);
  await domClick(page.locator('#reiter-quellen'));
  check(await visible(page, '#hilfe-quellen') && !(await visible(page, '#hilfe-grund')), `[${size.name}] Hilfe-Reiter wechseln das Kapitel`);
  // Statistik im eigenen Reiter, mit Zurücksetzen nach Rückfrage.
  check(await statRunden(page) === statVorher, `[${size.name}] Neuzeichnen zählt keine Runde`);
  await domClick(page.locator('#reiter-statistik'));
  const statText = await page.textContent('#hilfe-statistik');
  check(new RegExp(`Runden gespielt${statVorher ?? 0}`).test(statText), `[${size.name}] Statistik-Reiter zeigt ${statVorher} Runden`);
  check(await fits(page), `[${size.name}] Statistik-Reiter scrollt nicht`);
  await shot(page, `${size.name}-7-statistik`);
  page.once('dialog', (d) => d.dismiss());
  await domClick(page.locator('#statistik-loeschen'));
  check(await statRunden(page) === statVorher, `[${size.name}] Abbrechen behält die Statistik`);
  page.once('dialog', (d) => d.accept());
  await domClick(page.locator('#statistik-loeschen'));
  check(await statRunden(page) === null && await visible(page, '#statistik-leer'), `[${size.name}] Statistik lässt sich zurücksetzen`);
  await domClick(page.locator('#reiter-quellen'));
  await shot(page, `${size.name}-7-hilfe`);
  // Schnell losspielen: Name bestätigen, sofort am Tisch gegen drei Bots.
  await page.goto(URL_APP);
  await page.waitForSelector('#screen-start:not([hidden])');
  await domClick(page.locator('#start-schnell'));
  await page.waitForSelector('#name-dialog[open]');
  check(await page.inputValue('#name-eingabe') === 'Kunni', `[${size.name}] Namensdialog merkt sich den Namen`);
  await domClick(page.locator('#name-ok'));
  await page.waitForSelector('#screen-tisch:not([hidden])');
  check(await page.textContent('#platz-0 .deckel-name') === 'Kunni', `[${size.name}] Schnell losspielen setzt sich mit eigenem Namen an den Tisch`);
  check(!(await visible(page, '#chat-teil')), `[${size.name}] Kein Chat an einem Gerät`);
  check(await page.locator('.tipp').count() === 0, `[${size.name}] Ohne Übungsrunde keine Tipps`);
  // Übungsrunde aus der Hilfe: Tipps erscheinen, Tastatur spielt Karten, Bildschirmleser hören mit.
  await domClick(page.locator('#nav-hilfe'));
  await page.waitForSelector('#screen-hilfe:not([hidden])');
  page.once('dialog', (d) => d.accept());
  await domClick(page.locator('#uebungsrunde'));
  await nameDialog(page, 'Kunni');
  await page.waitForSelector('#screen-tisch:not([hidden])');
  await page.waitForSelector('.tipp', { timeout: 20000 })
    .then(() => check(true, `[${size.name}] Übungsrunde zeigt einen Tipp`))
    .catch(() => check(false, `[${size.name}] Übungsrunde zeigt keinen Tipp`));
  let gespielt = false;
  for (let i = 0; i < 200 && !gespielt; i++) {
    const erlaubt = await page.evaluate(() => [...document.querySelectorAll('#hand .karte-knopf')].findIndex((b) => b.classList.contains('erlaubt')));
    if (erlaubt >= 0 && erlaubt < 6) {
      const vorher = await page.locator('#hand .karte-knopf').count();
      await page.locator('body').press(String(erlaubt + 1));
      await page.waitForTimeout(300);
      gespielt = (await page.locator('#hand .karte-knopf').count()) === vorher - 1;
      check(gespielt, `[${size.name}] Zifferntaste spielt die Karte`);
      break;
    }
    if (await visible(page, '#ansage:not([hidden]) .brett.weiter')) await page.locator('body').press('w');
    else if (await visible(page, '#ansage:not([hidden]) .brett')) await domClick(page.locator('#ansage .brett').first());
    if (await visible(page, '#result:not([hidden])')) await domClick(page.locator('#naechste-runde'));
    await page.waitForTimeout(150);
  }
  check(gespielt, `[${size.name}] Mit der Tastatur gespielt`);
  await page.waitForFunction(() => document.querySelector('#sr-ansage').textContent.length > 3, null, { timeout: 10000 })
    .then(() => check(true, `[${size.name}] Bildschirmleser-Ansage der gespielten Karten`))
    .catch(() => check(false, `[${size.name}] Keine Bildschirmleser-Ansage`));
  await ctx.close();
}

// ---------- 1b. Sprache ----------
{
  const ctx = await browser.newContext({ locale: 'de-DE' });
  const page = await ctx.newPage();
  watchErrors(page, 'sprache');
  await page.goto(URL_APP);
  await page.waitForSelector('#screen-start:not([hidden])');
  const fehlt = await page.evaluate(async () => (await import('/js/seite-sprache.js')).fehlendeTexte());
  check(fehlt.length === 0, `Jeder feste Seitentext hat eine englische Fassung (${fehlt.slice(0, 5).join(' | ')})`);
  check(!(await visible(page, '#sprach-dialog[open]')), 'Deutscher Browser: keine Sprachabfrage');
  await domClick(page.locator('#nav-sprache'));
  check(await page.evaluate(() => document.documentElement.lang) === 'en' && (await page.textContent('#start-neu')).trim() === 'New game', 'Flagge schaltet auf Englisch');
  await page.reload();
  await page.waitForSelector('#screen-start:not([hidden])');
  check((await page.textContent('#start-neu')).trim() === 'New game', 'Englisch bleibt nach dem Neuladen');
  await domClick(page.locator('#nav-sprache'));
  check((await page.textContent('#start-neu')).trim() === 'Neues Spiel', 'Flagge schaltet zurück auf Deutsch');
  await ctx.close();
  const ctxEn = await browser.newContext({ locale: 'en-GB' });
  const en = await ctxEn.newPage();
  watchErrors(en, 'sprache-en');
  await en.goto(URL_APP);
  check(await en.waitForSelector('#sprach-dialog[open]', { timeout: 5000 }).then(() => true, () => false), 'Englischer Browser: Sprachabfrage mit Flaggen');
  await ctxEn.close();
}

// ---------- 2. Host und Gast über WebRTC ----------
// Der Rauchtest läuft ohne Vermittlungsdienst: Einladen von Hand mit Antwortcode. Die Person landet
// im Wartebereich, der Gastgeber setzt sie (der Weg über den Dienst steht in tests/vermittlung-e2e.mjs).
async function handVerbinden(host, gast, name, { pruefen = false } = {}) {
  await domClick(host.locator('#hand-einladen'));
  await host.waitForFunction(() => !document.querySelector('#einladung').hidden && document.querySelector('#invite-code').value.length > 100, null, { timeout: 20000 });
  const offer = await host.inputValue('#invite-code');
  if (pruefen) {
    await domClick(host.locator('#invite-qr'));
    check(await visible(host, '#qr-bild svg path'), 'QR-Code der Einladung wird angezeigt');
    check(await fits(host), 'QR-Ansicht scrollt nicht');
    await domClick(host.locator('#qr-zu'));
    check(!(await visible(host, '#qr-ansicht')), 'QR-Ansicht schließt');
    const stunImLink = await host.evaluate(async (l) => (await (await import('/js/net.js')).fromCode(l, 'offer')).stun, offer);
    check(stunImLink === 'stun:stun.cloudflare.com:3478', `Einladung bringt den voreingestellten STUN-Server mit (${stunImLink})`);
    check(offer.startsWith(`${URL_APP}#einladung=z`) && offer.length > 100, `Gepackter Einladungslink erzeugt (${offer.length} Zeichen)`);
  }
  await gast.goto(offer);
  await gast.waitForSelector('#screen-beitreten:not([hidden])');
  if (pruefen) {
    check((await gast.inputValue('#offer-code')).length > 100, 'Einladungslink füllt den Code beim Gast aus');
    check(!gast.url().includes('#'), 'Code wird aus der Adresse entfernt');
  }
  if (name !== null) await gast.fill('#gast-name', name);
  await domClick(gast.locator('#guest-answer'));
  await gast.waitForFunction(() => document.querySelector('#guest-answer-out').value.length > 100, null, { timeout: 20000 });
  const answer = await gast.inputValue('#guest-answer-out');
  if (pruefen) {
    check(await visible(gast, '#beitritt-antwort'), 'Antwortcode ist für den Gast sichtbar');
    check(answer.startsWith('z'), `Antwortcode ist gepackt (${answer.length} Zeichen)`);
  }
  await host.fill('#answer-code', answer);
  await domClick(host.locator('#answer-apply'));
}

// Wartet, bis die Person im Wartebereich (bzw. bei den Zuschauern) erscheint.
const imWartebereich = (host, name) => host.waitForFunction((n) => [...document.querySelectorAll('#leute-reihen .leute-chip')].some((c) => c.textContent === n), name, { timeout: 20000 }).then(() => true, () => false);

// Platz über den Bierdeckel („Jemand setzen …“) vergeben.
async function platzGeben(host, platz, name) {
  await domClick(host.locator(`#deckel-${platz} .einladen-knopf`));
  await host.waitForSelector('#frage-dialog[open]');
  await domClick(host.locator('#frage-knoepfe button', { hasText: name }));
  return host.waitForFunction(({ p, n }) => document.querySelector(`#deckel-${p} .deckel-name`)?.textContent === n
    && /✓ da/.test(document.querySelector(`#deckel-${p} .deckel-status`)?.textContent ?? ''), { p: platz, n: name }, { timeout: 20000 }).then(() => true, () => false);
}

// Gastgeber (unten) und Gast (links) verbinden und austeilen.
async function connectPair({ hostBrowser = browser, guestBrowser = browser, label = '', pruefen = false } = {}) {
  const hostCtx = await hostBrowser.newContext({ locale: 'de-DE' });
  const guestCtx = await guestBrowser.newContext({ locale: 'de-DE' });
  const host = await hostCtx.newPage();
  const guest = await guestCtx.newPage();
  watchErrors(host, `host${label}`);
  watchErrors(guest, `gast${label}`);
  await toSeating(host);
  await handVerbinden(host, guest, '  Gretl\u0007 aus Hof  ', { pruefen });
  const wartet = await imWartebereich(host, 'Gretl aus Hof');
  check(wartet, `${label}Gast kommt bereinigt im Wartebereich an`);
  if (pruefen) {
    await guest.waitForFunction(() => /Wartebereich|wartest|setzt/i.test(document.querySelector('#guest-status').textContent), null, { timeout: 10000 })
      .then(() => check(true, 'Gast erfährt, dass er im Wartebereich ist'))
      .catch(async () => check(false, `Gast erfährt nichts vom Wartebereich („${await guest.textContent('#guest-status')}“)`));
    check(await visible(guest, '#screen-beitreten'), 'Gast bleibt bis zum Austeilen auf der Beitrittsseite');
    check(await fits(host), '„Tisch besetzen“ mit Wartebereich scrollt nicht');
    await shot(host, 'host-wartebereich', { fullPage: true });
  }
  const sitzt = await platzGeben(host, 1, 'Gretl aus Hof');
  check(sitzt, `${label}Gastgeber setzt den Gast auf den Platz links`);
  if (pruefen) {
    check(await host.locator('#leute-reihen .leute-chip').count() === 0, 'Gesetzter Gast verschwindet aus dem Wartebereich');
    await shot(host, 'host-besetzen', { fullPage: true });
  }
  await domClick(host.locator('#austeilen'));
  await host.waitForSelector('#screen-tisch:not([hidden])');
  await guest.waitForSelector('#screen-tisch:not([hidden])', { timeout: 20000 });
  check(true, `${label}Gast sieht den Tisch nach dem Austeilen`);
  return { hostCtx, guestCtx, host, guest };
}

// Gast lädt die Seite neu: Der Gastgeber hält den Platz, lädt von Hand neu ein, das Gerät kommt
// an seinem Ausweis erkannt ohne Rückfrage auf seinen Platz zurück.
async function wiederverbinden(host, guest, label) {
  const dialoge = [];
  const merke = (d) => { dialoge.push(d.message()); d.dismiss().catch(() => {}); };
  host.on('dialog', merke);
  // Erst fertig austeilen lassen; bis zum ersten Ausspielen bleibt die Hand bei sechs Karten.
  await guest.waitForFunction(() => document.querySelectorAll('#hand .karte-knopf').length === 6, null, { timeout: 20000 }).catch(() => {});
  const handVorher = await guest.locator('#hand .karte-knopf').count();
  const ausweis = await guest.evaluate(() => JSON.parse(localStorage.getItem('mucken.ausweis.v1') ?? 'null'));
  check(!!ausweis, `${label}Gast hat einen Geräte-Ausweis gespeichert`);
  await guest.reload();
  await guest.waitForSelector('#screen-start:not([hidden]), #screen-beitreten:not([hidden])');
  const wegDa = await host.waitForSelector('#platz-1 .weg-schild', { timeout: 30000 }).then(() => true).catch(() => false);
  check(wegDa, `${label}Gastgeber hält den Platz frei`);
  if (!wegDa) { host.off('dialog', merke); return false; }
  check(/^weg · \d:\d\d$/.test((await host.textContent('#platz-1 .weg-zeile')).trim()), `${label}Restzeit am Bierdeckel`);
  check(!/Ein Bot übernimmt/.test(await host.textContent('#log')), `${label}Kein Bot springt sofort ein`);
  // Ohne Dienst: über „Leute“ zum Einladen von Hand.
  await domClick(host.locator('#zeige-leute'));
  await host.waitForSelector('#leute-dialog[open]');
  check(/weg/.test(await host.textContent('#leute-liste')), `${label}Leute-Liste zeigt den Gast als weg`);
  await domClick(host.locator('#leute-hand'));
  await host.waitForSelector('#screen-besetzen:not([hidden])', { timeout: 20000 });
  await handVerbinden(host, guest, null);
  const zurueck = await host.waitForFunction(() => /ist wieder da/.test(document.querySelector('#log').textContent), null, { timeout: 20000 }).then(() => true).catch(() => false);
  check(zurueck, `${label}Gast ist nach dem Neuladen wieder auf seinem Platz`);
  check(dialoge.length === 0, `${label}Mit Ausweis keine Rückfrage beim Gastgeber (${dialoge.length})`);
  await domClick(host.locator('#austeilen')); // „Zurück an den Tisch“
  await host.waitForSelector('#screen-tisch:not([hidden])');
  const tisch = await guest.waitForSelector('#screen-tisch:not([hidden])', { timeout: 20000 }).then(() => true).catch(() => false);
  await guest.waitForFunction((n) => document.querySelectorAll('#hand .karte-knopf').length === n, handVorher, { timeout: 15000 }).catch(() => {});
  const handNachher = await guest.locator('#hand .karte-knopf').count();
  check(tisch && handNachher === handVorher && handNachher > 0, `${label}Gast sieht wieder seine Hand (${handVorher} → ${handNachher} Karten)`);
  check(!(await visible(host, '#platz-1 .weg-schild')), `${label}Hinweis am Bierdeckel verschwindet`);
  host.off('dialog', merke);
  return zurueck && tisch;
}

{
  const { hostCtx, guestCtx, host, guest } = await connectPair({ pruefen: true });
  // Spruch des Gastes geht über den Gastgeber an alle.
  await domClick(guest.locator('#spruch-menue summary'));
  await domClick(guest.locator('#spruch-liste button').nth(1));
  await host.waitForSelector('#platz-1 .sprechblase.spruch', { timeout: 5000 })
    .then(() => check(true, 'Gastgeber sieht den Spruch des Gastes'))
    .catch(() => check(false, 'Gastgeber sieht den Spruch des Gastes nicht'));
  await guest.waitForSelector('#platz-0 .sprechblase.spruch', { timeout: 5000 })
    .then(() => check(true, 'Gast sieht den eigenen Spruch nach dem Rückweg'))
    .catch(() => check(false, 'Gast sieht den eigenen Spruch nicht'));
  // Chat: freier Text, nur als Text angezeigt, gesäubert.
  await domClick(guest.locator('#spruch-menue summary'));
  check(await visible(guest, '#chat-teil'), 'Gast hat einen Chat');
  await guest.fill('#chat-eingabe', 'Servus <b>Wirt</b>\u202e!');
  await domClick(guest.locator('#chat-senden'));
  await host.waitForFunction(() => /Servus <b>Wirt<\/b> !/.test(document.querySelector('#chat-verlauf').textContent), null, { timeout: 5000 })
    .then(() => check(true, 'Gastgeber bekommt die Chat-Zeile als reinen Text'))
    .catch(() => check(false, 'Chat-Zeile kommt beim Gastgeber nicht an'));
  check(await host.locator('#chat-verlauf b').count() === 1, 'Chat erzeugt kein HTML aus dem Text');
  check(await host.evaluate(() => document.querySelector('#spruch-knopf').classList.contains('ungelesen')), 'Ungelesene Nachricht wird am Knopf markiert');
  await domClick(host.locator('#spruch-menue summary'));
  await host.fill('#chat-eingabe', 'Griaß di');
  await host.press('#chat-eingabe', 'Enter');
  await guest.waitForFunction(() => /Griaß di/.test(document.querySelector('#chat-verlauf').textContent), null, { timeout: 5000 })
    .then(() => check(true, 'Gast bekommt die Chat-Zeile des Gastgebers'))
    .catch(() => check(false, 'Chat-Zeile des Gastgebers kommt nicht an'));
  await domClick(host.locator('#spruch-menue summary'));
  await domClick(guest.locator('#spruch-menue summary'));
  // Leute-Liste beim Gast: alle vier Plätze, der Gastgeber mit Schlüssel, der Gast als „du“.
  check(await visible(guest, '#zeige-leute'), 'Gast hat den Knopf „Leute“');
  await domClick(guest.locator('#zeige-leute'));
  await guest.waitForSelector('#leute-dialog[open]');
  const liste = await guest.textContent('#leute-liste');
  check(/🔑 Wirtin/.test(liste) && /Gretl aus Hof \(du\)/.test(liste), `Leute-Liste beim Gast nennt Gastgeber und „du“ (${liste.slice(0, 80)})`);
  check(await fits(guest), 'Leute-Liste scrollt die Seite nicht');
  await shot(guest, 'gast-leute');
  await domClick(guest.locator('#leute-zu'));
  const playing = await Promise.all([playUntilResult(host, { maxSteps: 1500 }), playUntilResult(guest, { maxSteps: 1500 })]);
  check(playing[0], 'Gastgeber sieht die Abrechnung der Mehrgeräte-Runde');
  check(playing[1], 'Gast sieht die Abrechnung der Mehrgeräte-Runde');
  await guest.waitForTimeout(2300);
  check(await keineFluege(host) && await keineFluege(guest), 'Mehrgerät: nach der Runde keine Flug-Elemente');
  await shot(guest, 'gast-abrechnung');
  await hostCtx.close();
  await guestCtx.close();
}

// ---------- 3. Gast bricht ab: Bot übernimmt, Partie läuft weiter ----------
{
  const { hostCtx, guestCtx, host } = await connectPair({ label: '[Abbruch] ' });
  await guestCtx.close();
  await host.waitForSelector('#platz-1 .weg-schild', { timeout: 30000 })
    .then(() => check(true, 'Gastgeber meldet den Abbruch und hält den Platz frei'))
    .catch(() => check(false, 'Gastgeber meldet den Abbruch nicht'));
  check(/frei/.test(await host.textContent('#log')), 'Verlauf nennt den frei gehaltenen Platz');
  check(await fits(host), 'Tisch mit Abbruch-Hinweis scrollt nicht');
  await shot(host, 'host-platz-frei');
  await domClick(host.locator('#platz-1 .weg-knopf', { hasText: 'Bot' }));
  await host.waitForFunction(() => /Ein Bot übernimmt/.test(document.querySelector('#log').textContent), null, { timeout: 5000 })
    .then(() => check(true, 'Auf Knopfdruck übernimmt ein Bot'))
    .catch(() => check(false, 'Bot übernimmt nicht'));
  const finished = await playUntilResult(host, { maxSteps: 1500 });
  check(finished, 'Partie endet trotz Abbruch eines Gastes');
  await hostCtx.close();
}

// ---------- 3b. Fremdes Gerät: Wartebereich statt fremdem Platz; Bot-Platz mitten in der Runde ----------
{
  const { hostCtx, guestCtx, host, guest } = await connectPair({ label: '[Fremd] ' });
  await guest.waitForSelector('#hand .karte-knopf', { timeout: 20000 });
  await guestCtx.close();
  await host.waitForSelector('#platz-1 .weg-schild', { timeout: 30000 });
  const fremdCtx = await browser.newContext({ locale: 'de-DE' });
  const fremd = await fremdCtx.newPage();
  watchErrors(fremd, 'fremd');
  await domClick(host.locator('#zeige-leute'));
  await host.waitForSelector('#leute-dialog[open]');
  await domClick(host.locator('#leute-hand'));
  await host.waitForSelector('#screen-besetzen:not([hidden])', { timeout: 20000 });
  await handVerbinden(host, fremd, 'Fremder');
  check(await imWartebereich(host, 'Fremder'), 'Fremdes Gerät landet im Wartebereich, nicht auf dem frei gehaltenen Platz');
  check(await fremd.locator('#hand .karte').count() === 0, 'Fremdes Gerät sieht keine Karten');
  // Mitten in der Runde: Der frei gehaltene Platz ist tabu, ein Bot-Platz darf vergeben werden.
  await domClick(host.locator('#leute-reihen .leute-chip', { hasText: 'Fremder' }));
  await host.waitForSelector('#frage-dialog[open]');
  const wahl = await host.locator('#frage-knoepfe button').allTextContents();
  check(!wahl.some((t) => /Platz links/.test(t)) && wahl.some((t) => /Platz rechts/.test(t)), `Mitten in der Runde nur Bot-Plätze zur Wahl (${wahl.join(' | ')})`);
  await domClick(host.locator('#frage-knoepfe button', { hasText: 'Platz rechts' }));
  await fremd.waitForSelector('#screen-tisch:not([hidden])', { timeout: 20000 })
    .then(() => check(true, 'Auf den Bot-Platz gesetzt: sieht sofort den Tisch'))
    .catch(() => check(false, 'Auf den Bot-Platz gesetzt: kein Tisch'));
  check(await fremd.textContent('#platz-0 .deckel-name') === 'Fremder', 'Übernimmt den Platz mitten in der Runde');
  await domClick(host.locator('#austeilen')); // „Zurück an den Tisch“
  await host.waitForSelector('#screen-tisch:not([hidden])');
  await domClick(host.locator('#platz-1 .weg-knopf', { hasText: 'Bot' }));
  const fertig = await Promise.all([playUntilResult(host, { maxSteps: 1500 }), playUntilResult(fremd, { maxSteps: 1500 })]);
  check(fertig[0] && fertig[1], 'Runde mit dem mitten drin Gesetzten endet bei beiden');
  await fremdCtx.close();
  await hostCtx.close();
}

// ---------- 3c. Wiedereinstieg nach Neuladen, ICE-Neustart ----------
{
  const { hostCtx, guestCtx, host, guest } = await connectPair({ label: '[Wieder] ' });
  await guest.waitForSelector('#hand .karte-knopf', { timeout: 20000 });
  await wiederverbinden(host, guest, '');
  // ICE-Neustart über den bestehenden Datenkanal (wie bei einem kurzen Aussetzer).
  const neustart = await host.evaluate(async () => {
    const { state } = await import('/js/ui-basis.js');
    const vid = state.leute.get(state.sitz[1]).vid;
    const pc = state.host.peers.get(vid).pc;
    const vorher = /a=ice-ufrag:(\S+)/.exec(pc.remoteDescription.sdp)[1];
    const ok = await state.host.iceNeustart(vid);
    const nachher = /a=ice-ufrag:(\S+)/.exec(pc.remoteDescription.sdp)[1];
    return { ok, neu: vorher !== nachher };
  });
  check(neustart.ok && neustart.neu, `ICE-Neustart ohne Code-Austausch (beantwortet: ${neustart.ok}, neue Zugangsdaten: ${neustart.neu})`);
  await domClick(guest.locator('#spruch-menue summary'));
  await guest.fill('#chat-eingabe', 'nach dem Neustart');
  await domClick(guest.locator('#chat-senden'));
  await host.waitForFunction(() => /nach dem Neustart/.test(document.querySelector('#chat-verlauf').textContent), null, { timeout: 10000 })
    .then(() => check(true, 'Datenkanal läuft nach dem ICE-Neustart weiter'))
    .catch(() => check(false, 'Datenkanal hängt nach dem ICE-Neustart'));
  await domClick(guest.locator('#spruch-menue summary'));
  const fertig = await Promise.all([playUntilResult(host, { maxSteps: 1500 }), playUntilResult(guest, { maxSteps: 1500 })]);
  check(fertig[0] && fertig[1], 'Runde nach dem Wiedereinstieg endet bei beiden');
  await hostCtx.close();
  await guestCtx.close();
}

// ---------- 4. Zuschauer, Umsetzen zwischen den Runden, Paarwechsel ----------
{
  const ctxs = await Promise.all([browser.newContext({ locale: 'de-DE' }), browser.newContext({ locale: 'de-DE' }), browser.newContext({ locale: 'de-DE' })]);
  const [host, gast, opa] = await Promise.all(ctxs.map((c) => c.newPage()));
  watchErrors(host, 'host4');
  watchErrors(gast, 'gast4');
  watchErrors(opa, 'zuschauer');
  await toSeating(host);
  await handVerbinden(host, gast, 'Bärbel');
  await imWartebereich(host, 'Bärbel');
  check(await platzGeben(host, 2, 'Bärbel'), 'Gast sitzt als Partner (gegenüber)');
  await handVerbinden(host, opa, 'Opa');
  check(await imWartebereich(host, 'Opa'), 'Zweite Person wartet im Wartebereich');
  // Opa schaut zu.
  await domClick(host.locator('#leute-reihen .leute-chip', { hasText: 'Opa' }));
  await host.waitForSelector('#frage-dialog[open]');
  await domClick(host.locator('#frage-knoepfe button', { hasText: 'Zuschauen lassen' }));
  await host.waitForFunction(() => /Zuschauer:.*Opa/.test(document.querySelector('#leute-reihen').textContent), null, { timeout: 5000 })
    .then(() => check(true, 'Zuschauer steht in der Zuschauer-Reihe'))
    .catch(() => check(false, 'Zuschauer fehlt in der Zuschauer-Reihe'));
  check(await fits(host), '„Tisch besetzen“ mit Zuschauer scrollt nicht');
  await domClick(host.locator('#austeilen'));
  await Promise.all([gast, opa].map((p) => p.waitForSelector('#screen-tisch:not([hidden])', { timeout: 20000 })));
  check(await host.textContent('#platz-2 .deckel-name') === 'Bärbel' && await gast.textContent('#platz-0 .deckel-name') === 'Bärbel', 'Gast spielt auf dem gesetzten Platz');
  await opa.waitForTimeout(500);
  check(await opa.locator('#hand .karte').count() === 0 && /Du schaust zu/.test(await opa.textContent('#hand')), 'Zuschauer sieht keine Handkarten');
  check(!(await visible(opa, '#ansage button')), 'Zuschauer kann nicht ansagen');
  // Links auf der Tafel: alle am Tisch, Zuschauer; antippen öffnet die Leute-Liste.
  const tafelH = await host.textContent('#stand-leute');
  const tafelG = await gast.textContent('#stand-leute');
  check(/Am Tisch: 🔑 Wirtin, Bärbel \+ 2 Bots/.test(tafelH) && /Zuschauer: Opa/.test(tafelH), `Tafel des Gastgebers listet alle (${tafelH})`);
  check(/Bärbel \(du\)/.test(tafelG) && /Zuschauer: Opa/.test(tafelG), `Tafel des Gastes listet alle (${tafelG})`);
  check(await host.evaluate(() => document.querySelector('#stand-leute').getBoundingClientRect().bottom <= document.querySelector('#stand').getBoundingClientRect().bottom + 1), 'Tafel-Liste ist ganz zu sehen (1280×720)');
  await domClick(gast.locator('#stand-leute button'));
  check(await visible(gast, '#leute-dialog[open]'), 'Antippen der Tafel-Liste öffnet „Leute“');
  await shot(host, 'host-tafel-leute');
  await domClick(gast.locator('#leute-zu'));
  const fertig = await Promise.all([playUntilResult(host, { maxSteps: 1500 }), playUntilResult(gast, { maxSteps: 1500 })]);
  check(fertig[0] && fertig[1], 'Runde mit Zuschauer endet');
  await opa.waitForSelector('#result:not([hidden])', { timeout: 15000 })
    .then(() => check(true, 'Zuschauer sieht die Abrechnung'))
    .catch(() => check(false, 'Zuschauer sieht keine Abrechnung'));
  await opa.waitForTimeout(500);
  const [rH, rG, rZ] = await Promise.all([host, gast, opa].map(statRunden));
  check(rH === 1 && rG === 1 && rZ === null, `Statistik: Gastgeber und Gast zählen die Runde, der Zuschauer nicht (${rH}/${rG}/${rZ})`);
  // In der Abrechnung umsetzen: Opa bekommt den Bot-Platz rechts, Bärbel wechselt nach links (Paarwechsel).
  const standVorher = await host.evaluate(async () => (await import('/js/ui-basis.js')).state.game.scores.slice());
  await domClick(host.locator('#zeige-leute'));
  await host.waitForSelector('#leute-dialog[open]');
  await domClick(host.locator('#leute-liste .leute-knopf', { hasText: 'Opa' }));
  await host.waitForSelector('#frage-dialog[open]');
  await domClick(host.locator('#frage-knoepfe button', { hasText: 'Platz rechts' }));
  await host.waitForFunction(() => !document.querySelector('#frage-dialog').open, null, { timeout: 5000 });
  await domClick(host.locator('#leute-liste .leute-knopf', { hasText: 'Bärbel' }));
  await host.waitForSelector('#frage-dialog[open]');
  await domClick(host.locator('#frage-knoepfe button', { hasText: 'Platz links' }));
  const gefragt = await host.waitForFunction(() => document.querySelector('#frage-dialog').open && /Paare/.test(document.querySelector('#frage-titel').textContent), null, { timeout: 5000 }).then(() => true, () => false);
  check(gefragt, 'Paarwechsel: Gastgeber wird nach dem Stand gefragt');
  if (gefragt) await domClick(host.locator('#frage-knoepfe button', { hasText: 'Stand behalten' }));
  await domClick(host.locator('#leute-zu'));
  const sitz = await host.evaluate(async () => {
    const { state } = await import('/js/ui-basis.js');
    return { namen: state.names.slice(), stand: state.game.scores.slice() };
  });
  check(sitz.namen[1] === 'Bärbel' && sitz.namen[3] === 'Opa', `Umsetzen in der Abrechnung (${sitz.namen.join(', ')})`);
  check(JSON.stringify(sitz.stand) === JSON.stringify(standVorher), 'Stand bleibt beim Paarwechsel auf Wunsch erhalten');
  await opa.waitForFunction(() => /Opa/.test(document.querySelector('#platz-0 .deckel-name')?.textContent ?? ''), null, { timeout: 10000 })
    .then(() => check(true, 'Zuschauer sitzt jetzt selbst am Tisch'))
    .catch(() => check(false, 'Zuschauer sitzt nicht am neuen Platz'));
  await domClick(host.locator('#naechste-runde'));
  await Promise.all([host, gast, opa].map((p) => p.waitForSelector('#result', { state: 'hidden', timeout: 20000 }).catch(() => {})));
  const zwei = await Promise.all([playUntilResult(host, { maxSteps: 1500 }), playUntilResult(gast, { maxSteps: 1500 }), playUntilResult(opa, { maxSteps: 1500 })]);
  check(zwei.every(Boolean), 'Zweite Runde nach dem Umsetzen endet bei allen');
  for (const c of ctxs) await c.close();
}

// ---------- 5. Bewegung am Tisch ----------
{
  const A = '/mess';
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  watchErrors(page, 'anim');
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Animation.enable');
  await page.goto(URL_APP);
  await page.waitForSelector('#screen-start:not([hidden])');
  await domClick(page.locator('#start-schnell'));
  await nameDialog(page, 'Kunni');
  await page.waitForSelector('#screen-tisch:not([hidden])');
  let eigeneGesehen = false; let fremdeGesehen = false; let sweepGesehen = false; let hilfeGetestet = false; let neuGezeichnet = false;
  let flugMax = 0;
  for (let i = 0; i < 900; i++) {
    if (await visible(page, '#result:not([hidden])')) break;
    const ansage = page.locator('#ansage:not([hidden]) button');
    if (await ansage.count()) {
      const labels = await ansage.allTextContents();
      const pick = labels.find((l) => /^(Gut|Bassd scho|Weiter)$/.test(l)) ?? labels[0];
      await domClick(ansage.filter({ hasText: new RegExp(`^${pick}$`) }));
      await page.waitForTimeout(100);
      continue;
    }
    const z = await page.evaluate(() => ({ f: document.querySelectorAll('.stich-flug').length, s: document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('#stich')).length }));
    flugMax = Math.max(flugMax, z.f);
    if (z.f && !fremdeGesehen) {
      fremdeGesehen = true;
      await zeitlupe(cdp, 0.05);
      await page.screenshot({ path: `${A}/anim-1-fremde-karte.png` });
      await zeitlupe(cdp, 1);
    }
    if (z.s && !sweepGesehen) {
      sweepGesehen = true;
      await zeitlupe(cdp, 0.05);
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${A}/anim-3-einsammeln.png` });
      await zeitlupe(cdp, 1);
    }
    const legal = page.locator('#hand .karte-knopf.erlaubt');
    if (await legal.count()) {
      if (!eigeneGesehen) {
        eigeneGesehen = true;
        await zeitlupe(cdp, 0.05);
        await domClick(legal);
        check(await page.locator('.stich-flug').count() >= 1, 'Eigene Karte fliegt (Kopie unterwegs)');
        await page.waitForTimeout(1500);
        await page.screenshot({ path: `${A}/anim-2-eigene-karte.png` });
        await zeitlupe(cdp, 1);
        await page.waitForTimeout(500);
      } else if (!neuGezeichnet) {
        // Neuzeichnen mitten im Flug (Anzeige-Option), dann muss alles sauber ankommen.
        neuGezeichnet = true;
        await domClick(legal);
        await markiereFluege(page);
        await domClick(page.locator('#opt-eck'));
        await domClick(page.locator('#opt-eck'));
        check(await page.evaluate(() => window.__alt.every((id) => document.querySelector(`#stich .stich-karte[data-karte="${id}"]`)?.classList.contains('unterwegs'))), 'Neuzeichnen im Flug: Karte bleibt bis zur Ankunft verborgen');
        await page.waitForTimeout(500);
        check(await markierteAngekommen(page), 'Neuzeichnen im Flug: nach der Ankunft nichts übrig');
      } else if (!hilfeGetestet) {
        hilfeGetestet = true;
        await domClick(legal);
        await domClick(page.locator('#nav-hilfe'));
        await page.waitForTimeout(600);
        check(await page.locator('.stich-flug').count() === 0 || !(await page.locator('.stich-flug').first().isVisible()), 'Hilfe mitten im Flug: keine sichtbaren Flug-Elemente');
        await page.waitForTimeout(400);
        check(await page.locator('.stich-flug').count() === 0, 'Hilfe: Flug-Kopien sind entfernt');
        await domClick(page.locator('#nav-tisch'));
        await page.waitForTimeout(100);
        check(await page.locator('#stich .stich-karte.unterwegs').count() === 0, 'Zurück am Tisch: alle Stichkarten sichtbar');
      } else await domClick(legal);
      continue;
    }
    await page.waitForTimeout(40);
  }
  check(eigeneGesehen && fremdeGesehen && sweepGesehen, `Bewegung gesehen: eigene ${eigeneGesehen}, fremde ${fremdeGesehen}, Einsammeln ${sweepGesehen} (höchstens ${flugMax} gleichzeitig)`);
  await page.waitForTimeout(2300);
  check(await keineFluege(page), 'Schnell-Partie: nach der Runde nichts übrig');
  // Fenstergröße ändern mitten im Spiel und Partie beenden während einer Bewegung.
  await domClick(page.locator('#naechste-runde'));
  for (let i = 0; i < 300; i++) {
    if (await page.locator('.stich-flug').count()) {
      await markiereFluege(page);
      await page.setViewportSize({ width: 844, height: 390 });
      await page.waitForTimeout(500);
      check(await markierteAngekommen(page), 'Fenstergröße geändert im Flug: nichts übrig');
      break;
    }
    const ansage = page.locator('#ansage:not([hidden]) button');
    if (await ansage.count()) { const l = await ansage.allTextContents(); await domClick(ansage.filter({ hasText: new RegExp(`^${l.find((x) => /^(Gut|Bassd scho|Weiter)$/.test(x)) ?? l[0]}$`) })); }
    const legal = page.locator('#hand .karte-knopf.erlaubt');
    if (await legal.count()) await domClick(legal);
    await page.waitForTimeout(60);
  }
  for (let i = 0; i < 300; i++) {
    const legal = page.locator('#hand .karte-knopf.erlaubt');
    if (await legal.count()) {
      await domClick(legal);
      page.once('dialog', (d) => d.accept());
      await domClick(page.locator('#leave'));
      await page.waitForTimeout(600);
      check(await keineFluege(page), 'Partie verlassen im Flug: nichts übrig');
      break;
    }
    const ansage = page.locator('#ansage:not([hidden]) button');
    if (await ansage.count()) { const l = await ansage.allTextContents(); await domClick(ansage.filter({ hasText: new RegExp(`^${l.find((x) => /^(Gut|Bassd scho|Weiter)$/.test(x)) ?? l[0]}$`) })); }
    await page.waitForTimeout(60);
  }
  await ctx.close();
  // Bewegung reduzieren: keine Flug-Kopien, Stich verschwindet trotzdem.
  const rctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
  const rp = await rctx.newPage();
  watchErrors(rp, 'anim-reduziert');
  await rp.addInitScript(() => {
    window.__flug = 0;
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList?.contains('stich-flug')) window.__flug++; })
      .observe(document, { childList: true, subtree: true });
  });
  await rp.goto(URL_APP);
  await domClick(rp.locator('#start-schnell'));
  await nameDialog(rp, 'Kunni');
  await rp.waitForSelector('#screen-tisch:not([hidden])');
  const ok = await playUntilResult(rp, { maxSteps: 900 });
  await rp.waitForTimeout(2000);
  check(ok && await rp.evaluate(() => window.__flug) === 0 && await keineFluege(rp), 'Bewegung reduzieren: keine fliegenden Karten');
  await rctx.close();
}

// ---------- 6. WebKit (Safari-Engine) gegen Chromium ----------
// Zwei WebKit-Seiten finden sich im Container nicht: WebKit verdeckt lokale Adressen (mDNS), und
// ohne Multicast lassen sie sich nicht auflösen. Deshalb je eine Seite WebKit, eine Chromium.
let wk = null;
try {
  wk = await webkit.launch();
} catch (e) {
  console.log(`WebKit nicht verfügbar, übersprungen: ${e.message.split('\n')[0]}`);
}
if (wk) {
  {
    const { hostCtx, guestCtx, host, guest } = await connectPair({ guestBrowser: wk, label: '-wk' });
    const fertig = await Promise.all([playUntilResult(host, { maxSteps: 1500 }), playUntilResult(guest, { maxSteps: 1500 })]);
    check(fertig[0] && fertig[1], '[WebKit-Gast] Runde mit Chromium-Gastgeber endet bei beiden');
    await hostCtx.close();
    await guestCtx.close();
  }
  {
    const { hostCtx, guestCtx, host, guest } = await connectPair({ hostBrowser: wk, label: '-wk2' });
    await guest.waitForSelector('#hand .karte-knopf', { timeout: 20000 });
    await wiederverbinden(host, guest, '[WebKit-Gastgeber] ');
    await hostCtx.close();
    await guestCtx.close();
  }
  await wk.close();
}

await browser.close();
server.close();

console.log('');
if (failures.length) {
  console.log(`${failures.length} Fehler:`);
  for (const f of failures) console.log(' - ' + f);
  process.exit(1);
} else {
  console.log('Alle Browser-Tests bestanden.');
}
