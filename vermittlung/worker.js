// Vermittlungsdienst für Mucken (Cloudflare Worker mit Durable Objects).
//
// Er tauscht nur die verschlüsselten Verbindungsbeschreibungen zwischen Gastgeber und Gast aus, damit
// der Gast bloß den Link öffnen muss, und stellt kurzlebige TURN-Zugangsdaten aus (Cloudflare Realtime TURN).
// Das Spiel selbst läuft danach direkt zwischen den Browsern (WebRTC), nicht über diesen Dienst.
//
// Datenschutz: Angebot und Antwort sind im Browser mit AES-GCM verschlüsselt; der Schlüssel steht nur im
// Link hinter „#“ und erreicht den Dienst nie. Der Dienst sieht also nur Chiffretext, Zeitpunkte und die
// IP-Adressen der Anfragen. Alles wird nach spätestens 30 Minuten gelöscht; es gibt keine Protokolle.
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
// Zehn Stunden: Ein Spieleabend reißt nicht ab, und nach Erreichen der Monatsgrenze laufen schon
// ausgegebene Zugangsdaten nicht endlos weiter. Läuft eine Verbindung über TURN länger, trennt
// Cloudflare sie (die Seite warnt 30 Minuten vorher); der Gast kommt über denselben Link zurück,
// und beide holen frische Zugangsdaten.
const TURN_GUELTIG_S = 10 * 3600;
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

async function zaehlen(env, name, grenze, fensterMs) {
  const stub = env.ZAEHLER.get(env.ZAEHLER.idFromName(name));
  const r = await stub.fetch('https://intern/zaehlen', { method: 'POST', body: JSON.stringify({ grenze, fenster: fensterMs }) });
  return r.status === 429;
}

const grenzeErreicht = async (env, request, art) => zaehlen(env, await ipSchluessel(env, request, art), GRENZE[art], 3600000);
const turnAnschlussVoll = async (env, request) => zaehlen(env, await ipSchluessel(env, request, 'turn-tag'), TURN_JE_ANSCHLUSS_TAG, 86400000);
const turnTagVoll = (env) => zaehlen(env, 'turn-tag', Number(env.TURN_PRO_TAG) || TURN_PRO_TAG_VORGABE, 86400000);

// TURN-Verbrauch (ausgehende Bytes) seit Monatsanfang über die GraphQL-Analytics-API. Ohne
// Statistik-Zugang oder bei einem Fehler gilt die Grenze als erreicht: lieber kein TURN als eine Rechnung.
async function turnMonatVoll(env) {
  const grenze = (Number(env.TURN_GB_PRO_MONAT) || TURN_GB_PRO_MONAT_VORGABE) * 1e9;
  const bytes = await turnBytesImMonat(env);
  return bytes === null || bytes >= grenze;
}

async function turnBytesImMonat(env) {
  if (!env.STATISTIK_TOKEN || !env.KONTO_ID) return null;
  const jetzt = new Date();
  const monat = `${jetzt.getUTCFullYear()}-${String(jetzt.getUTCMonth() + 1).padStart(2, '0')}`;
  const schluessel = new Request(`https://intern.mucken/turn-verbrauch/${monat}`);
  const cache = caches.default;
  const alt = await cache.match(schluessel);
  if (alt) return Number(await alt.text());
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
    await cache.put(schluessel, new Response(String(bytes), { headers: { 'cache-control': `max-age=${STATISTIK_CACHE_S}` } }));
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
      const m = url.pathname.match(/^\/v1\/e\/([^/]+)(\/einloesen|\/antwort|\/warten)?$/);
      if (!m || !ID_MUSTER.test(m[1])) return antwort(404, { fehler: 'unbekannt' }, herkunft);
      if (Number(request.headers.get('content-length') ?? 0) > MAX_RUMPF) return antwort(413, { fehler: 'gross' }, herkunft);
      const art = request.method === 'PUT' ? 'einladung' : m[2] === '/warten' ? 'warten' : 'lesen';
      if (await grenzeErreicht(env, request, art)) return antwort(429, { fehler: 'grenze' }, herkunft);
      const rumpf = request.method === 'GET' ? null : await request.text();
      if (rumpf !== null && rumpf.length > MAX_RUMPF) return antwort(413, { fehler: 'gross' }, herkunft);
      const stub = env.EINLADUNG.get(env.EINLADUNG.idFromName(m[1]));
      const r = await stub.fetch(new Request(`https://intern/${(m[2] ?? '').slice(1) || 'e'}`, { method: request.method, body: rumpf }));
      if (r.status === 204) return antwort(204, null, herkunft);
      const daten = await r.json();
      // Das Durable Object sagt, ob TURN zusteht; geholt wird es hier (mit Obergrenzen).
      if (r.status === 200 && daten.turn) {
        delete daten.turn;
        if (env.TURN_KEY_ID && env.TURN_API_TOKEN && !(await grenzeErreicht(env, request, 'turn')) && !(await turnAnschlussVoll(env, request)) && !(await turnTagVoll(env)) && !(await turnMonatVoll(env))) {
          const server = await turnDaten(env);
          if (server) {
            daten.iceServers = server;
            daten.turnBis = Date.now() + TURN_GUELTIG_S * 1000;
          }
        }
      }
      return antwort(r.status, daten, herkunft);
    } catch {
      return antwort(400, { fehler: 'anfrage' }, herkunft);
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
    const { grenze = 30, fenster = 3600000 } = JSON.parse(await request.text());
    const abschnitt = Math.floor(Date.now() / fenster);
    const z = (await this.state.storage.get('z')) ?? { abschnitt, n: 0 };
    if (z.abschnitt !== abschnitt) { z.abschnitt = abschnitt; z.n = 0; }
    if (z.n >= grenze) return new Response(null, { status: 429 }); // voll: nichts mehr schreiben
    z.n++;
    await this.state.storage.put('z', z);
    if (z.n === 1) await this.state.storage.setAlarm(Date.now() + 2 * fenster);
    return new Response(null, { status: 204 });
  }

  async alarm() {
    await this.state.storage.deleteAll();
  }
}
