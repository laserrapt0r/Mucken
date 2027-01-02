// Hilfsfunktionen der Verbindung, die ohne Browser laufen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanChat, cleanName, fingerabdruck, nurMdnsAdressen, schlankeSdp, MAX_CHAT } from '../js/net.js';

test('Chat-Zeile: Steuer- und Richtungszeichen weg, Länge begrenzt', () => {
  assert.equal(cleanChat('  Servus\u0007 <b>Wirt</b>\u202e!  '), 'Servus <b>Wirt</b> !');
  assert.equal(cleanChat('x'.repeat(500)).length, MAX_CHAT);
  assert.equal(cleanChat(42), '');
  assert.equal(cleanChat('\u200b\u2066'), '');
});

test('Gastname: höchstens 20 Zeichen, ohne Steuerzeichen', () => {
  assert.equal(cleanName('  Gretl\u0007 aus Hof  '), 'Gretl aus Hof');
  assert.equal(cleanName('Ä'.repeat(30)).length, 20);
});

test('mDNS-Erkennung: nur verdeckte lokale Adressen', () => {
  const mdns = 'v=0\r\na=candidate:0 1 UDP 2122252543 91ddad55-310b.local 60370 typ host\r\n';
  const stun = `${mdns}a=candidate:1 1 UDP 1686052863 203.0.113.7 60370 typ srflx raddr 0.0.0.0 rport 0\r\n`;
  assert.equal(nurMdnsAdressen(mdns), true);
  assert.equal(nurMdnsAdressen(stun), false);
  assert.equal(nurMdnsAdressen('v=0\r\n'), false);
});

test('SDP-Kürzung: TCP-Kandidaten und Zusätze entfallen, UDP bleibt', () => {
  const sdp = [
    'v=0', 'a=extmap-allow-mixed', 'a=msid-semantic: WMS',
    'a=candidate:1 1 udp 2113937151 abc.local 5000 typ host generation 0 network-id 1 network-cost 10',
    'a=candidate:2 1 tcp 1518280447 abc.local 9 typ host tcptype active generation 0',
  ].join('\r\n');
  const kurz = schlankeSdp(sdp);
  assert.match(kurz, /a=candidate:1 1 udp 2113937151 abc\.local 5000 typ host\r\n$/);
  assert.doesNotMatch(kurz, /tcp|extmap|msid|generation/);
});

test('STUN-Eintrag in der Einladung: gültige Adresse bleibt, alles andere fällt weg', async () => {
  const { fromCode } = await import('../js/net.js');
  const code = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const basis = { t: 'offer', v: 3, inv: '0123456789abcdef', sdp: 'v=0\r\n' };
  assert.equal((await fromCode(code({ ...basis, stun: 'stun:stun.cloudflare.com:3478' }), 'offer')).stun, 'stun:stun.cloudflare.com:3478');
  for (const boese of ['turn:evil.example:3478', 'stun:a b', 'javascript:alert(1)', 42, `stun:${'a'.repeat(200)}`]) {
    assert.equal((await fromCode(code({ ...basis, stun: boese }), 'offer')).stun, undefined, String(boese));
  }
});

test('TURN-Eintrag: strenge Prüfung, Zugangsdaten Pflicht, leer = keiner', async () => {
  const { turnEintrag, TURN_MUSTER } = await import('../js/net.js');
  assert.equal(turnEintrag('', 'a', 'b'), null);
  assert.equal(turnEintrag('   '), null);
  assert.deepEqual(turnEintrag(' turn:relay.example.org:3478 ', ' nutzer ', 'geheim'), { urls: 'turn:relay.example.org:3478', username: 'nutzer', credential: 'geheim' });
  assert.ok(TURN_MUSTER.test('turns:relay.example.org:5349?transport=tcp'));
  for (const boese of ['stun:relay.example.org', 'turn:a b', 'turn:x?transport=quic', 'javascript:alert(1)', `turn:${'a'.repeat(200)}`, 'turn:user@host']) {
    assert.throws(() => turnEintrag(boese, 'u', 'p'), /ungültig/, boese);
  }
  assert.throws(() => turnEintrag('turn:relay.example.org', '', 'p'), /Benutzer und Passwort/);
  assert.throws(() => turnEintrag('turn:relay.example.org', 'u', ''), /Benutzer und Passwort/);
  assert.throws(() => turnEintrag('turn:relay.example.org', 'u', 'mit leerzeichen'), /Benutzer und Passwort/);
});

