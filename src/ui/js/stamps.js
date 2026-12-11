// "Numéros et filigrane": page numbers and a watermark put on every page, or on the pages selected,
// as text annotations (shared/stamps.mjs). They can be moved, changed or undone like any text;
// applying again replaces those of the same kind on the pages chosen.
import { h, button, remember, store } from './dom.js';
import { openDialog, dialogHead } from './dialogs.js';
import { dropdown } from './menu.js';
import { t } from './i18n.js';
import { FORMATS, POSITIONS, numberAnnot, numberLabel, watermarkAnnot, withoutStamps } from '/shared/stamps.mjs';

const PREFS = 'pageforge.stamps';
const WATERMARK_COLORS = [['#888888', 'stamps.grey'], ['#d32f2f', 'stamps.red'], ['#1e56c8', 'stamps.blue']];
const DEFAULTS = {
  numbers: true, format: 'pageOf', position: 'bottomCenter', start: 1, size: 10,
  watermark: false, text: '', color: '#888888', opacity: 25,
};

let measurer = null;
/** The width of a text in Helvetica (Arial has the same widths), in points. */
function measure(text, size) {
  measurer ??= document.createElement('canvas').getContext('2d');
  measurer.font = `${size}px Helvetica, Arial, sans-serif`;
  return measurer.measureText(text).width;
}

export class Stamps {
  constructor(app) {
    this.app = app;
  }

  get doc() {
    return this.app.doc;
  }

  /** The page as it shows, for shared/stamps.mjs. */
  async shape(page) {
    const pdfPage = await this.doc.pdfPage(page);
    const rotation = (pdfPage.rotate + page.rotate) % 360;
    const view = pdfPage.getViewport({ scale: 1, rotation });
    return { width: view.width, height: view.height, rotation, toPdf: (x, y) => view.convertToPdfPoint(x, y) };
  }

