import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Files, isOpenable, cleanName } = require('../src/main/files.js');
const { resolve } = require('../src/main/protocol.js');

const t = (key) => (key === 'main.editedSuffix' ? 'modifié' : key);
const PDF = (text) => new Uint8Array(Buffer.from(`%PDF-1.7\n${text}`));

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pageforge-files-'));
  const bin = [];
  const files = new Files({
    t,
    trashItem: async (file) => {
      bin.push(fs.readFileSync(file, 'utf8'));
      fs.rmSync(file);
    },
  });
  return { dir, bin, files, pickPath: async () => null };
}

test('saving over puts the old file in the bin and leaves no part file', async () => {
  const { dir, bin, files, pickPath } = setup();
  const file = path.join(dir, 'a.pdf');
  fs.writeFileSync(file, '%PDF-old');
  const read = await files.read(file);
  const saved = await files.save({ bytes: PDF('new'), mode: 'over', path: file, expect: read }, { pickPath });
  assert.equal(saved.path, file);
  assert.match(fs.readFileSync(file, 'utf8'), /new/);
  assert.deepEqual(bin, ['%PDF-old']);
  assert.deepEqual(fs.readdirSync(dir), ['a.pdf']);
});

test('a file changed since it was read is not replaced without asking', async () => {
  const { dir, files, pickPath } = setup();
  const file = path.join(dir, 'a.pdf');
  fs.writeFileSync(file, '%PDF-old');
  const read = await files.read(file);
  fs.writeFileSync(file, '%PDF-changed elsewhere');
  assert.deepEqual(await files.save({ bytes: PDF('x'), mode: 'over', path: file, expect: read }, { pickPath }), { conflict: true });
  assert.match(fs.readFileSync(file, 'utf8'), /elsewhere/);
  await files.save({ bytes: PDF('x'), mode: 'over', path: file, expect: read, force: true }, { pickPath });
  assert.match(fs.readFileSync(file, 'utf8'), /x$/);
});

test('copies are named "(modifié)", then numbered, never over another file', async () => {
  const { dir, files, pickPath } = setup();
  const file = path.join(dir, 'Contrat.pdf');
  fs.writeFileSync(file, '%PDF-old');
  const first = await files.save({ bytes: PDF('1'), mode: 'copy', path: file }, { pickPath });
  const second = await files.save({ bytes: PDF('2'), mode: 'copy', path: first.path }, { pickPath });
  assert.equal(path.basename(first.path), 'Contrat (modifié).pdf');
  assert.equal(path.basename(second.path), 'Contrat (modifié 2).pdf');
  assert.match(fs.readFileSync(file, 'utf8'), /old/);
});

test('what is not a PDF is never written', async () => {
  const { dir, files, pickPath } = setup();
  const file = path.join(dir, 'a.pdf');
  fs.writeFileSync(file, '%PDF-old');
  await assert.rejects(files.save({ bytes: new Uint8Array([1, 2, 3]), mode: 'over', path: file }, { pickPath }));
  assert.match(fs.readFileSync(file, 'utf8'), /old/);
});

test('"save as" asks where, and a cancel writes nothing', async () => {
  const { dir, files } = setup();
  assert.deepEqual(await files.save({ bytes: PDF('1'), mode: 'as', name: 'x' }, { pickPath: async () => null }), { canceled: true });
  const saved = await files.save({ bytes: PDF('1'), mode: 'as', name: 'x' }, { pickPath: async (name) => path.join(dir, name.replace('.pdf', '')) });
  assert.equal(path.basename(saved.path), 'x.pdf');
});

test('pictures written in a folder never replace a file', async () => {
  const { dir, files } = setup();
  fs.writeFileSync(path.join(dir, 'p.png'), 'old');
  const written = await files.writeAll(dir, [{ name: 'p.png', bytes: new Uint8Array([1]) }, { name: 'a:b?.png', bytes: new Uint8Array([2]) }]);
  assert.deepEqual(written.map((file) => path.basename(file)), ['p (2).png', 'a_b_.png']);
  assert.equal(fs.readFileSync(path.join(dir, 'p.png'), 'utf8'), 'old');
});

test('only PDFs and pictures open; names are made safe', () => {
  assert.equal(isOpenable('a.PDF'), true);
  assert.equal(isOpenable('a.webp'), true);
  assert.equal(isOpenable('a.exe'), false);
  assert.equal(cleanName('a/b. '), 'a_b');
});

test('the page reads only its own folders', () => {
  const folders = { ui: path.resolve('src/ui'), 'vendor/pdfjs': path.resolve('node_modules/pdfjs-dist') };
  assert.equal(resolve('/ui/index.html', folders), path.join(folders.ui, 'index.html'));
  assert.equal(resolve('/vendor/pdfjs/build/pdf.mjs', folders), path.join(folders['vendor/pdfjs'], 'build', 'pdf.mjs'));
  assert.equal(resolve('/ui/../main/main.js', folders), null);
  assert.equal(resolve('/ui/%2e%2e/main/main.js', folders), null);
  assert.equal(resolve('/other/x', folders), null);
});