test('Geräte-Ausweis: Unterschrift gilt nur für Tisch und Fingerabdruck, für die sie gemacht ist', async () => {
  const { meinAusweis, unterschreiben, ausweisPruefen, ausweisText, oeffentlichOk, TID_MUSTER } = await import('../js/ausweis.js');
  const a = await meinAusweis();
  assert.match(a.tid, TID_MUSTER);
  assert.ok(oeffentlichOk(a.pub));
  assert.equal((await meinAusweis()).tid, a.tid, 'gleiches Gerät, gleiche Kennung');
  const text = ausweisText('TISCH', 'sha-256 AB:CD');
  const sig = await unterschreiben(text);
  assert.equal(await ausweisPruefen(a.pub, text, sig), a.tid);
  assert.equal(await ausweisPruefen(a.pub, ausweisText('TISCH', 'sha-256 AB:CE'), sig), null, 'anderer Gastgeber');
  assert.equal(await ausweisPruefen(a.pub, ausweisText('ANDERS', 'sha-256 AB:CD'), sig), null, 'anderer Tisch');
  const fremd = { ...a.pub, x: a.pub.y, y: a.pub.x };
  assert.equal(await ausweisPruefen(fremd, text, sig), null, 'fremder Schlüssel');
  for (const boese of [null, {}, { kty: 'EC', crv: 'P-384', x: a.pub.x, y: a.pub.y }, { ...a.pub, x: 'kurz' }]) assert.equal(await ausweisPruefen(boese, text, sig), null);
  assert.equal(await ausweisPruefen(a.pub, text, 'x'.repeat(86)), null);
  assert.equal(await ausweisPruefen(a.pub, text, 42), null);
});

test('DTLS-Fingerabdruck aus der Verbindungsbeschreibung', async () => {
  // fingerabdruck ist oben eingebunden
  const fp = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join(':');
  assert.equal(fingerabdruck(`v=0\r\na=fingerprint:sha-256 ${fp}\r\n`), `sha-256 ${fp.toUpperCase()}`);
  assert.equal(fingerabdruck('v=0\r\n'), null);
  assert.equal(fingerabdruck('a=fingerprint:sha-256 zz:zz\r\n'), null);
  assert.equal(fingerabdruck(undefined), null);
});

test('ICE-Neustart: nur reine Datenkanal-Beschreibungen werden angenommen', async () => {
  const { nurDatenkanal } = await import('../js/net.js');
  const daten = 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=ice-ufrag:x\r\n';
  assert.equal(nurDatenkanal(daten), true);
  assert.equal(nurDatenkanal(`${daten}m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n`), false);
  assert.equal(nurDatenkanal('v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n'), false);
  assert.equal(nurDatenkanal('m=application 9 x\r\n'), false);
  assert.equal(nurDatenkanal(42), false);
  assert.equal(nurDatenkanal(`${daten}${'a=x\r\n'.repeat(5000)}`), false);
});

test('Relay-Erkennung für den TURN-Hinweis', async () => {
  const { ohneRelay } = await import('../js/net.js');
  const srflx = 'a=candidate:1 1 udp 1 203.0.113.7 6000 typ srflx raddr 0.0.0.0 rport 0\r\n';
  const relay = 'a=candidate:2 1 udp 1 198.51.100.9 6001 typ relay raddr 0.0.0.0 rport 0\r\n';
  assert.equal(ohneRelay(srflx, srflx), true);
  assert.equal(ohneRelay(srflx, relay), false);
  assert.equal(ohneRelay(undefined, ''), true);
});

test('Einladung: TURN-Adresse wird nie als STUN-Eintrag übernommen', async () => {
  const { fromCode } = await import('../js/net.js');
  const code = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const basis = { t: 'offer', v: 3, inv: '0123456789abcdef', sdp: 'v=0\r\n' };
  const obj = await fromCode(code({ ...basis, stun: 'turn:relay.example.org:3478', turn: { urls: 'turn:x', username: 'u', credential: 'p' } }), 'offer');
  assert.equal(obj.stun, undefined);
});

test('Fingerabdruck: nur ein eindeutiger sha-256-Wert zählt', () => {
  const a = 'a=fingerprint:sha-256 ' + Array(32).fill('AB').join(':');
  const b = 'a=fingerprint:sha-256 ' + Array(32).fill('CD').join(':');
  assert.equal(fingerabdruck(`v=0\r\n${a}\r\nm=application\r\n${a}\r\n`), 'sha-256 ' + Array(32).fill('AB').join(':'));
  assert.equal(fingerabdruck(`v=0\r\n${a}\r\nm=application\r\n${b}\r\n`), null); // vorgeschobener fremder Abdruck
  assert.equal(fingerabdruck('a=fingerprint:sha-1 ' + Array(20).fill('AB').join(':')), null);
  assert.equal(fingerabdruck('v=0'), null);
});

