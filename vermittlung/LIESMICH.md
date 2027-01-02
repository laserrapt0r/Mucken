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
  und zwar nur als Hash.
- Eine Einladung lebt höchstens **30 Minuten**. Danach löscht ein Alarm alles, ebenso sobald der Gast
  verbunden ist.
- Die Spieldaten selbst laufen nie über den Worker. Sie gehen direkt oder über TURN zwischen den
  Geräten und sind dabei DTLS-verschlüsselt.
- Nur die Seite unter `ERLAUBT` darf den Dienst nutzen. Die Prüfung läuft über den `Origin`-Header.

## TURN und Kosten

Cloudflare Realtime TURN kostet nach einem Freikontingent von **1.000 GB im Monat** 0,05 $ je GB
ausgehenden Verkehrs. Eine Mucken-Partie braucht über TURN grob 1–5 MB. Ein echtes Risiko entsteht
daher nur durch Missbrauch. Deshalb gibt der Dienst Zugangsdaten nur innerhalb einer Einladung aus:

- **Gastgeber:** nur mit dem Geheimnis seiner Einladung.
- **Gast:** höchstens einmal, solange die Einladung unbeantwortet ist.
- **Pro IP-Adresse:** höchstens 30 Abrufe je Stunde.
- **Gültigkeit der Zugangsdaten:** 2 Stunden.

Laut Cloudflare gibt es keine harte Ausgabengrenze. Bitte deshalb im Cloudflare-Konto unter
*Manage Account → Billing → Notifications* eine **Budget-Benachrichtigung** einrichten, etwa bei 1 $.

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
     ```
   Ohne diese beiden Geheimnisse läuft der Dienst trotzdem, nur eben ohne TURN.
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
| `PUT /v1/e/:id` | `{ angebot, geheim }` | Gastgeber legt die Einladung ab bzw. erneuert sie |
| `GET /v1/e/:id` | → `{ angebot, beantwortet }` | Gast holt das Angebot |
| `POST /v1/e/:id/antwort` | `{ antwort }` | Gast antwortet; nur die erste Antwort zählt (danach 409) |
| `POST /v1/e/:id/warten` | `{ geheim }` | Gastgeber wartet bis 25 s auf die Antwort (204 = noch keine) |
| `DELETE /v1/e/:id` | `{ geheim }` | Gastgeber zieht die Einladung zurück |
| `POST /v1/e/:id/turn` | `{ geheim? }` | TURN-Zugangsdaten (siehe oben) |

`id` besteht aus 22 Zeichen base64url (128 Bit Zufall), `geheim` aus 32 Hex-Zeichen. Scheitert eine
Verbindung, bevor sie zustande kam, legt der Gastgeber unter derselben Kennung ein neues Angebot ab.
Der Link bleibt dadurch gültig, bis der Gast wirklich verbunden ist.

## Lokal testen

`npx wrangler dev --var ERLAUBT:http://127.0.0.1:8123` startet den Dienst auf Port 8787.
`tests/vermittlung-e2e.mjs` spielt damit Einladung, gescheiterten Versuch, Neuladen, Zuschauer und
den Rückfall ohne Dienst mit mehreren Browsern durch.
