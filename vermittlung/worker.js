// Vermittlungsdienst für Mucken (Cloudflare Worker mit Durable Objects).
//
// Er tauscht nur die verschlüsselten Verbindungsbeschreibungen zwischen Gastgeber und Gast aus, damit
// der Gast bloß den Link öffnen muss, und stellt kurzlebige TURN-Zugangsdaten aus (Cloudflare Realtime TURN).
// Das Spiel selbst läuft danach direkt zwischen den Browsern (WebRTC), nicht über diesen Dienst.
//
// Datenschutz: Angebot und Antwort sind im Browser mit AES-GCM verschlüsselt; der Schlüssel steht nur im
// Link hinter „#“ und erreicht den Dienst nie. Der Dienst sieht also nur Chiffretext, Zeitpunkte und die
// IP-Adressen der Anfragen. Inhalte werden nach spätestens 30 Minuten ohne Lebenszeichen gelöscht; nur das
// Geheimnis des Gastgebers (am Tisch als Hash) und die Epoche bleiben bis zu 24 Stunden als Sperre, damit
// niemand sonst die Kennung aus verschickten Links übernimmt. Es gibt keine Protokolle.
//
// Endpunkte (alle JSON, nur von erlaubten Seiten, siehe ERLAUBT):
//   PUT    /v1/e/:id            { geheim, turn? }          Gastgeber reserviert die Kennung (→ iceServers, falls turn)
//   PUT    /v1/e/:id            { geheim, angebot }        Gastgeber legt das Angebot ab oder erneuert es
//   GET    /v1/e/:id                                       Gast holt das Angebot (→ { angebot, vergeben })
//   POST   /v1/e/:id/einloesen  { gast? }                  Gast nimmt die Einladung (→ { gast, iceServers? }); nur einer
//   POST   /v1/e/:id/antwort    { gast, antwort }          Gast legt die Antwort ab (nur mit seinem Einlöse-Zeichen)
//   POST   /v1/e/:id/warten     { geheim }                 Gastgeber wartet bis 20 s auf die Antwort
//   DELETE /v1/e/:id            { geheim }                 Gastgeber zieht die Einladung zurück
//
// TURN-Zugangsdaten gibt es nur beim Reservieren (Gastgeber) und beim Einlösen (Gast, höchstens
// dreimal je Einlösung). Dazu Obergrenzen je IP-Adresse (IPv6 je /48), eine Tagesgrenze je Anschluss
// (damit einer nicht alles aufbraucht) und eine Obergrenze je Tag für den ganzen Dienst (TURN_PRO_TAG). Wer eine Einladung anlegt, kann also TURN bekommen – mehr Schutz
// ist ohne Anmeldung nicht möglich; die Tagesgrenze deckelt die Zahl der Zugangsdaten.

const LEBENSDAUER_MS = 30 * 60 * 1000; // so lange bleibt eine Einladung nach dem letzten Ablegen abrufbar
const GRABSTEIN_MS = 24 * 3600 * 1000; // so lange bleibt eine abgelaufene Kennung dem alten Gastgeber
const EINLOESE_MS = 90 * 1000; // so lange hält eine Einlösung ohne Antwort die Einladung fest
const WARTEN_MS = 20 * 1000; // so lange hält der Dienst eine Warte-Anfrage offen
const MAX_NUTZLAST = 12000; // Zeichen je Angebot oder Antwort (Chiffretext, base64url)
const MAX_RUMPF = MAX_NUTZLAST + 400;
const ID_MUSTER = /^[A-Za-z0-9_-]{22}$/; // 128 Bit, base64url
const GEHEIM_MUSTER = /^[0-9a-f]{32}$/;
const NUTZLAST_MUSTER = /^[A-Za-z0-9_-]+$/;
// Zwei Stunden: Schon ausgegebene Zugangsdaten laufen nach Erreichen der Monatsgrenze nicht lange
// weiter. Damit ein Spieleabend trotzdem nicht abreißt, holt der Gastgeber 30 Minuten vor dem Ablauf
// frische (höchstens stündlich, TURN_ERNEUERN_MS) und tauscht sie unbemerkt in die laufenden
// Verbindungen ein. Klappt das nicht, trennt Cloudflare die Verbindung, und der Gast kommt über
// denselben Link von selbst zurück.
const TURN_GUELTIG_S = 2 * 3600;
const KLOPFEN_WDH_MS = 3000; // erneutes Klopfen derselben Kennung frühestens nach dieser Zeit wirksam
const TURN_ERNEUERN_MS = 60 * 60 * 1000; // frühestens so oft bekommt der Gastgeber neue Zugangsdaten
const TURN_GB_PRO_MONAT_VORGABE = 50; // eigene Monatsgrenze, weit unter den 1.000 freien GB von Cloudflare
const STATISTIK_CACHE_S = 300; // so lange gilt eine Abfrage des Verbrauchs
const TURN_JE_EINLOESUNG = 3;
// Obergrenzen je IP-Adresse (IPv6: je /48) und Stunde. Warten: eine offene Einladung fragt etwa
// 180-mal je Stunde; ein voller Tisch mit Zuschauern hat bis zu sechs.
const GRENZE = { einladung: 120, lesen: 600, warten: 2000, turn: 20 };
const TURN_JE_ANSCHLUSS_TAG = 60; // Anteil eines Anschlusses an der Tagesgrenze des Dienstes
const TURN_PRO_TAG_VORGABE = 300;

