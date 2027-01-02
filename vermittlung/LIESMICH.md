# Vermittlungsdienst für Mucken

Ein kleiner Cloudflare Worker, der den Verbindungsaufbau zwischen Gastgeber und Gast vermittelt.
Mit ihm schickt der Gastgeber nur noch einen kurzen Link für alle. Wer ihn öffnet, drückt **Zum Tisch**
und ist verbunden (zunächst im Wartebereich). Einen Antwortcode muss niemand mehr zurückschicken. Zusätzlich kann der Dienst
Zugangsdaten für den TURN-Server von Cloudflare ausgeben. Damit klappt die Verbindung auch dort,
wo eine Direktverbindung scheitert, etwa wenn beide im Mobilfunk sind.

Ohne den Dienst funktioniert Mucken über Einladungen von Hand mit Antwortcode. Fällt der Dienst
aus, fällt die Seite von selbst auf diesen Weg zurück.

## Was der Dienst sieht und was nicht

- **Angebot und Antwort** (die WebRTC-Verbindungsbeschreibungen) bekommt er nur verschlüsselt
  (AES-GCM, 128 Bit). Der Schlüssel steht im Link hinter dem `#` und wird nie an einen Server
  geschickt.
- Er sieht die **IP-Adressen** der Anfragenden. Zum Begrenzen der Anfragen zählt er sie je Stunde,
  nur als gesalzenen Hash und bei IPv6 nur das /48-Netz.
- Ein Tisch lebt, solange der Gastgeber am Tisch ist (er fragt ständig nach neuen Klopfern), und danach
  noch **30 Minuten**. Dann löscht ein Alarm alles. Nur der Hash des Geheimnisses (dazu die Hashes abgelöster Gastgeber und
  die Epoche) bleibt noch einen Tag als Grabstein, damit niemand anderes die Kennung aus einem verschickten Link übernehmen kann. Beim
  Verlassen des Tisches löscht der Gastgeber den Tisch selbst. Ein Anklopfen ohne Fortgang verfällt
  nach 2 Minuten.
- Vom Gastgeber eines Tisches sind nur **Hashes** gespeichert (Geheimnis, Nachfolge-Zeichen), kein Klartext
  (die ältere Einzel-Einladung unter `/v1/e` hält ihr Geheimnis dagegen im Klartext). Dazu kommt
  für den Gastgeberwechsel die „Kiste“: ein Schlüssel zu einem Spielstand, den der Dienst selbst nie bekommt
  (der läuft direkt zwischen den Geräten).
- Auch den Namen des Gastgebers für die Vorschau und den Namen, mit dem ein Gast anklopft, bekommt er nur
  verschlüsselt mit demselben Schlüssel aus dem Link.
- Die Spieldaten selbst laufen nie über den Worker. Sie gehen direkt oder über TURN zwischen den
  Geräten und sind dabei DTLS-verschlüsselt.
- Nur die Seite unter `ERLAUBT` darf den Dienst nutzen. Die Prüfung läuft über den `Origin`-Header.

## TURN und Kosten

Cloudflare Realtime TURN kostet nach einem Freikontingent von **1.000 GB im Monat** 0,05 $ je GB
ausgehenden Verkehrs. Eine Mucken-Partie braucht über TURN grob 1–5 MB. Ein echtes Risiko entsteht
daher nur durch Missbrauch. Deshalb gibt der Dienst Zugangsdaten nur an einem offenen Tisch aus:

- **Gastgeber:** höchstens einmal je Stunde (zum Auffrischen) je Tisch, und erst wenn schon einmal jemand
  angeklopft hat. Ein bloß angelegter Tisch bekommt kein TURN.
- **Gast:** erst, wenn der Gastgeber ihm ein Angebot gemacht hat (beim Abholen), höchstens dreimal je
  Gast-Zeichen. Wer nur anklopft – auch ein Gesperrter –, bekommt nichts.
- **Je Tisch:** höchstens 250 Zugangsdaten am Tag. Anklopfen: 2000 neue Klopfer in der Stunde, davon 120 und
  gleichzeitig 10 offene je Anschluss; wer schon einen laufenden Beitritt hat, klopft frei weiter (klopft dieselbe
  Kennung binnen 3 Sekunden erneut, gilt das als dasselbe Klopfen). Eine Ablehnung
  belegt ihren Platz nur noch 15 Sekunden. Wer den Link hat und viele Anschlüsse nutzt, kann einen Tisch trotzdem
  eine Weile verstopfen – dann hilft „Neuer Link“.
- **Pro IP-Adresse (IPv6: je /48):** höchstens 20 Abrufe je Stunde und 60 je Tag. Ein einzelner
  Anschluss kann die Tagesgrenze des Dienstes also nicht allein aufbrauchen. Scheitert die Ausgabe an
  dieser oder einer der folgenden Grenzen, bekommt der Tisch seinen Anteil zurück: Über viele Abrufe von
  einem Anschluss lässt sich das Tageskontingent eines Tisches so nicht leeren.
