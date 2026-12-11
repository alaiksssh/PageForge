// Finding words in the text of a page, as pdf.js gives it (getTextContent: items with `str`,
// `transform`, `width`, `height`, `hasEOL`). Case and accents do not count: "ETE" finds "été".
// Each character keeps its place, so a match found in the folded text is a match in the real one.

/** One UTF-16 unit, lower case and without its accent; always one unit long. */
function foldUnit(unit) {
  if (/\s/.test(unit)) return ' ';
  const folded = unit.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return folded.length === 1 ? folded : unit.toLowerCase()[0] || unit;
}

/** `text` folded unit by unit: the same length as `text`. */
export function fold(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) out += foldUnit(text[i]);
  return out;
}

/** What is searched for: folded, spaces trimmed and kept single. */
export const foldQuery = (query) => fold(String(query).trim().replace(/\s+/g, ' '));

/**
 * The matches of `query` in the items of a page, in reading order. Each match is a list of pieces
 * { item, from, to }: the part of one item it covers (a match can run over several items).
 */
export function findInItems(items, query) {
  const wanted = foldQuery(query);
  if (!wanted) return [];
  let text = '';
  const starts = []; // Where each item starts in `text`, or -1 for items without text.
  items.forEach((item, i) => {
    if (typeof item.str !== 'string') {
      starts[i] = -1;
      return;
    }
    starts[i] = text.length;
    text += fold(item.str);
    // A line ends: a space, so that the last word of a line does not run into the first of the next.
    if (item.hasEOL && !text.endsWith(' ')) text += ' ';
  });
  // A space typed finds one space or more.
  const pattern = new RegExp(wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, ' +'), 'g');
  const matches = [];
  for (const found of text.matchAll(pattern)) {
    const at = found.index;
    const end = at + found[0].length;
    const pieces = [];
    items.forEach((item, i) => {
      if (starts[i] < 0) return;
      const from = Math.max(at, starts[i]) - starts[i];
      const to = Math.min(end, starts[i] + item.str.length) - starts[i];
      if (to > from) pieces.push({ item: i, from, to });
    });
    if (pieces.length) matches.push(pieces);
  }
  return matches;
}

/**
 * The outline of a piece of an item, four points in the PDF coordinates of its page. The width of
 * each character is taken as the same: close enough to show where the words are.
 */
export function pieceOutline(item, from, to) {
  const [a, b, c, d, e, f] = item.transform;
  const size = Math.hypot(c, d) || item.height || 10;
  const length = Math.max(1, item.str.length);
  const run = Math.hypot(a, b) || 1;
  const [ux, uy] = [a / run, b / run]; // Along the text.
  const [vx, vy] = [-uy, ux]; // Up from the baseline.
  const x0 = (item.width * from) / length;
  const x1 = (item.width * to) / length;
  const low = -0.22 * size;
  const high = 0.92 * size;
  const at = (x, y) => [e + ux * x + vx * y, f + uy * x + vy * y];
  return [at(x0, low), at(x1, low), at(x1, high), at(x0, high)];
}
