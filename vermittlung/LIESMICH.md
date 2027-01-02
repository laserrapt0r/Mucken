# Vermittlungsdienst für Mucken

Ein kleiner Cloudflare Worker, der den Verbindungsaufbau zwischen Gastgeber und Gast vermittelt.
Mit ihm schickt der Gastgeber nur noch einen kurzen Link. Der Gast öffnet ihn, drückt **Mitspielen**
und ist verbunden. Einen Antwortcode muss niemand mehr zurückschicken. Zusätzlich kann der Dienst
Zugangsdaten für den TURN-Server von Cloudflare ausgeben. Damit klappt die Verbindung auch dort,
wo eine Direktverbindung scheitert, etwa wenn beide im Mobilfunk sind.

Ohne den Dienst funktioniert Mucken wie bisher über Einladungslink und Antwortcode. Fällt der Dienst
aus, fällt die Seite von selbst auf diesen Weg zurück.

## Was der Dienst sieht und was nicht

- **Angebot und Antwort** (die WebRTC-Verbindungsbeschreibungen) bekommt er nur verschlüsselt
  (AES-GCM, 128 Bit). Der Schlüssel steht im Link hinter dem `#` und wird nie an einen Server
  geschickt.
- Er sieht die **IP-Adressen** der Anfragenden. Zum Begrenzen der Anfragen zählt er sie je Stunde,
  nur als gesalzenen Hash und bei IPv6 nur das /48-Netz.
- Eine Einladung lebt **30 Minuten** nach dem letzten Ablegen des Angebots. Danach löscht ein Alarm
  Angebot und Antwort. Nur das Geheimnis des Gastgebers bleibt noch einen Tag als Grabstein, damit
  niemand anderes die Kennung aus einem verschickten Link übernehmen kann. Beim Verlassen des Tisches
  löscht der Gastgeber seine Einladungen selbst.
- Die Spieldaten selbst laufen nie über den Worker. Sie gehen direkt oder über TURN zwischen den
  Geräten und sind dabei DTLS-verschlüsselt.
- Nur die Seite unter `ERLAUBT` darf den Dienst nutzen. Die Prüfung läuft über den `Origin`-Header.

## TURN und Kosten

Cloudflare Realtime TURN kostet nach einem Freikontingent von **1.000 GB im Monat** 0,05 $ je GB
ausgehenden Verkehrs. Eine Mucken-Partie braucht über TURN grob 1–5 MB. Ein echtes Risiko entsteht
daher nur durch Missbrauch. Deshalb gibt der Dienst Zugangsdaten nur innerhalb einer Einladung aus:

- **Gastgeber:** einmal beim Reservieren einer Einladung, bevor er das Angebot erzeugt. Weitere
  Aufrufe auf dieselbe Reservierung liefern keine neuen Zugangsdaten.
- **Gast:** erst nachdem er die Einladung eingelöst hat, höchstens dreimal je Einlösung, etwa nach
  einem Neuladen.
- **Pro IP-Adresse (IPv6: je /48):** höchstens 20 Abrufe je Stunde und 60 je Tag. Ein einzelner
  Anschluss kann die Tagesgrenze des Dienstes also nicht allein aufbrauchen.
- **Für den ganzen Dienst:** höchstens `TURN_PRO_TAG` Zugangsdaten je Tag, voreingestellt 300. Danach
  gibt es bis zum nächsten Tag kein TURN mehr, das Spiel verbindet dann ohne Relais.
- **Eigene Monatsgrenze:** Der Dienst fragt alle 5 Minuten bei Cloudflare ab, wie viel TURN-Verkehr
  seit Monatsanfang lief, und gibt ab `TURN_GB_PRO_MONAT` (voreingestellt 50 GB) keine Zugangsdaten
  mehr aus. Ohne Statistik-Zugang (`STATISTIK_TOKEN`, `KONTO_ID`) oder wenn die Abfrage scheitert,
  gibt es vorsichtshalber gar kein TURN.
- **Gültigkeit der Zugangsdaten:** 10 Stunden. Schon ausgegebene Zugangsdaten laufen nach Erreichen der
  Grenze also höchstens noch so lange. Die Seite warnt 30 Minuten vor dem Ablauf, wenn die Verbindung
  über das eigene Relais läuft. Läuft eine Verbindung über TURN länger, trennt Cloudflare sie;
  der Gast kommt über denselben Link von selbst zurück. Der Gastgeber holt dafür beim Erneuern eines
  Links frische Zugangsdaten, sobald seine älter als eine Stunde sind.

Ehrlich gesagt: Ohne Anmeldung kann jeder, der die Seite nachbaut, Einladungen anlegen und so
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

| Anfrage | Inhalt | Wer |
|---|---|---|
| `PUT /v1/e/:id` | `{ geheim, turn: true }` → `{ iceServers? }` | Gastgeber reserviert die Kennung und holt TURN |
| `PUT /v1/e/:id` | `{ geheim, angebot }` | Gastgeber legt das Angebot ab bzw. erneuert es (Antwort und Einlösung verfallen) |
| `GET /v1/e/:id` | → `{ angebot, vergeben }` | Gast liest das Angebot (Vorschau) |
| `POST /v1/e/:id/einloesen` | `{ gast? }` → `{ gast, iceServers? }` | Gast nimmt die Einladung, bevor er die Verbindung aufbaut; nur ein Gerät (sonst 409). Ohne Antwort gibt eine Einlösung nach 90 s wieder frei |
| `POST /v1/e/:id/antwort` | `{ gast, antwort }` | Gast antwortet, nur mit seinem Einlöse-Zeichen |
| `POST /v1/e/:id/warten` | `{ geheim }` | Gastgeber wartet bis 20 s auf die Antwort (204 = noch keine) |
| `DELETE /v1/e/:id` | `{ geheim }` | Gastgeber zieht die Einladung zurück |

`id` besteht aus 22 Zeichen base64url (128 Bit Zufall), `geheim` aus 32 Hex-Zeichen. Scheitert eine
Verbindung oder reißt sie ab, vor oder während der Partie, legt der Gastgeber unter derselben Kennung
ein neues Angebot ab. Der Link bleibt dadurch gültig, solange der Gastgeber am Tisch ist, und die
Seite des Gastes klopft nach einem Abriss oder Neuladen von selbst wieder an. Eine unbrauchbare Antwort verwirft der
Gastgeber ebenso, indem er das Angebot neu ablegt.

Obergrenzen je IP-Adresse und Stunde: 120 Einladungen, 600 Lese- bzw. Einlöse-Anfragen, 2000
Warte-Anfragen (eine offene Einladung braucht etwa 180), 20 TURN-Abrufe. Der Hash der IP-Adresse ist mit `ZAEHL_SALZ` gesalzen (freiwilliges
Geheimnis, sonst mit dem TURN-Token).

## Lokal testen

`npx wrangler dev --var ERLAUBT:http://127.0.0.1:8123` startet den Dienst auf Port 8787.
`tests/vermittlung-worker.mjs` prüft das Protokoll direkt, auch gleichzeitiges Einlösen und
gleichzeitige Antworten. `tests/vermittlung-e2e.mjs` spielt damit Einladung, gescheiterten Versuch, Neuladen, Zuschauer und
den Rückfall ohne Dienst mit mehreren Browsern durch.
