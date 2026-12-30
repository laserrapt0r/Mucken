# Mucken

Das bayerisch-fränkische Kartenspiel Mucken im Browser, in Wirtshausoptik und mit einstellbaren Hausregeln. Mucken ist ein naher Verwandter des Schafkopfs: vier Spieler in zwei festen Paaren, ein kurzes Blatt mit 24 Karten. Gespielt wird mit einem echten historischen Blatt, dem gemeinfreien „Fränkischen Bild“ von G. M. Neumann (Würzburg 1860) in bayerischer Kolorierung.

Die Seite ist rein statisch und braucht keinen Server, kein Konto und keine Installation.

**Jetzt spielen: <https://laserrapt0r.github.io/Mucken/>**

## Funktionen

- **Hausregeln vor jedem Spiel:**
  - Welche Spiele gelten (Muck, Wenz, Geier) und in welcher Rangfolge.
  - Eine Werte-Tabelle je Spiel (angesagt × erreicht: gewonnen, Schneider, Schwarz).
  - Wertung einer verlorenen Ansage und die Bobbl-Grenze.
  - Verhalten bei „alle weiter“: einwerfen oder ein Pflichtspiel. Das Pflichtspiel kann fest oder frei wählbar sein, als Muss-Spiel gelten oder nur einen Punkt zählen.
  - Ob man den eigenen Partner überbieten darf.
  - Ob man beim Erhöhen das Spiel wechseln darf oder bei seinem eigenen bleibt.
  - Kontra, Re, Hirsch und Supra mit einstellbarem Zeitpunkt.
  - Hänger (wer zuerst zwei Bobbl gewinnt) und auf Wunsch eine Geld-Abrechnung pro Bobbl oder pro Hänger.
  - Drei Vorlagen für den schnellen Start.
- **Am Tisch:**
  - Bots, die nach ihrer Rolle ausspielen, sich gefallene Karten und Fehlfarben merken, dem Partner sichere Stiche schmieren, die letzten Stiche durchrechnen und nach der Güte ihrer Hand ansagen (auch Schneider und Schwarz) oder Kontra geben. Zwei Spielstärken: „wie am Stammtisch“ und „gemütlich, mit Fehlern“ (merkt sich nur den letzten Stich, rechnet nicht voraus und greift ab und zu daneben).
  - Hilfe bei der Ansage: Trumpfzahl je Spiel, die Trümpfe leuchten in der Hand auf.
  - Für Einsteiger, ohne geübte Spieler zu stören: Fachbegriffe erklären sich auf Antippen, eine gesperrte Karte sagt beim Antippen, warum sie nicht geht, und die Abrechnung nennt die nötigen Augen und den Abstand zum Bobbl. Dazu eine Übungsrunde mit Tipps (abschaltbar).
  - Tastenkürzel und Ansagen für Bildschirmleser.
  - Austeilen mit Animation und Klängen.
  - Vorwerfen (Karte legen, bevor man dran ist; hier als Hausregel immer erlaubt, in vielen Wirtshäusern ein Regelverstoß).
  - Anzeige des letzten Stichs.
  - Bierdeckel mit Strichliste und Bobbln.
  - Texte auf Hochdeutsch oder Fränkisch, dazu feste Sprüche am Tisch als Sprechblasen.
  - Namensdialog beim Spielstart und „Schnell losspielen“ gegen drei Bots.
  - Die Partie wird im Browser gespeichert und lässt sich nach dem Schließen fortsetzen.
  - Kleine Statistik in der Hilfe (Reiter „Statistik“): Runden, gewonnene eigene Ansagen je Spiel, Schneider/Schwarz, Kontra, Bobbl, Hänger und Geld. Gezählt wird nur, wenn am Gerät genau ein Mensch mitspielt (gegen Bots, als Gastgeber oder Gast), nicht beim gemeinsamen Gerät oder als Zuschauer. Sie bleibt im Browser und wird nie übertragen.
