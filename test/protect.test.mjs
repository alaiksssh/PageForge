import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PDFDocument } from 'pdf-lib';

const require = createRequire(import.meta.url);
const { qpdfPath, protectPdf, unlockPdf, compressPdf, passwordProblem, runQpdf } = require('../src/main/protect.js');

// qpdf comes from `node .claude/scripts/get-qpdf.cjs`.
const exe = qpdfPath({ packaged: false });
const t = (key) => key;

async function demo(count = 3) {
  const doc = await PDFDocument.create();
  for (let n = 1; n <= count; n += 1) doc.addPage([300, 400]).drawText(`Page ${n}`, { x: 40, y: 340 });
  return doc.save();
}

const check = async (bytes, password) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pageforge-protect-test-'));
  try {
    const file = path.join(dir, 'out.pdf');
    fs.writeFileSync(file, bytes);
    return await runQpdf(exe, [`--password=${password}`, '--check', file]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('qpdf is in vendor/qpdf', () => {
  assert.ok(fs.existsSync(exe), 'run node .claude/scripts/get-qpdf.cjs');
});

test('a password protects with AES-256 and only that password opens the file', async () => {
  const password = 'Clé été € 2026';
  const bytes = await protectPdf(exe, await demo(), { password }, t);
  assert.equal(Buffer.from(bytes.subarray(0, 5)).toString('latin1'), '%PDF-');
  await assert.rejects(PDFDocument.load(bytes), /encrypted/i);
  const right = await check(bytes, password);
  assert.equal(right.code, 0, right.err);
  assert.match(right.out, /^R = 6$/m);
  assert.match(right.out, /Supplied password is user password/);
  assert.match(right.out, /print high resolution: allowed/);
  const wrong = await check(bytes, 'Clé été € 2025');
  assert.notEqual(wrong.code, 0);
});

test('what is forbidden is held without a password to open', async () => {
  const bytes = await protectPdf(exe, await demo(), { password: '', allow: { print: false, copy: false, modify: false } }, t);
  const shown = await check(bytes, '');
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /print high resolution: not allowed/);
  assert.match(shown.out, /extract for any purpose: not allowed/);
  assert.match(shown.out, /modify anything: not allowed/);
});

test('nothing to protect, a bad password or no qpdf: nothing is made', async () => {
  const bytes = await demo(1);
  await assert.rejects(protectPdf(exe, bytes, { password: '' }, t), /main.nothingToProtect/);
  await assert.rejects(protectPdf(exe, bytes, { password: 'a\nb' }, t), /main.badPassword/);
  await assert.rejects(protectPdf(path.join(os.tmpdir(), 'no-qpdf.exe'), bytes, { password: 'x' }, t), /main.noQpdf/);
  await assert.rejects(protectPdf(exe, new TextEncoder().encode('%PDF-1.7 broken'), { password: 'x' }, t), /main.protectFailed/);
  assert.equal(passwordProblem('x'.repeat(127)), null);
  assert.equal(passwordProblem('x'.repeat(128)), 'long');
});

test('no temporary folder is left behind', async () => {
  const before = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('pageforge-protect-')).length;
  await protectPdf(exe, await demo(1), { password: 'x' }, t);
  const after = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('pageforge-protect-')).length;
  assert.equal(after, before);
});

test('a protected PDF opened with its password loses its protection, keeps its pages and text', async () => {
  const password = 'Clé été 2026';
  const locked = await protectPdf(exe, await demo(4), { password }, t);
  const open = await unlockPdf(exe, locked, password, t);
  const doc = await PDFDocument.load(open);
  assert.equal(doc.getPageCount(), 4);
  assert.match(Buffer.from(open).toString('latin1'), /^%PDF-/);
  await assert.rejects(unlockPdf(exe, locked, 'faux', t), /main\.unlockFailed/);
  await assert.rejects(unlockPdf(exe, locked, 'a\nb', t), /main\.badPassword/);
});

test('a PDF that only forbids changes loses its protection without a password', async () => {
  const locked = await protectPdf(exe, await demo(2), { password: '', allow: { modify: false } }, t);
  await assert.rejects(PDFDocument.load(locked), /encrypted/i);
  const doc = await PDFDocument.load(await unlockPdf(exe, locked, '', t));
  assert.equal(doc.getPageCount(), 2);
});

test('a compressed copy has the same pages and is not bigger', async () => {
  // Without object streams nor compression: room for qpdf to gain.
  const doc = await PDFDocument.create();
  for (let n = 1; n <= 6; n += 1) {
    const page = doc.addPage([300, 400]);
    for (let line = 0; line < 30; line += 1) page.drawText(`Page ${n}, line ${line}: some text to compress`, { x: 20, y: 380 - line * 12, size: 8 });
  }
  const loose = await doc.save({ useObjectStreams: false });
  const small = await compressPdf(exe, loose, {}, t);
  assert.ok(small.length < loose.length, `${small.length} < ${loose.length}`);
  assert.equal((await PDFDocument.load(small)).getPageCount(), 6);
  const withImages = await compressPdf(exe, loose, { images: true }, t);
  assert.equal((await PDFDocument.load(withImages)).getPageCount(), 6);
  await assert.rejects(compressPdf(path.join(os.tmpdir(), 'no-qpdf.exe'), loose, {}, t), /main\.noQpdf/);
});

test('unlocking and compressing leave no temporary folder behind', async () => {
  const before = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('pageforge-qpdf-')).length;
  const locked = await protectPdf(exe, await demo(), { password: 'x' }, t);
  await unlockPdf(exe, locked, 'x', t);
  await compressPdf(exe, await demo(), {}, t);
  await unlockPdf(exe, locked, 'y', t).catch(() => {});
  assert.equal(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('pageforge-qpdf-')).length, before);
});