function erlaubteHerkunft(env) {
  return String(env.ERLAUBT ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function antwort(status, daten, herkunft) {
  const kopf = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    vary: 'Origin',
  };
  if (herkunft) {
    kopf['access-control-allow-origin'] = herkunft;
    kopf['access-control-allow-methods'] = 'GET, PUT, POST, DELETE';
    kopf['access-control-allow-headers'] = 'content-type';
    kopf['access-control-max-age'] = '600';
  }
  return new Response(daten === null ? null : JSON.stringify(daten), { status, headers: kopf });
}

async function jsonLesen(request) {
  const text = await request.text();
  if (text.length > MAX_RUMPF) throw new Error('zu groß');
  const obj = JSON.parse(text || '{}');
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('kein Objekt');
  return obj;
}

class AnfrageFehler extends Error {}

// Rumpf stückweise lesen und beim Überschreiten der Grenze abbrechen (auch ohne content-length).
async function rumpfLesen(request) {
  if (!request.body) return '';
  const leser = request.body.getReader();
  const teile = [];
  let n = 0;
  for (;;) {
    const { done, value } = await leser.read();
    if (done) break;
    n += value.byteLength;
    if (n > MAX_RUMPF * 4) { // UTF-8: großzügig, die Zeichenzahl prüft jsonLesen
      leser.cancel().catch(() => {});
      return false;
    }
    teile.push(value);
  }
  const text = new TextDecoder().decode(teile.length === 1 ? teile[0] : new Uint8Array(await new Blob(teile).arrayBuffer()));
  return text.length > MAX_RUMPF ? false : text;
}

function geheimAus(rumpf) {
  try { return String(JSON.parse(rumpf || '{}')?.geheim ?? ''); } catch { throw new AnfrageFehler(); }
}

const nutzlastOk = (s) => typeof s === 'string' && s.length > 0 && s.length <= MAX_NUTZLAST && NUTZLAST_MUSTER.test(s);

// IPv6-Heimanschlüsse bekommen meist ein /56, Firmen ein /48: je /48 zählen, sonst hätte ein
// einziger Anschluss hunderte Kontingente.
function ipNetz(ip) {
  if (!ip.includes(':')) return ip;
  const [vorne, hinten = ''] = ip.split('::');
  const a = vorne ? vorne.split(':') : [];
  const b = hinten ? hinten.split(':') : [];
  const alle = ip.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return `${alle.slice(0, 3).join(':')}::/48`;
}

// IP-Adresse nur als gesalzenen Hash verwenden (für die Obergrenzen), nie speichern oder ausgeben.
async function ipSchluessel(env, request, art) {
  const ip = ipNetz(request.headers.get('cf-connecting-ip') ?? 'unbekannt');
  const salz = String(env.ZAEHL_SALZ ?? env.TURN_API_TOKEN ?? '');
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salz}|${art}|${ip}`));
  return [...new Uint8Array(h).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// pruefen: nur nachsehen, ob die Grenze schon erreicht ist, ohne mitzuzählen.
async function zaehlen(env, name, grenze, fensterMs, pruefen = false) {
  const stub = env.ZAEHLER.get(env.ZAEHLER.idFromName(name));
  const r = await stub.fetch('https://intern/zaehlen', { method: 'POST', body: JSON.stringify({ grenze, fenster: fensterMs, pruefen }) });
  return r.status === 429;
}

const grenzeErreicht = async (env, request, art, pruefen) => zaehlen(env, await ipSchluessel(env, request, art), GRENZE[art], 3600000, pruefen);
const turnAnschlussVoll = async (env, request, pruefen) => zaehlen(env, await ipSchluessel(env, request, 'turn-tag'), TURN_JE_ANSCHLUSS_TAG, 86400000, pruefen);
const turnTagVoll = (env, pruefen) => zaehlen(env, 'turn-tag', Number(env.TURN_PRO_TAG) || TURN_PRO_TAG_VORGABE, 86400000, pruefen);

// TURN-Verbrauch (ausgehende Bytes) seit Monatsanfang über die GraphQL-Analytics-API. Ohne
// Statistik-Zugang oder bei einem Fehler gilt die Grenze als erreicht: lieber kein TURN als eine Rechnung.
async function turnMonatVoll(env) {
  const grenze = (Number(env.TURN_GB_PRO_MONAT) || TURN_GB_PRO_MONAT_VORGABE) * 1e9;
  const bytes = await turnBytesImMonat(env);
  return bytes === null || bytes >= grenze;
}

let verbrauchMemo = { monat: '', zeit: 0, bytes: 0 };

async function turnBytesImMonat(env) {
  if (!env.STATISTIK_TOKEN || !env.KONTO_ID) return null;
  const jetzt = new Date();
  const monat = `${jetzt.getUTCFullYear()}-${String(jetzt.getUTCMonth() + 1).padStart(2, '0')}`;
  // Im Speicher des Isolats merken: caches.default wirkt auf workers.dev-Adressen nicht.
  const frist = verbrauchMemo.bytes === null ? 60 * 1000 : STATISTIK_CACHE_S * 1000; // Fehlschläge nur kurz
  if (verbrauchMemo.monat === monat && Date.now() - verbrauchMemo.zeit < frist) return verbrauchMemo.bytes;
  const bytes = await verbrauchAbfragen(env, monat, jetzt);
  verbrauchMemo = { monat, zeit: Date.now(), bytes };
  return bytes;
}

async function verbrauchAbfragen(env, monat, jetzt) {
  const query = `query($konto: String!, $ab: Time!, $bis: Time!) { viewer { accounts(filter: { accountTag: $konto }) {
    callsTurnUsageAdaptiveGroups(limit: 1, filter: { datetimeMinute_geq: $ab, datetimeMinute_lt: $bis }) { sum { egressBytes } } } } }`;
  try {
    const r = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.STATISTIK_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables: { konto: env.KONTO_ID, ab: `${monat}-01T00:00:00Z`, bis: jetzt.toISOString() } }),
    });
    if (!r.ok) return null;
    const d = await r.json();
    if (d.errors?.length) return null;
    const gruppen = d.data?.viewer?.accounts?.[0]?.callsTurnUsageAdaptiveGroups;
    if (!Array.isArray(gruppen)) return null;
    const bytes = Number(gruppen[0]?.sum?.egressBytes ?? 0);
    if (!Number.isFinite(bytes)) return null;
    return bytes;
  } catch {
    return null;
  }
}

async function turnDaten(env) {
  if (!env.TURN_KEY_ID || !env.TURN_API_TOKEN) return null;
  const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.TURN_API_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ttl: TURN_GUELTIG_S }),
  });
  if (!r.ok) return null;
  const d = await r.json();
  // Antwort: { iceServers: [ { urls: [...] }, { urls: [...], username, credential } ] } (ältere Form: ein Objekt)
  const liste = Array.isArray(d.iceServers) ? d.iceServers : d.iceServers ? [d.iceServers] : [];
  return liste
    .map((s) => ({ urls: [].concat(s.urls ?? []).filter((u) => /^(stun|turns?):/.test(u)), username: s.username, credential: s.credential }))
    .filter((s) => s.urls.length);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const herkunft = origin && erlaubteHerkunft(env).includes(origin) ? origin : null;
    // Nur Aufrufe aus dem Spiel (Browser schicken Origin immer mit). Das hält Neugierige fern,
    // ist aber kein Schutz gegen gezielten Missbrauch – dafür gibt es die Obergrenzen.
    // Die Ablehnung trägt den CORS-Kopf, damit die Seite „nicht freigegeben“ statt „nicht erreichbar“ meldet.
    // Die Vorabanfrage immer beantworten: Sonst scheitert sie bei einer nicht freigegebenen Seite, und
    // die Seite liest „nicht erreichbar“ statt der 403 unten. Die eigentliche Anfrage bleibt gesperrt.
    if (request.method === 'OPTIONS') return antwort(204, null, origin);
    if (!herkunft) return antwort(403, { fehler: 'herkunft' }, origin);

    try {
      const m = url.pathname.match(/^\/v1\/(e|t)\/([^/]+)(?:\/(einloesen|antwort|warten|klopfen|angebot|abholen|nachfolge|uebernehmen|uebergeben))?$/);
      if (!m || !ID_MUSTER.test(m[2])) return antwort(404, { fehler: 'unbekannt' }, herkunft);
      const tisch = m[1] === 't';
      const pfad = m[3] ?? '';
      if (tisch ? ['einloesen'].includes(pfad) : !['', 'einloesen', 'antwort', 'warten'].includes(pfad)) return antwort(404, { fehler: 'unbekannt' }, herkunft);
      if (Number(request.headers.get('content-length') ?? 0) > MAX_RUMPF) return antwort(413, { fehler: 'gross' }, herkunft);
      const art = request.method === 'PUT' ? 'einladung' : pfad === 'warten' || pfad === 'abholen' ? 'warten' : 'lesen';
      // Das Warten des Gastgebers am Tisch ist sein Lebenszeichen. Es zählt nicht gegen die IP-Grenze:
      // Sonst könnte jemand im selben Netz (etwa ein Nachfolger) die Grenze ausschöpfen, den Tisch so
      // „verwaisen“ lassen und übernehmen. Ohne gültiges Geheimnis antwortet der Tisch sofort ab.
      const lebenszeichen = tisch && pfad === 'warten';
      if (!lebenszeichen && (await grenzeErreicht(env, request, art))) return antwort(429, { fehler: 'grenze' }, herkunft);
      const rumpf = request.method === 'GET' ? null : await rumpfLesen(request);
      if (rumpf === false) return antwort(413, { fehler: 'gross' }, herkunft);
      if (rumpf) {
        try { JSON.parse(rumpf); } catch { return antwort(400, { fehler: 'anfrage' }, herkunft); }
      }
      // Lebenszeichen ohne gültig geformtes Geheimnis: sofort ab, ohne den Tisch zu wecken.
      if (lebenszeichen && !GEHEIM_MUSTER.test(geheimAus(rumpf))) return antwort(403, { fehler: 'geheim' }, herkunft);
      const ns = tisch ? env.TISCH : env.EINLADUNG;
      const stub = ns.get(ns.idFromName(m[2]));
      const kopf = tisch ? { 'x-verwaist-s': String(env.VERWAIST_S ?? ''), 'x-staffel-s': String(env.STAFFEL_S ?? '') } : {};
      if (tisch && pfad === 'klopfen') kopf['x-quelle'] = await ipSchluessel(env, request, 'quelle');
      const r = await stub.fetch(new Request(`https://intern/${pfad || (tisch ? 't' : 'e')}`, { method: request.method, body: rumpf, headers: kopf }));
      if (r.status === 204) return antwort(204, null, herkunft);
      const daten = await r.json();
      // Das Durable Object sagt, ob TURN zusteht; geholt wird es hier (mit Obergrenzen). Ein Fehler dabei
      // darf die Antwort nicht verderben: Der Tisch hat seinen Teil (etwa eine Übernahme) schon festgeschrieben.
      // TURN nur noch für Tische; die alten Einzel-Einladungen (/v1/e) nutzt die Seite nicht mehr.
      const turn = tisch && r.status === 200 && daten.turn === true;
      const rueck = daten.turnRueck;
      delete daten.turn;
      delete daten.turnRueck;
      if (turn) {
        try {
          if (env.TURN_KEY_ID && env.TURN_API_TOKEN && !(await grenzeErreicht(env, request, 'turn')) && !(await turnAnschlussVoll(env, request)) && !(await turnTagVoll(env)) && !(await turnMonatVoll(env))) {
            const server = await turnDaten(env);
            if (server) {
              daten.iceServers = server;
              daten.turnBis = Date.now() + TURN_GUELTIG_S * 1000;
            }
          }
        } catch { /* dann ohne TURN */ }
        // Nicht ausgegeben: Der Tisch bekommt sein Kontingent zurück (sonst ließe es sich über die
        // Anschlussgrenze hinweg leeren).
        if (!daten.iceServers && tisch && rueck && typeof rueck === 'object') {
          try {
            await stub.fetch(new Request('https://intern/turn-zurueck', { method: 'POST', body: JSON.stringify(rueck), headers: kopf }));
          } catch { /* dann eben nicht */ }
        }
      }
      return antwort(r.status, daten, herkunft);
    } catch (e) {
      // Kaputte Anfrage (JSON) → 400; ein Fehler im Dienst selbst → 503 (die Seite versucht es erneut).
      return e instanceof AnfrageFehler ? antwort(400, { fehler: 'anfrage' }, herkunft) : antwort(503, { fehler: 'dienst' }, herkunft);
    }
  },
};