test('Chat und Namen: unsichtbare Zeichen und Zalgo fallen weg', () => {
  assert.equal(cleanChat('a\u061Cb\u2060c\u{E0041}d'), 'a b c d');
  assert.equal(cleanChat('e' + '\u0301'.repeat(140)), 'e' + '\u0301'.repeat(3));
  assert.equal(cleanName('Kl\u2063aus'), 'Klaus');
});

test('Fingerabdruck: abweichende Schreibweisen einer zweiten Zeile machen ihn ungültig', () => {
  const a = 'a=fingerprint:sha-256 ' + Array(32).fill('AB').join(':');
  const fremd = Array(32).fill('CD').join(':');
  for (const z of [`a=FINGERPRINT:sha-256 ${fremd}`, `a=Fingerprint:sha-256 ${fremd}`, ` a=fingerprint:sha-256 ${fremd}`, `a =fingerprint:sha-256 ${fremd}`]) {
    assert.equal(fingerabdruck(`v=0\r\n${a}\r\nm=application\r\n${z}\r\n`), null, z);
  }
});

test('Chat: Emoji-Verbinder bleiben, Leerbuchstaben fallen weg', () => {
  assert.equal(cleanChat('👨\u200D👩\u200D👧'), '👨\u200D👩\u200D👧');
  assert.equal(cleanName('\u3164\u3164'), '');
  assert.equal(cleanName('Ba\u2800bett'), 'Babett');
});

test('Einfügen: Link oder Code auch mit Text drumherum und Zeilenumbrüchen', async () => {
  const { codeFromInput } = await import('../js/net.js');
  const code = 'z' + 'AbC-_9'.repeat(20);
  assert.equal(codeFromInput(code), code);
  assert.equal(codeFromInput(`Komm spielen: https://x.example/Mucken/#einladung=${code} bis gleich!`), code);
  assert.equal(codeFromInput(`Hier meine Antwort:\n${code.slice(0, 50)}\n${code.slice(50)}.`), code);
  assert.equal(codeFromInput('  '), '');
});

test('Versionsabgleich: Einladung und Antwort einer anderen Version werden klar abgelehnt', async () => {
  const { fromCode, PROTOKOLL } = await import('../js/net.js');
  const code = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const basis = { t: 'offer', seat: 1, inv: '0123456789abcdef', sdp: 'v=0\r\n' };
  await assert.rejects(fromCode(code({ ...basis, v: PROTOKOLL + 1 }), 'offer'), /neuere Mucken-Version/);
  await assert.rejects(fromCode(code(basis), 'offer'), /ältere Mucken-Version/);
  await assert.rejects(fromCode(code({ ...basis, t: 'answer' }), 'answer'), /ältere Mucken-Version/);
  await assert.rejects(fromCode(code({ ...basis, v: PROTOKOLL }), 'answer'), /Einladungslink, kein Antwortcode/);
  assert.equal((await fromCode(code({ ...basis, v: PROTOKOLL, host: ' Toni\u0007 ' }), 'offer')).host, 'Toni');
});

test('Vermittlung: Link-Erkennung und Verschlüsselung hin und zurück', async () => {
  const v = await import('../js/vermittlung.js');
  const e = v.neuerTisch();
  assert.match(e.id, /^[A-Za-z0-9_-]{22}$/);
  assert.match(e.geheim, /^[0-9a-f]{32}$/);
  assert.deepEqual(v.tischAusText(`schau: https://x.example/#t=${e.id}.${e.schluessel} !`), { id: e.id, schluessel: e.schluessel });
  assert.equal(v.tischAusText(`#t=${e.id}.${e.schluessel}x`), null);
  assert.equal(v.tischAusText(`#tisch=${e.id}.${e.schluessel}`), null, 'alte Einzel-Links gelten nicht');
  const geheim = await v.verschluesseln(e.schluessel, 'Angebot äöü');
  assert.equal(await v.entschluesseln(e.schluessel, geheim), 'Angebot äöü');
  await assert.rejects(v.entschluesseln(v.neuerTisch().schluessel, geheim));
  assert.equal(typeof v.vermittlungAn(), 'boolean'); // hängt von js/konfig.js ab
});

test('Konfiguration: Adresse des Vermittlungsdienstes steht auch in der CSP', async () => {
  const { readFileSync } = await import('node:fs');
  const { VERMITTLUNG } = await import('../js/konfig.js');
  const csp = /connect-src ([^;]+);/.exec(readFileSync(new URL('../index.html', import.meta.url), 'utf8'))[1].trim();
  if (VERMITTLUNG) assert.ok(csp.split(/\s+/).includes(VERMITTLUNG), `CSP connect-src ohne ${VERMITTLUNG}`);
  else assert.equal(csp, "'none'");
});
