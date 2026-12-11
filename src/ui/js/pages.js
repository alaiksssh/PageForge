// The pages one under the other, drawn when they come into sight, with the annotations over them and
// the fields of a form to fill in. The tools (tools.js) draw on them through `pointer()`.
import { h, icon } from './dom.js';
import { drawPage, PX_PER_PT } from './pdfjs.js';
import { svg, markOf, selectionOf } from './marks.js';

const SIDE = 32; // Room around the pages, in CSS pixels.
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 6;
// "Fit the width" stops there: on a wide screen a page would be drawn bigger than useful.
const FIT_MAX = 1.25;

export class PagesView {
  constructor(root, app) {
    this.root = root;
    this.app = app;
    this.doc = app.doc;
    this.zoom = 1;
    this.fitWidth = true;
    this.sheets = new Map(); // Page key -> its sheet.
    this.current = null; // Key of the page most in view.
    this.generation = 0;
    this.column = h('div', { class: 'sheets' });
    this.root.append(this.column);
    this.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const sheet = entry.target.sheet;
        if (!sheet) continue;
        sheet.visible = entry.isIntersecting;
        if (entry.isIntersecting) this.draw(sheet);
        else this.forget(sheet);
      }
    }, { root: this.root, rootMargin: '800px 0px' });
    this.root.addEventListener('scroll', () => this.findCurrent(), { passive: true });
    new ResizeObserver(() => {
      if (this.fitWidth && this.doc.isOpen) this.fit();
    }).observe(this.root);
    // Ctrl + wheel zooms around the pointer, as in every reader.
    this.root.addEventListener('wheel', (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      this.setZoom(this.zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1), event);
    }, { passive: false });
  }

  get scale() {
    return this.zoom * PX_PER_PT;
  }

  /** Builds the sheets again for the pages as they are now; drawn pages stay drawn when unchanged. */
  async layout() {
    const generation = ++this.generation;
    const pages = this.doc.pages;
    const pdfPages = await Promise.all(pages.map((page) => this.doc.pdfPage(page)));
    if (generation !== this.generation) return;
    if (this.fitWidth) this.zoom = this.fitZoom(pages, pdfPages);
    const keep = new Set(pages.map((page) => page.key));
    for (const [key, sheet] of this.sheets) {
      if (keep.has(key)) continue;
      this.observer.unobserve(sheet.el);
      sheet.task?.cancel();
      sheet.el.remove();
      this.sheets.delete(key);
    }
    const order = pages.map((page, i) => {
      let sheet = this.sheets.get(page.key);
      if (!sheet) {
        sheet = this.makeSheet(page.key);
        this.sheets.set(page.key, sheet);
      }
      sheet.number = i + 1;
      sheet.label.textContent = String(i + 1);
      this.place(sheet, page, pdfPages[i]);
      return sheet.el;
    });
    // Moved into the new order without being rebuilt, so their pictures stay.
    order.forEach((el, i) => {
      if (this.column.children[i] !== el) this.column.insertBefore(el, this.column.children[i] || null);
    });
    for (const sheet of this.sheets.values()) if (sheet.visible) this.draw(sheet);
    this.findCurrent();
  }

  makeSheet(key) {
    const canvas = h('canvas', { class: 'sheet-picture' });
    // The matches of a search, under the fields and the annotations.
    const finds = svg('svg', { class: 'finds', 'aria-hidden': 'true' });
    const fields = h('div', { class: 'fields' });
    const marks = svg('svg', { class: 'marks' });
    const label = h('span', { class: 'sheet-number' });
    const el = h('div', { class: 'sheet', 'data-key': key }, canvas, finds, fields, marks, label);
    const sheet = { key, el, canvas, finds, fields, marks, label, drawn: '', visible: false };
    el.sheet = sheet;
    // On the sheet: with the selection tool, the drawing layer lets clicks through to the fields.
    el.addEventListener('pointerdown', (event) => this.app.tools.pointerDown(event, sheet));
    el.addEventListener('dblclick', (event) => this.app.tools.doubleClick(event, sheet));
    this.observer.observe(el);
    return sheet;
  }

  /** Size and transforms of a sheet for its page at the current zoom. */
  place(sheet, page, pdfPage) {
    const rotation = (pdfPage.rotate + page.rotate) % 360;
    const view = pdfPage.getViewport({ scale: this.scale, rotation });
    Object.assign(sheet, { page, pdfPage, view, rotation });
    sheet.el.style.width = `${Math.floor(view.width)}px`;
    sheet.el.style.height = `${Math.floor(view.height)}px`;
    sheet.marks.setAttribute('width', view.width);
    sheet.marks.setAttribute('height', view.height);
    sheet.marks.setAttribute('viewBox', `0 0 ${view.width} ${view.height}`);
    for (const [name, value] of [['width', view.width], ['height', view.height], ['viewBox', `0 0 ${view.width} ${view.height}`]]) {
      sheet.finds.setAttribute(name, value);
    }
    // Drawn again only when what the picture shows changed.
    const look = `${page.src}:${page.index}:${rotation}:${this.scale.toFixed(4)}`;
    if (sheet.drawn !== look) {
      sheet.drawn = '';
      sheet.look = look;
      sheet.fieldsFor = '';
    }
    this.paintMarks(sheet);
    this.paintFinds(sheet);
  }

  /** The picture of a page, and the fields of its form. */
  async draw(sheet) {
    if (!sheet.pdfPage || sheet.drawn === sheet.look || sheet.drawing === sheet.look) return;
    const look = sheet.look;
    sheet.drawing = look;
    sheet.task?.cancel();
    // Drawn apart, then shown at once: the old picture stays until the new one is ready.
    const canvas = document.createElement('canvas');
    canvas.className = 'sheet-picture';
    sheet.task = drawPage(sheet.pdfPage, canvas, { scale: this.scale, rotation: sheet.rotation, forms: true });
    try {
      await sheet.task.promise;
    } catch (error) {
      if (error?.name !== 'RenderingCancelledException') console.error('Cannot draw a page:', error?.message || error);
      if (sheet.drawing === look) sheet.drawing = '';
      return;
    }
    if (sheet.look !== look) return;
    sheet.canvas.replaceWith(canvas);
    sheet.canvas = canvas;
    sheet.drawn = look;
    sheet.drawing = '';
    this.buildFields(sheet);
  }

  /** A page far from sight gives its picture back, so that a long document does not fill the memory. */
  forget(sheet) {
    sheet.task?.cancel();
    sheet.drawing = '';
    if (!sheet.drawn) return;
    sheet.canvas.width = 0;
    sheet.canvas.height = 0;
    sheet.drawn = '';
  }

  /** The fields of a form, as inputs over the page. Their values live in the document (doc.forms). */
  async buildFields(sheet) {
    if (sheet.fieldsFor === sheet.look) return;
    sheet.fieldsFor = sheet.look;
    const look = sheet.look;
    const annotations = await sheet.pdfPage.getAnnotations();
    if (sheet.look !== look) return;
    const src = sheet.page.src;
    const values = () => this.doc.forms[src] || {};
    const inputs = [];
    for (const a of annotations) {
      const [x1, y1] = sheet.view.convertToViewportPoint(a.rect[0], a.rect[1]);
      const [x2, y2] = sheet.view.convertToViewportPoint(a.rect[2], a.rect[3]);
      const box = { left: `${Math.min(x1, x2)}px`, top: `${Math.min(y1, y2)}px`, width: `${Math.abs(x2 - x1)}px`, height: `${Math.abs(y2 - y1)}px` };
      // A note already in the file: pdf.js does not draw it, so it shows here, its text on hover.
      if (a.annotationType === 1) {
        const text = a.contentsObj?.str || '';
        inputs.push(h('div', {
          class: 'pdf-note', title: text || ' ', style: { ...box, width: `${20 * this.scale}px`, height: `${20 * this.scale}px` },
        }, icon('note')));
        continue;
      }
      if (a.annotationType !== 20 || !a.fieldName || a.hidden) continue;
      const fontSize = `${Math.max(8, Math.min(Math.abs(y2 - y1) * 0.7, 14 * this.zoom))}px`;
      const stored = values()[a.fieldName];
      let input = null;
      if (a.fieldType === 'Tx') {
        input = a.multiLine ? h('textarea', { class: 'field-input' }) : h('input', { class: 'field-input', type: a.password ? 'password' : 'text' });
        input.value = stored ?? (typeof a.fieldValue === 'string' ? a.fieldValue : '');
        if (a.maxLen) input.maxLength = a.maxLen;
        input.addEventListener('change', () => this.doc.setField(src, a.fieldName, input.value));
      } else if (a.fieldType === 'Btn' && a.checkBox) {
        input = h('input', { class: 'field-input', type: 'checkbox' });
        input.checked = stored ?? (Boolean(a.fieldValue) && a.fieldValue !== 'Off');
        input.addEventListener('change', () => this.doc.setField(src, a.fieldName, input.checked));
      } else if (a.fieldType === 'Btn' && a.radioButton) {
        input = h('input', { class: 'field-input', type: 'radio', name: `${sheet.key}:${a.fieldName}` });
        input.checked = (stored ?? a.fieldValue) === a.buttonValue;
        input.addEventListener('change', () => {
          if (input.checked) this.doc.setField(src, a.fieldName, a.buttonValue);
        });
      } else if (a.fieldType === 'Ch') {
        input = h('select', { class: 'field-input' }, ...(a.options || []).map((option) => h('option', { value: option.exportValue }, option.displayValue)));
        const current = stored ?? (Array.isArray(a.fieldValue) ? a.fieldValue[0] : a.fieldValue);
        input.value = current ?? '';
        input.addEventListener('change', () => this.doc.setField(src, a.fieldName, input.value));
      }
      if (!input) continue;
      input.disabled = Boolean(a.readOnly);
      input.dataset.field = a.fieldName;
      Object.assign(input.style, box, { fontSize });
      inputs.push(input);
    }
    sheet.fields.replaceChildren(...inputs);
  }

  /** Values changed by undo or redo show in the fields already drawn. */
  refreshFields() {
    for (const sheet of this.sheets.values()) sheet.fieldsFor = '';
    for (const sheet of this.sheets.values()) if (sheet.drawn) this.buildFields(sheet);
  }

  /** The annotations of a sheet, the one being drawn, and the selection. */
  paintMarks(sheet, draft = null, skip = -1) {
    if (!sheet.view) return;
    const [a, b, c, d, e, f] = sheet.view.transform;
    const group = svg('g', { transform: `matrix(${a},${b},${c},${d},${e},${f})` });
    sheet.page.annots.forEach((annot, i) => {
      // The one being moved or typed is drawn as the draft instead.
      const mark = i === skip ? null : markOf(annot, i);
      if (mark) group.append(mark);
    });
    if (draft) group.append(markOf(draft, skip));
    const selected = this.app.tools?.selection;
    if (selected?.key === sheet.key && sheet.page.annots[selected.index]) {
      group.append(selectionOf(draft && skip === selected.index ? draft : sheet.page.annots[selected.index], this.scale));
    }
    sheet.marks.replaceChildren(group);
  }

  /** The matches of the search on a sheet. */
  paintFinds(sheet) {
    if (!sheet.view) return;
    const shapes = this.app.find?.marksFor(sheet.key) || [];
    if (!shapes.length) {
      sheet.finds.replaceChildren();
      return;
    }
    const [a, b, c, d, e, f] = sheet.view.transform;
    sheet.finds.replaceChildren(svg('g', { transform: `matrix(${a},${b},${c},${d},${e},${f})` }, ...shapes));
  }

  paintAllFinds() {
    for (const sheet of this.sheets.values()) this.paintFinds(sheet);
  }

  /** Scrolls so that a match (outlines in PDF coordinates of the page of `key`) is well in view. */
  scrollToOutline(key, outlines) {
    const sheet = this.sheets.get(key);
    if (!sheet?.view) return;
    const points = outlines.flat().map(([x, y]) => sheet.view.convertToViewportPoint(x, y));
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    const top = sheet.el.offsetTop + Math.min(...ys);
    const left = sheet.el.offsetLeft + Math.min(...xs);
    const right = sheet.el.offsetLeft + Math.max(...xs);
    const view = this.root;
    if (top < view.scrollTop + 40 || top > view.scrollTop + view.clientHeight - 80) view.scrollTop = top - view.clientHeight / 3;
    if (left < view.scrollLeft || right > view.scrollLeft + view.clientWidth) view.scrollLeft = Math.max(0, left - 40);
  }

  /** After a change of annotations: each sheet takes its page as it is now. */
  paintAllMarks() {
    for (const page of this.doc.pages) {
      const sheet = this.sheets.get(page.key);
      if (!sheet) continue;
      sheet.page = page;
      this.paintMarks(sheet);
    }
  }

  /** A point of the pointer on a sheet, in the PDF coordinates of its page. */
  pointer(event, sheet) {
    const box = sheet.marks.getBoundingClientRect();
    return sheet.view.convertToPdfPoint(event.clientX - box.left, event.clientY - box.top);
  }

  /** CSS pixels on the sheet for a PDF point. */
  screenPoint(sheet, x, y) {
    return sheet.view.convertToViewportPoint(x, y);
  }

  fitZoom(pages = this.doc.pages, pdfPages = null) {
    const widths = pages.map((page, i) => {
      const pdfPage = pdfPages?.[i] || this.sheets.get(page.key)?.pdfPage;
      if (!pdfPage) return 0;
      return pdfPage.getViewport({ scale: 1, rotation: (pdfPage.rotate + page.rotate) % 360 }).width;
    });
    const widest = Math.max(1, ...widths);
    const room = Math.max(200, this.root.clientWidth - 2 * SIDE - 14);
    return Math.max(MIN_ZOOM, Math.min(FIT_MAX, room / (widest * PX_PER_PT)));
  }

  fit() {
    this.fitWidth = true;
    const zoom = this.fitZoom();
    if (Math.abs(zoom - this.zoom) < 0.002) return;
    this.applyZoom(zoom);
  }

  /** `around` (a pointer event) stays under the pointer; otherwise the top of the view stays. */
  setZoom(zoom, around = null) {
    this.fitWidth = false;
    this.applyZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom)), around);
  }

  applyZoom(zoom, around = null) {
    const box = this.root.getBoundingClientRect();
    const px = around ? around.clientX - box.left : this.root.clientWidth / 2;
    const py = around ? around.clientY - box.top : 0;
    const ratio = zoom / this.zoom;
    const left = (this.root.scrollLeft + px) * ratio - px;
    const top = (this.root.scrollTop + py) * ratio - py;
    this.zoom = zoom;
    for (const sheet of this.sheets.values()) if (sheet.pdfPage) this.place(sheet, sheet.page, sheet.pdfPage);
    this.root.scrollLeft = left;
    this.root.scrollTop = top;
    for (const sheet of this.sheets.values()) if (sheet.visible) this.draw(sheet);
    this.app.refreshStatus();
  }

  /** The page whose sheet fills most of the top half of the view. */
  findCurrent() {
    const top = this.root.getBoundingClientRect().top + this.root.clientHeight * 0.35;
    let best = null;
    for (const el of this.column.children) {
      const box = el.getBoundingClientRect();
      if (box.top <= top) best = el;
      else break;
    }
    const key = (best || this.column.firstElementChild)?.dataset.key || null;
    if (key === this.current) return;
    this.current = key;
    this.app.currentChanged(key);
  }

  scrollTo(key, smooth = false) {
    const sheet = this.sheets.get(key);
    if (!sheet) return;
    this.root.scrollTo({ top: sheet.el.offsetTop - 16, behavior: smooth ? 'smooth' : 'auto' });
  }

  /** Index of the current page, for Page up / Page down. */
  currentIndex() {
    return Math.max(0, this.doc.pages.findIndex((page) => page.key === this.current));
  }

  clear() {
    this.generation += 1;
    for (const sheet of this.sheets.values()) {
      sheet.task?.cancel();
      this.observer.unobserve(sheet.el);
    }
    this.sheets.clear();
    this.column.replaceChildren();
    this.current = null;
  }
}