// Eine Einladung: Angebot, Antwort, Geheimnis des Gastgebers. Löscht sich selbst per Alarm.
export class Einladung {
  constructor(state) {
    this.state = state;
    this.wartende = new Set(); // offene Warte-Anfragen des Gastgebers
  }

  async fetch(request) {
    const art = new URL(request.url).pathname.slice(1);
    // Erst den Rumpf lesen, dann den Speicher: Zwischen Lesen und Schreiben des Speichers darf keine
    // andere Anfrage dazwischenkommen (sonst bekämen zwei gleichzeitige Antworten beide „angenommen“).
    const body = request.method === 'GET' ? {} : await jsonLesen(request);
    const d = (await this.state.storage.get('d')) ?? null;
    const jetzt = Date.now();
    const lebt = d && !d.grab && jetzt - d.zeit < LEBENSDAUER_MS;
    // Nach dem Ablaufen bleibt das Geheimnis einen Tag als Grabstein: Niemand anderes kann die Kennung
    // übernehmen und unter einem bekannten Link ein eigenes Angebot unterschieben.
    const fremdBelegt = d && !lebt && d.geheim && body.geheim !== d.geheim && jetzt - d.zeit < GRABSTEIN_MS;
    const json = (status, obj) => new Response(obj === null ? null : JSON.stringify(obj), { status });
    const gastgeber = lebt && GEHEIM_MUSTER.test(body.geheim ?? '') && body.geheim === d.geheim;
    // Eingelöst und noch nicht verfallen (ohne Antwort gibt eine Einlösung nach EINLOESE_MS wieder frei)
    const vergeben = !!(lebt && (d.antwort !== null || (d.gast && jetzt - d.gastZeit < EINLOESE_MS)));
    const neu = (angebot) => ({ angebot, geheim: body.geheim, antwort: null, zeit: jetzt, gast: null, gastZeit: 0, gastTurn: 0 });

    if (art === 'e' && request.method === 'PUT') {
      if (!GEHEIM_MUSTER.test(body.geheim ?? '')) return json(400, { fehler: 'daten' });
      if ((lebt && !gastgeber) || fremdBelegt) return json(409, { fehler: 'belegt' });
      if (body.angebot === undefined) {
        // Reservierung (vor dem Angebot, damit der Gastgeber TURN schon ins Angebot nehmen kann)
        // TURN nur beim ersten Reservieren: Der Gastgeber behält die Zugangsdaten für die Kennung,
        // wiederholte PUTs auf dieselbe Reservierung liefern keine neuen.
        // Ausnahme: Sind die Zugangsdaten des Gastgebers über eine Stunde alt, darf er neue holen,
        // damit sie bei einem Wiedereinstieg spät am Abend nicht schon abgelaufen sind.
        const turn = body.turn === true && (!lebt || jetzt - (d.hostTurnZeit ?? 0) > TURN_ERNEUERN_MS);
        const daten = lebt ? d : neu(null);
        if (turn) daten.hostTurnZeit = jetzt;
        if (!lebt || turn) await this.state.storage.put('d', daten);
        if (!lebt) await this.state.storage.setAlarm(jetzt + LEBENSDAUER_MS);
        return json(200, { ok: true, turn });
      }
      if (!nutzlastOk(body.angebot)) return json(400, { fehler: 'daten' });
      // Neues oder erneuertes Angebot: Antwort und Einlösung verfallen, die Frist beginnt neu.
      await this.state.storage.put('d', { ...neu(body.angebot), hostTurnZeit: lebt ? d.hostTurnZeit : 0 });
      await this.state.storage.setAlarm(jetzt + LEBENSDAUER_MS);
      for (const w of this.wartende) w(undefined); // Wartende fragen neu
      return json(200, { ok: true });
    }
    if (art === 'e' && request.method === 'GET') {
      if (!lebt || !d.angebot) return json(404, { fehler: 'abgelaufen' });
      return json(200, { angebot: d.angebot, vergeben });
    }
    if (art === 'e' && request.method === 'DELETE') {
      if (!gastgeber) return json(403, { fehler: 'geheim' });
      // Auch nach dem Löschen bleibt der Grabstein: Die Kennung steht in verschickten Links.
      await this.state.storage.put('d', { grab: true, geheim: d.geheim, zeit: jetzt });
      await this.state.storage.setAlarm(jetzt + GRABSTEIN_MS);
      for (const w of this.wartende) w(null);
      return json(200, { ok: true });
    }
    if (art === 'einloesen' && request.method === 'POST') {
      if (!lebt || !d.angebot) return json(404, { fehler: 'abgelaufen' });
      const eigener = d.gast && GEHEIM_MUSTER.test(body.gast ?? '') && body.gast === d.gast;
      if (d.antwort !== null || (vergeben && !eigener)) return json(409, { fehler: 'vergeben' });
      if (!eigener) {
        d.gast = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
        d.gastTurn = 0;
      }
      d.gastZeit = jetzt;
      const turn = d.gastTurn < TURN_JE_EINLOESUNG;
      if (turn) d.gastTurn++;
      await this.state.storage.put('d', d);
      return json(200, { gast: d.gast, turn });
    }
    if (art === 'antwort' && request.method === 'POST') {
      if (!lebt || !d.angebot) return json(404, { fehler: 'abgelaufen' });
      if (!nutzlastOk(body.antwort)) return json(400, { fehler: 'daten' });
      if (d.antwort !== null || !d.gast || body.gast !== d.gast) return json(409, { fehler: 'vergeben' });
      d.antwort = body.antwort;
      await this.state.storage.put('d', d);
      for (const w of this.wartende) w(d.antwort);
      return json(200, { ok: true });
    }
    if (art === 'warten' && request.method === 'POST') {
      if (!gastgeber) return json(lebt ? 403 : 404, { fehler: lebt ? 'geheim' : 'abgelaufen' });
      if (d.antwort !== null) return json(200, { antwort: d.antwort });
      const ergebnis = await new Promise((resolve) => {
        const fertig = (a) => { clearTimeout(t); this.wartende.delete(fertig); resolve(a); };
        const t = setTimeout(() => fertig(undefined), WARTEN_MS);
        this.wartende.add(fertig);
      });
      if (ergebnis === undefined) return json(204, null);
      return ergebnis === null ? json(404, { fehler: 'abgelaufen' }) : json(200, { antwort: ergebnis });
    }
    return json(405, { fehler: 'methode' });
  }