- **Spielen an einem Gerät:** gegen Bots oder zu mehreren am selben Gerät, mit Sichtschutz zwischen den Zügen.
- **Spielen an mehreren Geräten:** direkte Verbindung über WebRTC, ohne Spieleserver. Freie Plätze übernehmen Bots. Mit Chat, bis zu drei Zuschauern und Platztausch vor Spielbeginn.
- **Darstellung und Klang:** Die Seite passt ohne Scrollen auf Bildschirm, Tablet und Handy. Klänge werden im Browser erzeugt, es gibt keine Tondateien.
- **Offline und installierbar:** Nach dem ersten Besuch läuft die Seite auch ohne Internet und lässt sich als App auf den Startbildschirm legen.

Die Regeln und ihre Quellen stehen in [RECHERCHE.md](RECHERCHE.md). Mucken wird von Dorf zu Dorf anders gespielt. Das Programm bietet deshalb einen Regelbaukasten statt einer einzigen „richtigen“ Variante.

## Spielen

Die Seite läuft direkt unter <https://laserrapt0r.github.io/Mucken/>. Lokal genügt ein beliebiger statischer Webserver, zum Beispiel:

```sh
python3 -m http.server 8000
```

Danach `http://localhost:8000` öffnen. Ein Doppelklick auf `index.html` reicht nicht, weil Browser ES-Module über `file://` blockieren.

1. **Neues Spiel** → **Hausregeln** festlegen (oder eine Vorlage wählen).
2. **Tisch besetzen:** Menschen und Bots auf die vier Plätze verteilen.
3. **Austeilen!**

### Mehrere Geräte

GitHub Pages liefert nur Dateien aus und kann keine Spieler miteinander verbinden. Die Geräte verbinden sich deshalb direkt (WebRTC, DTLS-verschlüsselt):

1. Der Gastgeber wählt beim Besetzen „Jeder am eigenen Gerät“ und drückt für einen Platz **Einladen**.
2. Den angezeigten **Einladungslink** schickt er dem Mitspieler, zum Beispiel per Messenger, oder lässt ihn den **QR-Code** scannen. Der Verbindungscode steht gepackt hinter dem `#` des Links und wird deshalb nicht an GitHub übertragen.
3. Der Mitspieler öffnet den Link, trägt auf Wunsch seinen Namen ein und drückt **Antwortcode erzeugen**. Den Antwortcode schickt er zurück.
4. Der Gastgeber fügt den Antwortcode ein. Damit ist der Platz besetzt, und der Name des Mitspielers steht am Tisch.

Während einer Partie hält die Seite den Bildschirm wach, damit sich das Handy nicht sperrt und die Verbindung abreißt (wo der Browser das unterstützt).

**Wiedereinstieg:** Reißt die Verbindung eines Mitspielers während der Partie ab (WLAN-Wechsel, Handy gesperrt, Seite neu geladen), hält der Gastgeber den Platz drei Minuten frei; das Spiel wartet an diesem Platz. Bei kurzen Aussetzern versucht der Gastgeber zuerst einen ICE-Neustart über die bestehende Verbindung, ganz ohne neue Codes. Klappt das nicht, drückt er am Bierdeckel **Neu einladen** und schickt den neuen Link; der Mitspieler kommt mit seiner Hand zurück. Alternativ übernimmt auf Knopfdruck oder nach Ablauf der Frist ein Bot.

Damit sich Geräte über das Internet finden, ist der frei nutzbare STUN-Server von Cloudflare (`stun:stun.cloudflare.com:3478`) voreingestellt. Er nennt jedem Gerät seine öffentliche Adresse und sieht dabei die IP-Adressen der Spieler; die Spieldaten selbst laufen direkt zwischen den Geräten. Gäste übernehmen den Eintrag automatisch aus der Einladung. Der Gastgeber kann ihn ändern oder leeren. Ohne STUN-Server klappt die Verbindung nur im selben Netz, und auch dort nicht immer: Die Browser tauschen ihre lokalen Adressen nur verdeckt als mDNS-Namen (`….local`) aus, und manche Router (Mesh, Gastnetz, abgeschirmte Geräte) lassen das nicht durch. Für schwierige Netze, etwa wenn beide im Mobilfunk sind, lässt sich unter „Verbindung über das Internet“ ein eigener TURN-Server (Relay) mit Benutzer und Passwort eintragen; voreingestellt ist keiner. Die Zugangsdaten reisen nicht in der Einladung mit (Gäste haben bei Bedarf ein eigenes Feld), und das Passwort wird nicht gespeichert.

