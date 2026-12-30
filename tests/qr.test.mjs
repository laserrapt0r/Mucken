// Tests für den QR-Code-Erzeuger (ohne externe Werkzeuge).
// Die Dekodierbarkeit wurde zusätzlich mit zxing-cpp und segno außerhalb der Testsuite geprüft.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qrMatrix, qrSvg } from '../js/qr.js';

// Mit zxing-cpp dekodiert („Mucken“) und mit segno (gleiche Maske, normgerechtes Auffüllen) modulgenau bestätigt.
const REFERENZ_MUCKEN_L = [
  '#######...#.#.#######',
  '#.....#.....#.#.....#',
  '#.###.#.#.#...#.###.#',
  '#.###.#.....#.#.###.#',
  '#.###.#..#.##.#.###.#',
  '#.....#..###..#.....#',
  '#######.#.#.#.#######',
  '........#.#..........',
  '###.#####.#.###...#..',
  '.#..##.###.#.#.#....#',
  '#####.##..##.###.####',
  '#.##....#..###.##....',
  '...##.#....#.###...#.',
  '........###...##.#.#.',
  '#######.#...#...##.##',
  '#.....#.#.#...###..##',
  '#.###.#.###.#.##...##',
  '#.###.#..#.#.#.#####.',
  '#.###.#.#..#.#####..#',
  '#.....#.######.....#.',
  '#######.#.##.####..##',
];

const zeilen = (m) => m.modules.map((z) => z.map((c) => (c ? '#' : '.')).join(''));
const link = (n) => {
  const basis = 'https://laserrapt0r.github.io/Mucken/#einladung=';
  const zeichen = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let s = basis;
  for (let i = 0; s.length < n; i++) s += zeichen[(i * 37 + 11) % 64];
  return s;
};

function pruefeFinder(m) {
  const n = m.size;
  const soll = (dx, dy) => {
    const d = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
    return d !== 2 && d !== 4;
  };
  for (const [ox, oy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const x = ox + dx;
        const y = oy + dy;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        assert.equal(m.modules[y][x], soll(dx, dy), `Finder bei (${x},${y})`);
      }
    }
  }
  // Taktlinien
  for (let i = 8; i < n - 8; i++) {
    assert.equal(m.modules[6][i], i % 2 === 0, `Taktlinie waagrecht ${i}`);
    assert.equal(m.modules[i][6], i % 2 === 0, `Taktlinie senkrecht ${i}`);
  }
  assert.equal(m.modules[n - 8][8], true, 'dunkles Modul');
}

test('Referenzmatrix für einen kurzen Text', () => {
  const m = qrMatrix('Mucken', { ecc: 'L' });
  assert.equal(m.version, 1);
  assert.equal(m.size, 21);
  assert.deepEqual(zeilen(m), REFERENZ_MUCKEN_L);
});

test('Größe, Version und Struktur für verschiedene Längen', () => {
  const faelle = [
    ['Grüß Gott, Schafkopf-Rundenäöü ß €', 'L', 3],
    [link(300), 'L', 11],
    [link(900), 'L', 21],
    [link(1100), 'L', 24],
    [link(1100), 'M', 27],
    [link(1500), 'L', 28],
    [link(900), 'H', 34],
  ];
  for (const [text, ecc, version] of faelle) {
    const m = qrMatrix(text, { ecc });
    assert.equal(m.version, version, `${text.length} Zeichen, ${ecc}`);
    assert.equal(m.size, 17 + 4 * version);
    assert.equal(m.modules.length, m.size);
    for (const z of m.modules) {
      assert.equal(z.length, m.size);
      for (const c of z) assert.equal(typeof c, 'boolean');
    }
    pruefeFinder(m);
  }
});

test('Umlaute zählen als UTF-8-Bytes', () => {
  // 17 Bytes passen in Version 1-L, 18 nicht mehr; „ä“ belegt 2 Bytes.
  assert.equal(qrMatrix('a'.repeat(17)).version, 1);
  assert.equal(qrMatrix('a'.repeat(18)).version, 2);
  assert.equal(qrMatrix('ä'.repeat(8) + 'a').version, 1);
  assert.equal(qrMatrix('ä'.repeat(9)).version, 2);
});

test('Ergebnis ist deterministisch', () => {
  const t = link(700);
  assert.deepEqual(qrMatrix(t), qrMatrix(t));
});

test('Kapazitätsgrenzen und verständlicher Fehler bei Überlänge', () => {
  assert.equal(qrMatrix('x'.repeat(2953), { ecc: 'L' }).version, 40);
  assert.equal(qrMatrix('x'.repeat(1273), { ecc: 'H' }).version, 40);
  assert.throws(() => qrMatrix('x'.repeat(2954), { ecc: 'L' }), /zu lang.*2954 Bytes.*höchstens 2953/);
  assert.throws(() => qrMatrix('x'.repeat(1274), { ecc: 'H' }), /zu lang.*höchstens 1273/);
  assert.throws(() => qrMatrix('abc', { ecc: 'X' }), /Fehlerkorrektur-Stufe/);
});

// Kleines Ersatz-DOM für createElementNS/setAttribute/appendChild.
function fakeDoc() {
  const el = (ns, name) => ({
    namespaceURI: ns,
    tagName: name,
    attrs: {},
    children: [],
    setAttribute(k, v) { this.attrs[k] = String(v); },
    appendChild(c) { this.children.push(c); return c; },
  });
  return { createElementNS: el };
}

test('SVG: ein Pfad, Ruhezone, Barrierefreiheit, keine Stile', () => {
  const svg = qrSvg('Mucken', { doc: fakeDoc(), label: 'Einladung als QR-Code', dunkel: '#111', hell: '#fffef8' });
  assert.equal(svg.namespaceURI, 'http://www.w3.org/2000/svg');
  assert.equal(svg.tagName, 'svg');
  assert.equal(svg.attrs.viewBox, '0 0 29 29'); // 21 + 2 × 4
  assert.equal(svg.attrs['shape-rendering'], 'crispEdges');
  assert.equal(svg.attrs.role, 'img');
  assert.equal(svg.attrs['aria-label'], 'Einladung als QR-Code');
  assert.ok(!('style' in svg.attrs));
  const pfade = svg.children.filter((c) => c.tagName === 'path');
  assert.equal(pfade.length, 1);
  assert.equal(pfade[0].attrs.fill, '#111');
  const grund = svg.children.find((c) => c.tagName === 'rect');
  assert.equal(grund.attrs.fill, '#fffef8');

  // Pfad zurückrechnen und mit der Matrix vergleichen.
  const n = 21;
  const bild = Array.from({ length: n + 8 }, () => new Array(n + 8).fill(false));
  for (const [, x, y, w] of pfade[0].attrs.d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let i = 0; i < Number(w); i++) bild[Number(y)][Number(x) + i] = true;
  }
  const m = qrMatrix('Mucken');
  for (let y = 0; y < n + 8; y++) {
    for (let x = 0; x < n + 8; x++) {
      const innen = x >= 4 && y >= 4 && x < n + 4 && y < n + 4;
      assert.equal(bild[y][x], innen ? m.modules[y - 4][x - 4] : false, `(${x},${y})`);
    }
  }
});