  async alarm() {
    const d = await this.state.storage.get('d');
    for (const w of this.wartende) w(null);
    if (d && !d.grab && d.geheim) {
      await this.state.storage.put('d', { grab: true, geheim: d.geheim, zeit: Date.now() });
      await this.state.storage.setAlarm(Date.now() + GRABSTEIN_MS);
      return;
    }
    await this.state.storage.deleteAll();
  }
}

// Zähler je (gehashter) IP-Adresse und Stunde bzw. für den ganzen Dienst je Tag.
export class Zaehler {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const { grenze = 30, fenster = 3600000, pruefen = false } = JSON.parse(await request.text());
    const abschnitt = Math.floor(Date.now() / fenster);
    const z = (await this.state.storage.get('z')) ?? { abschnitt, n: 0 };
    if (z.abschnitt !== abschnitt) { z.abschnitt = abschnitt; z.n = 0; }
    if (z.n >= grenze) return new Response(null, { status: 429 }); // voll: nichts mehr schreiben
    if (pruefen) return new Response(null, { status: 204 });
    z.n++;
    await this.state.storage.put('z', z);
    if (z.n === 1) await this.state.storage.setAlarm(Date.now() + 2 * fenster);
    return new Response(null, { status: 204 });
  }

  async alarm() {
    await this.state.storage.deleteAll();
  }
}

