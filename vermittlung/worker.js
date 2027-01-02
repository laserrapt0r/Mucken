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
//   PUT    /v1/e/:id                 { angebot, geheim }       Gastgeber legt eine Einladung ab
//   GET    /v1/e/:id                                           Gast holt das Angebot
//   POST   /v1/e/:id/antwort         { antwort }               Gast legt die Antwort ab (nur einmal)
//   POST   /v1/e/:id/warten          { geheim }                Gastgeber wartet bis 25 s auf die Antwort
//   DELETE /v1/e/:id                 { geheim }                Gastgeber zieht die Einladung zurück
//   POST   /v1/e/:id/turn           { geheim? }               TURN-Zugangsdaten (2 Stunden gültig)
//
// TURN gibt es nur im Rahmen einer Einladung: Der Gastgeber reserviert dafür die Kennung mit seinem
// Geheimnis (bevor er das Angebot erzeugt), der Gast bekommt sie einmal, solange das Angebot unbeantwortet ist.
// Dazu Obergrenzen je IP-Adresse. So taugt der Dienst schlecht als allgemeines Relais für Fremde.

const LEBENSDAUER_MS = 30 * 60 * 1000; // so lange bleibt eine Einladung abrufbar
const WARTEN_MS = 25 * 1000; // so lange hält der Dienst eine Warte-Anfrage offen
const MAX_NUTZLAST = 12000; // Zeichen je Angebot oder Antwort (Chiffretext, base64url)
const ID_MUSTER = /^[A-Za-z0-9_-]{22}$/; // 128 Bit, base64url
const GEHEIM_MUSTER = /^[0-9a-f]{32}$/;
const NUTZLAST_MUSTER = /^[A-Za-z0-9_-]+$/;
const TURN_GUELTIG_S = 7200;
// Obergrenzen je IP-Adresse und Stunde (gegen Missbrauch, etwa TURN als fremdes Relais)
const GRENZE = { einladung: 60, turn: 30 };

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
  if (text.length > MAX_NUTZLAST + 200) throw new Error('zu groß');
  const obj = JSON.parse(text || '{}');
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('kein Objekt');
  return obj;
}

const nutzlastOk = (s) => typeof s === 'string' && s.length > 0 && s.length <= MAX_NUTZLAST && NUTZLAST_MUSTER.test(s);

