# Änderungen

Alle nennenswerten Änderungen an Mucken. Die Versionsnummern folgen grob [Semantic Versioning](https://semver.org/lang/de/).

## Unveröffentlicht

### Neu
- **Statistik** als Reiter in der Hilfe: Runden gewonnen und verloren, selbst angesagte Spiele je Spielart, Schneider und Schwarz, Kontra & Co., Bobbl, Hänger und bei „um Geld“ der Saldo des eigenen Paares. Gezählt wird jede Runde genau einmal und nur, wenn am Gerät genau ein Mensch mitspielt (gegen Bots, als Gastgeber oder Gast); am gemeinsamen Gerät und als Zuschauer nicht. Die Werte bleiben auf dem Gerät und lassen sich zurücksetzen.

### Geändert
- **Dezente Bewegung am Tisch:** Eine gespielte Karte gleitet jetzt von ihrem Platz (aus der eigenen Hand bzw. vom Kartenfächer des Mitspielers) in die Tischmitte, statt plötzlich zu erscheinen. Ein voller Stich bleibt kurz liegen und gleitet dann zum Platz des Gewinners. Das Spieltempo bleibt gleich; bei „Bewegung reduzieren“ im System entfällt beides.
- Beim Austeilen kommen die Karten ungeordnet in die Hand, so wie sie fallen; erst danach ordnen sie sich sichtbar ein.
- Der Schriftzug „Mucken“ ist jetzt eine Grafik; die Frakturschrift wird nicht mehr geladen (schnellerer Start).

- **Mundart oberfränkischer:** Statuszeilen und Sprüche klingen jetzt nach Oberfranken statt nach Oberbayern (etwa „gsacht“, „is dra“, „Gout gspielt!“, „Massl ghabt“, „Nu a Ründla“).

### Behoben
- Wird ein Spiel (etwa Geier) zugeschaltet, springt die Rangfolge nicht mehr auf „Geier über Wenz über Muck“: Das neue Spiel reiht sich nach seinem Wert ein, die bisherige Reihenfolge bleibt.

## 0.3.3 – 30.12.2026

### Geändert
- Auch Knöpfe (etwa „Re!“, „Bassd scho“, „Nu a Runde – neu gebn“), Überschriften, Bierdeckel und Spielstand verwenden jetzt die Leseschrift statt der Fraktur. Fraktur bleibt nur im Schriftzug „Mucken“.

## 0.3.2 – 30.12.2026

### Geändert
- **Große Bildschirme:** Ab etwa 1600×900 wächst alles mit (bei 4K rund doppelt so groß), Tisch und Tafeln nutzen den Platz. Handys und Tablets bleiben unverändert.
- **Lesbarere Dialoge:** Hausregeln, Tisch besetzen, Beitreten, Hilfe, Namensdialog, Abrechnung und Erklärungen stehen in einer ruhigen Leseschrift; die Kreide-Handschrift bleibt dem Spieltisch.
- Der Mitspieler „Hias“ heißt jetzt „Klaus“.

## 0.3.1 – 30.12.2026

### Behoben
- Spielbare Karten wurden am Zug fälschlich abgedunkelt (seit 0.3.0).
- Sprechblasen blinkten beim Neuzeichnen des Tisches (etwa beim Austeilen) immer wieder auf.

### Geändert
- **STUN-Server voreingestellt** (Cloudflare, änderbar, leer = nur im selben WLAN). Gäste übernehmen ihn automatisch aus der Einladung, damit das Spiel über das Internet ohne Einstellungen klappt.
- Der Maßkrug auf dem Tisch ist weg; die Kontra-Knöpfe sitzen jetzt in der Tischecke.

## 0.3.0 – 30.12.2026

### Neu
- **Chat** beim Spiel über mehrere Geräte, zusammen mit den Sprüchen im Menü „Sagen“. Nur reiner Text, höchstens 140 Zeichen, gedrosselt; in „Anzeige“ ausblendbar.
- **Namensdialog** beim Spielstart, vorausgefüllt mit dem zuletzt benutzten Namen.
- **Schnell losspielen:** mit den zuletzt benutzten Hausregeln sofort gegen drei Bots.
- **Übungsrunde mit Tipps** (Hilfe → Grundregeln) und die Einstellung „Tipps für Einsteiger“.
- **Zuschauer:** Der Gastgeber kann bis zu drei Zuschauer einladen. Sie sehen den Tisch ohne Handkarten.
- **Plätze tauschen** vor Spielbeginn („als Partner“), auch mit schon verschickter Einladung.
- **Tastenkürzel** und Ansagen für Bildschirmleser (siehe Hilfe → Am Tisch).
- **Begriffe zum Antippen:** Bobbl, Hänger, Einwurf, Kontra, Augen erklären sich auf Wunsch.
- Gesperrte Karten sagen beim Antippen, warum sie nicht gehen.
- Abrechnung nennt die nötigen Augen und den Abstand zum Bobbl.

### Geändert
- Scheitert die Verbindung, weil sich zwei Geräte im WLAN nicht über ihre verdeckten mDNS-Adressen finden, sagt die Meldung das jetzt genau und rät zu einem STUN-Server. Gäste werden gebeten, die Seite bis zum Austeilen offen zu lassen.
- `js/app.js` in mehrere Module aufgeteilt.
- GitHub Actions kann die Seite erst nach grünen Tests veröffentlichen (Pages-Quelle „GitHub Actions“).

## 0.2.0 – 30.12.2026

### Neu
- Stärkere Bots: Ausspielen nach Rolle, Kartengedächtnis, Ansage nach Handgüte (auch Schneider und Schwarz), überlegteres Kontra.
- Partie wird gespeichert und lässt sich fortsetzen.
- Ansagehilfe mit Trumpfzahl je Spiel.
- Feste Sprüche am Tisch, auch über das Netz.
- Offline-Betrieb und Installation als App.
- Gepackte Einladungscodes und QR-Code.
- Hausregeln Hänger und Geld-Abrechnung.

### Geändert
- Kartenbilder als WebP, Fraktur als WOFF2 („Mucken Fraktur“).

## 0.1.0 – 30.12.2026

- Erste Veröffentlichung: Mucken im Browser mit Hausregel-Baukasten, Bots, Spiel an einem Gerät und über WebRTC.
- Einladung als Link, eigener Name für Gäste, Bildschirm bleibt wach, Bots schmieren, Tests auf GitHub Actions.
