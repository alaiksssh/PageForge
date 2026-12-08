import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sourcePages, movePages, rotatePages, deletePages, duplicatePages, insertPages, moveAnnot, annotBox,
  History, splitEvery, parseRanges, rangeLabel,
} from '../src/shared/docModel.mjs';

const order = (pages) => pages.map((page) => page.index);

test('moving pages keeps the others in order', () => {
  const pages = sourcePages('s', 5);
  assert.deepEqual(order(movePages(pages, [pages[3].key, pages[4].key], 1)), [0, 3, 4, 1, 2]);
  assert.deepEqual(order(movePages(pages, [pages[0].key], 5)), [1, 2, 3, 4, 0]);
  assert.deepEqual(order(movePages(pages, [pages[1].key], 2)), [0, 1, 2, 3, 4]);
});

test('turns add up and stay between 0 and 270', () => {
  const pages = sourcePages('s', 1);
  assert.equal(rotatePages(pages, pages[0].key, -90)[0].rotate, 270);
  assert.equal(rotatePages(rotatePages(pages, pages[0].key, 90), pages[0].key, 270)[0].rotate, 0);
});

test('copies get their own key and their own annotations', () => {
  const pages = sourcePages('s', 2);
  pages[0].annots = [{ type: 'rect', rect: [0, 0, 1, 1] }];
  const out = duplicatePages(pages, [pages[0].key]);
  assert.deepEqual(order(out), [0, 0, 1]);
  assert.notEqual(out[0].key, out[1].key);
  out[1].annots[0].rect[0] = 9;
  assert.equal(out[0].annots[0].rect[0], 0);
  assert.deepEqual(order(deletePages(out, [out[0].key, out[2].key])), [0]);
  assert.equal(insertPages(out, sourcePages('t', 2), 1)[1].src, 't');
});

test('annotations move whatever their shape', () => {
  assert.deepEqual(moveAnnot({ rect: [0, 0, 2, 2] }, 1, 2).rect, [1, 2, 3, 4]);
  assert.deepEqual(moveAnnot({ points: [[1, 1]] }, 1, 1).points, [[2, 2]]);
  assert.deepEqual(moveAnnot({ x1: 0, y1: 0, x2: 1, y2: 1 }, 1, 1), { x1: 1, y1: 1, x2: 2, y2: 2 });
  assert.deepEqual(annotBox({ rect: [5, 5, 1, 1] }), [1, 1, 5, 5]);
});

test('undo and redo go back and forth', () => {
  const history = new History(2);
  history.push({ n: 1 });
  history.push({ n: 2 });
  history.push({ n: 3 });
  assert.equal(history.past.length, 2);
  assert.deepEqual(history.undo({ n: 4 }), { n: 3 });
  assert.deepEqual(history.redo({ n: 3 }), { n: 4 });
  assert.equal(history.canRedo, false);
});

test('ranges typed by the user', () => {
  assert.deepEqual(parseRanges('1-3, 5', 6), [0, 1, 2, 4]);
  assert.deepEqual(parseRanges('5-', 6), [4, 5]);
  assert.deepEqual(parseRanges('-2 2', 6), [0, 1]);
  assert.equal(parseRanges('7', 6), null);
  assert.equal(parseRanges('a', 6), null);
  assert.equal(parseRanges('', 6), null);
  assert.deepEqual(splitEvery(5, 2), [[0, 1], [2, 3], [4]]);
  assert.equal(rangeLabel([0, 1, 2, 4, 6, 7]), '1-3,5,7-8');
});
