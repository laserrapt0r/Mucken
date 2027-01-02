# Änderungen

Alle nennenswerten Änderungen an Mucken. Die Versionsnummern folgen grob [Semantic Versioning](https://semver.org/lang/de/).

## 0.7.8 – 02.01.2027

Nachprüfung von 0.7.7 durch einen unabhängigen Prüfer:

- **Wichtig:** Die neue Pause bei fehlendem Vermittlungsdienst griff in 0.7.7 auch im Normalbetrieb alle rund 20 Sekunden für bis zu zwei Sekunden. Die Seite zeigte dann kurz „Partie angehalten“ und wies Züge ab. Die Pause kommt jetzt nur noch, wenn der Dienst wirklich nicht antwortet. Nach „Neuer Link“ ohne Netz bleibt sie nicht mehr hängen.
- Eigene Namen, die der Gastgeber Bots gegeben hat, bleiben nach der ersten Runde erhalten. Nur Plätze, von denen jemand mitten in der Runde gegangen ist, bekommen einen Bot-Namen, auch nach einem Gastgeberwechsel oder „Partie fortsetzen“.
- Bots rufen „Schneider“ nur noch, wenn die Hausregeln Schneider zählen, und mit derselben Grenze wie die Abrechnung.
- Öffnen zwei Tabs gleichzeitig zum ersten Mal die Seite, nutzen wieder beide denselben Geräte-Ausweis.
- Der Hinweis im Personen-Menü nennt auch „zuschauen lassen“ mitten in der Runde. Überlagerungen bleiben auch in älteren Browsern mittig.

## 0.7.7 – 02.01.2027

Noch eine Fehlerprüfung quer durchs Spiel:

- **Gastgeberwechsel:** Von Hand eingeladene Gäste kennen keinen Tisch-Link und werden daher nicht mehr als Nachfolger vorgemerkt (sie konnten nie übernehmen, im schlimmsten Fall blieb der Tisch herrenlos). Sobald der Tisch beim Dienst offen ist, bekommen alle Verbundenen den Link nachgereicht, auch wer noch über einen alten Link ankommt.
- Erreicht der Gastgeber den Vermittlungsdienst länger nicht, hält er die Partie an, bis der Dienst wieder antwortet. Sonst konnte ein Nachfolger übernehmen, während beim alten Gastgeber weitergespielt wurde.
- Nach einem Wechsel nennen die Hinweise beim Gast den neuen Gastgeber statt des alten. Bot-Namen für frei gewordene Plätze gehen beim Wechsel nicht mehr verloren.
- **Wartebereich und Leute:** Wer aus dem Wartebereich neu lädt, lässt sich trotzdem sperren. Mitten in der Runde kann der Gastgeber Wartende zuschauen lassen. Schaut der Gastgeber selbst zu, hat auch der Platz unten den Knopf „Bot“, wenn jemand weg ist. Zuschauer ohne Verbindung verschwinden beim Rundenwechsel aus der Liste. Die Meldung zu einer abgerissenen Verbindung passt jetzt auch zur Einladung von Hand. „Platz Platz 3“ heißt wieder „Platz 3“.
- **Zuschauer:** Der Spielstand sagt bei Zuschauern nicht mehr „wir“, und der Klang nach einer Runde ist neutral.
- **Übungsrunde:** Die Tipps gelten nur noch für die Übungsrunde und schalten „Tipps für Einsteiger“ nicht dauerhaft ein. Sitzen andere Menschen am Tisch, zeigt der Gastgeber keine Tipps.
- **Texte:** „1 Punkt“ statt „1 Punkte“, „Pflichtspiel nach Wahl“, „spielen Bots“, „Am höchsdn“ und weitere kleine Sprachfehler. Bots rufen „Da geb ich Kontra!“ nur noch beim ersten Kontra und freuen sich über Schneider nur, wenn wirklich Schneider gespielt wurde.
- **Kleine Bildschirme:** Auf Handys bis 560×700 ist die Spielstand-Tafel kompakter. Der QR-Code, lange Menüs und Abfragen passen auch bei wenig Höhe und lassen sich rollen. Fliegende Karten erscheinen nicht mehr über dem Sichtschutz.
- **Laden:** Hängt das Netz nach dem Seitenaufruf, wartet die Seite höchstens zehn Sekunden je Datei und nimmt dann den gespeicherten Stand. Ein beschädigter Geräte-Ausweis wird ersetzt statt bei jedem Start neu erzeugt.

## 0.7.6 – 02.01.2027

- **Teilen:** „Teilen …“ gibt es jetzt auch in der Liste „Leute“, also mitten in der Partie. Auf dem Handy öffnet es das Teilen-Menü (etwa WhatsApp) mit einem kurzen Einladungstext samt Tisch-Link: „Anna lädt dich zum Mucken ein! Einfach den Link öffnen und deinen Namen eingeben:“. Der Link steht im Text selbst, damit ihn auch Apps mitnehmen, die sonst nur Text oder nur Link übernehmen.

## 0.7.5 – 02.01.2027

- **Große Bildschirme:** Auf 4K-, QHD- und großen Full-HD-Bildschirmen nutzt der Spieltisch die ganze Breite. Handkarten, Stichkarten, Bierdeckel, Rückseiten und die kleinen Schriften (Statuszeile, Schilder, Sprechblasen, Ansage, Spielstand) sind größer. Auch Startseite und „Tisch besetzen“ zeigen größere Karten, Knöpfe und Bierdeckel. Handy, Tablet und übliche Laptops bleiben unverändert.
- **TURN:** Der Gastgeber bekam in der ersten Stunde eines Tisches (und nach einer Namensänderung) keine TURN-Zugangsdaten: Sie wurden beim Öffnen geholt und gleich verworfen, der Dienst gab dann eine Stunde lang keine neuen aus. Jetzt werden sie nur dort geholt, wo sie gebraucht werden, ein Fehlschlag wird nach fünf Minuten wiederholt, und abgelaufene Zugangsdaten gehen nicht mehr in neue Einladungen.
- Die unbemerkte Erneuerung gilt beim Gast erst, wenn der Gastgeber die gelungene Neuaushandlung bestätigt hat. Sonst warnt die Seite wie vorgesehen. Die Neuaushandlung wartet länger auf die Antwort.
- **Sicherheit:** Nachgereichte TURN-Server nimmt der Gast nur noch von Cloudflare an. Neue Zugangsdaten bekommen nur Leute am Tisch und Zuschauer, nicht der Wartebereich. Der Vermittlungsdienst lässt das TURN-Kontingent eines Tisches nicht mehr über abgelehnte Abrufe leeren, gibt für die alten Einzel-Einladungen kein TURN mehr aus und wertet schnell wiederholtes Anklopfen als ein Klopfen.
- **Speichern:** Wird der Gastgeber abgelöst, taucht die alte Partie nicht mehr unter „Partie fortsetzen“ auf. Scheitert „Partie fortsetzen“ an einem Netzaussetzer, bleibt der alte Tisch erhalten, und „Erneut“ öffnet wieder ihn statt eines neuen Links. Beim ersten Start in zwei Tabs gleichzeitig entstehen keine zwei Geräte-Ausweise mehr.
- Direkt nach einer neuen Version mischt die Seite bei schlechtem Netz keine alten und neuen Dateien mehr. Fehlerseiten des Servers ersetzt sie durch den gespeicherten Stand.
- Gespeicherte Spielstände werden noch genauer geprüft (Stichsieger, Zahl der Stiche).
- **Regeln:** Die Kurzfassung der Hausregeln nennt jetzt auch „Kontra übernimmt nicht“. Die Hilfe erklärt, dass ein bei 60:60 ungewertetes Pflichtspiel auch nach einem Kontra ungewertet bleibt und dass „Kontra übernimmt ganz“ dem Ansagepaar den vollen angesagten Wert bringt.
- Auf 1280×720 passt die Startseite auch mit „Partie fortsetzen“ ohne Scrollen.

## 0.7.4 – 02.01.2027

- **TURN-Zugang erneuert sich unbemerkt:** Die Zugangsdaten für das Relais gelten jetzt nur noch zwei Stunden statt zehn. Rund eine halbe Stunde vor dem Ablauf holt der Gastgeber neue und stellt die laufende Verbindung im Hintergrund darauf um. Die Partie läuft dabei einfach weiter, niemand fliegt raus und niemand muss etwas tun. Nur wenn das nicht klappt, kommt wie bisher kurz vor dem Ablauf ein Hinweis.

## 0.7.3 – 02.01.2027

Fehlerprüfung quer durchs Spiel (Regeln, Oberfläche, Netzspiel, Sicherheit, Speichern):

- **Gastgeberwechsel:** Ging die Antwort des Vermittlungsdienstes bei einer Übernahme verloren, war der Tisch bisher herrenlos. Jetzt lässt sich die Übernahme wiederholen. Wer gesperrt oder weggeschickt wurde, kann nicht mehr übernehmen. Nach einem Wechsel bemerkt der neue Gastgeber Abbrüche wieder nach 15 statt 45 Sekunden.
- Verliert der Gastgeber nur sein Internet und wird abgelöst, schickt er seine noch verbundenen Gäste zum neuen Gastgeber, statt eine zweite Partie weiterzuführen. Nach dem Aufstehen mit Übergabe bietet die Startseite kein „Partie fortsetzen“ mehr für diese Partie an.
- Zwei Tabs desselben Geräts werfen sich nicht mehr gegenseitig hinaus: Der ältere Tab sagt „in einem anderen Tab geöffnet“.
- Den eigenen Tisch-Link im zweiten Tab zu öffnen meldet jetzt „Das ist dein eigener Tisch“ statt „Tisch voll“.
- Sperren vor dem ersten Austeilen lässt sich auf der Seite „Tisch besetzen“ wieder aufheben. Wer mitten in der Runde gesperrt wird, behält bis zum Rundenende seinen Namen im Verlauf, dort steht „Ein Bot übernimmt“.
- **Sicherheit:** Eine präparierte „weiter“-Ansage eines Gastes konnte die Anzeige bei allen stören. TURN-Zugangsdaten gibt es erst, wenn der Gastgeber ein Angebot gemacht hat (nicht schon fürs Anklopfen). Der Vermittlungsdienst begrenzt offene Beitritte je Anschluss, weist kaputte Anfragen früher ab und meldet eigene Fehler als solche. Gespeicherte Spielstände werden gründlicher geprüft.
- **Handy:** Die Menüs „Spruch“ und „Anzeige“ bleiben ganz im Bild. Im Querformat bleibt „Abbrechen“ in Auswahlfragen sichtbar. Die Einladung von Hand scrollt ins Bild.
- Tastenkürzel wirken nicht mehr hinter offenen Dialogen. Der Bildschirm bleibt nach dem Verlassen einer Partie nicht mehr dauerhaft an.
- Bei sehr schlechtem Netz startet die Seite nach höchstens vier Sekunden aus dem Zwischenspeicher.
- „Um Geld: nein“ mit leerem Betrag macht die Hausregeln nicht mehr ungültig; das „Tipp“-Schild heißt auf Englisch „Tip“; kleinere Textkorrekturen.

## 0.7.2 – 02.01.2027

- **Sperren:** Über „Leute“ kann der Gastgeber jemanden sperren, der Unfug treibt. Das Gerät fliegt sofort raus (mitten in der Runde übernimmt ein Bot den Platz) und kommt über den Link nicht wieder an diesen Tisch. Unter „Leute → Gesperrt“ lässt sich die Sperre jederzeit aufheben. Sie gilt für diesen Tisch, auch nach einem neuen Link, einem Gastgeberwechsel oder „Partie fortsetzen“. Mit einem anderen Browser oder einem privaten Fenster lässt sie sich umgehen – dann landet man aber wieder im Wartebereich.
- Wer im Wartebereich steht, sieht nur noch, bei wem er wartet, nicht, wer sonst am Tisch ist.
- Die anderen am Tisch bekommen statt der Geräte-Kennungen nur Ersatz-Kennungen, die an diesem Tisch gelten. So lässt sich nicht erkennen, wer schon an welchen anderen Tischen saß.

## 0.7.1 – 02.01.2027

Fehlerprüfung des Gastgeberwechsels und des Tisch-Links:

- Nach einem Gastgeberwechsel spielen die Bots wieder auf den richtigen Plätzen; vorher konnte die Partie am Platz des alten Gastgebers hängen bleiben.
- Wer schon beim alten Gastgeber von einem Bot vertreten wurde, wird nach dem Wechsel gleich weiter vertreten, statt die Runde drei Minuten aufzuhalten.
- Ein Nachfolger, der die Seite neu lädt, bleibt Nachfolger. Nach dem Wiederöffnen eines verfallenen Tisches werden die Nachfolger neu hinterlegt.
- Wer den Tisch übernommen hat, klopft nach einem Neuladen nicht mehr als Gast am eigenen Tisch an.
- Ist der Vermittlungsdienst kurz nicht erreichbar, versucht der Gastgeber das Hinterlegen der Nachfolger mit Pausen erneut, statt den Dienst mit Anfragen zu fluten.
- Lädt ein Gast beim Anklopfen neu, klappt die Verbindung gleich beim ersten Angebot.
- Kleinere Fehler beim Wiederanklopfen, Weggeschickt-Werden und Verlassen behoben (etwa ein Tisch, der nach dem Verlassen noch einmal gezeichnet wurde).
- Vermittlungsdienst: Das Warten des Gastgebers zählt nicht mehr gegen die Grenze je Anschluss. So kann niemand im selben Netz den Tisch künstlich verwaisen lassen und übernehmen. Fremde ohne den Link-Schlüssel belegen keine Plätze und kein TURN-Kontingent mehr, ein einzelner Anschluss kann einen Tisch nicht mehr zusperren.

## 0.7.0 – 02.01.2027

- **Gastgeberwechsel:** Fällt der Gastgeber aus oder steht er mitten in der Partie auf, führt ein Mitspieler (sonst ein Zuschauer) den Tisch weiter. Alle verbinden sich von selbst über denselben Link neu, die Partie läuft mit Stand und Karten weiter, auf dem Platz des bisherigen Gastgebers spielt ein Bot. Kommt er zurück, sitzt er als Gast wieder auf seinem Platz.
- Den Spielstand für den Wechsel bekommen die Nachfolger vorab nur verschlüsselt; den Schlüssel gibt der Vermittlungsdienst erst bei der Übernahme heraus. So sieht vorher niemand fremde Karten.
- „Partie fortsetzen“ als Gastgeber öffnet wieder den gespeicherten Tisch statt eines neuen, der bisherige Link gilt also weiter. Wurde der Tisch inzwischen übernommen, kommt man dort als Gast zurück.

## 0.6.1 – 02.01.2027

- Im Mehrgerätespiel steht links auf der Tafel, wer am Tisch sitzt (der Gastgeber mit 🔑, Bots als Anzahl), wer zuschaut und – für den Gastgeber – wer im Wartebereich steht. Antippen öffnet die ganze Liste „Leute“. Auf dem Handy bleibt es beim Knopf „Leute“.

## 0.6.0 – 02.01.2027

- **Ein Link für alle:** Beim Besetzen gibt es nur noch einen Tisch-Link. Wer ihn öffnet, kommt in den **Wartebereich**; der Gastgeber tippt den Namen an und setzt die Person an einen Platz, lässt sie zuschauen oder schickt sie weg. Bis zu 100 Leute einschließlich Zuschauer.
- Am Tisch zeigt der Knopf **Leute** alle Plätze, Zuschauer und Wartenden, beim Gast mit „du“ und dem Gastgeber. Mitten in der Runde kann der Gastgeber einen Bot-Platz vergeben, umsetzen geht zwischen den Runden. Spielen danach andere Leute zusammen, fragt die Seite, ob der Stand bleibt.
- Jedes Gerät hat einen eigenen **Geräte-Ausweis** (Schlüsselpaar im Browser). Daran erkennt der Gastgeber zurückkehrende Mitspieler und setzt sie ohne Rückfrage wieder auf ihren Platz; fremde Geräte kommen nur in den Wartebereich.
- **Neuer Link** macht den bisherigen ungültig, wer schon da ist, bleibt verbunden.
- Ohne Vermittlungsdienst lädt der Gastgeber weiter von Hand mit Antwortcode ein, jetzt auch mitten in der Partie über **Leute → Einladen …**.
- Der Vermittlungsdienst hat dafür einen neuen Tisch-Endpunkt; die alten Einzel-Einladungen gibt es für ältere Seiten weiter.

## 0.5.8 – 02.01.2027

- Was gespielt wird, steht jetzt auf einem eigenen, hervorgehobenen Schild im Stand-Kasten: groß das Spiel, darunter „angesagt von …“ und die Stiche. Während der Ansage zeigt das Schild das bisher höchste Spiel, die Ansagen aller in Sitzreihenfolge (das höchste hervorgehoben, „weiter“ durchgestrichen) und wer gerade überlegt.

## 0.5.7 – 02.01.2027

- Sind vor der Partie alle eingeladenen Mitspieler verbunden, sagt die Seite „Alle Eingeladenen sitzen am Tisch. Jetzt austeilen?“ und bietet dort gleich einen Knopf „Austeilen!“ an; der große Austeilen-Knopf leuchtet kurz auf. Ohne Dialog, man kann auch weiter warten oder umsetzen.

## 0.5.6 – 02.01.2027

- TURN-Zugangsdaten gelten 10 Stunden. Läuft eine Verbindung über das TURN-Relais, warnt die Seite 30 Minuten vor dem Ablauf; danach kommt der Gast über denselben Link von selbst zurück.
- „Jeder am eigenen Gerät“ ist jetzt die Vorgabe beim Tischbesetzen. Freie Plätze spielen wie bisher Bots, „An einem Gerät“ bleibt einen Klick entfernt.
- Mit Vermittlungsdienst gibt es kein Antwortcode-Feld mehr. Ist der Dienst kurz weg, bittet die Seite des Gastes, noch einmal zu drücken; erst ein neuer Link fällt notfalls auf den Antwortcode zurück.

## 0.5.5 – 02.01.2027

- TURN-Zugangsdaten gelten 6 statt 2 Stunden, und der Gastgeber frischt seine beim Erneuern eines Links nach einer Stunde auf. Eine lange Partie über TURN reißt damit nicht mehr nach 2 Stunden ab.
- Der Hilfetext beim TURN-Feld sagt jetzt, dass TURN über den Vermittlungsdienst schon eingebaut ist; das Feld ist nur für einen eigenen, zusätzlichen Server.

## 0.5.4 – 02.01.2027

- TURN ist eingeschaltet: Die Verbindung klappt jetzt auch dort, wo keine Direktverbindung zustande kommt, etwa wenn beide im Mobilfunk sind.
- Der Vermittlungsdienst fragt alle 5 Minuten den TURN-Verbrauch bei Cloudflare ab und gibt ab 50 GB im Monat keine Zugangsdaten mehr aus. Scheitert die Abfrage, gibt es vorsichtshalber kein TURN. Zugangsdaten gelten 2 statt 4 Stunden.

## 0.5.3 – 02.01.2027

- Der Vermittlungsdienst ist eingerichtet (`mucken-vermittlung.laserrapt0r.workers.dev`, vorerst ohne TURN). Einladungen gehen damit über einen kurzen Link, der Gast muss keinen Code mehr zurückschicken.
- Der Browser-Rauchtest prüft weiter den Weg ohne Dienst und fragt den echten Dienst nie an.

## 0.5.2 – 02.01.2027

Dritte und letzte Prüfrunde des Einladungssystems.

### Wiedereinstieg
- Mit Vermittlungsdienst gilt der Link jetzt auch während der Partie. Lädt ein Gast mitten im Spiel neu oder reißt seine Verbindung ab, kommt er von selbst wieder an seinen Platz, ohne dass jemand etwas tun muss.
- Nach einem Abriss wartet die Seite des Gastes, bis der Gastgeber den Link erneuert hat, und antwortet nie mehr auf das alte Angebot.
- Ohne Dienst sagt die Startseite nach einem Neuladen, an wessen Tisch man saß und was zu tun ist.
- Weist der Gastgeber ein fremdes Gerät ab, gilt der Link gleich wieder für den echten Gast.
- Der Hinweis „X ist weg · Neu einladen · Bot“ steht auch unter der Ansage, statt vom Reizfeld verdeckt zu werden.

### Beitreten
- Der Name ist jetzt Pflicht, damit am Tisch nicht nur „Gast“ steht. Ein zweiter Druck auf den Knopf trennt eine bestehende Verbindung nicht mehr.
- Die Rückfrage beim Verlassen heißt für Zuschauer „Das Zuschauen beenden?“.

### Vermittlungsdienst
- Die Grenzen je Anschluss gelten bei IPv6 je /48, dazu eine Tagesgrenze für TURN je Anschluss. TURN gibt es nur noch einmal je Reservierung.
- Eine abgelaufene oder gelöschte Kennung kann einen Tag lang niemand anderes übernehmen.
- Das Lauschen auf Antworten übersteht Überlast und Serverfehler, und die Grenze für Warte-Anfragen reicht für einen vollen Tisch mit Zuschauern.
- Die Vorabanfrage wird immer beantwortet. Eine nicht freigegebene Seite liest dadurch „nicht freigegeben“ statt „nicht erreichbar“, und zu viele Anfragen heißen auch so.
- Während ein Link erneuert wird, ist der Platztausch gesperrt. Er konnte sonst einen verbundenen Gast trennen.

## 0.5.1 – 02.01.2027

Zweite Prüfrunde des Einladungssystems (Nutzersicht sowie Fehler und Sicherheit).

### Vermittlungsdienst
- Der Gast nimmt die Einladung beim Dienst, bevor er seine Verbindung aufbaut. Drücken zwei Geräte gleichzeitig auf denselben Link, verbindet sich eines sicher, und das andere liest „wird gerade von einem anderen Gerät benutzt“. Bisher scheiterten oft beide.
- TURN-Zugangsdaten gibt es nur noch beim Reservieren einer Einladung bzw. nach dem Einlösen, dazu eine Tagesgrenze für den ganzen Dienst. Die Grenzen je IP-Adresse gelten jetzt für alle Anfragen und bei IPv6 je /64. Gleichzeitige Anfragen können sich im Speicher nicht mehr überholen. Zu große Anfragen werden früh abgewiesen. Ist die Seite nicht freigegeben, sagt sie das, statt „nicht erreichbar“ zu melden.
- Nach einem Neuladen bekommt der Gast wieder TURN. Die Zugangsdaten gelten 4 statt 2 Stunden.
- Eine unbrauchbare Antwort macht die Einladung nicht mehr unbrauchbar.
- Der Link gilt bis zum Austeilen: Lädt ein verbundener Gast vorher neu, kommt er mit demselben Link zurück.

### Einladen und Beitreten
- Keine Sackgasse mehr bei einem ungültigen Link: Das Einfügefeld erscheint wieder, und die Fehlermeldung steht direkt unter dem Knopf.
- Eingeladene Plätze heißen bis zum Namen des Gastes neutral „Gast (Partner)“ usw. statt wie die Bots.
- Ist jemand nur als Zuschauer verbunden und spielt auf einem Platz ein Bot, fragt „Austeilen!“ einmal nach.
- Fehlermeldungen sind kürzer. Die Netz-Ursachen stehen hinter „Mögliche Ursachen“, und mit Vermittlungsdienst gibt es keinen TURN-Rat mehr. Ein neuer Link wird kurz hervorgehoben.
- Läuft eine Einladung ab, spielt auf dem Platz wieder ein Bot.
- Kleinigkeiten: Während eine Einladung entsteht, melden sich ein zweites „Einladen“ und der Platztausch, statt still nichts zu tun. Beim Verlassen entsteht keine verwaiste Verbindung mehr. Der Gast hat am Tisch dieselbe kurze Frist wie der Gastgeber. Die Rückfrage beim Verlassen unterscheidet „Beitreten abbrechen“ von „Verbindung beenden“.

## 0.5.0 – 02.01.2027

### Neu
- **Englisch:** Die ganze Seite gibt es auch auf Englisch. Ist der Browser nicht auf Deutsch eingestellt, fragt die Seite beim ersten Aufruf mit britischer und deutscher Flagge nach der Sprache. Umschalten geht jederzeit über die Flagge oben neben „Spielregeln“. Der Fränkisch-Schalter heißt im Englischen „Talk Yorkshire“ und lässt Sprüche und Tischtexte im Yorkshire-Dialekt erscheinen. Der Verlauf erscheint bei jedem Mitspieler in seiner eigenen Sprache.
- **Ansage im Blick:** Während der Ansage steht unter dem Spielstand das höchste Gebot und, der Reihe nach, was jeder angesagt hat bzw. ob er weiter gesagt hat.
- **Einladen ohne Antwortcode (Vermittlungsdienst):** Mit dem Cloudflare Worker aus `vermittlung/` schickt der Gastgeber nur noch einen kurzen Link. Der Gast drückt **Mitspielen** und ist verbunden. Angebot und Antwort laufen AES-GCM-verschlüsselt über den Dienst, der Schlüssel steht nur im Link. Auf Wunsch gibt der Dienst Zugangsdaten für Cloudflares TURN-Server aus, damit die Verbindung auch im Mobilfunk klappt. Einrichtung: `vermittlung/LIESMICH.md`. Ohne Dienst, oder wenn er ausfällt, geht es wie bisher mit Antwortcode.

### Verbessert (Einladungen)
- Freie Plätze spielen bei „Jeder am eigenen Gerät“ zuerst Bots. Erst **Einladen** macht einen Platz zum Mitspieler-Platz.
- Der Gast sieht gleich nach dem Öffnen des Links, von wem die Einladung ist und ob er mitspielt oder nur zuschaut. Danach gibt es nur noch einen Knopf.
- Zuschauer-Einladungen sind deutlich abgesetzt: ein unauffälliger Textknopf und eine Einladungskarte in anderer Farbe.
- Eine offene Einladung lässt sich mit **Link zeigen** wieder aufrufen. Ein neuer Link entsteht nur nach Rückfrage.
- Einfügen genügt: Ein Antwortcode wird beim Einfügen sofort übernommen, auch mit Begleittext oder Zeilenumbrüchen aus dem Messenger.
- Die Bestätigung „✓ … sitzt am Tisch“ kommt mit kurzem Klopfen. Meldungen rollen in Sicht, „Kopiert.“ überschreibt keine Meldung mehr, und veraltete Meldungen verschwinden, wenn ein Platz umgestellt wird.
- Scheitert die Verbindung, bevor sie je stand, nennt die Meldung zuerst die häufigste Ursache: Der Gast hat die Seite zwischendurch geschlossen oder neu geladen. Mit Vermittlungsdienst bleibt der Link gültig, ohne Dienst steht gleich ein neuer Link bereit. Die Einladungskarte bleibt dabei offen.
- Nach 30 Sekunden ohne Verbindung trotz Antwort gibt der Gastgeber auf, statt ewig zu warten. Der Gast sieht eine Uhr und nach einer Frist einen klaren Hinweis.
- Lädt der Gast die Seite neu, bevor er verbunden ist, ist die Einladung noch da. Sein Name wird gemerkt.
- Derselbe Link auf einem zweiten Gerät wird klar als „schon benutzt“ gemeldet, beim Gastgeber ebenso eine doppelte Antwort.
- Ein Einladungslink im eigenen Gastgeber-Tab führt zu einem sichtbaren Hinweis.
- Gastgeber und Gast prüfen die Protokollversion und sagen bei einem Unterschied, wer neu laden muss.
- Unbeantwortete Einladungen verfallen nach 30 Minuten, mit Restzeit in der Karte.
- Vor dem Austeilen darf ein Handy 45 statt 15 Sekunden im Hintergrund sein, bevor die Verbindung als verloren gilt.
- Beim Platztausch wandern Einladung und Verbindungsdiagnose mit.
- Ein Platz mit abgerissener Verbindung zeigt „Verbindung verloren“ statt „noch nicht eingeladen“.
- Den STUN-Server aus einer Einladung übernimmt der Gast nur, wenn es ein bekannter öffentlicher Server ist.
- Der Bereich für STUN und TURN heißt jetzt „Probleme mit der Verbindung? (für Fortgeschrittene)“.

## 0.4.5 – 30.12.2026

### Behoben
- Fliegende Karten waren manchmal zuerst weiß, weil das Bild erst während des Flugs nachgeladen wurde. Die Kartenbilder bleiben jetzt vorgeladen im Speicher und werden sofort gezeichnet; ist ein Bild beim allerersten Austeilen noch nicht da, fliegt die Karte erst sichtbar los, wenn es geladen ist.

## 0.4.4 – 30.12.2026

### Neu
- Hausregel „Beim Erhöhen“: „jedes höhere Spiel“ (Vorgabe, wie bisher) oder „nur das eigene Spiel“ – dann darf, wer schon angesagt hat, nur sein Spiel mit Schneider oder Schwarz erhöhen. Bots und Ansage-Knöpfe beachten die Regel; ältere Spielstände laufen mit „jedes höhere Spiel“ weiter.

### Behoben
- Die gewählte Regel-Vorlage wird wieder markiert.

## 0.4.3 – 30.12.2026

### Behoben
- Zuschauer- und Mitspieler-Einladung waren leicht zu verwechseln: Der Gast sieht jetzt, wenn er nur als Zuschauer eingeladen bzw. verbunden ist, und der Gastgeber bekommt beim Austeilen einen Hinweis, wenn jemand nur als Zuschauer statt auf dem Platz sitzt.
- Scheitert die Verbindung zu einem Platz, während gerade eine andere Einladung angezeigt wird, meldet der Gastgeber das jetzt auch.

## 0.4.2 – 30.12.2026

### Neu
- Am Bierdeckel steht jetzt auch, wer als Erstes ausspielt („muss als erstes raus“, auf schmalen Handys kurz „raus!“) – während der Ansage und bis die erste Karte liegt.
- Die Hilfe erklärt unter „Grundregeln“, was Schneider und Schwarz bedeuten.

## 0.4.1 – 30.12.2026

### Behoben
- **Sicherheit:** Der Platz-Schlüssel geht nur noch an einen Gastgeber mit eindeutigem Verbindungs-Fingerabdruck; ein vorgeschobener fremder Abdruck im Einladungslink bekommt ihn nicht mehr, auch nicht in abweichender Schreibweise. Nach „Partie fortsetzen“ kommt ein Gerät nur mit Rückfrage auf einen vergebenen Platz. Chat und Sprüche erreichen keine noch ungeprüften Geräte. Unsichtbare Zeichen und übereinandergestapelte Akzente werden aus Chat, Namen und Verlauf entfernt, beim Gast auch in Texten vom Gastgeber. Emoji mit Verbindern (etwa Familien) und persische Schrift bleiben dabei heil.
- Eine unbeantwortete Zuschauer-Einladung blockiert die Zuschauerplätze nicht mehr; ein Einladungslink trennt einen verbundenen Gast nur nach Rückfrage; „Antwortcode erzeugen“ ist gegen Doppelklick gesperrt; „Partie fortsetzen“ fragt nach, bevor es eine bestehende Verbindung beendet; der Offline-Speicher holt nach einem Update keine veralteten Dateien mehr.
- Die Abrechnung nimmt den Fokus nicht mehr aus dem Chat (ein getipptes „n“ startete sonst die nächste Runde) und scrollt das Ergebnis nicht mehr weg. Der Tastaturfokus übersteht das Neuzeichnen des Tisches; beim Bildschirmwechsel springt er an die Überschrift des neuen Bildschirms. Hand, Stich, Sprüche und Kartenrücken haben Rollen für Bildschirmleser.
- Eine gleich nach dem Verlassen begonnene Partie wird wieder richtig ausgeteilt; nach „Partie fortsetzen“ fliegen liegende Stichkarten nicht noch einmal herein.
- „Weiter“ in der Ansage bleibt auf dem Handy sichtbar, auch mit aufgeklappten Schneider-/Schwarz-Ansagen. Das Platz-frei-Schild hat größere Knöpfe. Gesperrte Knöpfe sehen gesperrt aus. Die Spielstand-Tafel ist im Querformat dichter gesetzt und nicht mehr abgeschnitten.
- Die Abrechnung nennt bei „Kontra übernimmt: nein“ wieder 61 nötige Augen; die Statistik zählt Schneider beim Muss-Spiel wie die Abrechnung.
- Bots rechnen bei der Ansage nicht mehr mit Schneider- oder Schwarz-Zuschlägen, die die Hausregel abgeschaltet hat.
- Texte: Lizenzangaben zur Schrift, Erklärung „Augen“, Tastenkürzel, Optionsnamen, README-Angaben zu Bots, Statistik und Tests.

## 0.4.0 – 30.12.2026

### Neu
- **Statistik** als Reiter in der Hilfe: Runden gewonnen und verloren, selbst angesagte Spiele je Spielart, Schneider und Schwarz, Kontra & Co., Bobbl, Hänger und bei „um Geld“ der Saldo des eigenen Paares. Gezählt wird jede Runde genau einmal und nur, wenn am Gerät genau ein Mensch mitspielt (gegen Bots, als Gastgeber oder Gast); am gemeinsamen Gerät und als Zuschauer nicht. Die Werte bleiben auf dem Gerät und lassen sich zurücksetzen.
- **Spielstärke der Bots** unter „Tisch besetzen“ wählbar, gespeichert wie die Anzeige-Einstellungen; bei Partien über mehrere Geräte gilt die Wahl des Gastgebers.
  - **Wie am Stammtisch** (Vorgabe): rechnet ab vier Karten auf der Hand die möglichen Kartenverteilungen bis zum letzten Stich durch – nur aus dem, was am Tisch zu sehen war (gefallene Karten, wer welche Farbe oder Trumpf nicht mehr hat). Beim Schmieren zählt mit, wer nicht mehr stechen kann; über einen Partner, der den Stich sicher hat, sticht er nicht. Sagt mit knapperen Händen an. In der Simulation (2000 Blätter, jedes doppelt mit vertauschten Plätzen) holt ein Stammtisch-Paar gegen das bisherige Verhalten im Schnitt 0,58 Punkte je Runde mehr und gewinnt 58 % der Runden; Bedenkzeit am PC im Schnitt unter 1 ms, höchstens rund 20 ms.
  - **Gemütlich, mit Fehlern:** sagt vorsichtiger und launischer an, merkt sich nur den letzten Stich, denkt nicht immer ans Schmieren und greift ab und zu zu einer anderen erlaubten Karte. Gegen das bisherige Verhalten verliert es im Schnitt 0,36 Punkte je Runde.
- **Wiedereinstieg nach Verbindungsabbruch:** Der Gastgeber hält den Platz drei Minuten frei, das Spiel wartet dort. Am Bierdeckel stehen Restzeit, „Neu einladen“ (Link für genau diesen Platz) und „Bot“. Der Mitspieler kommt auch nach dem Neuladen der Seite mit seiner Hand zurück; ein geheimer Platz-Schlüssel verhindert, dass ein fremdes Gerät den Platz ohne Zustimmung übernimmt.
- Bei kurzen Aussetzern versucht der Gastgeber zuerst einen ICE-Neustart über die bestehende Verbindung, ohne neue Codes.
- **TURN-Server** (Relay) für schwierige Netze frei eintragbar, beim Gastgeber und beim Gast. Nicht voreingestellt, Zugangsdaten reisen nicht in der Einladung mit, das Passwort wird nicht gespeichert. Scheitert eine Verbindung ohne Relay, nennt die Meldung TURN als Ausweg.

### Geändert
- **Dezente Bewegung am Tisch:** Eine gespielte Karte gleitet jetzt von ihrem Platz (aus der eigenen Hand bzw. vom Kartenfächer des Mitspielers) in die Tischmitte, statt plötzlich zu erscheinen. Ein voller Stich bleibt kurz liegen und gleitet dann zum Platz des Gewinners. Das Spieltempo bleibt gleich; bei „Bewegung reduzieren“ im System entfällt beides.
- Beim Austeilen kommen die Karten ungeordnet in die Hand, so wie sie fallen; erst danach ordnen sie sich sichtbar ein.
- Der Schriftzug „Mucken“ ist jetzt eine Grafik; die Frakturschrift wird nicht mehr geladen (schnellerer Start).
- **Mundart oberfränkischer:** Statuszeilen und Sprüche klingen jetzt nach Oberfranken statt nach Oberbayern (etwa „gsacht“, „is dra“, „Gout gspielt!“, „Massl ghabt“, „Nu a Ründla“).

### Behoben
- Browser ohne „deflate-raw“ (ältere Safari) erzeugen wieder lesbare Codes statt eines Fehlers.
- Wird ein Spiel (etwa Geier) zugeschaltet, springt die Rangfolge nicht mehr auf „Geier über Wenz über Muck“: Das neue Spiel reiht sich nach seinem Wert ein, die bisherige Reihenfolge bleibt.

### Tests
- `tests/bot-staerke.mjs` misst die Bot-Stufen gegeneinander.
- Browser-Test: Wiedereinstieg nach Neuladen, Abweisung eines fremden Geräts, ICE-Neustart und WebKit gegen Chromium in beiden Rollen.

## 0.3.3 – 30.12.2026

### Geändert
- Auch Knöpfe (etwa „Re!“, „Bassd scho“, „Nu a Ründla – nei gebn“), Überschriften, Bierdeckel und Spielstand verwenden jetzt die Leseschrift statt der Fraktur. Fraktur bleibt nur im Schriftzug „Mucken“.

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