// ---------- Tisch: ein Link für alle ----------
// Ein Tisch hat einen Gastgeber (nachgewiesen über sein Geheimnis, gespeichert nur als Hash) und
// beliebig viele Gäste, die mit demselben Link anklopfen. Ablauf je Gast: klopfen → der Gastgeber holt
// das Klopfen mit „warten“ ab → legt für genau diesen Gast ein Angebot ab → der Gast holt es mit
// „abholen“ → legt seine Antwort ab → der Gastgeber holt sie mit „warten“. Danach ist der Eintrag erledigt.
// Inhalte (Name, Angebot, Antwort) sind wie bei der Einladung im Browser verschlüsselt.
//
// Das Warten des Gastgebers ist zugleich sein Herzschlag. Bleibt er aus, gilt der Tisch als verwaist:
// Dann darf ein vom Gastgeber benannter Nachfolger (Token, hier nur als Hash) den Tisch übernehmen –
// der erste in der Rangfolge sofort, jeder weitere STAFFEL später. Genau einer gewinnt (Epoche).
//
//   PUT    /v1/t/:id              { geheim, info?, turn? }          Tisch öffnen oder auffrischen
//   GET    /v1/t/:id                                                → { info, epoche, verwaist }
//   POST   /v1/t/:id/klopfen      { gast?, anfrage }                → { gast, epoche, verwaist }
//   POST   /v1/t/:id/warten       { geheim }                        → { epoche, ereignisse: [...] } (bis 20 s)
//   POST   /v1/t/:id/angebot      { geheim, gast, angebot | abgelehnt, grund?, weg? }   grund: 'gesperrt' | 'selbst'; weg: unlesbares Klopfen gleich entfernen
//   POST   /v1/t/:id/abholen      { gast }                          → { angebot, iceServers? } | { abgelehnt, grund? } | { warte } (bis 20 s)
//   POST   /v1/t/:id/antwort      { gast, antwort }
//   POST   /v1/t/:id/nachfolge    { geheim, liste: [sha256(token)…], kiste? }
//   POST   /v1/t/:id/uebernehmen  { token, geheimNeu, epoche }      → { epoche, kiste, iceServers? } (mit denselben Daten wiederholbar)
//   POST   /v1/t/:id/uebergeben   { geheim }                        Gastgeber geht, Nachfolger darf sofort
//   DELETE /v1/t/:id              { geheim }                        Tisch auflösen

const TISCH_LEBEN_MS = 30 * 60 * 1000; // so lange lebt ein Tisch ohne Lebenszeichen des Gastgebers
const GAST_MS = 120 * 1000; // so lange darf ein Klopfen bis zur Antwort dauern
const MAX_OFFEN = 30; // gleichzeitig laufende Beitritte je Tisch
const KLOPFEN_PRO_STUNDE = 2000;
const KLOPFEN_JE_QUELLE = 120; // je Anschluss und Stunde
const OFFEN_JE_QUELLE = 10; // gleichzeitig laufende Beitritte je Anschluss (ein Spieleabend im selben WLAN hat Platz)
const ABGELEHNT_MS = 15 * 1000; // so lange bleibt eine Ablehnung zum Abholen liegen
const TURN_JE_TISCH_TAG = 250;
const TURN_JE_GAST = 3;
const MAX_INFO = 2000; // Zeichen für verschlüsselten Namen bzw. Tischinfo
const MAX_NACHFOLGE = 3;
const UEBERNAHME_WDH_MS = 10 * 60 * 1000; // so lange lässt sich eine Übernahme mit denselben Daten wiederholen
const VERWAIST_S = 45; // ohne Herzschlag so lange, bis der erste Nachfolger übernehmen darf
const STAFFEL_S = 10; // Abstand zwischen den Rängen der Nachfolger
const AUFRAEUMEN_MS = 5 * 60 * 1000;
const HASH_MUSTER = /^[0-9a-f]{64}$/;
const KISTE_MUSTER = /^[A-Za-z0-9_-]{16,64}$/;

async function sha256Hex(text) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const zufallHex = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
const infoOk = (s) => nutzlastOk(s) && s.length <= MAX_INFO;

export class Tisch {
  constructor(state) {
    this.state = state;
    this.hostWarten = new Set(); // offene Warte-Anfragen des Gastgebers
    this.gastWarten = new Map(); // gast -> Set offener Abhol-Anfragen
  }

  wecken(gast, grund) {
    for (const w of this.gastWarten.get(gast) ?? []) w(grund);
  }

  alleWecken(grundHost, grundGast) {
    for (const w of this.hostWarten) w(grundHost);
    for (const g of [...this.gastWarten.keys()]) this.wecken(g, grundGast);
  }

  warteAuf(menge, ms) {
    return new Promise((resolve) => {
      const fertig = (grund) => { clearTimeout(t); menge.delete(fertig); resolve(grund); };
      const t = setTimeout(() => fertig('zeit'), ms);
      menge.add(fertig);
    });
  }

  // Abgelaufene Beitritte entfernen (im Kopf und im Speicher).
  async aufraeumen(t, jetzt) {
    const alt = Object.entries(t.gaeste).filter(([, z]) => jetzt - z > GAST_MS).map(([g]) => g);
    for (const g of alt) {
      delete t.gaeste[g];
      this.wecken(g, 'weg');
    }
    if (alt.length) await this.state.storage.delete(alt.map((g) => `g:${g}`));
    t.queue = t.queue.filter((q) => t.gaeste[q.g] !== undefined);
    for (const g of Object.keys(t.herkunft ?? {})) if (t.gaeste[g] === undefined) delete t.herkunft[g];
  }

