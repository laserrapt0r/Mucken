// Der Service Worker muss jede Seitendatei unter js/ vorhalten, sonst fehlt sie offline bzw. nach einem Update.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('sw.js hält jede Datei aus js/ vor', async () => {
  const sw = await fs.readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const dateien = (await fs.readdir(new URL('../js/', import.meta.url))).filter((f) => f.endsWith('.js'));
  const fehlt = dateien.filter((f) => !sw.includes(`'js/${f}'`));
  assert.deepEqual(fehlt, []);
});
