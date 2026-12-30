# Mucken – Recherche und Regelauswahl

Stand: 29.12.2026. Die Quellen sind Wikipedia-Artikel und ein Schafkopf-Regelwerk. Mucken ist kaum dokumentiert, und die Regeln unterscheiden sich von Dorf zu Dorf. Die Umsetzung bildet deshalb einen Regelbaukasten ab und keine einzelne „richtige“ Variante.

## Quellen

- Deutsch: Wikipedia, „Mucken (Kartenspiel)“, https://de.wikipedia.org/wiki/Mucken_(Kartenspiel) (ausführlichste Quelle, Abruf per API)
- Englisch: Wikipedia, „Mucken“, https://en.wikipedia.org/wiki/Mucken (überschneidet sich weitgehend)
- Turnierregeln der JU Leupoldsgrün, muckturnier.org (zu „Kontra übernimmt“)
- Schafkopf-Regeln als Vergleich: pagat.com, „Bavarian Schafkopf“, https://www.pagat.com/schafkopf/bavarian.html
- Kartenbilder: Wikimedia Commons, Kategorie „Regensburg pattern“ und Dateien mit Präfix `SPKW-`: einzeln gescannte historische Spiele, als gemeinfrei gekennzeichnet. Gewählt: `SPKW-Q9072-K278-*`.

## Kernregeln (laut Quellen)

- Gespielt wird zu viert mit 24 Karten (kurzes Blatt, ohne 6, 7 und 8), je 6 Karten pro Person. Lange Blätter sind unüblich.
- Paare sitzen einander gegenüber (fest). Es gibt keine Solo- und Rufspiele.
- Kartenwerte wie im Schafkopf: Ass 11, Zehn 10, König 4, Ober 3, Unter 2, Neun 0. Insgesamt 120 Augen.
- Spiele: **Muck** (alle Ober, alle Unter und alle Herz sind Trumpf), **Wenz** (nur die Unter), **Geier** (nur die Ober). Geier ist regional nicht üblich.
- Wenz: Herz ist eine normale Farbe. Ober stehen dort zwischen König und Neun.
- Rangfolge der Spiele wird vorher vereinbart, z. B. „Muck über Wenz“, „Wenz über Muck“ oder „Muck über Wenz über Geier“.
- Ansagen: Vorhand beginnt. Wer ansagt, muss über der bisherigen Ansage liegen oder „weiter“ sagen. Wird eine Ansage überboten („abgenommen“, laut Wikipedia „auch der eigene Partner“), beginnt eine neue Ansagerunde ab der Vorhand. Haben nach der höchsten Ansage die drei anderen nacheinander gepasst, steht sie; wer sie hält, wird nicht noch einmal gefragt.
- Schneider-Spiel ist höher als das normale Spiel, Schwarz höher als Schneider. Innerhalb jeder Stufe gilt die Rangfolge der Spiele.
- Schneider: Gegner höchstens 30 Augen. Schwarz (auch „Tout“, „Du“, „Aufstand“): Gegner macht keinen Stich. Schwarz ist höher als Schneider.
- Gewinn: mehr als 60 Augen. Bei 60:60 gewinnt die Gegenpartei – außer nach Kontra: „Kontra übernimmt“, dann braucht das Kontra-Paar 61 (Wikipedia „Mucken (Kartenspiel)“; Turnierregeln JU Leupoldsgrün, muckturnier.org).
- Einwurf: Das folgende Spiel zählt doppelt.
- Werte (Wikipedia, Beispiel „Muck über Wenz“), angesagt → gewonnen / Schneider erreicht / Schwarz erreicht: Wenz 2/3/4, Muck 3/4/5, Schneider-Wenz 4/5, Schneider-Muck 5/6, Schwarz-Wenz 8, Schwarz-Muck 10. „Oft werden Wenz und Geier gleich bewertet.“ Das ist die Vorgabe im Programm; Geier hat die Wenz-Werte.
- Kontra übernimmt (Wikipedia): Das Kontra-Paar braucht 61 Augen; bei einem angesagten Schneider darf das Ansagepaar höchstens 30 Augen bekommen, bei einem angesagten Schwarz keinen Stich machen. Die Stelle ist knapp formuliert; im Programm ist daher einstellbar, ob Kontra nur bei 60:60 übernimmt (Vorgabe), ganz (wörtlich wie zitiert) oder gar nicht.
- Pflichtmuck (Wikipedia): zählt nur einen Punkt; bei 60:60 teils ungewertet oder verloren für das Paar mit dem Eichel-Ober. Muss-Spiel: mit 60 Augen gewonnen, die Gegner sind schon mit 30 Augen schneiderfrei.
- Kontra: laut Mucken-Quellen nach der Ansage und vor der ersten ausgespielten Karte; auch wer „weiter“ gesagt hat, darf Kontra geben. Vorgabe im Programm daher „vor der ersten Karte“.
- Wertung über Bobbl: Punkte summieren sich bis zum Limit (üblich 21, selten 31). Das Paar, das zuerst das Limit erreicht, gewinnt den Bobbl. Das unterlegene Paar bekommt den Bobbl.
- Alle passen: Einwerfen (neu mischen, oft mit doppeltem Wert) oder Pflichtspiel. Beim Pflichtspiel muss der Besitzer des Eichel-Obers ansagen.
- Bedienpflicht: Die angespielte Farbe muss bedient werden, wenn möglich. Kein Stichzwang.

