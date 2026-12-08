// The tools that draw on the pages, the bar that picks them with their colour and size, and the
// selection of one annotation (move, resize, change, delete).
import { h, button, remember, store, toast } from './dom.js';
import { dropdown } from './menu.js';
import { askText } from './dialogs.js';
import { t } from './i18n.js';
import { changeAnnots, moveAnnot, normRect } from '/shared/docModel.mjs';
import { FONT_FAMILIES } from './marks.js';
import { drawSignature } from './signature.js';

export const TOOLS = [
  { id: 'select', icon: 'cursor', key: 'V' },
  { id: 'text', icon: 'text', key: 'T' },
  { id: 'highlight', icon: 'highlight', key: 'H' },
  { id: 'pen', icon: 'pen', key: 'D' },
  { id: 'rect', icon: 'square', key: 'R' },
  { id: 'ellipse', icon: 'circle', key: 'E' },
  { id: 'line', icon: 'line', key: 'L' },
  { id: 'arrow', icon: 'arrow', key: 'A' },
  { id: 'note', icon: 'note', key: 'N' },
  { id: 'signature', icon: 'signature', key: 'S' },
];
const COLORS = ['#111111', '#d32f2f', '#1e56c8', '#1b8a3a', '#ffd400', '#ff6fb5', '#ffffff'];
const WIDTHS = [1, 2, 3, 5, 8];
const SIZES = [8, 10, 12, 14, 16, 18, 24, 32, 48];
const DEFAULTS = {
  colors: { text: '#111111', highlight: '#ffd400', pen: '#1e56c8', rect: '#d32f2f', ellipse: '#d32f2f', line: '#d32f2f', arrow: '#d32f2f', note: '#ffd400' },
  width: 2,
  size: 14,
  font: 'helvetica',
  signature: 0,
};
const MIN_SHAPE = 2; // Points: a click without a drag draws nothing.
const SIGNATURE_WIDTH = 160;
const NUDGE = 1;

export class Tools {
  constructor(app) {
    this.app = app;
    this.tool = 'select';
    this.selection = null; // { key, index } of the selected annotation.
    this.prefs = { ...DEFAULTS, ...remember('pageforge.tools', {}) };
    this.prefs.colors = { ...DEFAULTS.colors, ...this.prefs.colors };
    this.el = h('div', { class: 'tool-group' });
    this.options = h('div', { class: 'tool-options' });
    this.render();
  }

  save() {
    store('pageforge.tools', this.prefs);
  }

  get doc() {
    return this.app.doc;
  }

  get view() {
    return this.app.view;
  }

  setTool(id) {
    this.commitText();
    this.tool = id;
    if (id !== 'select') this.select(null);
    document.body.dataset.tool = id;
    this.render();
  }

  /** The selected annotation, with its page. */
  selected() {
    if (!this.selection) return null;
    const page = this.doc.pages.find((item) => item.key === this.selection.key);
    const annot = page?.annots[this.selection.index];
    return annot ? { page, annot } : null;
  }

  select(key, index = 0) {
    this.selection = key ? { key, index } : null;
    this.view.paintAllMarks();
    this.render();
  }

  /** What the colour and size apply to: the selected annotation, or the tool. */
  kind() {
    return this.selected()?.annot.type || this.tool;
  }

