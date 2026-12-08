// The pages in small on the left: a click goes to a page, Ctrl and Shift select several, a drag moves
// them, files dropped from the Explorer go in where they are dropped, and a right click shows what can
// be done with the pages selected.
import { h } from './dom.js';
import { drawPage } from './pdfjs.js';
import { showMenu } from './menu.js';
import { svg, markOf } from './marks.js';
import { t } from './i18n.js';

const THUMB = 116; // Width of a page in CSS pixels.
const DRAG_TYPE = 'application/x-pageforge-pages';

export class Rail {
  constructor(root, app) {
    this.root = root;
    this.app = app;
    this.doc = app.doc;
    this.thumbs = new Map();
    this.anchor = null; // The page a Shift click selects from.
    this.list = h('div', { class: 'thumbs', tabindex: 0, role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': t('rail.pages') });
    this.marker = h('div', { class: 'drop-marker', hidden: true });
    this.root.append(this.list, this.marker);
    this.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) this.draw(entry.target.thumb);
    }, { root: this.root, rootMargin: '400px 0px' });
    this.list.addEventListener('keydown', (event) => this.key(event));
    this.root.addEventListener('dragover', (event) => this.dragOver(event));
    this.root.addEventListener('dragleave', (event) => {
      if (!this.root.contains(event.relatedTarget)) this.marker.hidden = true;
    });
    this.root.addEventListener('drop', (event) => this.drop(event));
  }

  render() {
    const keep = new Set(this.doc.pages.map((page) => page.key));
    for (const [key, thumb] of this.thumbs) {
      if (keep.has(key)) continue;
      this.observer.unobserve(thumb.el);
      thumb.el.remove();
      this.thumbs.delete(key);
    }
    this.doc.pages.forEach((page, i) => {
      let thumb = this.thumbs.get(page.key);
      if (!thumb) {
        thumb = this.make(page.key);
        this.thumbs.set(page.key, thumb);
      }
      thumb.page = page;
      thumb.number.textContent = String(i + 1);
      this.paintMarks(thumb);
      const look = `${page.src}:${page.index}:${page.rotate}`;
      if (thumb.look !== look) {
        thumb.look = look;
        thumb.drawn = '';
        if (thumb.seen) this.draw(thumb);
      }
      if (this.list.children[i] !== thumb.el) this.list.insertBefore(thumb.el, this.list.children[i] || null);
    });
    this.paintSelection();
  }

  make(key) {
    const canvas = h('canvas');
    const number = h('span', { class: 'thumb-number' });
    const el = h('div', {
      class: 'thumb', role: 'option', draggable: 'true', 'data-key': key,
      onClick: (event) => this.click(event, key),
      onContextmenu: (event) => {
        event.preventDefault();
        if (!this.doc.selected.has(key)) this.selectOnly(key);
        this.menu(event.clientX, event.clientY);
      },
      onDragstart: (event) => {
        if (!this.doc.selected.has(key)) this.selectOnly(key);
        event.dataTransfer.setData(DRAG_TYPE, '1');
        event.dataTransfer.effectAllowed = 'move';
      },
      onDragend: () => {
        this.marker.hidden = true;
      },
    }, h('div', { class: 'thumb-page' }, canvas), number);
    const marks = svg('svg', { class: 'thumb-marks' });
    el.firstChild.append(marks);
    const thumb = { key, el, canvas, marks, number, drawn: '', seen: false };
    el.thumb = thumb;
    this.observer.observe(el);
    return thumb;
  }

  async draw(thumb) {
    thumb.seen = true;
    if (thumb.drawn === thumb.look || thumb.drawing === thumb.look) return;
    const look = thumb.look;
    thumb.drawing = look;
    try {
      const pdfPage = await this.doc.pdfPage(thumb.page);
      const rotation = (pdfPage.rotate + thumb.page.rotate) % 360;
      const width = pdfPage.getViewport({ scale: 1, rotation }).width;
      const canvas = document.createElement('canvas');
      await drawPage(pdfPage, canvas, { scale: THUMB / width, rotation }).promise;
      if (thumb.look !== look) return;
      thumb.canvas.replaceWith(canvas);
      thumb.canvas = canvas;
      thumb.drawn = look;
      thumb.view = pdfPage.getViewport({ scale: THUMB / width, rotation });
      this.paintMarks(thumb);
    } catch (error) {
      if (error?.name !== 'RenderingCancelledException') console.error('Cannot draw a thumbnail:', error?.message || error);
    } finally {
      if (thumb.drawing === look) thumb.drawing = '';
    }
  }

  /** The annotations of a page over its picture, as on the big page. */
  paintMarks(thumb) {
    if (!thumb.view || !thumb.page) return;
    const { width, height, transform } = thumb.view;
    thumb.marks.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const group = svg('g', { transform: `matrix(${transform.join(',')})` });
    thumb.page.annots.forEach((annot, i) => {
      const mark = markOf(annot, i);
      if (mark) group.append(mark);
    });
    thumb.marks.replaceChildren(group);
  }

  paintSelection() {
    for (const [key, thumb] of this.thumbs) {
      thumb.el.classList.toggle('selected', this.doc.selected.has(key));
      thumb.el.setAttribute('aria-selected', String(this.doc.selected.has(key)));
      thumb.el.classList.toggle('current', key === this.app.view.current);
    }
  }

  /** The current page shows in the list, kept in view. */
  showCurrent(key) {
    this.paintSelection();
    const thumb = this.thumbs.get(key);
    if (!thumb) return;
    const box = thumb.el.getBoundingClientRect();
    const area = this.root.getBoundingClientRect();
    if (box.top < area.top || box.bottom > area.bottom) thumb.el.scrollIntoView({ block: 'nearest' });
  }

  selectOnly(key) {
    this.doc.selected = new Set([key]);
    this.anchor = key;
    this.doc.emit('select');
  }

  click(event, key) {
    const keys = this.doc.pages.map((page) => page.key);
    if (event.shiftKey && this.anchor && keys.includes(this.anchor)) {
      const [a, b] = [keys.indexOf(this.anchor), keys.indexOf(key)].sort((x, y) => x - y);
      this.doc.selected = new Set(keys.slice(a, b + 1));
      this.doc.emit('select');
    } else if (event.ctrlKey) {
      const selected = new Set(this.doc.selected);
      if (selected.has(key)) selected.delete(key);
      else selected.add(key);
      this.doc.selected = selected;
      this.anchor = key;
      this.doc.emit('select');
    } else {
      this.selectOnly(key);
      this.app.view.scrollTo(key);
    }
    this.list.focus({ preventScroll: true });
  }

  menu(x, y) {
    const count = this.doc.selected.size;
    const app = this.app;
    showMenu({
      x,
      y,
      title: t('rail.selected', { count }),
      items: [
        { icon: 'rotateLeft', label: t('pages.rotateLeft'), run: () => app.rotate(-90) },
        { icon: 'rotateRight', label: t('pages.rotateRight'), run: () => app.rotate(90) },
        { icon: 'duplicate', label: t('pages.duplicate'), run: () => app.duplicate() },
        '-',
        { icon: 'filePlus', label: t('pages.insertAfter'), run: () => app.insertPicked() },
        { icon: 'extract', label: t('pages.extract'), run: () => app.output.extract() },
        { icon: 'image', label: t('pages.exportImages'), run: () => app.output.exportImages(true) },
        '-',
        { icon: 'trash', label: t('pages.delete'), danger: true, run: () => app.deletePages() },
      ],
    });
  }

  key(event) {
    const keys = this.doc.pages.map((page) => page.key);
    if (!keys.length) return;
    if (event.key === 'Delete') {
      event.preventDefault();
      this.app.deletePages();
    } else if (event.ctrlKey && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      this.doc.selected = new Set(keys);
      this.doc.emit('select');
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const at = keys.indexOf(this.anchor ?? this.app.view.current);
      const next = keys[Math.max(0, Math.min(keys.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))];
      this.selectOnly(next);
      this.app.view.scrollTo(next);
    } else return;
    event.stopPropagation();
  }

  /** Where a drop would go: the index before which the pages or files are put, and the marker there. */
  dropIndex(event) {
    const thumbs = [...this.list.children];
    let index = thumbs.length;
    for (const [i, el] of thumbs.entries()) {
      const box = el.getBoundingClientRect();
      if (event.clientY < box.top + box.height / 2) {
        index = i;
        break;
      }
    }
    const ref = thumbs[index] || thumbs[thumbs.length - 1];
    if (ref) {
      const box = ref.getBoundingClientRect();
      const area = this.root.getBoundingClientRect();
      const y = index < thumbs.length ? box.top - 5 : box.bottom + 4;
      this.marker.style.top = `${y - area.top + this.root.scrollTop}px`;
      this.marker.hidden = false;
    }
    return index;
  }

  dragOver(event) {
    const types = [...event.dataTransfer.types];
    if (!types.includes(DRAG_TYPE) && !types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = types.includes(DRAG_TYPE) ? 'move' : 'copy';
    this.dropIndex(event);
  }

  drop(event) {
    const types = [...event.dataTransfer.types];
    if (!types.includes(DRAG_TYPE) && !types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    const index = this.dropIndex(event);
    this.marker.hidden = true;
    if (types.includes(DRAG_TYPE)) this.app.movePages([...this.doc.selected], index);
    else this.app.insertPaths(window.bridge.pathsOf([...event.dataTransfer.files]), index);
  }
}
