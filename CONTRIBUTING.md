# Mitmachen

Danke, dass du Mucken verbessern willst! Fehlerberichte, Regelvarianten aus deinem Dorf und Verbesserungen sind willkommen.

## Fehler melden und Wünsche

- Bitte ein [Issue](https://github.com/laserrapt0r/Mucken/issues) anlegen.
- Bei Fehlern hilft: Browser und Gerät, was du gemacht hast, was passiert ist und was du erwartet hast. Ein Bildschirmfoto ist oft Gold wert.
- Bei Regelvarianten bitte die Quelle nennen (Buch, Webseite, „so spielt man in …“).

## Code beitragen

Es gibt keinen Build-Schritt und keine Abhängigkeiten. Zum Ausprobieren genügt ein einfacher Webserver im Projektordner, zum Beispiel `python3 -m http.server`.

Bitte beachten:

- **Sprache:** Oberfläche, Kommentare, Dokumentation und Commit-Nachrichten auf Deutsch.
- **Sicherheit:** kein `innerHTML`, kein `eval`, keine externen Skripte, Schriften oder Bilder. Texte immer über `textContent`. Alles, was über das Netz kommt, wird geprüft (`checkView`, `cleanName`, `cleanChat`).
- **Regeln** gehören in `js/engine.js` (ohne Browser-APIs) und brauchen einen Test in `tests/engine.test.mjs`.
- **Hausregeln** sind einstellbar statt fest verdrahtet. Neue Varianten bitte mit Quelle in `RECHERCHE.md` vermerken.
- **Darstellung:** Keine Ansicht darf auf Handy, Tablet oder Bildschirm scrollen.
- **Hinweise** für Einsteiger nur auf Antippen oder als knappe Zeile, damit sie geübte Spieler nicht stören.

Vor einem Pull Request:

```sh
node --test tests/*.test.mjs
```

Den Browser-Test beschreibt die [README](README.md#entwicklung). Er läuft auch automatisch auf GitHub Actions.

## Lizenz

Beiträge stehen unter der MIT-Lizenz des Projekts. Fremde Inhalte (Bilder, Schriften, Code) nur mit passender freier Lizenz und Eintrag in `THIRD-PARTY-NOTICES.md`.