  render() {
    const kind = this.kind();
    this.el.replaceChildren(...TOOLS.map((tool) => button({
      icon: tool.icon,
      title: `${t(`tool.${tool.id}`)} (${tool.key})`,
      class: `ghost ${this.tool === tool.id ? 'active' : ''}`,
      'data-tool': tool.id,
      'aria-pressed': String(this.tool === tool.id),
      onClick: () => this.setTool(tool.id),
    })));
    const parts = [];
    const selected = this.selected();
    const color = selected?.annot.color || this.prefs.colors[kind];
    if (color && kind !== 'image' && kind !== 'signature') {
      parts.push(h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': t('tool.color') }, ...COLORS.map((value) => h('button', {
        class: `swatch ${value === color ? 'active' : ''}`,
        role: 'radio',
        'aria-checked': String(value === color),
        title: t('tool.color'),
        style: { '--swatch': value },
        'data-color': value,
        onClick: () => this.setPref('color', value),
      }))));
    }
    if (['pen', 'rect', 'ellipse', 'line', 'arrow'].includes(kind)) {
      parts.push(dropdown({
        class: 'width-pick',
        title: t('tool.width'),
        value: selected?.annot.width || this.prefs.width,
        options: WIDTHS.map((value) => ({ value, label: t('tool.points', { n: value }) })),
        onChange: (value) => this.setPref('width', Number(value)),
      }));
    }
    if (kind === 'text') {
      parts.push(dropdown({
        class: 'font-pick',
        title: t('tool.font'),
        value: selected?.annot.font || this.prefs.font,
        options: Object.keys(FONT_FAMILIES).map((value) => ({ value, label: t(`font.${value}`) })),
        onChange: (value) => this.setPref('font', value),
      }), dropdown({
        class: 'size-pick',
        title: t('tool.size'),
        value: selected?.annot.size || this.prefs.size,
        options: SIZES.map((value) => ({ value, label: String(value) })),
        onChange: (value) => this.setPref('size', Number(value)),
      }));
    }
    if (this.tool === 'signature') {
      const saved = this.app.state.signatures || [];
      parts.push(...saved.map((data, i) => h('button', {
        class: `signature-pick ${i === this.prefs.signature ? 'active' : ''}`,
        title: t('signature.use'),
        onClick: () => {
          this.prefs.signature = i;
          this.save();
          this.render();
        },
      }, h('img', { src: data, alt: '' }))),
      button({ icon: 'plus', label: t('signature.new'), class: 'ghost', onClick: () => this.newSignature() }));
    }
    if (selected) {
      parts.push(button({ icon: 'trash', title: t('tool.deleteMark'), class: 'ghost', onClick: () => this.deleteSelection() }));
    }
    this.options.replaceChildren(...parts);
  }

  /** A colour or a size: for the tool from now on, and for the selected annotation at once. */
  setPref(name, value) {
    const kind = this.kind();
    if (name === 'color') this.prefs.colors[kind] = value;
    else this.prefs[name] = value;
    this.save();
    const selected = this.selected();
    if (selected) this.updateSelected({ [name]: value });
    this.render();
  }

  updateSelected(patch) {
    const { key, index } = this.selection;
    this.doc.change('annots', () => {
      this.doc.pages = changeAnnots(this.doc.pages, key, (annots) => annots.map((annot, i) => (i === index ? { ...annot, ...patch } : annot)));
    });
  }

  deleteSelection() {
    if (!this.selected()) return false;
    const { key, index } = this.selection;
    this.selection = null;
    this.doc.change('annots', () => {
      this.doc.pages = changeAnnots(this.doc.pages, key, (annots) => annots.filter((_, i) => i !== index));
    });
    this.render();
    return true;
  }

  nudge(dx, dy) {
    const selected = this.selected();
    if (!selected) return false;
    const { key, index } = this.selection;
    this.doc.change('annots', () => {
      this.doc.pages = changeAnnots(this.doc.pages, key, (annots) => annots.map((annot, i) => (i === index ? moveAnnot(annot, dx * NUDGE, dy * NUDGE) : annot)));
    });
    return true;
  }

  add(sheet, annot, { selectIt = false } = {}) {
    const index = sheet.page.annots.length;
    this.doc.change('annots', () => {
      this.doc.pages = changeAnnots(this.doc.pages, sheet.key, (annots) => [...annots, annot]);
    });
    if (selectIt) this.select(sheet.key, index);
  }

  /** A drag on the page: `move(x, y)` while it lasts, `end(x, y)` when it ends, in PDF points. */
  drag(event, sheet, { move, end }) {
    const target = event.currentTarget;
    target.setPointerCapture?.(event.pointerId);
    const onMove = (next) => move(...this.view.pointer(next, sheet));
    const onUp = (next) => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      end(...this.view.pointer(next, sheet));
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  }

  pointerDown(event, sheet) {
    if (event.button !== 0 || event.target.closest('.field-input, .text-editor')) return;
    if (this.textEditor) {
      this.commitText();
      if (this.tool === 'text') return;
    }
    const [x, y] = this.view.pointer(event, sheet);
    const color = this.prefs.colors[this.tool];
    const width = this.prefs.width;
    this.app.pageClicked(sheet.key);
    switch (this.tool) {
      case 'select':
        this.selectDown(event, sheet, x, y);
        break;
      case 'highlight':
      case 'rect':
      case 'ellipse': {
        event.preventDefault();
        const draft = (mx, my) => ({ type: this.tool, rect: normRect([x, y, mx, my]), color, width });
        this.drag(event, sheet, {
          move: (mx, my) => this.view.paintMarks(sheet, draft(mx, my)),
          end: (mx, my) => {
            const shape = draft(mx, my);
            const [l, b, r, top] = shape.rect;
            if (r - l < MIN_SHAPE && top - b < MIN_SHAPE) this.view.paintMarks(sheet);
            else this.add(sheet, shape);
          },
        });
        break;
      }
      case 'line':
      case 'arrow': {
        event.preventDefault();
        const draft = (mx, my) => ({ type: this.tool, x1: x, y1: y, x2: mx, y2: my, color, width });
        this.drag(event, sheet, {
          move: (mx, my) => this.view.paintMarks(sheet, draft(mx, my)),
          end: (mx, my) => {
            if (Math.hypot(mx - x, my - y) < MIN_SHAPE) this.view.paintMarks(sheet);
            else this.add(sheet, draft(mx, my));
          },
        });
        break;
      }
      case 'pen': {
        event.preventDefault();
        const points = [[x, y]];
        const step = 1.5 / this.view.scale;
        this.drag(event, sheet, {
          move: (mx, my) => {
            const [lx, ly] = points[points.length - 1];
            if (Math.hypot(mx - lx, my - ly) < step) return;
            points.push([mx, my]);
            this.view.paintMarks(sheet, { type: 'ink', points, color, width });
          },
          end: () => {
            if (points.length < 2) this.view.paintMarks(sheet);
            else this.add(sheet, { type: 'ink', points: points.map(([px, py]) => [round(px), round(py)]), color, width });
          },
        });
        break;
      }
      case 'text': {
        event.preventDefault();
        const rot = sheet.rotation;
        const size = this.prefs.size;
        const angle = (rot * Math.PI) / 180;
        // The click is the top left of the text; its first line stands one size lower.
        this.openText(sheet, {
          type: 'text', x: x + size * Math.sin(angle), y: y - size * Math.cos(angle), size, color, font: this.prefs.font, rot, text: '',
        }, -1);
        break;
      }
      case 'note':
        event.preventDefault();
        this.addNote(sheet, x, y, color);
        break;
      case 'signature':
        event.preventDefault();
        this.placeSignature(sheet, x, y);
        break;
      default:
    }
  }

  selectDown(event, sheet, x, y) {
    const handle = event.target.closest('.handle');
    const markEl = event.target.closest('.mark');
    if (handle && this.selection?.key === sheet.key) {
      event.preventDefault();
      const index = this.selection.index;
      const annot = sheet.page.annots[index];
      const [l, , , top] = normRect(annot.rect);
      const ratio = annot.type === 'image' ? (annot.rect[2] - annot.rect[0]) / (annot.rect[3] - annot.rect[1]) : 0;
      const resized = (mx, my) => {
        const right = Math.max(l + MIN_SHAPE, mx);
        const bottom = ratio ? top - (right - l) / ratio : Math.min(top - MIN_SHAPE, my);
        return { ...annot, rect: [l, bottom, right, top] };
      };
      this.drag(event, sheet, {
        move: (mx, my) => this.view.paintMarks(sheet, resized(mx, my), index),
        end: (mx, my) => this.replace(sheet, index, resized(mx, my)),
      });
      return;
    }
    if (!markEl) {
      if (this.selection) this.select(null);
      return;
    }
    event.preventDefault();
    const index = Number(markEl.dataset.index);
    this.select(sheet.key, index);
    const annot = sheet.page.annots[index];
    let moved = false;
    this.drag(event, sheet, {
      move: (mx, my) => {
        moved = moved || Math.hypot(mx - x, my - y) * this.view.scale > 2;
        if (moved) this.view.paintMarks(sheet, moveAnnot(annot, mx - x, my - y), index);
      },
      end: (mx, my) => {
        if (moved) this.replace(sheet, index, moveAnnot(annot, round(mx - x), round(my - y)));
      },
    });
  }

  replace(sheet, index, annot) {
    this.doc.change('annots', () => {
      this.doc.pages = changeAnnots(this.doc.pages, sheet.key, (annots) => annots.map((item, i) => (i === index ? annot : item)));
    });
  }

  doubleClick(event, sheet) {
    if (this.tool !== 'select') return;
    const markEl = event.target.closest('.mark');
    if (!markEl) return;
    const index = Number(markEl.dataset.index);
    const annot = sheet.page.annots[index];
    if (annot?.type === 'text') this.openText(sheet, annot, index);
    else if (annot?.type === 'note') this.editNote(sheet, index);
  }

  /** A box to type in, where the text will be; `index` is -1 for a new text. */
  openText(sheet, annot, index) {
    this.commitText();
    const angle = ((annot.rot || 0) * Math.PI) / 180;
    const [sx, sy] = this.view.screenPoint(sheet, annot.x - annot.size * Math.sin(angle), annot.y + annot.size * Math.cos(angle));
    const area = h('textarea', {
      class: 'text-editor',
      spellcheck: 'true',
      style: {
        left: `${sx}px`, top: `${sy}px`, color: annot.color, 'font-size': `${annot.size * this.view.scale}px`,
        'font-family': FONT_FAMILIES[annot.font] || FONT_FAMILIES.helvetica,
      },
    });
    area.value = annot.text;
    area.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') this.commitText(true);
      else if (event.key === 'Enter' && event.ctrlKey) this.commitText();
    });
    area.addEventListener('blur', () => this.commitText());
    sheet.el.append(area);
    this.textEditor = { area, sheet, annot, index };
    this.view.paintMarks(sheet, null, index);
    requestAnimationFrame(() => area.focus());
  }

  commitText(cancel = false) {
    const editing = this.textEditor;
    if (!editing) return;
    this.textEditor = null;
    const { area, sheet, annot, index } = editing;
    const text = area.value.replace(/\s+$/, '');
    area.remove();
    if (cancel || text === annot.text) {
      this.view.paintMarks(sheet);
      return;
    }
    if (index < 0) {
      if (text) this.add(sheet, { ...annot, text, x: round(annot.x), y: round(annot.y) });
      else this.view.paintMarks(sheet);
      return;
    }
    if (text) this.replace(sheet, index, { ...annot, text });
    else {
      this.selection = { key: sheet.key, index };
      this.deleteSelection();
    }
  }

  async addNote(sheet, x, y, color) {
    const text = await askText({ title: t('tool.note'), text: t('note.text'), multiline: true, symbol: 'note', action: t('note.add') });
    if (!text?.trim()) return;
    this.add(sheet, { type: 'note', x: round(x), y: round(y + 20), text: text.trim(), color });
  }

  async editNote(sheet, index) {
    const annot = sheet.page.annots[index];
    const text = await askText({ title: t('tool.note'), text: t('note.text'), value: annot.text, multiline: true, symbol: 'note' });
    if (text === null) return;
    if (!text.trim()) {
      this.selection = { key: sheet.key, index };
      this.deleteSelection();
      return;
    }
    this.replace(sheet, index, { ...annot, text: text.trim() });
  }

  async newSignature() {
    const data = await drawSignature();
    if (!data) return null;
    const { ok } = await this.app.call('addSignature', data);
    if (!ok) return null;
    this.prefs.signature = 0;
    this.save();
    return data;
  }

  async placeSignature(sheet, x, y) {
    const saved = this.app.state.signatures || [];
    const data = saved[this.prefs.signature] || saved[0] || await this.newSignature();
    if (!data) return;
    const image = new Image();
    image.src = data;
    try {
      await image.decode();
    } catch {
      toast(t('signature.bad'), 'error');
      return;
    }
    const width = SIGNATURE_WIDTH;
    const height = (width * image.naturalHeight) / Math.max(1, image.naturalWidth);
    this.add(sheet, { type: 'image', rect: [round(x - width / 2), round(y - height / 2), round(x + width / 2), round(y + height / 2)], data }, { selectIt: false });
    // Placed once: the selection tool then moves or resizes it.
    this.setTool('select');
    this.select(sheet.key, this.doc.pages.find((page) => page.key === sheet.key).annots.length - 1);
  }

  /** Keys of the tools; true when the key was used. */
  key(event) {
    if (event.ctrlKey || event.altKey || event.metaKey) return false;
    if (event.key === 'Escape') {
      if (this.selection) this.select(null);
      else if (this.tool !== 'select') this.setTool('select');
      else return false;
      return true;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && this.selection) return this.deleteSelection();
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (arrows[event.key] && this.selection) {
      const [dx, dy] = arrows[event.key].map((n) => n * (event.shiftKey ? 10 : 1));
      return this.nudge(dx, dy);
    }
    const tool = TOOLS.find((item) => item.key === event.key.toUpperCase());
    if (!tool || event.shiftKey) return false;
    this.setTool(tool.id);
    return true;
  }
}

const round = (n) => Math.round(n * 100) / 100;