## Sicherheit

- Keine externen Skripte, Schriften oder Bilder. Die Content-Security-Policy erlaubt nur Dateien vom selben Ort und keine Netzwerkabfragen aus dem Skript. Ausgenommen sind nur die direkten WebRTC-Verbindungen zwischen den Spielern, der STUN-Server (voreingestellt Cloudflare, abschaltbar) und ein selbst eingetragener TURN-Server.
- Kein `innerHTML`, kein `eval`. Alle Texte werden per `textContent` gesetzt.
- Mehrgerätespiel: Der Gastgeber führt die Partie und prüft jeden Zug. Gäste können nur für ihren eigenen Platz spielen und erhalten nie die Handkarten der anderen. Gäste prüfen jede Nachricht des Gastgebers, bevor sie angezeigt wird. Zuschauer bekommen den Tisch ohne Handkarten.
- Wiedereinstieg: Jeder Mitspieler bekommt beim Beitritt über die verschlüsselte Verbindung einen zufälligen Platz-Schlüssel (128 Bit), den sein Browser einen Tag lang speichert. Er schickt ihn nur an denselben Gastgeber zurück (erkannt am DTLS-Fingerabdruck). Ein Gerät ohne passenden Schlüssel kommt nur mit Zustimmung des Gastgebers auf einen vergebenen Platz. Schlüssel stehen nie in den kopierten Codes oder Links.
- Chat: nur reiner Text (`textContent`), ohne Steuer- und Richtungszeichen, höchstens 140 Zeichen und gedrosselt. Der Gastgeber prüft und verteilt, Gäste prüfen erneut. Wer ihn nicht sehen will, blendet ihn unter „Anzeige“ aus.
- Die Seite lässt sich nicht in fremden Rahmen (iframes) spielen.
- Statistik, Name, Einstellungen und die laufende Partie liegen nur im Speicher des Browsers (localStorage) und werden nie übertragen.

## Entwicklung

Es gibt keine Abhängigkeiten und keinen Build-Schritt. Bei jedem Hochladen laufen Engine-Tests und Browser-Test automatisch über GitHub Actions (`.github/workflows/tests.yml`). Die Spiellogik (`js/engine.js`) ist reines JavaScript ohne Browser-APIs und hat Einheitstests:

```sh
node --test tests/*.test.mjs     # oder: npm test
```

Der Browser-Test (`tests/browser-smoke.mjs`) spielt mit Playwright eine Partie an einem Gerät und eine Partie Host/Gast über WebRTC, prüft den Wiedereinstieg nach dem Neuladen und verbindet WebKit (Safari-Engine) mit Chromium. Er braucht `playwright-core`, Chromium und WebKit, zum Beispiel aus dem offiziellen Playwright-Container:

```sh
docker run --rm --shm-size 1g -v "$PWD":/app:ro mcr.microsoft.com/playwright:v1.66.1-noble sh -c \
  'mkdir -p /tmp/pw && cd /tmp/pw && npm i --silent playwright-core@1.66.1 && cp /app/tests/browser-smoke.mjs . && node browser-smoke.mjs'
```

### Aufbau

