// The document being edited, as plain data, so that every change can be undone and checked in node.
//
// A document is made of sources (the PDF files opened or added, never changed) and of pages. Each
// page names its source and its page in it, the rotation added by the user, and the annotations drawn
// on it. Pictures added as pages become one-page PDF sources first (pictures.js), so a page always
// comes from a PDF. Form values are kept per source, by field name. Annotations are in the PDF
// coordinates of their page (points, origin at the bottom left, before any rotation), as pdf.js and
// pdf-lib both read them.

let lastKey = 0;
/** A key that names a page for as long as the app runs, even when it moves. */
export const newKey = () => `p${++lastKey}`;

/** The pages of a source, in order. */
export function sourcePages(src, count) {
  return Array.from({ length: count }, (_, index) => ({ key: newKey(), src, index, rotate: 0, annots: [] }));
}

const keySet = (keys) => new Set(Array.isArray(keys) ? keys : [keys]);

/** The pages with `keys` moved before the page at `to` (an index in the list as it is now). */
export function movePages(pages, keys, to) {
  const moving = keySet(keys);
  const before = pages.slice(0, to).filter((page) => !moving.has(page.key));
  const after = pages.slice(to).filter((page) => !moving.has(page.key));
  return [...before, ...pages.filter((page) => moving.has(page.key)), ...after];
}

/** Quarter turns: `delta` is 90 (right) or -90 (left). */
export function rotatePages(pages, keys, delta) {
  const turning = keySet(keys);
  return pages.map((page) => (turning.has(page.key) ? { ...page, rotate: (((page.rotate + delta) % 360) + 360) % 360 } : page));
}

export function deletePages(pages, keys) {
  const going = keySet(keys);
  return pages.filter((page) => !going.has(page.key));
}

/** Each page given is followed by its copy, with copies of its annotations. */
export function duplicatePages(pages, keys) {
  const copied = keySet(keys);
  return pages.flatMap((page) => (copied.has(page.key)
    ? [page, { ...structuredClone(page), key: newKey() }]
    : [page]));
}

/** New pages put at `at` (the end when left out). */
export function insertPages(pages, added, at = pages.length) {
  return [...pages.slice(0, at), ...added, ...pages.slice(at)];
}

/** The page with its annotations changed by `change` (a function of the list). */
export function changeAnnots(pages, key, change) {
  return pages.map((page) => (page.key === key ? { ...page, annots: change(page.annots) } : page));
}

/** Moves an annotation by dx, dy points, whatever its shape. */
export function moveAnnot(annot, dx, dy) {
  const out = { ...annot };
  if (annot.rect) out.rect = [annot.rect[0] + dx, annot.rect[1] + dy, annot.rect[2] + dx, annot.rect[3] + dy];
  if (annot.points) out.points = annot.points.map(([x, y]) => [x + dx, y + dy]);
  if ('x' in annot) out.x = annot.x + dx;
  if ('y' in annot) out.y = annot.y + dy;
  if ('x1' in annot) Object.assign(out, { x1: annot.x1 + dx, y1: annot.y1 + dy, x2: annot.x2 + dx, y2: annot.y2 + dy });
  return out;
}

/** The box of an annotation, [left, bottom, right, top], for selection and hit tests. */
export function annotBox(annot) {
  if (annot.rect) return normRect(annot.rect);
  if (annot.points) {
    const xs = annot.points.map((point) => point[0]);
    const ys = annot.points.map((point) => point[1]);
    const pad = (annot.width || 1) / 2;
    return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  }
  if ('x1' in annot) return normRect([annot.x1, annot.y1, annot.x2, annot.y2]);
  if (annot.type === 'note') return [annot.x, annot.y - 20, annot.x + 20, annot.y];
  if (annot.type === 'text') {
    // About right for Helvetica: the exact width is measured where the text is drawn.
    const lines = String(annot.text).split('\n');
    const width = Math.max(...lines.map((line) => line.length)) * annot.size * 0.55;
    const box = [annot.x, annot.y - (lines.length - 1) * annot.size * 1.2 - annot.size * 0.25, annot.x + width, annot.y + annot.size];
    if (!annot.rot) return box;
    // A turned text (a watermark): the box of its four corners turned around its start.
    const angle = (annot.rot * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const corners = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([x, y]) => {
      const [dx, dy] = [x - annot.x, y - annot.y];
      return [annot.x + dx * cos - dy * sin, annot.y + dx * sin + dy * cos];
    });
    const xs = corners.map((point) => point[0]);
    const ys = corners.map((point) => point[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  return [0, 0, 0, 0];
}

export const normRect = ([x1, y1, x2, y2]) => [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];

/** Undo and redo, by copies of what changes (pages and form values); the sources never change. */
export class History {
  constructor(limit = 100) {
    this.limit = limit;
    this.past = [];
    this.future = [];
  }

  /** Called before a change, with what is there now. */
  push(snapshot) {
    this.past.push(structuredClone(snapshot));
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  /** What to go back to, given what is there now; null when there is nothing to undo. */
  undo(current) {
    if (!this.past.length) return null;
    this.future.push(structuredClone(current));
    return this.past.pop();
  }

  redo(current) {
    if (!this.future.length) return null;
    this.past.push(structuredClone(current));
    return this.future.pop();
  }

  clear() {
    this.past = [];
    this.future = [];
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }
}

/** Groups of page numbers for "Diviser": every `size` pages. Numbers start at 1. */
export function splitEvery(count, size) {
  const groups = [];
  for (let start = 0; start < count; start += size) {
    groups.push(Array.from({ length: Math.min(size, count - start) }, (_, i) => start + i));
  }
  return groups;
}

/**
 * Page numbers typed by the user, such as "1-3, 5, 8-": indexes from 0, in the order typed, each once.
 * Null when the text is not understood.
 */
export function parseRanges(text, count) {
  const out = [];
  for (const part of String(text).split(/[,;\s]+/).filter(Boolean)) {
    const match = /^(\d*)\s*-\s*(\d*)$/.exec(part) || /^(\d+)()$/.exec(part);
    if (!match) return null;
    const single = !part.includes('-');
    const from = match[1] ? Number(match[1]) : 1;
    const to = single ? from : match[2] ? Number(match[2]) : count;
    if (from < 1 || to > count || from > to) return null;
    for (let n = from; n <= to; n += 1) if (!out.includes(n - 1)) out.push(n - 1);
  }
  return out.length ? out : null;
}

/** A file name for "<name> - pages 1-3.pdf": the numbers of a group, joined where they follow. */
export function rangeLabel(indexes) {
  const parts = [];
  let start = null;
  let prev = null;
  for (const index of [...indexes].sort((a, b) => a - b)) {
    if (start === null) start = index;
    else if (index !== prev + 1) {
      parts.push(start === prev ? `${start + 1}` : `${start + 1}-${prev + 1}`);
      start = index;
    }
    prev = index;
  }
  if (start !== null) parts.push(start === prev ? `${start + 1}` : `${start + 1}-${prev + 1}`);
  return parts.join(',');
}
