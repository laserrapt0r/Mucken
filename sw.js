// Service Worker: Mucken läuft auch ohne Netz (Spiel an einem Gerät; Mehrgeräte-Spiel im selben WLAN).
// Strategie „erst Netz, dann Zwischenspeicher“: Online kommt immer der aktuelle Stand,
// offline der zuletzt geladene. Beim Installieren werden alle Dateien vorab gespeichert.
// VERSION bei jeder Veröffentlichung erhöhen, damit alte Zwischenspeicher gelöscht werden.
const VERSION = '0.7.8';
const CACHE = `mucken-${VERSION}`;

const KARTEN = ['E', 'G', 'H', 'S'].flatMap((f) => ['A', '10', 'K', 'O', 'U', '9'].map((r) => `img/karten/${f}${r}.webp`));
const DATEIEN = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'js/app.js', 'js/bot.js', 'js/cards.js', 'js/engine.js', 'js/klang.js', 'js/net.js', 'js/qr.js', 'js/sprache.js',
  'js/i18n.js', 'js/seite-sprache.js', 'js/text-en.js', 'js/konfig.js', 'js/vermittlung.js',
  'js/statistik.js', 'js/ui-statistik.js', 'js/ausweis.js', 'js/ui-leute.js', 'js/reserve.js',
  'js/ui-basis.js', 'js/ui-besetzen.js', 'js/ui-einsteiger.js', 'js/ui-gespraech.js', 'js/ui-regeln.js', 'js/ui-spiellauf.js', 'js/ui-tisch.js',
  'fonts/kreide.woff2',
  'img/holz.webp', 'img/flagge-gb.svg', 'img/flagge-de.svg', 'img/logo-mucken.svg', 'img/logo-zum-mucken.svg', 'img/karten/rueckseite.webp', ...KARTEN,
  'img/symbole/favicon.svg', 'img/symbole/favicon-32.png', 'img/symbole/icon-192.png', 'img/symbole/icon-512.png',
  'img/symbole/icon-maskable-512.png', 'img/symbole/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(DATEIEN.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mucken-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const NETZ_FRIST_MS = 4000;
const DATEI_FRIST_MS = 10000; // Dateien einer frisch geladenen Seite: länger warten, dann doch der Speicher
// Netzantwort, oder nach der Frist ein Fehler – aber nur, wenn ein gespeicherter Stand bereitliegt.
function mitFrist(netz, req, frist = NETZ_FRIST_MS) {
  return new Promise((resolve, reject) => {
    let fertig = false;
    const uhr = setTimeout(() => {
      caches.match(req, { ignoreSearch: true }).then((hit) => {
        if (hit && !fertig) { fertig = true; reject(new Error('frist')); }
      });
    }, frist);
    netz.then((r) => { clearTimeout(uhr); if (!fertig) { fertig = true; resolve(r); } },
      (e) => { clearTimeout(uhr); if (!fertig) { fertig = true; reject(e); } });
  });
}

// Woher die Seite selbst kam (je Fenster): Kam sie nach der Frist aus dem Zwischenspeicher, kommen auch
// ihre Dateien von dort; kam sie frisch aus dem Netz, warten auch die Dateien aufs Netz (ohne Frist).
// So mischt ein Seitenaufruf nie alte und neue Module (ein geänderter Import würde den Start verhindern).
const herkunft = new Map(); // clientId -> 'netz' | 'cache'

function ablegen(req, res) {
  if (res.ok && res.type === 'basic') {
    const kopie = res.clone();
    // Ohne Anfrageteil ablegen: Sonst wüchse der Speicher mit jedem Link, der „?…“ anhängt.
    const u = new URL(req.url);
    u.search = '';
    caches.open(CACHE).then((c) => c.put(u.href, kopie)).catch(() => {});
  }
  return res;
}

// Fehlerseite des Servers (etwa während einer Veröffentlichung): lieber den gespeicherten Stand.
const stattFehler = (req) => (res) => (res.ok ? res : caches.match(req, { ignoreSearch: true }).then((hit) => hit ?? res));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // Nur eigene GET-Anfragen; alles andere (es gibt nichts anderes) geht unverändert durch.
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // no-cache: beim Server nachfragen (ETag), damit kein Mischstand mit dem HTTP-Zwischenspeicher entsteht.
  const netz = () => fetch(req, { cache: 'no-cache' }).then((res) => ablegen(req, res));
  if (req.mode === 'navigate') {
    // Höchstens 4 Sekunden aufs Netz warten: Mit einem Balken Mobilfunk bliebe die Seite sonst lange weiß.
    // Dann aus dem Zwischenspeicher; die Netzantwort wird trotzdem noch abgelegt, wenn sie kommt.
    const fenster = event.resultingClientId;
    if (herkunft.size > 50) herkunft.clear();
    event.respondWith(
      mitFrist(netz(), req)
        .then((res) => (res.ok ? res : caches.match(req, { ignoreSearch: true }).then((hit) => {
          if (!hit) return res;
          if (fenster) herkunft.set(fenster, 'cache'); // Fehlerseite ersetzt: dann auch die Dateien von dort
          return hit;
        })))
        .then((res) => { if (fenster && !herkunft.has(fenster)) herkunft.set(fenster, 'netz'); return res; })
        .catch(() => {
          if (fenster) herkunft.set(fenster, 'cache');
          return caches.match(req, { ignoreSearch: true }).then((hit) => hit ?? caches.match('index.html'));
        }),
    );
    return;
  }
  if (herkunft.get(event.clientId) === 'cache') {
    event.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit ?? netz()));
    return;
  }
  // Frisch geladene Seite: aufs Netz warten, bei einem Hänger aber nicht ewig. Dann wechselt das ganze
  // Fenster auf den Speicher (gemischte Stände sind seltener schlimm als eine Seite, die nie fertig lädt).
  event.respondWith(mitFrist(netz(), req, DATEI_FRIST_MS).then(stattFehler(req)).catch(() => {
    if (event.clientId) herkunft.set(event.clientId, 'cache');
    return caches.match(req, { ignoreSearch: true }).then((hit) => hit ?? Response.error());
  }));
});
