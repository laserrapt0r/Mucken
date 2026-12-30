# Fremde Bestandteile und ihre Lizenzen

Der eigene Programmcode von Mucken steht unter der MIT-Lizenz (siehe [LICENSE](LICENSE)). Diese Datei listet die Bestandteile, die nicht von uns stammen oder die eine eigene Lizenz haben.

## Spielkarten (`img/karten/`)

- Werk: „Fränkisches Bild (G. M. Neumann, Würzburg, 1860), bayerische Kolorierung“
- Hersteller: Georg Martin Neumann, Würzburg, 1860
- Quelle: Sammlung Dr. Jürgen Kranich, Inv.-Nr. K 278
- Scans: Wikimedia Commons, Dateien `SPKW-Q9072-K278-*`, z. B. <https://commons.wikimedia.org/wiki/File:SPKW-Q9072-K278-1-03-dt-eichel-ober.jpg>
- Status: gemeinfrei (Public Domain). Commons kennzeichnet die Dateien mit der [Public Domain Mark 1.0](https://creativecommons.org/publicdomain/mark/1.0/) („Author died more than 100 years ago“).
- Änderungen: Für Mucken werden 24 Karten (Ass bis Neun) und die Rückseite verwendet. Sie wurden zugeschnitten, auf 300 × 520 Pixel verkleinert und als WebP gespeichert.

Die Gemeinfreiheit gilt für die Kartenbilder. Die Nennung von Hersteller und Sammlung ist rechtlich nicht vorgeschrieben, erfolgt hier aber aus Respekt vor Werk und Sammlung.

## Schrift „Mucken Fraktur“ (`fonts/fraktur.woff2`), abgeleitet von UnifrakturMaguntia

- Original: UnifrakturMaguntia, Copyright © 2010 j. „mach“ wust, mit dem reservierten Schriftnamen (Reserved Font Name) „UnifrakturMaguntia“; Copyright © 2009 Peter Wiegel
- Lizenz: SIL Open Font License 1.1, vollständiger Text in [fonts/OFL-UnifrakturMaguntia.txt](fonts/OFL-UnifrakturMaguntia.txt)
- Geändert: auf die benötigten Zeichen verkleinert (Subset) und als WOFF2 gespeichert. Weil die Lizenz den Namen „UnifrakturMaguntia“ für geänderte Fassungen reserviert, heißt diese Fassung „Mucken Fraktur“. Copyright- und Lizenzeinträge in der Schriftdatei sind unverändert. Die geänderte Fassung steht wie das Original unter der OFL 1.1.

## Schrift Caveat (`fonts/kreide.woff2`)

- Copyright © 2014 The Caveat Project Authors (<https://github.com/googlefonts/caveat>)
- Lizenz: SIL Open Font License 1.1, vollständiger Text in [fonts/OFL-Caveat.txt](fonts/OFL-Caveat.txt)
- Geändert: auf die benötigten Zeichen verkleinert (Subset) und als WOFF2 gespeichert. Caveat hat keinen reservierten Schriftnamen. Die geänderte Fassung steht wie das Original unter der OFL 1.1.

## Klangeffekte (`js/klang.js`)

Die Klangerzeugung (Web Audio, ohne Tondateien) ist aus dem Spiel adFreeCell (`js/audio.js`) übernommen und für Mucken erweitert. adFreeCell steht unter der MIT-Lizenz:

```
MIT License

Copyright (c) 2026 laserrapt0r

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Eigene Grafiken

- `img/holz.webp` (Holzmaserung): programmgesteuert erzeugt, keine fremde Vorlage.
- `img/masskrug.svg` (Maßkrug): selbst gezeichnet.
- `img/symbole/` (App-Symbole und Favicon): selbst gezeichnet.

Sie stehen unter der MIT-Lizenz des Projekts. Der QR-Code-Erzeuger (`js/qr.js`) ist ebenfalls selbst geschrieben.

## Regeltexte

[RECHERCHE.md](RECHERCHE.md) fasst Regeln aus öffentlichen Quellen zusammen (Wikipedia-Artikel „Mucken (Kartenspiel)“ und „Mucken“, Turnierregeln der JU Leupoldsgrün auf muckturnier.org, pagat.com „Bavarian Schafkopf“). Die Regeln selbst sind nicht urheberrechtlich geschützt. Die Texte sind eigene Formulierungen; kurze wörtliche Stellen sind als Zitat gekennzeichnet und mit Quelle versehen.
