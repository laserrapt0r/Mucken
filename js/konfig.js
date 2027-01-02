// Adresse des Vermittlungsdienstes (Cloudflare Worker, Quelltext in vermittlung/).
// Leer = ohne Dienst: Einladung und Antwort werden wie bisher von Hand ausgetauscht.
// Wer die Adresse setzt, muss sie auch in index.html in der CSP unter connect-src eintragen
// (ein Test prüft das).
export const VERMITTLUNG = 'https://mucken-vermittlung.laserrapt0r.workers.dev';
