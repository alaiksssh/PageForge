// Finding words in the document (Ctrl+F): a bar over the pages, every match marked on its page, the
// current one brighter. The text of each page is read once from pdf.js and kept until the document
// changes; pages that are pictures have no text to find.
import { h, button, icon } from './dom.js';
import { svg } from './marks.js';
import { t } from './i18n.js';
import { findInItems, pieceOutline, foldQuery } from '/shared/textFind.mjs';

const WAIT = 180; // Milliseconds after the last key before searching.

export class Find {
  constructor(app) {
    this.app = app;
    this.texts = new Map(); // "src:index" -> promise of the text items of that page.
    this.hits = []; // { key, outlines: [[x, y] x 4][] } in the order of the document.
    this.current = -1;
    this.query = '';
    this.run = 0;
    this.input = h('input', {
      class: 'field find-input',
      type: 'search',
      spellcheck: 'false',
      placeholder: t('find.placeholder'),
      'aria-label': t('find.title'),
      onInput: () => this.typed(),
      onKeydown: (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          this.step(event.shiftKey ? -1 : 1);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          this.close();
        }
      },
    });
    this.count = h('span', { class: 'find-count', 'aria-live': 'polite' });
    this.el = h('div', { class: 'find-bar', hidden: true, role: 'search' },
      icon('search'), this.input, this.count,
      button({ icon: 'caretUp', title: `${t('find.previous')} (${t('key.shift')}+${t('key.enter')})`, class: 'ghost find-previous', onClick: () => this.step(-1) }),
      button({ icon: 'caretDown', title: `${t('find.next')} (${t('key.enter')})`, class: 'ghost find-next', onClick: () => this.step(1) }),
      button({ icon: 'close', title: `${t('common.close')} (${t('key.escape')})`, class: 'ghost', onClick: () => this.close() }));
  }

  get isOpen() {
    return !this.el.hidden;
  }

  open() {
    if (!this.app.doc.isOpen) return;
    this.el.hidden = false;
    this.input.focus();
    this.input.select();
    if (this.input.value && foldQuery(this.input.value) !== this.query) this.search();
  }

  close() {
    this.el.hidden = true;
    this.run += 1;
    this.query = '';
    this.hits = [];
    this.current = -1;
    this.count.textContent = '';
    this.app.view.paintAllFinds();
    this.app.view.root.focus({ preventScroll: true });
  }

  typed() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.search(), WAIT);
  }

  /** The document changed: texts read before may belong to pages gone; matches are found again. */
  changed(what) {
    if (what === 'all') this.texts.clear();
    if (what === 'all' && !this.app.doc.isOpen) {
      if (this.isOpen) this.close();
      return;
    }
    if (this.isOpen && this.query && (what === 'all' || what === 'pages')) this.search({ keepPlace: true });
  }

  textOf(page) {
    const id = `${page.src}:${page.index}`;
    if (!this.texts.has(id)) {
      this.texts.set(id, this.app.doc.pdfPage(page)
        .then((pdfPage) => pdfPage.getTextContent())
        .then((content) => content.items)
        .catch(() => []));
    }
    return this.texts.get(id);
  }

  /** Every match in the document; the first one from the page in view is shown. */
  async search({ keepPlace = false } = {}) {
    const run = ++this.run;
    const query = this.input.value;
    this.query = foldQuery(query);
    const before = this.hits[this.current];
    this.hits = [];
    this.current = -1;
    if (!this.query) {
      this.count.textContent = '';
      this.el.classList.remove('none');
      this.app.view.paintAllFinds();
      return;
    }
    this.count.textContent = '…';
    const pages = this.app.doc.pages;
    const hits = [];
    for (const page of pages) {
      const items = await this.textOf(page);
      if (run !== this.run) return;
      for (const pieces of findInItems(items, query)) {
        hits.push({ key: page.key, outlines: pieces.map(({ item, from, to }) => pieceOutline(items[item], from, to)) });
      }
    }
    this.hits = hits;
    if (!hits.length) {
      this.count.textContent = t('find.none');
      this.el.classList.add('none');
      this.app.view.paintAllFinds();
      return;
    }
    this.el.classList.remove('none');
    // After a change of pages the same match stays current; else the first from the page in view.
    let index = keepPlace && before ? hits.findIndex((hit) => hit.key === before.key) : -1;
    if (index < 0) {
      const order = new Map(pages.map((page, i) => [page.key, i]));
      const here = this.app.view.currentIndex();
      index = Math.max(0, hits.findIndex((hit) => order.get(hit.key) >= here));
    }
    this.show(index, !keepPlace);
  }

  step(delta) {
    if (!this.hits.length) {
      if (this.input.value.trim()) this.search();
      return;
    }
    this.show((this.current + delta + this.hits.length) % this.hits.length, true);
  }

  show(index, scroll) {
    this.current = index;
    this.count.textContent = t('find.count', { n: index + 1, count: this.hits.length });
    this.app.view.paintAllFinds();
    if (scroll) this.app.view.scrollToOutline(this.hits[index].key, this.hits[index].outlines);
  }

  /** The marks of the matches of one page, as SVG in PDF coordinates (pages.js applies the transform). */
  marksFor(key) {
    const shapes = [];
    this.hits.forEach((hit, i) => {
      if (hit.key !== key) return;
      for (const outline of hit.outlines) {
        shapes.push(svg('polygon', { class: `find-hit${i === this.current ? ' current' : ''}`, points: outline.map((point) => point.join(',')).join(' ') }));
      }
    });
    return shapes;
  }
}