- **Für den ganzen Dienst:** höchstens `TURN_PRO_TAG` Zugangsdaten je Tag, voreingestellt 300. Danach
  gibt es bis zum nächsten Tag kein TURN mehr, das Spiel verbindet dann ohne Relais.
- **Eigene Monatsgrenze:** Der Dienst fragt alle 5 Minuten bei Cloudflare ab, wie viel TURN-Verkehr
  seit Monatsanfang lief, und gibt ab `TURN_GB_PRO_MONAT` (voreingestellt 50 GB) keine Zugangsdaten
  mehr aus. Ohne Statistik-Zugang (`STATISTIK_TOKEN`, `KONTO_ID`) oder wenn die Abfrage scheitert,
  gibt es vorsichtshalber gar kein TURN.
- **Gültigkeit der Zugangsdaten:** 2 Stunden. Schon ausgegebene Zugangsdaten laufen nach Erreichen der
  Grenze also höchstens noch so lange. Läuft eine Verbindung über das Relais, holt der Gastgeber 30 Minuten
  vor dem Ablauf frische (der Dienst gibt ihm höchstens stündlich neue), schickt sie dem Gast über die
  bestehende Verbindung und handelt sie neu aus – die Spielenden merken davon nichts. Nutzt die
  Verbindung das Relais des Gastes, bittet der Gast den Gastgeber darum. Nur wenn das 10 Minuten vor dem
  Ablauf nicht geklappt hat, warnt die Seite; dann trennt Cloudflare die Verbindung, und der Gast kommt
  über denselben Link von selbst zurück. Ist die Monatsgrenze erreicht, gibt es keine frischen mehr.

Ehrlich gesagt: Ohne Anmeldung kann jeder, der die Seite nachbaut, Tische anlegen und so
TURN-Zugangsdaten bekommen. Die Grenzen deckeln, wie viele das sind, aber nicht, wie viel Verkehr
jemand darüber schickt. Laut Cloudflare gibt es keine harte Ausgabengrenze. Bitte deshalb im
Cloudflare-Konto unter *Manage Account → Billing → Notifications* eine **Budget-Benachrichtigung**
einrichten, etwa bei 1 $. Wer gar kein Risiko will, lässt die TURN-Geheimnisse weg. Der Dienst
vermittelt dann nur.

## Einrichten

Du brauchst ein kostenloses Cloudflare-Konto und Node.js, um `wrangler` auszuführen. Alle Befehle
laufen in diesem Ordner.

1. **Anmelden:**
   `npx wrangler login`
2. **Dienst hochladen:**
   `npx wrangler deploy`
   Am Ende steht die Adresse, zum Beispiel `https://mucken-vermittlung.<name>.workers.dev`.
3. **TURN einrichten (freiwillig, aber empfohlen):**
   - Im Cloudflare-Dashboard unter *Realtime → TURN Server* einen TURN-Schlüssel anlegen.
   - Dessen Kennung (*Turn Token ID*) und API-Token notieren.
   - Dann eintragen:
     ```
     npx wrangler secret put TURN_KEY_ID
     npx wrangler secret put TURN_API_TOKEN
     npx wrangler secret put KONTO_ID
     npx wrangler secret put STATISTIK_TOKEN
     ```
   `STATISTIK_TOKEN` ist ein API-Token nur mit dem Recht *Account → Account Analytics → Read*. Ohne
   dieses Token und die Konto-ID gibt der Dienst kein TURN aus (Monatsgrenze, siehe oben).
   Ohne diese beiden Geheimnisse läuft der Dienst trotzdem, nur eben ohne TURN.
   Die Tagesgrenze lässt sich in `wrangler.toml` unter `[vars]` mit `TURN_PRO_TAG = "…"` ändern.
4. **Seite auf den Dienst einstellen**, an zwei Stellen mit genau derselben Adresse (ohne `/` am Ende):
   - In `js/konfig.js`: `export const VERMITTLUNG = 'https://mucken-vermittlung.<name>.workers.dev';`
   - In `index.html` in der Content-Security-Policy `connect-src 'none'` ersetzen durch
     `connect-src https://mucken-vermittlung.<name>.workers.dev`.

   Ein Test (`tests/net.test.mjs`) prüft, dass beide Stellen zusammenpassen.
5. Läuft die Seite nicht unter `https://laserrapt0r.github.io`, in `wrangler.toml` die Adresse bei
   `ERLAUBT` anpassen (mehrere durch Komma getrennt) und erneut `npx wrangler deploy` ausführen.

## Schnittstelle

