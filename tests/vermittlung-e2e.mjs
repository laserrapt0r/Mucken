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

const { page: host } = await seite('host');
await host.goto(APP);
await domClick(host.locator('#start-neu'));
await host.waitForSelector('#name-dialog[open]');
await host.fill('#name-eingabe', 'Anna');
await domClick(host.locator('#name-ok'));
await host.waitForSelector('#screen-regeln:not([hidden])');
await domClick(host.locator('#regeln-weiter'));
await host.waitForSelector('#screen-besetzen:not([hidden])');
await domClick(host.locator('#modus-host'));
check(await host.locator('#deckel-1 select').inputValue() === 'bot', 'Freie Plätze bleiben nach „Jeder am eigenen Gerät“ Bots');
await domClick(host.locator('#deckel-2 button:text-is("Einladen")'));
await host.waitForFunction(() => document.querySelector('#invite-code').value.includes('#tisch='), null, { timeout: 20000 });
const link = await host.inputValue('#invite-code');
check(/#tisch=[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/.test(link), `Kurzer Link über den Dienst (${link.length} Zeichen)`);
check(await host.locator('#deckel-2 select').inputValue() === 'remote', '„Einladen“ macht den Platz zum Mitspieler-Platz');
check(/Partner/.test(await text(host, '#einladung-titel')), `Titel nennt den Platz: ${await text(host, '#einladung-titel')}`);
check(await host.locator('#deckel-2 input').inputValue() === 'Gast (Partner)', 'Eingeladener Platz heißt neutral „Gast (Partner)“');
await host.waitForTimeout(1200);
check(/Warte, bis/.test(await text(host, '#invite-warten')), `Warteanzeige: ${await text(host, '#invite-warten')}`);

// Gast öffnet den Link: Vorschau, ein Knopf, kein Code zum Zurückschicken.
const { page: ben, ctx: benCtx } = await seite('ben');
await ben.goto(link);
await ben.waitForSelector('#screen-beitreten:not([hidden])');
await ben.waitForFunction(() => !document.querySelector('#beitritt-vorschau').hidden, null, { timeout: 15000 });
check(/Einladung von Anna/.test(await text(ben, '#vorschau-von')), `Vorschau: ${await text(ben, '#vorschau-von')}`);
check(/spielst mit.*Partner/.test(await text(ben, '#vorschau-rolle')), `Rolle: ${await text(ben, '#vorschau-rolle')}`);
check(await text(ben, '#guest-answer') === 'Mitspielen', `Hauptknopf: ${await text(ben, '#guest-answer')}`);
check(await ben.locator('#beitritt-code').isHidden(), 'Einfügefeld ist ausgeblendet');
await ben.fill('#gast-name', 'Ben');
await domClick(ben.locator('#guest-answer'));
await host.waitForFunction(() => /verbunden/.test(document.querySelector('#deckel-2 .deckel-status')?.textContent ?? ''), null, { timeout: 30000 })
  .then(() => check(true, 'Gastgeber verbunden, ohne etwas einzufügen'), () => check(false, 'Keine automatische Verbindung'));
await ben.waitForFunction(() => /Verbunden/.test(document.querySelector('#guest-status').textContent), null, { timeout: 15000 })
  .then(() => check(true, 'Gast meldet „Verbunden“'), () => check(false, 'Gast meldet keine Verbindung'));
check(/✓ Ben sitzt am Tisch/.test(await text(host, '#lobby-error')), `Erfolgsmeldung: ${await text(host, '#lobby-error')}`);
check(/alle sind da\. Jetzt austeilen\?/.test(await text(host, '#lobby-error')) && await host.locator('#lobby-error button:text-is("Austeilen!")').count() === 1, 'Alle da: Angebot zum Austeilen mit Knopf');
check(await host.locator('#einladung').isHidden(), 'Einladungskarte schließt nach dem Verbinden');

// Derselbe Link noch einmal (weitergeleitet): klar als benutzt gemeldet.
const { page: carl, ctx: carlCtx } = await seite('carl');
await carl.goto(link);
await carl.waitForSelector('#screen-beitreten:not([hidden])');
await carl.waitForFunction(() => /benutzt|abgelaufen/.test(document.querySelector('#guest-status').textContent + document.querySelector('#guest-error').textContent), null, { timeout: 15000 })
  .then(async () => check(true, `Zweites Gerät: ${(await text(carl, '#guest-status')) || (await text(carl, '#guest-error'))}`), () => check(false, 'Zweites Gerät bekommt keine klare Meldung'));
await carlCtx.close();

// Platz 2 (Gegner): Gast schickt die Antwort und verschwindet vor dem Verbinden; der Link bleibt gültig.
await domClick(host.locator('#deckel-1 button:text-is("Einladen")'));
await host.waitForFunction(() => document.querySelector('#invite-code').value.includes('#tisch=') && /Gegner/.test(document.querySelector('#einladung-titel').textContent), null, { timeout: 20000 });
const link2 = await host.inputValue('#invite-code');
const { page: dora, ctx: doraCtx } = await seite('dora');
// Dora antwortet, aber ihr Browser kann keine Verbindung aufbauen (Verbindung sofort getrennt).
await dora.goto(link2);
await dora.waitForFunction(() => !document.querySelector('#beitritt-vorschau').hidden, null, { timeout: 15000 });
await dora.evaluate(() => { const Orig = window.RTCPeerConnection; window.RTCPeerConnection = function (cfg) { return new Orig({ ...cfg, iceServers: [], iceTransportPolicy: 'relay' }); }; window.RTCPeerConnection.prototype = Orig.prototype; });
await dora.fill('#gast-name', 'Dora');
await domClick(dora.locator('#guest-answer'));
await dora.waitForTimeout(1500);
await doraCtx.close();
const t0 = Date.now();
await host.waitForFunction(() => /Der Link gilt weiter/.test(document.querySelector('#lobby-error').textContent), null, { timeout: 90000 })
  .then(() => check(true, `Gastgeber erneuert den Link nach ${Math.round((Date.now() - t0) / 1000)} s`), async () => check(false, `Kein Erneuern: ${await text(host, '#lobby-error')}`));
check(await host.inputValue('#invite-code') === link2, 'Link bleibt derselbe');
const { page: dora2 } = await seite('dora2');
await dora2.goto(link2);
await dora2.waitForFunction(() => !document.querySelector('#beitritt-vorschau').hidden && !document.querySelector('#guest-answer').disabled, null, { timeout: 20000 });
await dora2.fill('#gast-name', 'Dora');
await domClick(dora2.locator('#guest-answer'));
await host.waitForFunction(() => /verbunden/.test(document.querySelector('#deckel-1 .deckel-status')?.textContent ?? ''), null, { timeout: 30000 })
  .then(() => check(true, 'Zweiter Versuch mit demselben Link verbindet'), () => check(false, 'Zweiter Versuch verbindet nicht'));

// Dora lädt nach dem Verbinden (vor dem Austeilen) neu: Der Link gilt weiter, sie kommt damit zurück.
await dora2.reload();
await dora2.waitForFunction(() => !document.querySelector('#screen-beitreten').hidden && !document.querySelector('#beitritt-vorschau').hidden, null, { timeout: 15000 });
await host.waitForFunction(() => /Der Link gilt weiter/.test(document.querySelector('#lobby-error').textContent), null, { timeout: 60000 })
  .then(() => check(true, 'Gastgeber: Gast weg, Link gilt weiter'), async () => check(false, `Gastgeber nach Neuladen des Gastes: ${await text(host, '#lobby-error')}`));
// Sie hatte schon geantwortet und einen Namen: Die Seite drückt von selbst wieder auf „Mitspielen“.
await host.waitForFunction(() => /verbunden/.test(document.querySelector('#deckel-1 .deckel-status')?.textContent ?? ''), null, { timeout: 90000 })
  .then(() => check(true, 'Nach dem Neuladen von selbst mit demselben Link wieder verbunden'), async () => check(false, `Nach dem Neuladen nicht wieder verbunden: Gastgeber „${await text(host, '#deckel-1 .deckel-status')}“ ${await text(host, '#lobby-error')} | Gast ${await text(dora2, '#guest-status')} ${await text(dora2, '#guest-error')}`));

// Neuladen beim Gast vor dem Verbinden: Einladung aus der Sitzung wieder da.
await domClick(host.locator('#zuschauer-einladen'));
await host.waitForFunction(() => document.querySelector('#invite-code').value.includes('#tisch=') && /Zuschau/.test(document.querySelector('#einladung-titel').textContent), null, { timeout: 20000 });
const link3 = await host.inputValue('#invite-code');
const { page: opa } = await seite('opa');
await opa.goto(link3);
await opa.waitForFunction(() => !document.querySelector('#beitritt-vorschau').hidden, null, { timeout: 15000 });
check(/schaust zu/.test(await text(opa, '#vorschau-rolle')) && await text(opa, '#guest-answer') === 'Zuschauen', 'Zuschauer-Vorschau und Knopf „Zuschauen“');
await opa.reload();
await opa.waitForFunction(() => !document.querySelector('#screen-beitreten').hidden && !document.querySelector('#beitritt-vorschau').hidden, null, { timeout: 15000 })
  .then(() => check(true, 'Nach dem Neuladen ist die Einladung noch da'), () => check(false, 'Einladung nach dem Neuladen verloren'));
await domClick(opa.locator('#guest-answer'));
check(/Namen/.test(await text(opa, '#guest-error')), `Ohne Namen kein Beitritt: ${await text(opa, '#guest-error')}`);
await opa.fill('#gast-name', 'Opa');
await domClick(opa.locator('#guest-answer'));
await host.waitForFunction(() => /Opa|Zuschauer/.test(document.querySelector('#zuschauer-liste').textContent), null, { timeout: 30000 })
  .then(() => check(true, 'Zuschauer verbunden'), () => check(false, 'Zuschauer nicht verbunden'));

// Zwei Geräte drücken gleichzeitig auf denselben Zuschauer-Link: genau eines kommt an den Tisch.
await domClick(host.locator('#zuschauer-einladen'));
await host.waitForFunction((alt) => document.querySelector('#invite-code').value.includes('#tisch=') && document.querySelector('#invite-code').value !== alt, link3, { timeout: 20000 });
const link4 = await host.inputValue('#invite-code');
const [{ page: z1 }, { page: z2 }] = await Promise.all([seite('z1'), seite('z2')]);
await Promise.all([z1, z2].map(async (p) => { await p.goto(link4); await p.waitForFunction(() => !document.querySelector('#beitritt-vorschau').hidden, null, { timeout: 15000 }).catch(async () => console.log('z:', await p.locator('#guest-status').textContent(), await p.locator('#guest-error').textContent())); }));
await z1.fill('#gast-name', 'Zora');
await z2.fill('#gast-name', 'Zeno');
await Promise.all([z1, z2].map((p) => domClick(p.locator('#guest-answer'))));
await host.waitForFunction(() => (document.querySelector('#zuschauer-liste').textContent.match(/,/g) ?? []).length >= 1, null, { timeout: 30000 })
  .then(() => check(true, 'Gleichzeitig gedrückt: einer von beiden ist verbunden'), async () => check(false, `Gleichzeitig gedrückt: ${await text(host, '#zuschauer-liste')}`));
const verliererText = `${await text(z1, '#guest-status')} ${await text(z2, '#guest-status')}`;
check(/anderen Gerät/.test(verliererText), `Der andere liest „anderes Gerät“: ${verliererText.slice(0, 160)}`);

host.on('dialog', (d) => d.accept()); // Rückfrage: nur Zuschauer, auf einem Platz spielt ein Bot
await domClick(host.locator('#austeilen'));
for (const [n, p] of [['ben', ben], ['dora', dora2], ['opa', opa]]) {
  await p.waitForSelector('#screen-tisch:not([hidden])', { timeout: 20000 }).then(() => check(true, `${n} sieht den Tisch`), async () => check(false, `${n} sieht keinen Tisch: ${await text(p, '#guest-status')} | Gastgeber: ${await text(host, '#lobby-error')} ${await host.locator('#screen-tisch').isHidden() ? '(Gastgeber nicht am Tisch)' : ''}`));
}
check(await ben.evaluate(() => sessionStorage.getItem('mucken.einladung.v1')) !== null, 'Mit Dienst bleibt die Einladung in der Sitzung (Wiedereinstieg)');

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

// Verbindung reißt mitten in der Partie ab (ohne Neuladen): Bens Seite klopft selbst wieder an,
// mit dem erneuerten Angebot des Gastgebers.
await ben.waitForTimeout(2000);
check(await ben.evaluate(() => { for (const k of window.__kanaele ?? []) k.close(); return (window.__kanaele ?? []).length; }) > 0, 'Abriss nachgestellt (Datenkanal geschlossen)');
await ben.waitForSelector('#screen-beitreten:not([hidden])', { timeout: 30000 }).then(() => check(true, 'Abriss bemerkt'), () => check(false, 'Abriss nicht bemerkt (Test sagt nichts)'));
await ben.waitForSelector('#screen-tisch:not([hidden])', { timeout: 120000 })
  .then(() => check(true, 'Nach einem Abriss ohne Neuladen von selbst wieder am Tisch'), async () => check(false, `Nach Abriss: ${await text(ben, '#guest-status')} | ${await text(ben, '#guest-error')} | Gastgeber: ${await text(host, '#lobby-error')}`));

// Dienst nicht erreichbar: Rückfall auf den Link mit Code und den Antwortcode.
{
  const { page: h2 } = await seite('host2');
  await h2.route(`${DIENST}/**`, (r) => r.abort());
  await h2.goto(APP);
  await domClick(h2.locator('#start-neu'));
  await h2.waitForSelector('#name-dialog[open]');
  await h2.fill('#name-eingabe', 'Erna');
  await domClick(h2.locator('#name-ok'));
  await h2.waitForSelector('#screen-regeln:not([hidden])');
  await domClick(h2.locator('#regeln-weiter'));
  await domClick(h2.locator('#modus-host'));
  await domClick(h2.locator('#deckel-3 button:text-is("Einladen")'));
  await h2.waitForFunction(() => document.querySelector('#invite-code').value.length > 100, null, { timeout: 30000 });
  check((await h2.inputValue('#invite-code')).includes('#einladung=z'), 'Ohne Dienst: Link mit Code');
  check(/nicht erreichbar/.test(await text(h2, '#lobby-error')), `Hinweis: ${await text(h2, '#lobby-error')}`);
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
  await h2.waitForFunction(() => /verbunden/.test(document.querySelector('#deckel-3 .deckel-status')?.textContent ?? ''), null, { timeout: 30000 })
    .then(() => check(true, 'Einfügen mit Begleittext verbindet sofort'), () => check(false, 'Einfügen verbindet nicht'));
  await g2.waitForTimeout(1500);
  check(/Verbunden/.test(await text(g2, '#guest-status')), `Gast: ${await text(g2, '#guest-status')}`);
}
await browser.close();
wr.kill();
server.close();
console.log(fehler.length ? `\n${fehler.length} Fehler:\n${fehler.join('\n')}` : '\nAlles bestanden.');
process.exit(fehler.length ? 1 : 0);