| Pfad | Inhalt |
| --- | --- |
| `index.html` | Seite mit allen Ansichten |
| `css/style.css` | Wirtshausoptik (Holz, Kreidetafel, Bierdeckel) |
| `js/engine.js` | Regeln, Ansage, Stiche, Wertung, Bobbl, Prüfung der Netznachrichten |
| `js/bot.js` | Bots für freie Plätze |
| `js/cards.js` | Kartenbilder und Eckzeichen |
| `js/net.js` | WebRTC-Verbindung über gepackte Codes |
| `js/qr.js` | QR-Code-Erzeuger für den Einladungslink (selbst geschrieben) |
| `js/klang.js` | Klangeffekte per Web Audio |
| `js/sprache.js` | Sprüche am Tisch, Hochdeutsch oder Fränkisch |
| `js/app.js` | Einstieg der Oberfläche: Start, Hilfe, Optionen, Verlassen |
| `js/ui-basis.js` | gemeinsamer Zustand, Speicher, DOM-Hilfen |
| `js/ui-regeln.js` | Hausregel-Formular |
| `js/ui-besetzen.js` | Tisch besetzen, Einladungen, Zuschauer, Beitreten |
| `js/ui-spiellauf.js` | Spiellauf, Bots, Speichern und Fortsetzen |
| `js/ui-tisch.js` | Darstellung des Tisches, Austeilen, Tastenkürzel |
| `js/ui-einsteiger.js` | Namensdialog, Schnellstart, Tipps, Begriffe |
| `js/ui-gespraech.js` | Sprüche und Chat |
| `js/statistik.js`, `js/ui-statistik.js` | eigene Statistik (Zählung ohne DOM, Anzeige in der Hilfe) |
| `sw.js`, `manifest.webmanifest` | Offline-Betrieb und Installation als App |
| `img/` | Kartenscans (WebP), Holzmaserung, App-Symbole (`img/symbole/`) |
| `fonts/` | Caveat (als `kreide.woff2`) mit Lizenztexten; der Schriftzug in `img/logo-*.svg` ist aus UnifrakturMaguntia gesetzt |
| `tests/` | Engine-, Bot-, Netz-, QR- und Statistik-Tests, Browser-Test und Stärkemessung der Bots (`bot-staerke.mjs`) |

### Veröffentlichen auf GitHub Pages

Unter *Settings → Pages* als Quelle **„GitHub Actions“** wählen. Dann veröffentlicht der Workflow die Seite erst, wenn Engine- und Browser-Test grün sind. Mit „Deploy from a branch“ (`main`, `/ (root)`) geht es auch, dann aber ohne diese Sperre; die leere Datei `.nojekyll` muss in dem Fall mit hochgeladen werden.

Änderungen stehen in [CHANGELOG.md](CHANGELOG.md), Hinweise zum Mitmachen in [CONTRIBUTING.md](CONTRIBUTING.md).

## Grenzen

- Die Bots der Stufe „wie am Stammtisch“ spielen bis zu den letzten vier Karten nach Faustregeln und gefallenen Karten und rechnen erst danach voraus; „gemütlich“ rechnet nie voraus. Geübte Spieler schlagen beide. Die Stärke misst `node tests/bot-staerke.mjs`.
- Nicht umgesetzte Regelvarianten (u. a. Auskarten) stehen in [RECHERCHE.md](RECHERCHE.md).

## KI-Hinweis

Dieses Projekt wurde mit Hilfe von KI entwickelt: Programmcode, Texte und die Regelrecherche entstanden mit **[Claude](https://claude.com/claude-code)**, dem KI-Assistenten von Anthropic. Regeln, Wertung und Darstellung wurden in mehreren Runden mit automatischen Tests und Spieltests geprüft. Fehler sind trotzdem möglich – Hinweise gerne als Issue.

## Lizenz

Der Programmcode steht unter der [MIT-Lizenz](LICENSE).

Fremde Bestandteile haben eigene Lizenzen. Die Einzelheiten stehen in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

- **Spielkarten:** „Fränkisches Bild (G. M. Neumann, Würzburg, 1860), bayerische Kolorierung“, Sammlung Dr. Jürgen Kranich, Inv.-Nr. K 278.
  - Die Scans stammen aus Wikimedia Commons (Dateien `SPKW-Q9072-K278-*`).
  - Sie sind gemeinfrei (Public Domain Mark 1.0).
  - Für dieses Projekt wurden sie zugeschnitten und verkleinert.
- **Schriften:** Caveat (als `kreide.woff2`, auf die benötigten Zeichen verkleinert), SIL Open Font License 1.1. Der Schriftzug „Mucken“ (`img/logo-*.svg`) ist aus UnifrakturMaguntia gesetzt und als Umrisse gespeichert, ebenfalls SIL Open Font License 1.1; die Schriftdatei selbst wird nicht mitgeliefert.
- **Klang-Code:** übernommen aus adFreeCell, MIT-Lizenz.
- **Holzmaserung:** selbst erstellt, MIT-Lizenz.
