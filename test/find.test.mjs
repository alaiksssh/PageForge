import test from 'node:test';
import assert from 'node:assert/strict';
import { fold, findInItems, pieceOutline } from '../src/shared/textFind.mjs';
import { numberAnnot, watermarkAnnot, numberLabel, withoutStamps } from '../src/shared/stamps.mjs';
import { rankItems, pageAsked, plain } from '../src/shared/palette.mjs';
import { annotBox } from '../src/shared/docModel.mjs';

const item = (str, x = 0, y = 0, extra = {}) => ({ str, transform: [12, 0, 0, 12, x, y], width: str.length * 6, height: 12, hasEOL: false, ...extra });

test('folding keeps every character in its place', () => {
  const text = 'Été À ÇA œuvre ß İ';
  assert.equal(fold(text).length, text.length);
  assert.equal(fold('Été, À'), 'ete, a');
});

test('words are found without case nor accents, over several items and lines', () => {
  const items = [item('Le contrat d’été'), { type: 'beginMarkedContent' }, item(' est signé', 96), item('à Paris', 0, -20, { hasEOL: true }), item('le 3 mai', 0, -40)];
  assert.equal(findInItems(items, 'ETE').length, 1);
  const across = findInItems(items, 'été est');
  assert.deepEqual(across, [[{ item: 0, from: 13, to: 16 }, { item: 2, from: 0, to: 4 }]]);
  assert.equal(findInItems(items, 'signe').length, 1);
  // The end of a line is a space: "paris le" is found, "parisle" is not.
  assert.equal(findInItems([item('à Paris', 0, 0, { hasEOL: true }), item('le 3 mai')], 'paris le').length, 1);
  assert.equal(findInItems([item('à Paris', 0, 0, { hasEOL: true }), item('le 3 mai')], 'parisle').length, 0);
  assert.equal(findInItems(items, '   ').length, 0);
  assert.equal(findInItems([item('a  b'), item('a.b (c)')], 'a b').length, 1);
  assert.equal(findInItems([item('a.b (c)')], '(c)').length, 1);
  assert.equal(findInItems([item('aaaa')], 'aa').length, 2);
});

test('the outline of a match follows its text, turned or not', () => {
  const [p0, p1, , p3] = pieceOutline(item('abcdef', 100, 200), 2, 4);
  assert.deepEqual(p0.map(Math.round), [112, 197]);
  assert.deepEqual(p1.map(Math.round), [124, 197]);
  assert.ok(p3[1] > 200 + 10);
  // Text going up the page (turned a quarter to the left).
  const up = pieceOutline({ str: 'abcd', transform: [0, 12, -12, 0, 50, 50], width: 24, height: 12 }, 0, 4);
  assert.ok(Math.abs(up[1][0] - up[0][0]) < 1e-6 && up[1][1] - up[0][1] > 23);
});

const measure = (text, size) => text.length * size * 0.5;
const flat = (width, height, rotation = 0) => ({ width, height, rotation, toPdf: (x, y) => [x, height - y] });

test('page numbers sit at the place chosen, upright as the page shows', () => {
  const page = flat(600, 800);
  const center = numberAnnot(page, { label: 'Page 3 sur 12', size: 10 }, measure);
  assert.equal(center.stamp, 'number');
  assert.equal(center.y, 28);
  assert.equal(center.x, (600 - 65) / 2);
  const right = numberAnnot(page, { label: '3', size: 10, position: 'topRight' }, measure);
  assert.equal(right.x, 600 - 28 - 5);
  assert.equal(right.y, 800 - 28 - 7.5);
  assert.equal(numberAnnot(flat(800, 600, 90), { label: '1' }, measure).rot, 90);
  assert.equal(numberLabel('pageOf', 3, 12, { pageOf: 'Page {n} sur {count}' }), 'Page 3 sur 12');
  assert.equal(numberLabel('n', 7, 12, {}), '7');
});

test('a watermark crosses the page through its centre', () => {
  const page = flat(600, 800);
  const mark = watermarkAnnot(page, { text: 'CONFIDENTIEL', opacity: 0.3 }, measure);
  assert.equal(mark.stamp, 'watermark');
  assert.equal(mark.opacity, 0.3);
  assert.ok(Math.abs(mark.rot - (Math.atan2(800, 600) * 180) / Math.PI) < 0.01);
  const box = annotBox(mark);
  const middle = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  assert.ok(Math.abs(middle[0] - 300) < 40 && Math.abs(middle[1] - 400) < 40, middle.join());
  const annots = [mark, { type: 'rect', rect: [0, 0, 1, 1] }];
  assert.deepEqual(withoutStamps(annots, 'watermark'), [annots[1]]);
});

test('the palette finds commands by any word, without accents', () => {
  const items = [{ label: 'Réglages' }, { label: 'Enregistrer sous…' }, { label: 'Thème : Océan', weight: 1 }, { label: 'contrat.pdf', needsQuery: true }];
  assert.deepEqual(rankItems(items, 'regl').map((x) => x.label), ['Réglages']);
  assert.deepEqual(rankItems(items, 'ocean').map((x) => x.label), ['Thème : Océan']);
  assert.equal(rankItems(items, '').length, 3);
  assert.equal(plain('Été'), 'ete');
  assert.equal(pageAsked('12'), 12);
  assert.equal(pageAsked('p 4'), 4);
  assert.equal(pageAsked('page 3'), 3);
  assert.equal(pageAsked('3 pages'), null);
});