  turnFrei(t, jetzt) {
    const tag = Math.floor(jetzt / 86400000);
    if (t.turnTag?.a !== tag) t.turnTag = { a: tag, n: 0 };
    if (t.turnTag.n >= TURN_JE_TISCH_TAG) return false;
    t.turnTag.n++;
    return true;
  }

  async fetch(request) {
    const art = new URL(request.url).pathname.slice(1);
    const verwaistMs = (Number(request.headers.get('x-verwaist-s')) || VERWAIST_S) * 1000;
    const staffelMs = (Number(request.headers.get('x-staffel-s')) || STAFFEL_S) * 1000;
    const body = request.method === 'GET' ? {} : await jsonLesen(request);
    // Alle Hashes vor dem ersten Speicherzugriff: Zwischen Lesen und Schreiben darf kein anderes
    // await liegen, sonst könnte eine zweite Anfrage dazwischenkommen.
    const geheimH = GEHEIM_MUSTER.test(body.geheim ?? '') ? await sha256Hex(body.geheim) : null;
    const tokenH = GEHEIM_MUSTER.test(body.token ?? '') ? await sha256Hex(body.token) : null;
    const neuH = GEHEIM_MUSTER.test(body.geheimNeu ?? '') ? await sha256Hex(body.geheimNeu) : null;
    const gast = GEHEIM_MUSTER.test(body.gast ?? '') ? body.gast : null;
    const json = (status, obj) => new Response(obj === null ? null : JSON.stringify(obj), { status });
    const speicher = this.state.storage;

    const lesen = async () => {
      const t = (await speicher.get('t')) ?? null;
      const jetzt = Date.now();
      const lebt = !!t && !t.grab && jetzt - t.zeit < TISCH_LEBEN_MS;
      const gastgeber = lebt && !!geheimH && geheimH === t.geheimH;
      const verwaist = lebt && this.hostWarten.size === 0 && jetzt - t.herzschlag > verwaistMs;
      return { t, jetzt, lebt, gastgeber, verwaist };
    };
    // Falsches Geheimnis: abgelöst (früherer Gastgeber dieses Tisches) oder schlicht falsch.
    const nichtGastgeber = (t, lebt) => (t?.alt?.includes(geheimH) && geheimH ? json(409, { fehler: 'abgeloest' }) : lebt ? json(403, { fehler: 'geheim' }) : json(404, { fehler: 'abgelaufen' }));

    let { t, jetzt, lebt, gastgeber, verwaist } = await lesen();

    // Nur intern (von außen nicht erreichbar): Der Worker konnte zugestandenes TURN nicht ausgeben
    // (Anschluss-, Tages- oder Monatsgrenze). Dann zählt es auch nicht gegen diesen Tisch.
    if (art === 'turn-zurueck' && request.method === 'POST') {
      if (!lebt) return json(204, null);
      if (t.turnTag?.a === Math.floor(jetzt / 86400000) && t.turnTag.n > 0) t.turnTag.n--;
      if (Number.isFinite(body.h) && !gast) t.hostTurnZeit = body.h;
      const e = gast ? await speicher.get(`g:${gast}`) : null;
      if (e?.turnN > 0) { e.turnN--; await speicher.put({ t, [`g:${gast}`]: e }); } else await speicher.put('t', t);
      return json(204, null);
    }

    if (art === 't' && request.method === 'PUT') {
      if (!geheimH || (body.info !== undefined && !infoOk(body.info))) return json(400, { fehler: 'daten' });
      if (lebt && !gastgeber) return json(409, { fehler: t.alt?.includes(geheimH) ? 'abgeloest' : 'belegt' });
      if (!lebt && t && t.geheimH !== geheimH && jetzt - t.zeit < GRABSTEIN_MS) {
        return t.alt?.includes(geheimH) ? json(409, { fehler: 'abgeloest' }) : json(409, { fehler: 'belegt' });
      }
      if (!lebt) {
        if (body.info === undefined) return json(400, { fehler: 'daten' });
        if (t) await speicher.deleteAll(); // Reste eines früheren Tisches unter derselben Kennung
        t = { geheimH, info: body.info, epoche: (t?.epoche ?? 0) + 1, herzschlag: jetzt, zeit: jetzt, hostTurnZeit: 0, nachfolge: [], queue: [], gaeste: {}, alt: t?.alt ?? [], klopfen: { a: 0, n: 0 } };
      } else {
        if (body.info !== undefined) t.info = body.info;
        t.herzschlag = jetzt;
        t.zeit = jetzt;
      }
      const altTurn = t.hostTurnZeit ?? 0;
      // Erst wenn schon einmal jemand angeklopft hat: Ein bloß angelegter Tisch bekommt kein TURN.
      const turn = body.turn === true && t.angeklopft === true && jetzt - altTurn > TURN_ERNEUERN_MS && this.turnFrei(t, jetzt);
      if (turn) t.hostTurnZeit = jetzt;
      await speicher.put('t', t);
      if (!(await speicher.getAlarm())) await speicher.setAlarm(jetzt + AUFRAEUMEN_MS);
      return json(200, { ok: true, epoche: t.epoche, turn, ...(turn ? { turnRueck: { h: altTurn } } : {}) });
    }
    if (art === 't' && request.method === 'GET') {
      if (!lebt) return json(404, { fehler: 'abgelaufen' });
      return json(200, { info: t.info, epoche: t.epoche, verwaist });
    }
    if (art === 't' && request.method === 'DELETE') {
      if (!gastgeber) return nichtGastgeber(t, lebt);
      await speicher.deleteAll();
      await speicher.put('t', { grab: true, geheimH: t.geheimH, alt: t.alt, epoche: t.epoche, zeit: jetzt });
      await speicher.setAlarm(jetzt + GRABSTEIN_MS);
      this.alleWecken('weg', 'weg');
      return json(200, { ok: true });
    }
    if (art === 'klopfen' && request.method === 'POST') {
      if (!lebt) return json(404, { fehler: 'abgelaufen' });
      if (!infoOk(body.anfrage)) return json(400, { fehler: 'daten' });
      await this.aufraeumen(t, jetzt);
      const stunde = Math.floor(jetzt / 3600000);
      if (t.klopfen.a !== stunde) t.klopfen = { a: stunde, n: 0, q: {} };
      t.klopfen.q ??= {};
      const quelle = String(request.headers.get('x-quelle') ?? '').slice(0, 32);
      const bekannt = gast && t.gaeste[gast] !== undefined;
      t.herkunft ??= {};
      const offenHier = Object.keys(t.gaeste).filter((g) => t.herkunft[g] === quelle).length;
      // Wer schon einen laufenden Beitritt hat, darf immer weiter anklopfen (zählt nicht mit).
      if (!bekannt && (t.klopfen.n >= KLOPFEN_PRO_STUNDE || (t.klopfen.q[quelle] ?? 0) >= KLOPFEN_JE_QUELLE
        || offenHier >= OFFEN_JE_QUELLE || Object.keys(t.gaeste).length >= MAX_OFFEN)) return json(429, { fehler: 'voll' });
      // Dieselbe Kennung klopft binnen drei Sekunden erneut: gilt als dasselbe Klopfen. Sonst erzeugte jedes
      // erneute Klopfen (zählt ja nicht mit) beim Gastgeber eine neue Verbindung samt Adresssuche.
      if (bekannt && jetzt - t.gaeste[gast] < KLOPFEN_WDH_MS) return json(200, { gast, epoche: t.epoche, verwaist });
      if (!bekannt) {
        t.klopfen.n++;
        t.klopfen.q[quelle] = (t.klopfen.q[quelle] ?? 0) + 1;
        t.angeklopft = true;
      }
      const id = bekannt ? gast : zufallHex();
      const alt = bekannt ? await speicher.get(`g:${id}`) : null;
      const e = { anfrage: body.anfrage, angebot: null, abgelehnt: false, antwort: null, turnN: alt?.turnN ?? 0 };
      t.gaeste[id] = jetzt;
      t.herkunft[id] = quelle;
      t.queue = t.queue.filter((q) => q.g !== id);
      t.queue.push({ a: 'k', g: id });
      await speicher.put({ t, [`g:${id}`]: e });
      this.wecken(id, 'neu'); // ein altes Abholen desselben Gastes gilt nicht mehr
      for (const w of this.hostWarten) w('neu');
      return json(200, { gast: id, epoche: t.epoche, verwaist });
    }
    if (art === 'warten' && request.method === 'POST') {
      // Ein neues Warten löst ein noch offenes ab (etwa nach einem Netzwechsel des Gastgebers):
      // Sonst bekäme die tote Anfrage die Ereignisse.
      if (gastgeber) for (const w of this.hostWarten) w('ersetzt');
      for (let gewartet = false; ;) {
        if (!gastgeber) return nichtGastgeber(t, lebt);
        delete t.letzte; // der neue Gastgeber hat seine Antwort bekommen
        t.herzschlag = jetzt;
        t.zeit = jetzt;
        await this.aufraeumen(t, jetzt);
        const ereignisse = [];
        if (t.queue.length) {
          const eintraege = await speicher.get(t.queue.map((q) => `g:${q.g}`));
          const erledigt = [];
          for (const q of t.queue) {
            const e = eintraege.get(`g:${q.g}`);
            if (!e) continue;
            if (q.a === 'k') ereignisse.push({ art: 'klopfen', gast: q.g, anfrage: e.anfrage });
            else if (e.antwort) {
              ereignisse.push({ art: 'antwort', gast: q.g, antwort: e.antwort });
              erledigt.push(q.g);
            }
          }
          t.queue = [];
          for (const g of erledigt) delete t.gaeste[g];
          if (erledigt.length) await speicher.delete(erledigt.map((g) => `g:${g}`));
        }
        await speicher.put('t', t);
        if (ereignisse.length || gewartet) return json(200, { epoche: t.epoche, ereignisse });
        const grund = await this.warteAuf(this.hostWarten, WARTEN_MS);
        if (grund === 'ersetzt') return json(200, { epoche: t.epoche, ereignisse: [] });
        if (grund === 'abgeloest') return json(409, { fehler: 'abgeloest' });
        if (grund === 'weg') return json(404, { fehler: 'abgelaufen' });
        gewartet = grund === 'zeit';
        ({ t, jetzt, lebt, gastgeber } = await lesen());
      }
    }
    if (art === 'angebot' && request.method === 'POST') {
      if (!gastgeber) return nichtGastgeber(t, lebt);
      if (!gast || (body.abgelehnt !== true && !nutzlastOk(body.angebot))) return json(400, { fehler: 'daten' });
      const e = t.gaeste[gast] !== undefined ? await speicher.get(`g:${gast}`) : null;
      if (!e) return json(404, { fehler: 'abgelaufen' });
      if (body.abgelehnt === true && body.weg === true) {
        // Unlesbares Anklopfen (ohne den Schlüssel aus dem Link): gleich entfernen, damit es keinen Platz belegt.
        delete t.gaeste[gast];
        t.queue = t.queue.filter((q) => q.g !== gast);
        t.herzschlag = jetzt;
        await speicher.delete(`g:${gast}`);
        await speicher.put('t', t);
        this.wecken(gast, 'weg');
        return json(200, { ok: true });
      }
      if (e.antwort) return json(409, { fehler: 'vergeben' });
      if (body.abgelehnt === true) {
        e.abgelehnt = ['gesperrt', 'selbst'].includes(body.grund) ? body.grund : true;
        t.gaeste[gast] = Math.min(t.gaeste[gast], jetzt - GAST_MS + ABGELEHNT_MS); // belegt keinen Platz mehr lange
      } else e.angebot = body.angebot;
      t.herzschlag = jetzt;
      await speicher.put({ t, [`g:${gast}`]: e });
      this.wecken(gast, 'angebot');
      return json(200, { ok: true });
    }
    if (art === 'abholen' && request.method === 'POST') {
      if (!gast) return json(400, { fehler: 'daten' });
      for (let gewartet = false; ;) {
        if (!lebt || t.gaeste[gast] === undefined) return json(404, { fehler: 'abgelaufen' });
        const e = await speicher.get(`g:${gast}`);
        if (!e) return json(404, { fehler: 'abgelaufen' });
        if (e.abgelehnt) {
          delete t.gaeste[gast];
          await speicher.delete(`g:${gast}`);
          await speicher.put('t', t);
          return json(200, { abgelehnt: true, ...(typeof e.abgelehnt === 'string' ? { grund: e.abgelehnt } : {}) });
        }
        if (e.angebot) {
          // TURN erst, wenn der Gastgeber ein Angebot gemacht hat (nicht schon fürs bloße Anklopfen).
          const turn = e.turnN < TURN_JE_GAST && this.turnFrei(t, jetzt);
          if (turn) {
            e.turnN++;
            await speicher.put({ t, [`g:${gast}`]: e });
          }
          return json(200, { angebot: e.angebot, epoche: t.epoche, turn, ...(turn ? { turnRueck: { gast } } : {}) });
        }
        if (gewartet) return json(200, { warte: true, verwaist });
        if (!this.gastWarten.has(gast)) this.gastWarten.set(gast, new Set());
        const menge = this.gastWarten.get(gast);
        const grund = await this.warteAuf(menge, WARTEN_MS);
        if (!menge.size) this.gastWarten.delete(gast);
        if (grund === 'neu') return json(409, { fehler: 'ersetzt' });
        gewartet = grund === 'zeit';
        ({ t, jetzt, lebt, verwaist } = await lesen());
      }
    }
    if (art === 'antwort' && request.method === 'POST') {
      if (!lebt) return json(404, { fehler: 'abgelaufen' });
      if (!gast || !nutzlastOk(body.antwort)) return json(400, { fehler: 'daten' });
      const e = t.gaeste[gast] !== undefined ? await speicher.get(`g:${gast}`) : null;
      if (!e) return json(404, { fehler: 'abgelaufen' });
      if (!e.angebot || e.antwort) return json(409, { fehler: 'vergeben' });
      e.antwort = body.antwort;
      t.queue.push({ a: 'a', g: gast });
      await speicher.put({ t, [`g:${gast}`]: e });
      for (const w of this.hostWarten) w('neu');
      return json(200, { ok: true });
    }
    if (art === 'nachfolge' && request.method === 'POST') {
      if (!gastgeber) return nichtGastgeber(t, lebt);
      const liste = body.liste;
      if (!Array.isArray(liste) || liste.length > MAX_NACHFOLGE || !liste.every((h) => typeof h === 'string' && HASH_MUSTER.test(h))) return json(400, { fehler: 'daten' });
      if (body.kiste !== undefined && !(typeof body.kiste === 'string' && KISTE_MUSTER.test(body.kiste))) return json(400, { fehler: 'daten' });
      t.nachfolge = liste;
      // Schlüssel zum vorab verteilten, verschlüsselten Spielstand: erst der Nachfolger bekommt ihn.
      if (body.kiste !== undefined) t.kiste = body.kiste;
      t.herzschlag = jetzt;
      await speicher.put('t', t);
      return json(200, { ok: true });
    }
    if (art === 'uebernehmen' && request.method === 'POST') {
      if (!lebt) return json(404, { fehler: 'abgelaufen' });
      if (!tokenH || !neuH || !Number.isInteger(body.epoche)) return json(400, { fehler: 'daten' });
      // Dieselbe Übernahme noch einmal (die Antwort ging verloren): dieselbe Antwort, sonst wäre der Tisch herrenlos.
      const l = t.letzte;
      if (l && l.tokenH === tokenH && l.neuH === neuH && t.geheimH === neuH && jetzt - l.zeit < UEBERNAHME_WDH_MS) {
        return json(200, { ok: true, epoche: t.epoche, turn: false, kiste: l.kiste });
      }
      if (body.epoche !== t.epoche) return json(409, { fehler: 'epoche', epoche: t.epoche });
      const rang = t.nachfolge.indexOf(tokenH);
      if (rang < 0) return json(403, { fehler: 'token' });
      const frei = t.herzschlag + verwaistMs + rang * staffelMs;
      if (this.hostWarten.size > 0 || jetzt <= frei) return json(409, { fehler: 'frueh', warte: Math.max(1000, frei - jetzt) });
      await speicher.delete(Object.keys(t.gaeste).map((g) => `g:${g}`));
      t.alt = [...(t.alt ?? []), t.geheimH].slice(-5);
      const kiste = t.kiste ?? null;
      Object.assign(t, { geheimH: neuH, epoche: t.epoche + 1, herzschlag: jetzt, zeit: jetzt, nachfolge: [], queue: [], gaeste: {}, herkunft: {}, hostTurnZeit: 0, kiste: null, letzte: { tokenH, neuH, kiste, zeit: jetzt } });
      const turn = this.turnFrei(t, jetzt);
      if (turn) t.hostTurnZeit = jetzt;
      await speicher.put('t', t);
      this.alleWecken('abgeloest', 'weg');
      return json(200, { ok: true, epoche: t.epoche, turn, kiste, ...(turn ? { turnRueck: { h: 0 } } : {}) });
    }
    if (art === 'uebergeben' && request.method === 'POST') {
      if (!gastgeber) return nichtGastgeber(t, lebt);
      t.herzschlag = jetzt - verwaistMs - 1; // sofort verwaist: der erste Nachfolger darf gleich, die Staffel gilt weiter
      await speicher.put('t', t);
      for (const w of this.hostWarten) w('weg');
      return json(200, { ok: true });
    }
    return json(405, { fehler: 'methode' });
  }

  async alarm() {
    const t = await this.state.storage.get('t');
    const jetzt = Date.now();
    if (t && !t.grab && jetzt - t.zeit < TISCH_LEBEN_MS) {
      await this.aufraeumen(t, jetzt);
      await this.state.storage.put('t', t);
      await this.state.storage.setAlarm(jetzt + AUFRAEUMEN_MS);
      return;
    }
    if (t && !t.grab) {
      // Verlassen: Grabstein, damit niemand sonst die Kennung aus verschickten Links übernimmt.
      this.alleWecken('weg', 'weg');
      await this.state.storage.deleteAll();
      await this.state.storage.put('t', { grab: true, geheimH: t.geheimH, alt: t.alt, epoche: t.epoche, zeit: jetzt });
      await this.state.storage.setAlarm(jetzt + GRABSTEIN_MS);
      return;
    }
    await this.state.storage.deleteAll();
  }
}
