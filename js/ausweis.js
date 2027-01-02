// Geräte-Ausweis: Jedes Gerät hat ein eigenes Schlüsselpaar (ECDSA P-256). Die Kennung (tid) ist ein
// Hash des öffentlichen Schlüssels. Nach dem Verbinden unterschreibt der Gast die Kennung des Tisches
// und den DTLS-Fingerabdruck des Gastgebers. So erkennt ein Gastgeber einen Gast beim Wiedereinstieg
// wieder, und die Unterschrift nützt keinem anderen Gastgeber (anderer Fingerabdruck). Der geheime
// Schlüssel verlässt das Gerät nie. Er liegt im lokalen Speicher des Browsers (wie die Einstellungen);
// ohne Speicher gilt er nur für diese Sitzung.
const AUSWEIS_KEY = 'mucken.ausweis.v1';
const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const SIG = { name: 'ECDSA', hash: 'SHA-256' };
const B64_43 = /^[A-Za-z0-9_-]{43}$/; // 32 Byte, base64url
const SIG_MUSTER = /^[A-Za-z0-9_-]{86}$/; // 64 Byte (r|s), base64url
export const TID_MUSTER = /^[A-Za-z0-9_-]{22}$/;

function zuB64(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function vonB64(text) {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// Nur die öffentlichen Teile, streng geprüft.
export function oeffentlichOk(pub) {
  return !!pub && typeof pub === 'object' && pub.kty === 'EC' && pub.crv === 'P-256' && B64_43.test(pub.x ?? '') && B64_43.test(pub.y ?? '');
}

export async function tidVon(pub) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${pub.x}.${pub.y}`));
  return zuB64(new Uint8Array(h).slice(0, 16));
}

// Was unterschrieben wird: Tisch (leer beim Einladen von Hand) und Fingerabdruck des Gastgebers.
export const ausweisText = (tischId, fp) => `mucken-ausweis|${tischId ?? ''}|${fp ?? ''}`;

let geladen = null;

async function gespeichert() {
  try {
    const d = JSON.parse(localStorage.getItem(AUSWEIS_KEY) ?? 'null');
    if (d && oeffentlichOk(d.pub) && typeof d.priv?.d === 'string') {
      const priv = await crypto.subtle.importKey('jwk', d.priv, ALG, false, ['sign']);
      const pub = { kty: 'EC', crv: 'P-256', x: d.pub.x, y: d.pub.y };
      return { pub, priv, tid: await tidVon(pub) };
    }
  } catch { /* beschädigt oder kein Speicher: neu erzeugen */ }
  return null;
}

async function laden() {
  const da = await gespeichert();
  if (da) return da;
  const paar = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const privJwk = await crypto.subtle.exportKey('jwk', paar.privateKey);
  const pubJwk = await crypto.subtle.exportKey('jwk', paar.publicKey);
  const pub = { kty: 'EC', crv: 'P-256', x: pubJwk.x, y: pubJwk.y };
  const priv = await crypto.subtle.importKey('jwk', privJwk, ALG, false, ['sign']);
  // Hat ein zweiter Tab (erster Start in zwei Tabs) inzwischen einen brauchbaren Ausweis abgelegt, gilt
  // dessen: Sonst arbeitete einer der beiden mit einer Kennung, die nirgends gespeichert ist. Ein
  // unbrauchbarer Eintrag (lässt sich nicht einlesen) wird überschrieben. Danach noch einmal lesen:
  // Haben zwei Tabs gleichzeitig geschrieben, gilt für beide der zuletzt gespeicherte.
  const schon = await gespeichert();
  if (schon) return schon;
  try {
    localStorage.setItem(AUSWEIS_KEY, JSON.stringify({ pub, priv: privJwk }));
  } catch { /* privater Modus: gilt nur für diese Sitzung */ }
  const tid = await tidVon(pub);
  const zuletzt = await gespeichert();
  if (zuletzt && zuletzt.tid !== tid) return zuletzt;
  return { pub, priv, tid };
}

// { tid, pub } dieses Geräts (der geheime Schlüssel bleibt in diesem Modul).
export async function meinAusweis() {
  geladen ??= laden();
  const a = await geladen;
  return { tid: a.tid, pub: a.pub };
}

export async function unterschreiben(text) {
  geladen ??= laden();
  const a = await geladen;
  return zuB64(await crypto.subtle.sign(SIG, a.priv, new TextEncoder().encode(text)));
}

// Prüft eine Unterschrift; gibt die Kennung zurück oder null.
export async function ausweisPruefen(pub, text, sig) {
  if (!oeffentlichOk(pub) || typeof sig !== 'string' || !SIG_MUSTER.test(sig)) return null;
  try {
    const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y }, ALG, false, ['verify']);
    const ok = await crypto.subtle.verify(SIG, key, vonB64(sig), new TextEncoder().encode(text));
    return ok ? tidVon(pub) : null;
  } catch {
    return null;
  }
}
