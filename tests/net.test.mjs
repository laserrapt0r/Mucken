// Hilfsfunktionen der Verbindung, die ohne Browser laufen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanChat, cleanName, nurMdnsAdressen, schlankeSdp, MAX_CHAT } from '../js/net.js';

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
  const basis = { t: 'offer', seat: 1, inv: '0123456789abcdef', sdp: 'v=0\r\n' };
  assert.equal((await fromCode(code({ ...basis, stun: 'stun:stun.cloudflare.com:3478' }), 'offer')).stun, 'stun:stun.cloudflare.com:3478');
  for (const boese of ['turn:evil.example:3478', 'stun:a b', 'javascript:alert(1)', 42, `stun:${'a'.repeat(200)}`]) {
    assert.equal((await fromCode(code({ ...basis, stun: boese }), 'offer')).stun, undefined, String(boese));
  }
});
