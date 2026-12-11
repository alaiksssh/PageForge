// Annotations drawn in SVG over a page, in the PDF coordinates of the page: a group carries the
// transform of the pdf.js viewport, so the same numbers serve the screen and pdf-lib (pdfWrite.mjs).
import { annotBox } from '/shared/docModel.mjs';

const SVG = 'http://www.w3.org/2000/svg';
export const FONT_FAMILIES = {
  helvetica: 'Helvetica, Arial, sans-serif',
  times: '"Times New Roman", Times, serif',
  courier: '"Courier New", Courier, monospace',
};
const LINE_HEIGHT = 1.2;
const HIGHLIGHT_OPACITY = 0.35;

export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined && value !== null) el.setAttribute(key, value);
  el.append(...children.filter(Boolean));
  return el;
}

const rectAttrs = ([x1, y1, x2, y2]) => ({
  x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1),
});

/** The arrow head of a line, two short strokes at its end. */
function arrowHead(annot, width) {
  const angle = Math.atan2(annot.y2 - annot.y1, annot.x2 - annot.x1);
  const size = Math.max(8, width * 4);
  return [-1, 1].map((side) => {
    const a = angle + Math.PI - side * Math.PI / 7;
    return `M${annot.x2},${annot.y2} L${annot.x2 + size * Math.cos(a)},${annot.y2 + size * Math.sin(a)}`;
  }).join(' ');
}

/** The SVG of one annotation. `index` lets a click find it again. */
export function markOf(annot, index) {
  const color = annot.color || '#000000';
  const width = annot.width || 2;
  const stroke = { stroke: color, 'stroke-width': width, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  const data = { class: 'mark', 'data-index': index };
  switch (annot.type) {
    case 'highlight':
      return svg('rect', { ...data, ...rectAttrs(annot.rect), fill: color, 'fill-opacity': HIGHLIGHT_OPACITY, style: 'mix-blend-mode: multiply' });
    case 'rect':
      return svg('rect', { ...data, ...rectAttrs(annot.rect), ...stroke });
    case 'ellipse': {
      const { x, y, width: w, height: hh } = rectAttrs(annot.rect);
      return svg('ellipse', { ...data, cx: x + w / 2, cy: y + hh / 2, rx: w / 2, ry: hh / 2, ...stroke });
    }
    case 'image': {
      const box = rectAttrs(annot.rect);
      // The group of the page turns y upwards: the picture is turned back to stand upright.
      return svg('image', {
        ...data, href: annot.data, x: box.x, y: -(box.y + box.height), width: box.width, height: box.height,
        transform: 'scale(1,-1)', preserveAspectRatio: 'none',
      });
    }
    case 'ink':
      return svg('path', { ...data, d: annot.points.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' '), ...stroke });
    case 'line':
      return svg('line', { ...data, x1: annot.x1, y1: annot.y1, x2: annot.x2, y2: annot.y2, ...stroke });
    case 'arrow':
      return svg('g', data,
        svg('line', { x1: annot.x1, y1: annot.y1, x2: annot.x2, y2: annot.y2, ...stroke }),
        svg('path', { d: arrowHead(annot, width), ...stroke }));
    case 'text': {
      const text = svg('text', {
        ...data,
        transform: `translate(${annot.x},${annot.y}) scale(1,-1) rotate(${-(annot.rot || 0)})`,
        'font-size': annot.size,
        'font-family': FONT_FAMILIES[annot.font] || FONT_FAMILIES.helvetica,
        fill: color,
        ...(annot.opacity !== undefined && { 'fill-opacity': annot.opacity }),
      });
      String(annot.text).split('\n').forEach((line, i) => {
        const span = svg('tspan', { x: 0, dy: i ? annot.size * LINE_HEIGHT : 0 });
        span.textContent = line || ' ';
        text.append(span);
      });
      return text;
    }
    case 'note':
      return svg('g', { ...data, transform: `translate(${annot.x},${annot.y}) scale(1,-1)` },
        svg('rect', { x: 0, y: 0, width: 20, height: 20, rx: 3, fill: color, stroke: '#00000055', 'stroke-width': 1 }),
        svg('path', { d: 'M5 6h10M5 10h10M5 14h6', stroke: '#000000aa', 'stroke-width': 1.5, fill: 'none' }));
    default:
      return null;
  }
}

/** The dashed frame around the selected annotation, and the handle that resizes it when it can. */
export function selectionOf(annot, scale) {
  const [x1, y1, x2, y2] = annotBox(annot);
  const pad = 3 / scale;
  const group = svg('g', { class: 'selection' },
    svg('rect', {
      x: x1 - pad, y: y1 - pad, width: x2 - x1 + 2 * pad, height: y2 - y1 + 2 * pad,
      fill: 'none', 'vector-effect': 'non-scaling-stroke', class: 'selection-box',
    }));
  if (annot.rect) {
    group.append(svg('circle', { class: 'handle', cx: x2 + pad, cy: y1 - pad, r: 6 / scale, 'vector-effect': 'non-scaling-stroke' }));
  }
  return group;
}
