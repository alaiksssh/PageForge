// Page numbers and watermarks, laid out as text annotations of the pages (shared/docModel.mjs), so
// that they show at once, can be moved, changed or undone, and are written like any text.
// Each one carries `stamp: 'number'` or `stamp: 'watermark'`: applying again replaces them.
//
// A page is given as it shows: `width`, `height` (points, after its rotation), `rotation` (degrees,
// clockwise, as shown) and `toPdf(x, y)`, which turns a point of the page as shown (from its top left
// corner, y down) into PDF coordinates. `measure(text, size)` gives the width of a text in Helvetica.

export const MARGIN = 28; // Points from the edge of the page to the numbers.
export const POSITIONS = ['bottomCenter', 'bottomRight', 'bottomLeft', 'topCenter', 'topRight', 'topLeft'];
export const FORMATS = ['n', 'page', 'pageOf', 'nOf'];
const round = (n) => Math.round(n * 100) / 100;

/** The pages given without the stamps of `kind`. */
export function withoutStamps(annots, kind) {
  return annots.filter((annot) => annot.stamp !== kind);
}

/** A page number: `label` is the text, `size` in points, `position` one of POSITIONS. */
export function numberAnnot(page, { label, size = 10, position = 'bottomCenter', color = '#111111' }, measure) {
  const width = measure(label, size);
  const top = position.startsWith('top');
  const x = position.endsWith('Left') ? MARGIN
    : position.endsWith('Right') ? page.width - MARGIN - width
      : (page.width - width) / 2;
  const y = top ? MARGIN + size * 0.75 : page.height - MARGIN;
  const [px, py] = page.toPdf(x, y);
  return { type: 'text', x: round(px), y: round(py), size, font: 'helvetica', color, text: label, rot: page.rotation % 360, stamp: 'number' };
}

/**
 * A watermark across the page, from the bottom left corner to the top right one, as big as fits.
 * `opacity` from 0 to 1.
 */
export function watermarkAnnot(page, { text, color = '#888888', opacity = 0.25 }, measure) {
  const angle = Math.atan2(page.height, page.width);
  const diagonal = Math.hypot(page.width, page.height);
  const unit = Math.max(1, measure(text, 1));
  // Its length takes about two thirds of the diagonal, its height a quarter of the short side at most.
  const size = Math.max(12, Math.min((diagonal * 0.66) / unit, Math.min(page.width, page.height) / 4, 200));
  const width = unit * size;
  const [ux, uy] = [Math.cos(angle), -Math.sin(angle)]; // Along the text, as shown (y down).
  const [dx, dy] = [Math.sin(angle), Math.cos(angle)]; // Down from the text, as shown.
  const lift = size * 0.35; // Half the height of capitals: the middle of the text at the centre.
  const x = page.width / 2 - (ux * width) / 2 + dx * lift;
  const y = page.height / 2 - (uy * width) / 2 + dy * lift;
  const [px, py] = page.toPdf(x, y);
  const degrees = (angle * 180) / Math.PI;
  return {
    type: 'text', x: round(px), y: round(py), size: round(size), font: 'helvetica', color, text,
    rot: round((degrees + page.rotation) % 360), opacity, stamp: 'watermark',
  };
}

/** The text of a page number in a format of FORMATS; `words` gives the texts with {n} and {count}. */
export function numberLabel(format, n, count, words) {
  if (format === 'n') return String(n);
  return words[format].replace('{n}', n).replace('{count}', count);
}