Die Seite nutzt den **Tisch** unter `/v1/t/:id`. Ein Link `…#t=ID.SCHLÜSSEL` gilt für alle; der Schlüssel
verschlüsselt Angebote und Antworten (AES-GCM) und bleibt im Browser.

| Anfrage | Inhalt | Wer |
|---|---|---|
| `PUT /v1/t/:id` | `{ geheim, info?, turn? }` → `{ epoche, iceServers? }` | Gastgeber öffnet den Tisch, erneuert ihn oder holt TURN. Fremdes Geheimnis an einem lebenden Tisch: 409 `belegt` bzw. `abgeloest` |
| `GET /v1/t/:id` | → `{ info, epoche, verwaist }` | Vorschau für den Gast |
| `POST /v1/t/:id/klopfen` | `{ anfrage, gast? }` → `{ gast, epoche, verwaist }` | Gast klopft an (mit Name und Ausweis-Kennung in `anfrage`, verschlüsselt) |
| `POST /v1/t/:id/warten` | `{ geheim }` → `{ ereignisse }` | Gastgeber wartet bis 20 s auf Klopfer und Antworten; zugleich sein Lebenszeichen |
| `POST /v1/t/:id/angebot` | `{ geheim, gast, angebot \| abgelehnt, grund?, weg? }` | Gastgeber legt für einen Klopfer ein Angebot ab oder lehnt ab (voll, oder `grund: 'gesperrt'` bzw. `'selbst'`); `weg` entfernt ein unlesbares Klopfen sofort |
| `POST /v1/t/:id/abholen` | `{ gast }` → `{ angebot, iceServers? } \| { abgelehnt, grund? } \| { warte, verwaist }` | Gast wartet bis 20 s auf sein Angebot (mit TURN); 409 `ersetzt`, wenn er neu geklopft hat |
| `POST /v1/t/:id/antwort` | `{ gast, antwort }` | Gast antwortet, nur einmal je Angebot |
| `POST /v1/t/:id/nachfolge` | `{ geheim, liste, kiste? }` | Gastgeber hinterlegt bis zu drei Hashes von Nachfolge-Zeichen und den Schlüssel („Kiste“) zum verschlüsselten Spielstand, den die Nachfolger vorab bekommen |
| `POST /v1/t/:id/uebernehmen` | `{ token, geheimNeu, epoche }` → `{ epoche, kiste, iceServers? }` | Nachfolger übernimmt einen verwaisten Tisch, in der hinterlegten Reihenfolge gestaffelt; nur er bekommt die Kiste. Ging die Antwort verloren, liefert dieselbe Anfrage (gleiches Zeichen, gleiches neues Geheimnis) 10 Minuten lang dieselbe Antwort |
| `POST /v1/t/:id/uebergeben` | `{ geheim }` | Gastgeber geht absichtlich: der Tisch gilt sofort als verwaist, die Staffel der Nachfolger gilt weiter |
| `DELETE /v1/t/:id` | `{ geheim }` | Gastgeber schließt den Tisch |

`id` besteht aus 22 Zeichen base64url (128 Bit Zufall), `geheim`, `gast` und `token` aus 32 Hex-Zeichen.
Verwaist ist ein Tisch, wenn der Gastgeber 45 Sekunden nicht mehr gewartet hat. Die ältere
Einzel-Einladung unter `/v1/e/:id` bleibt für Seiten älterer Versionen erhalten, gibt aber kein TURN mehr aus.

Obergrenzen je IP-Adresse und Stunde: 120 Tische bzw. Einladungen, 600 Lese- bzw. Klopf-Anfragen, 2000
Abhol-Anfragen, 20 TURN-Abrufe. Das Warten des Gastgebers am Tisch zählt nicht mit: Es ist sein
Lebenszeichen, und wer im selben Netz die Grenze ausschöpft, soll den Tisch nicht verwaisen lassen können.
Warte-Anfragen ohne gültig geformtes Geheimnis weist der Worker sofort ab; solche mit falschem Geheimnis
erreichen den Tisch und kosten dort eine Anfrage (ohne Grenze – ein bewusster Kompromiss). Der Hash der IP-Adresse ist mit `ZAEHL_SALZ` gesalzen (freiwilliges
Geheimnis, sonst mit dem TURN-Token).

## Lokal testen

`npx wrangler dev --var ERLAUBT:http://127.0.0.1:8123` startet den Dienst auf Port 8787.
`tests/vermittlung-worker.mjs` prüft das Protokoll direkt, auch gleichzeitiges Anklopfen, Übernahme und
Grabstein. `tests/vermittlung-e2e.mjs` spielt damit einen Tisch mit mehreren Browsern durch: Wartebereich,
Setzen, Zuschauen, Neuladen, Abriss, neuer Link und den Rückfall ohne Dienst.