## Regelvarianten, die die Quellen nennen

- Reihenfolge der Spiele (alle Permutationen der aktiven Spiele)
- Werte-Tabelle je Spiel (angesagt × erreicht); ändert man den Wert „gewonnen“, wandern die übrigen Werte der Zeile mit
- Verlorene Ansage: Gegner bekommen den Wert eines normalen Spiels oder den angesagten Wert (Hausregel)
- Partner-Überbieten startet eine neue Ansagerunde oder nicht (Hausregel)
- Beim Erhöhen jedes höhere Spiel oder nur das eigene (Hausregel). Keine Mucken-Quelle regelt das ausdrücklich; in den Wikipedia-Beispielen bleibt jeder bei seinem Spiel, beim Schafkopf (pagat.com) darf man jedes höhere Spiel ansagen. Vorgabe daher „jedes höhere Spiel“.
- Bobbl-Limit 21 oder 31
- Einwerfen oder Pflichtspiel, Einwurf mit Verdopplung; Pflichtspiel fest oder nach Wahl, auf Wunsch nur 1 Punkt, 60:60 für Gegner, Pflichtspieler (Muss-Spiel) oder ungewertet
- Kontra, Re, Hirsch, Supra (Quellen nennen auch „Sup“): jede Stufe verdoppelt. Umgesetzt als Hausregel: höchste Stufe und Zeitpunkt für Kontra (Fragerunde vor der ersten Karte, bis zur eigenen ersten Karte oder während des ersten Stichs) einstellbar; weitere Stufen jeweils als sofortige Antwort der anderen Partei.
- Hänger: Laut Wikipedia („Mucken (Kartenspiel)“) besteht ein Hänger aus zwei oder drei Bobbln; wer zwei Bobbl gewinnt, gewinnt den Hänger, bei 1:1 „geht man in den Hänger“. Umgesetzt als Hausregel „Mit Hänger: wer zuerst zwei Bobbl gewinnt“.
- Spiel um Geld: Die Quellen nennen einen vereinbarten Betrag pro Bobbl oder pro Hänger („a Hänger a Seidla“), aber keine festen Tarife. Umgesetzt als freier Betrag pro Bobbl oder pro Hänger; die Anwendung zählt nur, bezahlt wird am Tisch.

## Nicht umgesetzt (bewusst, für später)

Diese Varianten nennen die Quellen, sie sind in der ersten Version aber nicht enthalten:

- „Auskarten“ (Paarbildung durch Kartenziehen statt fester Sitze)
- Abheben- und Klopfregeln beim Mischen
- Farb-Soli (Draisendorf), Sechsermuck, Ramsch
- Turnierwertung über mehrere Runden
- „Sie“ (alle vier Ober plus die zwei höchsten Unter)

## Karten

Verwendet wird das „Fränkische Bild“ von Georg Martin Neumann, Würzburg 1860, in bayerischer Kolorierung (Sammlung Dr. Jürgen Kranich, Inv.-Nr. K 278). Wikimedia Commons führt alle 36 Karten und die Rückseite als einzelne Scans, gemeinfrei. Für Mucken werden 24 Karten (Ass bis Neun) und die Rückseite genutzt.

Geprüfte Alternativen: andere Neumann-Spiele (K 270, K 277, K 968) und Regensburger Altbayerische Bilder (Radau/Flöter, Studien zur Spielkarte 55) – ebenfalls gemeinfrei, aber blasser, älter oder nur in kleiner Auflösung. Die CC0-Fotos „Bayerisches Blatt“ zeigen nur gefächerte Teilhände; Bermicourts Fotos sind CC BY-SA und nur Gruppenaufnahmen.

Die alten Karten haben keine Eckzeichen. Am Tisch kann die Seite wahlweise ein kleines Eckzeichen (A, 10, K, O, U, 9) einblenden, eingefärbt nach Farbe (Eichel braun, Grün grün, Herz rot, Schellen gelb). Damit es zum alten Druck passt, steht es ohne Kästchen in der Kreideschrift der Seite (Fraktur gibt es nur im Schriftzug „Mucken“ und schied aus, weil A und U darin kaum zu unterscheiden sind) und in der Druckfarbe der Holzschnitte oben links und auf dem Kopf unten rechts. Frei nutzbare bayerische oder fränkische Blätter mit gedruckten Eckzeichen gibt es nach Suche auf Wikimedia Commons und GitHub (Stand Dezember 2026) nicht. Zusätzlich beschreibt die Hilfe, woran man die Karten erkennt (Ober: Farbzeichen oben, Unter: unten, 10 mit römischer X).
