// The open document: its sources (PDF files read once, with their pdf.js reader), its pages and form
// values (shared/docModel.mjs), the history of changes, and whether there is anything to save.
import * as PDFLib from '/vendor/pdf-lib/pdf-lib.esm.min.js';
import { openPdf } from './pdfjs.js';
import { History, sourcePages } from '/shared/docModel.mjs';
import { buildPdf, pictureToPdf } from '/shared/pdfWrite.mjs';

export { PDFLib };

let lastSource = 0;

/** A picture as JPEG or PNG bytes: other kinds (WebP, GIF, BMP) are drawn again as PNG first. */
async function pictureBytes(bytes, ext) {
  if (ext === 'jpg' || ext === 'jpeg') return { bytes, type: 'jpg' };
  if (ext === 'png') return { bytes, type: 'png' };
  const bitmap = await createImageBitmap(new Blob([bytes]));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: 'png' };
}

export class Doc {
  constructor({ askPassword }) {
    this.askPassword = askPassword;
    this.listeners = new Set();
    this.reset();
  }

  reset() {
    for (const source of this.sources || []) source.pdf?.loadingTask.destroy();
    this.sources = []; // { id, name, bytes, pdf, count, protected }
    this.pages = [];
    this.forms = {}; // Source id -> field name -> value.
    this.history = new History();
    this.file = null; // { path, dir, name, size, mtimeMs } of the PDF opened, once saved or read.
    this.title = '';
    this.selected = new Set(); // Keys of the selected pages.
    this.dirty = false;
    this.pageCache = new Map();
  }

  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** `what` says what changed: 'pages', 'annots', 'forms', 'select', 'file' or 'all'. */
  emit(what) {
    for (const listener of [...this.listeners]) listener(what);
  }

  get isOpen() {
    return this.pages.length > 0;
  }

  source(id) {
    return this.sources.find((source) => source.id === id);
  }

  /** The pdf.js page of a page of the document (cached: duplicated pages share it). */
  pdfPage(page) {
    const id = `${page.src}:${page.index}`;
    if (!this.pageCache.has(id)) this.pageCache.set(id, this.source(page.src).pdf.getPage(page.index + 1));
    return this.pageCache.get(id);
  }

  /** A file read by the bridge (PDF or picture) as a new source; its pages, not placed yet. */
  async addFile(read) {
    let bytes = read.bytes;
    if (read.ext !== 'pdf') {
      const picture = await pictureBytes(read.bytes, read.ext);
      bytes = await pictureToPdf(PDFLib, picture.bytes, picture.type);
    }
    // The password given is kept with the source: qpdf needs it to write the file without its protection.
    let password = '';
    const pdf = await openPdf(bytes, async (retry) => {
      const given = await this.askPassword(read.name, retry);
      if (given !== null) password = given;
      return given;
    });
    const id = `s${++lastSource}`;
    const source = { id, name: read.name, bytes, pdf, count: pdf.numPages, picture: read.ext !== 'pdf', password };
    this.sources.push(source);
    return sourcePages(id, pdf.numPages);
  }

  /** Opens a file as the document, in place of the one open. */
  async openFile(read) {
    // The document open stays as it is when the new file cannot be read.
    const before = this.sources;
    this.sources = [];
    let pages;
    try {
      pages = await this.addFile(read);
    } catch (error) {
      this.sources = before;
      throw error;
    }
    const added = this.sources;
    this.sources = before;
    this.reset();
    this.sources = added;
    this.pages = pages;
    this.title = read.name;
    if (read.ext === 'pdf') this.file = { path: read.path, dir: read.dir, name: read.name, size: read.size, mtimeMs: read.mtimeMs };
    // A picture opened alone is a new document, never saved yet.
    this.dirty = read.ext !== 'pdf';
    this.emit('all');
  }

  snapshot() {
    return { pages: this.pages, forms: this.forms };
  }

  restore(snapshot) {
    this.pages = snapshot.pages;
    this.forms = snapshot.forms;
    const keys = new Set(this.pages.map((page) => page.key));
    for (const key of [...this.selected]) if (!keys.has(key)) this.selected.delete(key);
    this.dirty = true;
    this.emit('all');
  }

  /** A change that can be undone: `fn` changes pages or forms. */
  change(what, fn) {
    this.history.push(this.snapshot());
    fn();
    this.dirty = true;
    this.emit(what);
  }

  undo() {
    const back = this.history.undo(this.snapshot());
    if (back) this.restore(back);
  }

  redo() {
    const next = this.history.redo(this.snapshot());
    if (next) this.restore(next);
  }

  setField(src, name, value) {
    const current = this.forms[src]?.[name];
    if (current === value) return;
    this.change('forms', () => {
      this.forms = { ...this.forms, [src]: { ...this.forms[src], [name]: value } };
    });
  }

  /** The PDF of `pages` (all of them by default), as bytes. */
  build({ pages = this.pages, fresh = false } = {}) {
    const used = new Set(pages.map((page) => page.src));
    // The opened file stays first: it decides whether the result is written in place (pdfWrite.mjs).
    const sources = this.sources.filter((source) => used.has(source.id) || source === this.sources[0]);
    return buildPdf(PDFLib, { sources, pages, forms: this.forms, fresh });
  }

  /** After a save: the saved file becomes the document, with nothing left to save. */
  async replaceWithSaved(bytes, saved) {
    const name = saved.path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
    const dir = saved.path.slice(0, saved.path.length - name.length - 5);
    await this.openFile({ ...saved, name, dir, ext: 'pdf', bytes });
  }
}