  open() {
    if (!this.doc.isOpen) return;
    const prefs = { ...DEFAULTS, text: t('stamps.defaultText'), ...remember(PREFS, {}) };
    const chosen = this.app.chosenPages();
    const several = this.doc.selected.size > 0;
    const numbers = h('input', { type: 'checkbox', checked: prefs.numbers, 'data-stamp': 'numbers' });
    const watermark = h('input', { type: 'checkbox', checked: prefs.watermark, 'data-stamp': 'watermark' });
    const format = dropdown({
      class: 'stamp-format', title: t('stamps.format'), value: prefs.format,
      options: FORMATS.map((value) => ({ value, label: this.label(value, 3, 12) })),
    });
    const position = dropdown({
      class: 'stamp-position', title: t('stamps.position'), value: prefs.position,
      options: POSITIONS.map((value) => ({ value, label: t(`stamps.${value}`) })),
    });
    const start = h('input', { class: 'field small', type: 'number', min: 0, max: 99999, value: prefs.start, 'data-stamp': 'start' });
    const size = dropdown({
      class: 'stamp-size', title: t('tool.size'), value: prefs.size,
      options: [8, 9, 10, 11, 12, 14].map((value) => ({ value, label: t('tool.points', { n: value }) })),
    });
    const text = h('input', { class: 'field', value: prefs.text, maxLength: 60, spellcheck: 'true', 'data-stamp': 'text' });
    const color = dropdown({
      class: 'stamp-color', title: t('tool.color'), value: prefs.color,
      options: WATERMARK_COLORS.map(([value, key]) => ({ value, label: t(key) })),
    });
    const opacity = dropdown({
      class: 'stamp-opacity', title: t('stamps.opacity'), value: prefs.opacity,
      options: [15, 25, 40, 60].map((value) => ({ value, label: `${value} %` })),
    });
    const which = dropdown({
      class: 'stamp-which', title: t('export.which'), value: several ? 'selected' : 'all',
      options: [
        { value: 'all', label: t('export.all', { count: this.doc.pages.length }) },
        ...(several ? [{ value: 'selected', label: t('export.selected', { count: chosen.length }) }] : []),
      ],
    });
    const error = h('p', { class: 'field-error', hidden: true });
    const has = this.doc.pages.some((page) => page.annots.some((annot) => annot.stamp));

    const apply = async () => {
      const values = {
        numbers: numbers.checked, format: format.value, position: position.value, start: Math.floor(Number(start.value)),
        size: Number(size.value), watermark: watermark.checked, text: text.value.trim(), color: color.value, opacity: Number(opacity.value),
      };
      const fail = (key) => {
        error.textContent = t(key);
        error.hidden = false;
      };
      if (!values.numbers && !values.watermark) return fail('stamps.nothing');
      if (values.numbers && !(values.start >= 0 && values.start <= 99999)) return fail('stamps.badStart');
      if (values.watermark && !values.text) return fail('stamps.noText');
      store(PREFS, values);
      dialog.close();
      await this.apply(values, which.value === 'selected' ? chosen : this.doc.pages);
      return undefined;
    };

    const dialog = openDialog(
      dialogHead({ title: t('stamps.title'), symbol: 'numbers' }),
      h('div', { class: 'stack' }, t('export.which'), which),
      h('label', { class: 'radio-row stamp-head' }, numbers, h('b', {}, t('stamps.numbers'))),
      h('div', { class: 'stamp-grid' },
        h('div', { class: 'stack' }, t('stamps.format'), format),
        h('div', { class: 'stack' }, t('stamps.position'), position),
        h('div', { class: 'stack' }, t('stamps.start'), start),
        h('div', { class: 'stack' }, t('tool.size'), size)),
      h('label', { class: 'radio-row stamp-head' }, watermark, h('b', {}, t('stamps.watermark'))),
      h('div', { class: 'stack' }, t('stamps.text'), text),
      h('div', { class: 'stamp-grid' },
        h('div', { class: 'stack' }, t('tool.color'), color),
        h('div', { class: 'stack' }, t('stamps.opacity'), opacity)),
      h('p', { class: 'settings-text' }, t('stamps.note')),
      error,
      h('div', { class: 'dialog-actions' },
        has && button({ icon: 'trash', label: t('stamps.remove'), class: 'ghost stamp-remove', onClick: () => {
          dialog.close();
          this.remove(which.value === 'selected' ? chosen : this.doc.pages);
        } }),
        h('span', { class: 'grow' }),
        button({ label: t('common.cancel'), onClick: () => dialog.close() }),
        button({ label: t('stamps.apply'), class: 'primary', onClick: apply })),
    );
    dialog.classList.add('stamps-dialog');
    text.addEventListener('focus', () => {
      watermark.checked = true;
    });
  }

  label(format, n, count) {
    return numberLabel(format, n, count, { page: t('stamps.fmtPage'), pageOf: t('stamps.fmtPageOf'), nOf: t('stamps.fmtNOf') });
  }

  /** Puts the stamps on `pages` (in the order of the document), in place of those of the same kind. */
  async apply(values, pages) {
    const shapes = new Map();
    for (const page of pages) shapes.set(page.key, await this.shape(page));
    const count = values.start + pages.length - 1;
    const order = new Map(pages.map((page, i) => [page.key, i]));
    this.doc.change('annots', () => {
      this.doc.pages = this.doc.pages.map((page) => {
        if (!order.has(page.key)) return page;
        const shape = shapes.get(page.key);
        let annots = page.annots;
        if (values.numbers) {
          const label = this.label(values.format, values.start + order.get(page.key), count);
          annots = [...withoutStamps(annots, 'number'), numberAnnot(shape, { label, size: values.size, position: values.position }, measure)];
        }
        if (values.watermark) {
          annots = [...withoutStamps(annots, 'watermark'),
            watermarkAnnot(shape, { text: values.text, color: values.color, opacity: values.opacity / 100 }, measure)];
        }
        return { ...page, annots };
      });
    });
    this.app.tools.select(null);
  }

  remove(pages) {
    const keys = new Set(pages.map((page) => page.key));
    if (!this.doc.pages.some((page) => keys.has(page.key) && page.annots.some((annot) => annot.stamp))) return;
    this.doc.change('annots', () => {
      this.doc.pages = this.doc.pages.map((page) => (keys.has(page.key)
        ? { ...page, annots: page.annots.filter((annot) => !annot.stamp) } : page));
    });
    this.app.tools.select(null);
  }
}
