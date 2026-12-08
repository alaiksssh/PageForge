import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'pdf-lib';
import { buildPdf, pictureToPdf, fillForm } from '../src/shared/pdfWrite.mjs';
import { sourcePages, movePages, rotatePages, deletePages, duplicatePages } from '../src/shared/docModel.mjs';

/** A PDF of `count` pages, each as wide as 200 + its number, so that pages can be told apart. */
async function numbered(count, { form = false, title = '' } = {}) {
  const doc = await lib.PDFDocument.create();
  if (title) doc.setTitle(title);
  for (let i = 0; i < count; i += 1) doc.addPage([201 + i, 300]);
  if (form) {
    const fields = doc.getForm();
    const name = fields.createTextField('person.name');
    name.addToPage(doc.getPage(0), { x: 10, y: 200, width: 150, height: 20 });
    const agree = fields.createCheckBox('agree');
    agree.addToPage(doc.getPage(0), { x: 10, y: 160, width: 15, height: 15 });
    const pick = fields.createRadioGroup('pick');
    pick.addOptionToPage('a', doc.getPage(0), { x: 10, y: 120, width: 15, height: 15 });
    pick.addOptionToPage('b', doc.getPage(0), { x: 40, y: 120, width: 15, height: 15 });
  }
  return doc.save();
}

const widths = (doc) => doc.getPages().map((page) => Math.round(page.getWidth()));

test('pages are reordered, turned, removed and copied', async () => {
  const bytes = await numbered(4);
  const sources = [{ id: 's1', bytes }];
  let pages = sourcePages('s1', 4);
  pages = movePages(pages, [pages[3].key], 0); // 4 1 2 3
  pages = rotatePages(pages, [pages[1].key], 90); // page 1 turned
  pages = deletePages(pages, [pages[2].key]); // 4 1 3
  pages = duplicatePages(pages, [pages[2].key]); // 4 1 3 3
  const out = await lib.PDFDocument.load(await buildPdf(lib, { sources, pages }));
  assert.deepEqual(widths(out), [204, 201, 203, 203]);
  assert.deepEqual(out.getPages().map((page) => page.getRotation().angle), [0, 90, 0, 0]);
});

test('two files are merged in the order of the pages', async () => {
  const sources = [{ id: 'a', bytes: await numbered(2) }, { id: 'b', bytes: await numbered(3) }];
  const a = sourcePages('a', 2);
  const b = sourcePages('b', 3);
  const out = await lib.PDFDocument.load(await buildPdf(lib, { sources, pages: [b[2], ...a, b[0]] }));
  assert.deepEqual(widths(out), [203, 201, 202, 201]);
});

test('a form keeps its fields and gets the values typed', async () => {
  const sources = [{ id: 'f', bytes: await numbered(2, { form: true }) }];
  const pages = sourcePages('f', 2).reverse();
  const forms = { f: { 'person.name': 'Zoé Æsir', agree: true, pick: 'b' } };
  const out = await lib.PDFDocument.load(await buildPdf(lib, { sources, pages, forms }));
  assert.deepEqual(widths(out), [202, 201]);
  const form = out.getForm();
  assert.equal(form.getTextField('person.name').getText(), 'Zoé Æsir');
  assert.equal(form.getCheckBox('agree').isChecked(), true);
  assert.equal(form.getRadioGroup('pick').getSelected(), 'b');
});

test('a value the field refuses is reported and the others are kept', async () => {
  const doc = await lib.PDFDocument.load(await numbered(1, { form: true }));
  const refused = fillForm(lib, doc, { 'person.name': 'x', pick: 'zzz', missing: 1 });
  assert.deepEqual(refused.sort(), ['missing', 'pick']);
});

test('a form whose text the standard font cannot write is still saved', async () => {
  const sources = [{ id: 'f', bytes: await numbered(1, { form: true }) }];
  const forms = { f: { 'person.name': '日本語 ✓' } };
  const out = await lib.PDFDocument.load(await buildPdf(lib, { sources, pages: sourcePages('f', 1), forms }));
  assert.equal(out.getForm().getTextField('person.name').getText(), '日本語 ✓');
});

test('annotations are drawn and notes stay notes', async () => {
  const sources = [{ id: 's', bytes: await numbered(1) }];
  const [page] = sourcePages('s', 1);
  page.annots = [
    { type: 'text', x: 20, y: 250, size: 14, color: '#d02020', text: 'Bonjour à tous\nligne 2 ✓', font: 'helvetica' },
    { type: 'highlight', rect: [10, 10, 100, 30], color: '#ffe066' },
    { type: 'ink', points: [[10, 10], [20, 30], [40, 20]], width: 2, color: '#000000' },
    { type: 'rect', rect: [50, 50, 120, 90], color: '#2050d0', width: 2 },
    { type: 'ellipse', rect: [50, 100, 120, 140], color: '#2050d0', width: 2 },
    { type: 'arrow', x1: 10, y1: 150, x2: 100, y2: 180, color: '#000000', width: 2 },
    { type: 'note', x: 150, y: 290, text: 'À revoir', color: '#ffd400' },
  ];
  const bytes = await buildPdf(lib, { sources, pages: [page] });
  const out = await lib.PDFDocument.load(bytes);
  const annots = out.getPage(0).node.Annots();
  assert.equal(annots.size(), 1);
  const note = out.context.lookup(annots.get(0));
  assert.equal(note.get(lib.PDFName.of('Subtype')).toString(), '/Text');
  assert.equal(note.get(lib.PDFName.of('Contents')).decodeText(), 'À revoir');
  assert.ok(bytes.length > 600);
});

test('a picture becomes an A4 page turned like it', async () => {
  const doc = await lib.PDFDocument.create();
  doc.addPage([10, 10]);
  // A tiny PNG: 2 x 1 pixels.
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DAwMDAAAAHAQH/4y8bQAAAAABJRU5ErkJggg==', 'base64'));
  const out = await lib.PDFDocument.load(await pictureToPdf(lib, png, 'png'));
  assert.equal(Math.round(out.getPage(0).getWidth()), 842);
});

test('a protected PDF is refused with its own error', async () => {
  // The smallest encrypted file: an Encrypt entry in the trailer is enough for pdf-lib to refuse it.
  const doc = await lib.PDFDocument.create();
  doc.addPage([100, 100]);
  const plain = Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1');
  assert.ok(plain.includes('trailer\n<<'));
  const bytes = Buffer.from(plain.replace('trailer\n<<', 'trailer\n<<\n/Encrypt << /Filter /Standard /V 1 /R 2 /O <00> /U <00> /P -4 >>'), 'latin1');
  await assert.rejects(buildPdf(lib, { sources: [{ id: 'x', bytes }], pages: sourcePages('x', 1) }), { code: 'protected' });
});

test('an extract is a fresh file even from a form', async () => {
  const sources = [{ id: 'f', bytes: await numbered(3, { form: true, title: 'Mon titre' }) }];
  const pages = sourcePages('f', 3).slice(1);
  const out = await lib.PDFDocument.load(await buildPdf(lib, { sources, pages, fresh: true }));
  assert.deepEqual(widths(out), [202, 203]);
  assert.equal(out.getTitle(), 'Mon titre');
});
