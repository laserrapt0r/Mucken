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

const wr = spawn('node', ['node_modules/wrangler/bin/wrangler.js', 'dev', '--ip', '127.0.0.1', '--port', '8787', '--var', `ERLAUBT:http://127.0.0.1:${PORT}`],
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
async function seite(name) {
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 } });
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

const { page: host } = await seite('host');
await gastgeberAuf(host, 'Anna');
check(await host.getAttribute('#modus-host', 'aria-pressed') === 'true', 'Vorgabe: jeder am eigenen Gerät');
await host.waitForFunction(() => /#t=/.test(document.querySelector('#tisch-link').value), null, { timeout: 20000 });
const link = await host.inputValue('#tisch-link');
check(/#t=[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/.test(link), `Ein Tisch-Link für alle (${link.length} Zeichen)`);
check(await host.locator('#einladung').isHidden(), 'Keine Einladungskarte von Hand, solange der Dienst läuft');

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