// IP-Adresse nur als Hash verwenden (für die Obergrenzen), nie speichern oder ausgeben.
async function ipSchluessel(request, art) {
  const ip = request.headers.get('cf-connecting-ip') ?? 'unbekannt';
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${art}|${ip}`));
  return [...new Uint8Array(h).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function grenzeErreicht(env, request, art) {
  const stub = env.ZAEHLER.get(env.ZAEHLER.idFromName(await ipSchluessel(request, art)));
  const r = await stub.fetch('https://intern/zaehlen', { method: 'POST', body: String(GRENZE[art]) });
  return r.status === 429;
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
  // Nur TURN über UDP/TCP/TLS weitergeben; Port 53 lassen manche Netze nicht zu, er stört aber nicht.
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
    if (!herkunft) return antwort(403, { fehler: 'herkunft' }, null);
    if (request.method === 'OPTIONS') return antwort(204, null, herkunft);

    try {
      const m = url.pathname.match(/^\/v1\/e\/([^/]+)(\/antwort|\/warten|\/turn)?$/);
      if (!m || !ID_MUSTER.test(m[1])) return antwort(404, { fehler: 'unbekannt' }, herkunft);
      if (request.method === 'PUT' && !m[2] && await grenzeErreicht(env, request, 'einladung')) {
        return antwort(429, { fehler: 'grenze' }, herkunft);
      }
      if (m[2] === '/turn') {
        if (request.method !== 'POST') return antwort(405, { fehler: 'methode' }, herkunft);
        if (!env.TURN_KEY_ID || !env.TURN_API_TOKEN) return antwort(503, { fehler: 'turn' }, herkunft);
        if (await grenzeErreicht(env, request, 'turn')) return antwort(429, { fehler: 'grenze' }, herkunft);
      }
      const stub = env.EINLADUNG.get(env.EINLADUNG.idFromName(m[1]));
      const innen = new Request(`https://intern/${(m[2] ?? '').slice(1) || 'e'}`, {
        method: request.method,
        body: request.method === 'GET' ? null : await request.text(),
      });
      const r = await stub.fetch(innen);
      if (m[2] === '/turn' && r.status === 200) {
        const server = await turnDaten(env);
        return server ? antwort(200, { iceServers: server, gueltig: TURN_GUELTIG_S }, herkunft) : antwort(503, { fehler: 'turn' }, herkunft);
      }
      return antwort(r.status, r.status === 204 ? null : await r.json(), herkunft);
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
    const d = (await this.state.storage.get('d')) ?? null;
    const lebt = d && Date.now() - d.zeit < LEBENSDAUER_MS;
    const json = (status, obj) => new Response(obj === null ? null : JSON.stringify(obj), { status });
    const body = request.method === 'GET' ? {} : await jsonLesen(request);
    const gastgeber = lebt && GEHEIM_MUSTER.test(body.geheim ?? '') && body.geheim === d.geheim;

    if (art === 'turn') {
      // Gastgeber: reserviert die Kennung (oder hat sie schon); Gast: nur einmal, solange unbeantwortet.
      if (!lebt) {
        if (!GEHEIM_MUSTER.test(body.geheim ?? '')) return json(404, { fehler: 'abgelaufen' });
        await this.state.storage.put('d', { angebot: null, geheim: body.geheim, antwort: null, zeit: Date.now(), gastTurn: false });
        await this.state.storage.setAlarm(Date.now() + LEBENSDAUER_MS);
        return json(200, { ok: true });
      }
      if (gastgeber) return json(200, { ok: true });
      if (!d.angebot || d.antwort !== null || d.gastTurn) return json(403, { fehler: 'turn' });
      d.gastTurn = true;
      await this.state.storage.put('d', d);
      return json(200, { ok: true });
    }
    if (art === 'e' && request.method === 'PUT') {
      if (!nutzlastOk(body.angebot) || !GEHEIM_MUSTER.test(body.geheim ?? '')) return json(400, { fehler: 'daten' });
      if (lebt && !gastgeber) return json(409, { fehler: 'belegt' });
      await this.state.storage.put('d', { angebot: body.angebot, geheim: body.geheim, antwort: null, zeit: Date.now(), gastTurn: false });
      await this.state.storage.setAlarm(Date.now() + LEBENSDAUER_MS);
      return json(200, { ok: true });
    }
    if (art === 'e' && request.method === 'GET') {
      if (!lebt || !d.angebot) return json(404, { fehler: 'abgelaufen' });
      return json(200, { angebot: d.angebot, beantwortet: d.antwort !== null });
    }
    if (art === 'e' && request.method === 'DELETE') {
      if (!gastgeber) return json(403, { fehler: 'geheim' });
      await this.state.storage.deleteAll();
      for (const w of this.wartende) w(null);
      return json(200, { ok: true });
    }
    if (art === 'antwort' && request.method === 'POST') {
      if (!lebt || !d.angebot) return json(404, { fehler: 'abgelaufen' });
      if (!nutzlastOk(body.antwort)) return json(400, { fehler: 'daten' });
      if (d.antwort !== null) return json(409, { fehler: 'beantwortet' });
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
    await this.state.storage.deleteAll();
    for (const w of this.wartende) w(null);
  }
}

// Zähler je (gehashter) IP-Adresse und Stunde.
export class Zaehler {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const grenze = Number(await request.text()) || 30;
    const stunde = Math.floor(Date.now() / 3600000);
    const z = (await this.state.storage.get('z')) ?? { stunde, n: 0 };
    if (z.stunde !== stunde) { z.stunde = stunde; z.n = 0; }
    z.n++;
    await this.state.storage.put('z', z);
    if (z.n === 1) await this.state.storage.setAlarm(Date.now() + 2 * 3600000);
    return new Response(null, { status: z.n > grenze ? 429 : 204 });
  }

  async alarm() {
    await this.state.storage.deleteAll();
  }
}
