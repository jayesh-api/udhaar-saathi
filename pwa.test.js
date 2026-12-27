const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(__dirname, f === '/' ? 'index.html' : f));

test('every file the phone app and manifest refer to exists', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  for (const icon of manifest.icons) assert.ok(exists(icon.src), icon.src);
  const shell = read('sw.js').match(/const SHELL = \[([\s\S]*?)\];/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  for (const file of shell) assert.ok(exists(file), file);
});

test('icons have the sizes they claim', () => {
  for (const [file, size] of [['icon-192', 192], ['icon-512', 512], ['apple-touch-icon', 180]]) {
    const png = fs.readFileSync(path.join(__dirname, 'icons', `${file}.png`));
    assert.deepStrictEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size], file);
  }
});

test('the hosted copy leaves out the computer-only server', () => {
  JSON.parse(read('vercel.json'));
  const ignored = read('.vercelignore').split(/\r?\n/);
  for (const file of ['server.js', 'wa.js', 'package.json', 'node_modules']) assert.ok(ignored.includes(file), file);
});
