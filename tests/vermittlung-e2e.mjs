// Ende-zu-Ende: Einladung über den Vermittlungsdienst (wrangler dev) mit mehreren Browsern.
// Läuft im Playwright-Container; /w ist ein Ordner mit installiertem wrangler, worker.js und wrangler.toml
// (Kopie von vermittlung/), /app das Projekt. Die Seite bekommt dabei eine konfig.js mit dem lokalen Dienst.
// Beispiel: docker run … -v $PWD:/app:ro -v <wrangler-ordner>:/w mcr.microsoft.com/playwright:v1.66.1-noble node vermittlung-e2e.mjs (Skript neben einem node_modules mit playwright-core)
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const ROOT = '/app';
const PORT = 8123;
const DIENST = 'http://127.0.0.1:8787';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json' };
const server = http.createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  if (p === '/sw.js') return res.writeHead(404).end();
  try {
    let data = await fs.readFile(path.join(ROOT, p));
    if (p === '/js/konfig.js') data = `export const VERMITTLUNG = '${DIENST}';\n`;
    if (p === '/index.html') data = data.toString().replace(/connect-src [^;]*/, `connect-src ${DIENST}`);
    res.writeHead(200, { 'content-type': MIME[path.extname(p)] ?? 'application/octet-stream' }).end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const APP = `http://127.0.0.1:${PORT}/`;

// Kurze Fristen für den Gastgeberwechsel (verwaist nach 5 s, Nachfolger im Abstand von 3 s).
const wr = spawn('node', ['node_modules/wrangler/bin/wrangler.js', 'dev', '--ip', '127.0.0.1', '--port', '8787', '--var', `ERLAUBT:http://127.0.0.1:${PORT}`, '--var', 'VERWAIST_S:5', '--var', 'STAFFEL_S:3'],
  { cwd: '/w', env: { ...process.env, HOME: '/tmp', WRANGLER_SEND_METRICS: 'false', CI: '1' } });
let wlog = '';
wr.stdout.on('data', (d) => { wlog += d; });
wr.stderr.on('data', (d) => { wlog += d; });
for (let i = 0; i < 60 && !/Ready on/.test(wlog); i++) await new Promise((r) => setTimeout(r, 1000));
if (!/Ready on/.test(wlog)) { console.log(wlog); process.exit(1); }

const browser = await chromium.launch({ args: ['--no-sandbox', '--mute-audio', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
const fehler = [];
const check = (c, m) => { if (!c) fehler.push(m); console.log(`${c ? 'OK  ' : 'FEHLER'} ${m}`); };
const domClick = (loc) => loc.first().evaluate((el) => el.click());
const text = (p, sel) => p.locator(sel).first().textContent();
const alleKontexte = [];
async function seite(name) {
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 } });
  alleKontexte.push(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => fehler.push(`${name} pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|fetching the script/.test(m.text())) fehler.push(`${name} console: ${m.text()}`); });
  return { ctx, page };
}

// Wartet, bis die Person beim Gastgeber im Wartebereich bzw. bei den Zuschauern steht.
const chipDa = (h, name, t = 30000) => h.waitForFunction((n) => [...document.querySelectorAll('#leute-reihen .leute-chip')].some((c) => c.textContent === n), name, { timeout: t }).then(() => true, () => false);
const platzDa = (h, platz, name, t = 20000) => h.waitForFunction(({ p, n }) => document.querySelector(`#deckel-${p} .deckel-name`)?.textContent === n
  && /✓ da/.test(document.querySelector(`#deckel-${p} .deckel-status`)?.textContent ?? ''), { p: platz, n: name }, { timeout: t }).then(() => true, () => false);
async function waehle(h, knopf, wahl) {
  await domClick(knopf);
  await h.waitForSelector('#frage-dialog[open]');
  await domClick(h.locator('#frage-knoepfe button', { hasText: wahl }));
}
async function gastgeberAuf(page, name) {
  await page.goto(APP);
  await domClick(page.locator('#start-neu'));
  await page.waitForSelector('#name-dialog[open]');
  await page.fill('#name-eingabe', name);
  await domClick(page.locator('#name-ok'));
  await page.waitForSelector('#screen-regeln:not([hidden])');
  await domClick(page.locator('#regeln-weiter'));
  await page.waitForSelector('#screen-besetzen:not([hidden])');
}
async function zumTisch(page, link, name) {
  await page.goto(link);
  await page.waitForSelector('#screen-beitreten:not([hidden])');
  await page.waitForFunction(() => !document.querySelector('#beitritt-vorschau').hidden, null, { timeout: 15000 });
  if (name) await page.fill('#gast-name', name);
  await domClick(page.locator('#guest-answer'));
}

const { page: host, ctx: hostCtx } = await seite('host');
// Teilen-Menü des Systems nachstellen (headless gibt es keins): merkt sich, was geteilt wird.
await hostCtx.addInitScript(() => { navigator.share = async (d) => { window.__geteilt = d; }; });
await gastgeberAuf(host, 'Anna');
check(await host.getAttribute('#modus-host', 'aria-pressed') === 'true', 'Vorgabe: jeder am eigenen Gerät');
await host.waitForFunction(() => /#t=/.test(document.querySelector('#tisch-link').value), null, { timeout: 20000 });
const link = await host.inputValue('#tisch-link');
check(/#t=[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/.test(link), `Ein Tisch-Link für alle (${link.length} Zeichen)`);
check(await host.locator('#einladung').isHidden(), 'Keine Einladungskarte von Hand, solange der Dienst läuft');
await domClick(host.locator('#tisch-teilen'));
const geteilt = await host.evaluate(() => window.__geteilt?.text ?? '');
check(geteilt.includes('Anna lädt dich zum Mucken ein') && geteilt.endsWith(link), `Teilen: kurzer Text mit Link (${JSON.stringify(geteilt)})`);

// Ben öffnet den Link: Vorschau, ein Knopf, Wartebereich.
const { page: ben, ctx: benCtx } = await seite('ben');
await ben.goto(link);
await ben.waitForSelector('#screen-beitreten:not([hidden])');
await ben.waitForFunction(() => !document.querySelector('#beitritt-vorschau').hidden, null, { timeout: 15000 });
check(/Anna lädt dich an den Tisch ein/.test(await text(ben, '#vorschau-von')), `Vorschau: ${await text(ben, '#vorschau-von')}`);
check(/Wartebereich/.test(await text(ben, '#vorschau-rolle')), `Rolle: ${await text(ben, '#vorschau-rolle')}`);
check(await text(ben, '#guest-answer') === 'Zum Tisch', `Hauptknopf: ${await text(ben, '#guest-answer')}`);
check(await ben.locator('#beitritt-code').isHidden(), 'Einfügefeld ist ausgeblendet');
await domClick(ben.locator('#guest-answer'));
check(/Namen/.test(await text(ben, '#guest-error')), `Ohne Namen kein Beitritt: ${await text(ben, '#guest-error')}`);
await ben.fill('#gast-name', 'Ben');
await domClick(ben.locator('#guest-answer'));
check(await chipDa(host, 'Ben'), 'Ben steht beim Gastgeber im Wartebereich, ohne etwas einzufügen');
await ben.waitForFunction(() => /Wartebereich/.test(document.querySelector('#guest-status').textContent), null, { timeout: 15000 })
  .then(() => check(true, 'Ben liest, dass er im Wartebereich ist'), async () => check(false, `Ben: ${await text(ben, '#guest-status')}`));
check(await host.evaluate(() => document.querySelector('#zeige-leute').classList.contains('ungelesen')), 'Neuer im Wartebereich: Punkt am Knopf „Leute“');

// Derselbe Link auf einem zweiten Gerät: ebenfalls in den Wartebereich.
const { page: carl } = await seite('carl');
await zumTisch(carl, link, 'Carl');
check(await chipDa(host, 'Carl'), 'Derselbe Link: Carl kommt ebenfalls in den Wartebereich');

// Gastgeber setzt: Ben als Partner, Carl schaut zu.
await waehle(host, host.locator('#deckel-2 .einladen-knopf'), 'Ben');
check(await platzDa(host, 2, 'Ben'), 'Ben sitzt gegenüber');
await ben.waitForFunction(() => /als Partner von Anna/.test(document.querySelector('#guest-status').textContent), null, { timeout: 15000 })
  .then(() => check(true, 'Ben erfährt seinen Platz'), async () => check(false, `Ben nach dem Setzen: ${await text(ben, '#guest-status')}`));
await waehle(host, host.locator('#leute-reihen .leute-chip', { hasText: 'Carl' }), 'Zuschauen lassen');
await carl.waitForFunction(() => /Du schaust zu/.test(document.querySelector('#guest-status').textContent), null, { timeout: 15000 })
  .then(() => check(true, 'Carl schaut zu'), async () => check(false, `Carl: ${await text(carl, '#guest-status')}`));

// Ben lädt vor dem Austeilen neu: Er kommt über die Sitzung von selbst auf seinen Platz zurück.
await ben.reload();
await host.waitForFunction(() => /weg/.test(document.querySelector('#deckel-2 .deckel-status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => {});
check(await platzDa(host, 2, 'Ben', 90000), 'Nach dem Neuladen von selbst wieder auf dem Platz');

// Zwei Geräte drücken gleichzeitig: beide kommen in den Wartebereich.
const [{ page: z1 }, { page: z2 }] = await Promise.all([seite('z1'), seite('z2')]);
await Promise.all([zumTisch(z1, link, 'Zora'), zumTisch(z2, link, 'Zeno')]);
check(await chipDa(host, 'Zora') && await chipDa(host, 'Zeno'), 'Gleichzeitig gedrückt: beide im Wartebereich');

host.on('dialog', (d) => d.accept()); // Rückfrage: Leute warten, auf Plätzen spielen Bots
await domClick(host.locator('#austeilen'));
for (const [n, p] of [['ben', ben], ['carl', carl]]) {
  await p.waitForSelector('#screen-tisch:not([hidden])', { timeout: 20000 }).then(() => check(true, `${n} sieht den Tisch`), async () => check(false, `${n} sieht keinen Tisch: ${await text(p, '#guest-status')}`));
}
await z1.waitForTimeout(1000);
check(await z1.locator('#screen-tisch').isHidden() && /Wartebereich/.test(await text(z1, '#guest-status')), 'Wer wartet, bleibt beim Austeilen im Wartebereich');

// Mitten in der Runde: Zora bekommt den Bot-Platz links.
await domClick(host.locator('#zeige-leute'));
await host.waitForSelector('#leute-dialog[open]');
await host.evaluate(() => { window.__geteilt = null; });
await domClick(host.locator('#leute-link-teilen'));
check(await host.locator('#leute-link-teilen').isVisible() && (await host.evaluate(() => window.__geteilt?.text ?? '')).endsWith(link), 'Teilen auch in der Liste „Leute“');
check(/Wartebereich \(2\)/.test(await text(host, '#leute-liste')), `Leute-Liste zeigt den Wartebereich: ${(await text(host, '#leute-liste')).slice(0, 120)}`);
await waehle(host, host.locator('#leute-liste .leute-knopf', { hasText: 'Zora' }), 'Platz links');
await domClick(host.locator('#leute-zu'));
await z1.waitForSelector('#screen-tisch:not([hidden])', { timeout: 20000 })
  .then(() => check(true, 'Zora übernimmt mitten in der Runde den Bot-Platz'), async () => check(false, `Zora: ${await text(z1, '#guest-status')}`));
check(await ben.evaluate(() => sessionStorage.getItem('mucken.einladung.v2')) !== null, 'Mit Dienst bleibt die Einladung in der Sitzung (Wiedereinstieg)');

// Ben lädt mitten in der Partie neu: derselbe Link bringt ihn ohne Zutun zurück an den Tisch.
await host.waitForTimeout(1500);
// Ab dem Neuladen merkt sich Bens Seite ihre Datenkanäle, damit der Test unten einen Abriss nachstellen kann.
await benCtx.addInitScript(() => {
  const O = window.RTCPeerConnection;
  window.__kanaele = [];
  const W = function (cfg) {
    const pc = new O(cfg);
    pc.addEventListener('datachannel', (e) => window.__kanaele.push(e.channel));
    const alt = pc.createDataChannel.bind(pc);
    pc.createDataChannel = (...a) => { const k = alt(...a); window.__kanaele.push(k); return k; };
    return pc;
  };
  W.prototype = O.prototype;
  W.generateCertificate = O.generateCertificate?.bind(O);
  window.RTCPeerConnection = W;
});
await ben.reload();
await ben.waitForSelector('#screen-tisch:not([hidden])', { timeout: 90000 })
  .then(() => check(true, 'Ben ist nach dem Neuladen mitten in der Partie von selbst wieder am Tisch'), async () => check(false, `Ben nach Neuladen in der Partie: ${await text(ben, '#guest-status')} | ${await text(ben, '#guest-error')} | Start-Hinweis: ${await text(ben, '#start-hinweis')}`));

// Verbindung reißt mitten in der Partie ab (ohne Neuladen): Bens Seite klopft selbst wieder an.
await ben.waitForTimeout(2000);
check(await ben.evaluate(() => { for (const k of window.__kanaele ?? []) k.close(); return (window.__kanaele ?? []).length; }) > 0, 'Abriss nachgestellt (Datenkanal geschlossen)');
await ben.waitForSelector('#screen-beitreten:not([hidden])', { timeout: 30000 }).then(() => check(true, 'Abriss bemerkt'), () => check(false, 'Abriss nicht bemerkt (Test sagt nichts)'));
await ben.waitForSelector('#screen-tisch:not([hidden])', { timeout: 120000 })
  .then(() => check(true, 'Nach einem Abriss ohne Neuladen von selbst wieder am Tisch'), async () => check(false, `Nach Abriss: ${await text(ben, '#guest-status')} | ${await text(ben, '#guest-error')} | Gastgeber: ${await text(host, '#lobby-error')}`));

// Wer wartet, sieht nur den Gastgeber; am Tisch stehen statt der Geräte-Kennungen Ersatz-Kennungen.
const tbVon = (p) => p.evaluate(async () => (await import('/js/ui-basis.js')).state.tischbuch);
const tbZeno = await tbVon(z2);
check(tbZeno?.leute.length === 1 && tbZeno.leute[0].g && tbZeno.bots.length === 0 && (await text(z2, '#guest-uhr')) === '', `Wartende sehen nur den Gastgeber (${tbZeno?.leute.length})`);
const echteTids = await host.evaluate(async () => [...(await import('/js/ui-basis.js')).state.leute.keys()]);
const tbCarl = await tbVon(carl);
check(tbCarl?.leute.length >= 3 && tbCarl.leute.every((x) => !echteTids.includes(x.t)) && !echteTids.includes(tbCarl.du.t), 'Am Tisch nur Ersatz-Kennungen, keine Geräte-Kennungen');
check(tbCarl.leute.filter((x) => x.t === tbCarl.du.t).length === 1, 'Die eigene Ersatz-Kennung passt zum eigenen Eintrag („du“)');

// TURN-Zugangsdaten unbemerkt erneuern: neue Server eintragen, dem Gast schicken, neu aushandeln.
// Mit Schein-Zugangsdaten (der TURN-Server lehnt sie ab): Die Verbindung muss dabei einfach stehen bleiben.
const erneuert = await host.evaluate(async () => {
  const { state } = await import('/js/ui-basis.js');
  const vid = [...state.leute.values()].find((p) => p.name === 'Ben')?.vid;
  const bis = Date.now() + 2 * 3600 * 1000;
  const peer = state.host.peers.get(vid);
  const vorher = { vid: !!vid, peer: !!peer, open: peer?.open, neustart: peer?.neustart, sig: peer?.pc.signalingState };
  const ok = await state.host.turnErneuern(vid, [{ urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'u', credential: 'c', bis }]);
  return { ok, bis, turnBis: state.host.peers.get(vid)?.turnBis, vorher, nachher: peer?.pc.signalingState };
});
check(erneuert.ok && erneuert.turnBis === erneuert.bis, `Gastgeber erneuert die Zugangsdaten einer laufenden Verbindung (${JSON.stringify(erneuert)})`);
await ben.waitForTimeout(500); // 'turn-ok' des Gastgebers abwarten
const benTurn = await ben.evaluate(async () => {
  const { state } = await import('/js/ui-basis.js');
  return { bis: state.guest?.turnBis, verbunden: state.guestVerbunden, offen: state.guest?.isOpen(), server: JSON.stringify(state.guest?.pc?.getConfiguration().iceServers) };
});
check(benTurn.bis === erneuert.bis && /turn\.cloudflare\.com/.test(benTurn.server), `Gast hat die neuen Zugangsdaten übernommen (${benTurn.bis === erneuert.bis})`);
await ben.waitForTimeout(3000);
check(benTurn.verbunden && await ben.evaluate(async () => (await import('/js/ui-basis.js')).state.guest?.isOpen()) && !(await ben.locator('#screen-tisch').isHidden()), 'Verbindung bleibt dabei stehen, Ben bleibt am Tisch');

// Sperren: Zeno fliegt raus, kommt mit dem Link nicht wieder herein, bis die Sperre aufgehoben ist.
await domClick(host.locator('#zeige-leute'));
await host.waitForSelector('#leute-dialog[open]');
await waehle(host, host.locator('#leute-liste .leute-knopf', { hasText: 'Zeno' }), 'Sperren (kommt');
await host.waitForTimeout(300);
await domClick(host.locator('#frage-knoepfe button', { hasText: /^Sperren$/ }));
await z2.waitForFunction(() => /ausgeschlossen/.test(document.querySelector('#guest-error').textContent), null, { timeout: 15000 })
  .then(() => check(true, 'Gesperrter erfährt es'), async () => check(false, `Gesperrt: ${await text(z2, '#guest-status')} | ${await text(z2, '#guest-error')}`));
await zumTisch(z2, link, 'Zeno');
await z2.waitForFunction(() => /ausgeschlossen/.test(document.querySelector('#guest-error').textContent) && !document.querySelector('#guest-status').textContent, null, { timeout: 30000 })
  .then(() => check(true, 'Gesperrter kommt über den Link nicht wieder herein'), async () => check(false, `Gesperrt erneut: ${await text(z2, '#guest-status')} | ${await text(z2, '#guest-error')}`));
check(!(await chipDa(host, 'Zeno', 3000)), 'Gesperrter erscheint nicht im Wartebereich');
if (!(await host.locator('#leute-dialog[open]').count())) await domClick(host.locator('#zeige-leute'));
await host.waitForSelector('#leute-dialog[open]');
check(/Gesperrt \(1\)/.test(await text(host, '#leute-liste')), 'Leute-Liste zeigt den Gesperrten');
await waehle(host, host.locator('#leute-liste .leute-knopf', { hasText: 'Zeno' }), 'Sperre aufheben');
await host.waitForTimeout(300);
check(!/Gesperrt/.test(await text(host, '#leute-liste')), 'Sperre aufgehoben');
await domClick(host.locator('#leute-zu'));
await zumTisch(z2, link, 'Zeno');
check(await chipDa(host, 'Zeno'), 'Nach dem Aufheben wieder im Wartebereich');

// Neuer Link: Der alte gilt nicht mehr, wer da ist, bleibt.
await host.evaluate(async () => (await import('/js/ui-basis.js')).showScreen('besetzen'));
await domClick(host.locator('#tisch-neu'));
await host.waitForFunction((alt) => /#t=/.test(document.querySelector('#tisch-link').value) && document.querySelector('#tisch-link').value !== alt, link, { timeout: 20000 })
  .then(() => check(true, 'Neuer Tisch-Link erzeugt'), () => check(false, 'Kein neuer Tisch-Link'));
const { page: spaet } = await seite('spaet');
await spaet.goto(link);
await spaet.waitForFunction(() => /nicht mehr offen/.test(document.querySelector('#guest-error').textContent), null, { timeout: 15000 })
  .then(() => check(true, 'Alter Link: klare Meldung'), async () => check(false, `Alter Link: ${await text(spaet, '#guest-status')} ${await text(spaet, '#guest-error')}`));
await ben.waitForTimeout(1500);
check(!(await ben.locator('#screen-tisch').isHidden()), 'Ben bleibt beim Linkwechsel am Tisch');


// ---------- Gastgeberwechsel ----------
for (const c of alleKontexte.splice(0)) await c.close();
// Zustand der Seite als window.__st (Module sind Einzelstücke); Wartebedingungen müssen synchron sein,
// sonst gilt schon das Promise als erfüllt.
const zustand = (p) => p.evaluate(async () => { window.__st = (await import('/js/ui-basis.js')).state; });
const modus = (p) => p.evaluate(() => window.__st?.mode);
// Prüfausdruck über den Zustand der Seite (als Text an Playwright, nicht per eval in der Seite: die CSP verbietet das).
const basis = (p, f) => p.evaluate(`(${f})(window.__st)`);
// Spielt auf allen Seiten, bis überall die Abrechnung steht.
async function spielen(seiten, ms = 180000) {
  const bis = Date.now() + ms;
  const fertig = new Set();
  while (Date.now() < bis && fertig.size < seiten.length) {
    for (const p of seiten) {
      if (fertig.has(p)) continue;
      if (await p.locator('#result:not([hidden])').count()) { fertig.add(p); continue; }
      const ansage = p.locator('#ansage:not([hidden]) button');
      if (await ansage.count()) {
        const l = await ansage.allTextContents();
        const w = l.find((x) => /^(Gut|Bassd scho|Weiter)$/.test(x)) ?? (l.includes('Muck') ? 'Muck' : l[0]);
        await domClick(ansage.filter({ hasText: new RegExp(`^${w}$`) })).catch(() => {});
        continue;
      }
      const legal = p.locator('#hand .karte-knopf.erlaubt');
      if (await legal.count()) await domClick(legal).catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return fertig.size === seiten.length;
}
{
  let { page: H, ctx: hCtx } = await seite('wechsel-host');
  await gastgeberAuf(H, 'Hanna');
  await H.waitForFunction(() => /#t=/.test(document.querySelector('#tisch-link').value), null, { timeout: 20000 });
  const wl = await H.inputValue('#tisch-link');
  const [{ page: A }, { page: B }, { page: C }] = await Promise.all([seite('alois'), seite('berta'), seite('cilli')]);
  await zumTisch(A, wl, 'Alois');
  await zumTisch(B, wl, 'Berta');
  await zumTisch(C, wl, 'Cilli');
  check(await chipDa(H, 'Alois') && await chipDa(H, 'Berta') && await chipDa(H, 'Cilli'), 'Wechsel: drei Leute im Wartebereich');
  await waehle(H, H.locator('#deckel-1 .einladen-knopf'), 'Alois');
  await waehle(H, H.locator('#deckel-2 .einladen-knopf'), 'Berta');
  await waehle(H, H.locator('#leute-reihen .leute-chip', { hasText: 'Cilli' }), 'Zuschauen lassen');
  await platzDa(H, 2, 'Berta');
  H.on('dialog', (d) => d.accept());
  await domClick(H.locator('#austeilen'));
  for (const p of [A, B, C]) await p.waitForSelector('#screen-tisch:not([hidden])', { timeout: 20000 });
  for (const p of [H, A, B, C]) await zustand(p);
  // Nachfolger: Alois (links), dann Berta, dann die Zuschauerin; alle haben den verschlüsselten Stand.
  await A.waitForFunction(() => window.__st.nachfolgeGast?.rang === 0 && !!window.__st.reserve?.fertig, null, { timeout: 15000 })
    .then(() => check(true, 'Alois ist erster Nachfolger und hat den Stand'), () => check(false, 'Alois hat kein Nachfolge-Zeichen oder keinen Stand'));
  const raenge = await Promise.all([B, C].map((p) => basis(p, (st) => st.nachfolgeGast?.rang ?? null)));
  check(raenge[0] === 1 && raenge[1] === 2, `Rangfolge Mitspieler vor Zuschauer (${raenge})`);
  check(!(await basis(A, (st) => JSON.stringify(st.reserve?.fertig ?? '').includes('"hands"'))), 'Nachfolger kann den Stand vorab nicht lesen (verschlüsselt)');
  // Ein paar Züge, dann fällt der Gastgeber aus (Netz weg, Verbindungen abgerissen).
  await new Promise((r) => setTimeout(r, 2500));
  const handB = await B.locator('#hand .karte-knopf').count();
  await H.close(); // Tab des Gastgebers zu (Akku leer, weggewischt …)
  const t0 = Date.now();
  await A.waitForFunction(() => window.__st.mode === 'host' && !document.querySelector('#screen-tisch').hidden, null, { timeout: 90000 })
    .then(() => check(true, `Alois übernimmt nach ${Math.round((Date.now() - t0) / 1000)} s als Gastgeber`), async () => check(false, `Alois übernimmt nicht: ${await text(A, '#guest-status')} | ${await modus(A)}`));
  check(!(await A.locator('#screen-tisch').isHidden()), 'Neuer Gastgeber ist gleich am Tisch');
  check(/Gastgeberwechsel: Alois/.test(await text(A, '#log')), 'Verlauf nennt den Gastgeberwechsel');
  for (const [n, p] of [['Berta', B], ['Cilli', C]]) {
    await p.waitForFunction(() => window.__st.guest?.hostName === 'Alois' && window.__st.guestVerbunden && !document.querySelector('#screen-tisch').hidden, null, { timeout: 60000 })
      .then(() => check(true, `${n} ist beim neuen Gastgeber wieder am Tisch`), async () => check(false, `${n} nicht zurück: ${await text(p, '#guest-status')}`));
  }
  await B.waitForFunction((n) => document.querySelectorAll('#hand .karte-knopf').length >= 1, handB, { timeout: 15000 }).catch(() => {});
  const handB2 = await B.locator('#hand .karte-knopf').count();
  check(handB2 > 0 && handB2 <= handB, `Berta behält ihre Hand (${handB} → ${handB2} Karten)`);
  check(await basis(A, (st) => st.substituted.has(0)), 'Auf dem Platz des alten Gastgebers spielt ein Bot');
  // Der alte Gastgeber öffnet die Seite wieder und setzt die Partie fort: Er ist abgelöst und kommt
  // über denselben Link als Gast auf seinen Platz.
  H = await hCtx.newPage();
  H.on('pageerror', (e) => fehler.push(`wechsel-host2 pageerror: ${e.message}`));
  H.on('dialog', (d) => d.accept());
  await H.goto(APP);
  await H.waitForSelector('#start-fortsetzen:not([hidden])', { timeout: 10000 });
  await domClick(H.locator('#start-fortsetzen'));
  await zustand(H);
  await H.waitForFunction(() => window.__st.mode === 'guest' && window.__st.guestVerbunden && !document.querySelector('#screen-tisch').hidden, null, { timeout: 90000 })
    .then(() => check(true, 'Alter Gastgeber sitzt als Gast wieder am Tisch'), async () => check(false, `Alter Gastgeber: ${await modus(H)} | ${await text(H, '#guest-status')} | ${await text(H, '#guest-error')}`));
  check(await basis(A, (st) => !st.substituted.has(0) && st.hostTypes[0] === 'remote'), 'Bot gibt den Platz an den alten Gastgeber zurück');
  check(await basis(H, (st) => st.guestView?.seat === 0), 'Alter Gastgeber spielt wieder auf seinem Platz');
  check(await spielen([A, B, H]), 'Runde nach dem Gastgeberwechsel endet bei allen');
  // Alois steht bewusst auf: Berta führt sofort weiter.
  let frage = '';
  A.on('dialog', (d) => { frage = d.message(); d.accept(); });
  await domClick(A.locator('#leave'));
  check(/Berta führt dann den Tisch/.test(frage), `Rückfrage nennt die Nachfolgerin: ${frage.slice(0, 80)}`);
  const t1 = Date.now();
  await B.waitForFunction(() => window.__st.mode === 'host' && !document.querySelector('#screen-tisch').hidden, null, { timeout: 60000 })
    .then(() => check(true, `Berta übernimmt nach dem Aufstehen nach ${Math.round((Date.now() - t1) / 1000)} s`), async () => check(false, `Berta übernimmt nicht: ${await text(B, '#guest-status')}`));
  await H.waitForFunction(() => window.__st.guest?.hostName === 'Berta' && window.__st.guestVerbunden && !document.querySelector('#screen-tisch').hidden, null, { timeout: 60000 })
    .then(() => check(true, 'Hanna ist bei Berta am Tisch'), async () => check(false, `Hanna: ${await text(H, '#guest-status')}`));
  await C.waitForFunction(() => window.__st.guest?.hostName === 'Berta' && window.__st.guestVerbunden && !document.querySelector('#screen-tisch').hidden, null, { timeout: 60000 })
    .then(() => check(true, 'Cilli schaut bei Berta wieder zu'), async () => check(false, `Cilli: ${await text(C, '#guest-status')}`));
  check(await basis(B, (st) => st.game?.phase === 'fertig' && st.game.history.length > 0), 'Partie mit Stand beim neuen Gastgeber');
  for (const [n, p] of [['Berta', B], ['Cilli', C], ['Hanna', H]]) console.log('     Zustand', n, await basis(p, (st) => JSON.stringify({ mode: st.mode, screen: st.screen, nf: st.nachfolgeGast?.rang ?? null, host: st.guest?.hostName ?? null })));
  await hCtx.close();
}

// Dienst nicht erreichbar: Einladen von Hand mit Antwortcode.
{
  const { page: h2 } = await seite('host2');
  await h2.route(`${DIENST}/**`, (r) => r.abort());
  await gastgeberAuf(h2, 'Erna');
  await h2.waitForFunction(() => /nicht erreichbar/.test(document.querySelector('#tisch-einladung-text').textContent), null, { timeout: 30000 })
    .then(() => check(true, 'Ohne Dienst: Hinweis an der Einladung'), async () => check(false, `Hinweis fehlt: ${await text(h2, '#tisch-einladung-text')}`));
  await domClick(h2.locator('#hand-einladen'));
  await h2.waitForFunction(() => document.querySelector('#invite-code').value.length > 100, null, { timeout: 30000 });
  check((await h2.inputValue('#invite-code')).includes('#einladung=z'), 'Ohne Dienst: Link mit Code');
  const { page: g2 } = await seite('gast2');
  await g2.goto(await h2.inputValue('#invite-code'));
  await g2.waitForFunction(() => !document.querySelector('#beitritt-vorschau').hidden, null, { timeout: 15000 });
  check(/Antwort für Erna erzeugen/.test(await text(g2, '#guest-answer')), `Knopf ohne Dienst: ${await text(g2, '#guest-answer')}`);
  await g2.fill('#gast-name', 'Fritz');
  await domClick(g2.locator('#guest-answer'));
  await g2.waitForFunction(() => document.querySelector('#guest-answer-out').value.length > 100, null, { timeout: 20000 });
  // Der Antwortcode kommt mit Begleittext aus dem Messenger und wird beim Einfügen sofort übernommen.
  const antwort = `Hier meine Antwort:\n${await g2.inputValue('#guest-answer-out')} 👍`;
  await h2.evaluate((t) => { const f = document.querySelector('#answer-code'); f.value = t; f.dispatchEvent(new ClipboardEvent('paste', { bubbles: true })); }, antwort);
  check(await chipDa(h2, 'Fritz'), 'Einfügen mit Begleittext verbindet sofort (Wartebereich)');
  await g2.waitForTimeout(1500);
  check(/Wartebereich/.test(await text(g2, '#guest-status')), `Gast: ${await text(g2, '#guest-status')}`);
}
await browser.close();
wr.kill();
server.close();
console.log(fehler.length ? `\n${fehler.length} Fehler:\n${fehler.join('\n')}` : '\nAlles bestanden.');
process.exit(fehler.length ? 1 : 0);
