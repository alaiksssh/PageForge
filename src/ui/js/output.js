// What leaves the app: saving (over the original, as a copy, or elsewhere), extracting and splitting
// pages into new files, pages as pictures, and printing.
import { h, button, toast } from './dom.js';
import { openDialog, dialogHead, choose, confirmAction } from './dialogs.js';
import { openPdf } from './pdfjs.js';
import { PDFLib } from './doc.js';
import { parseRanges, splitEvery, rangeLabel } from '/shared/docModel.mjs';
import { dropdown } from './menu.js';
import { t, bytes as sizeText } from './i18n.js';

const PRINT_DPI = 150;
const FLAT_DPI = 200; // Pages of a protected PDF become pictures this sharp.

const pad = (n, count) => String(n).padStart(String(count).length, '0');

/** A canvas as bytes of a picture. */
async function canvasBytes(canvas, type, quality = 0.92) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  return new Uint8Array(await blob.arrayBuffer());
}

export class Output {
  constructor(app) {
    this.app = app;
    this.modes = new Map(); // Path of a file -> how it is saved, asked once per file.
  }

  get doc() {
    return this.app.doc;
  }

  /**
   * The bytes of the PDF of `pages`. A protected file cannot be written as it is: qpdf takes its
   * protection away with the password it was opened with, text and pages as they are. Should qpdf
   * fail, with the user's agreement its pages become pictures, then it is written.
   */
  async bytes(options = {}) {
    try {
      return await this.doc.build(options);
    } catch (error) {
      if (error?.code !== 'protected') throw error;
    }
    const unlocked = await this.unlockProtected();
    if (unlocked === 'canceled') return null;
    if (unlocked) return this.doc.build(options);
    const ok = await confirmAction({
      title: t('protected.title'), text: t('protected.text'), action: t('protected.flatten'), symbol: 'lock', danger: false,
    });
    if (!ok) return null;
    await this.flattenProtected();
    return this.doc.build(options);
  }

  /** The protected sources without their protection, written by qpdf: true, 'canceled', or false when qpdf failed. */
  async unlockProtected() {
    const locked = [];
    for (const source of this.doc.sources) {
      try {
        await PDFLib.PDFDocument.load(source.bytes, { updateMetadata: false });
      } catch (error) {
        if (!/encrypted/i.test(error?.message || '')) throw error;
        locked.push(source);
      }
    }
    if (!locked.length) return true;
    // Said once per source: the file written is no longer protected.
    if (locked.some((source) => !source.warned)) {
      this.app.idle();
      const ok = await confirmAction({
        title: t('protected.title'), text: t('protected.unlockText'), action: t('protected.unlock'), symbol: 'unlock', danger: false, confirmFirst: true,
      });
      if (!ok) return 'canceled';
      for (const source of locked) source.warned = true;
      this.app.busy(t('save.working'));
    }
    for (const source of locked) {
      const result = await this.app.call('unlockPdf', source.bytes, source.password || '');
      if (!result.ok) return false;
      source.bytes = result.value;
      source.unlocked = true;
    }
    return true;
  }

  /** Each protected source is drawn again as pictures of its pages, at the same size and place. */
  async flattenProtected() {
    for (const source of this.doc.sources) {
      try {
        await PDFLib.PDFDocument.load(source.bytes, { updateMetadata: false });
        continue;
      } catch (error) {
        if (!/encrypted/i.test(error?.message || '')) throw error;
      }
      const out = await PDFLib.PDFDocument.create();
      for (let n = 1; n <= source.count; n += 1) {
        this.app.busy(t('protected.working'), (n - 1) / source.count);
        const page = await source.pdf.getPage(n);
        const viewport = page.getViewport({ scale: FLAT_DPI / 72, rotation: 0 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), canvas, viewport }).promise;
        const image = await out.embedJpg(await canvasBytes(canvas, 'image/jpeg', 0.9));
        const [x0, y0, x1, y1] = page.view;
        const made = out.addPage([x1 - x0, y1 - y0]);
        made.setMediaBox(x0, y0, x1 - x0, y1 - y0);
        made.drawImage(image, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
        made.setRotation(PDFLib.degrees(page.rotate));
      }
      source.bytes = await out.save();
      source.flattened = true;
    }
    this.app.idle();
  }

  /** Ctrl+S: over the original or as a copy, asked once for each file; a new document asks where. */
  async save() {
    if (!this.doc.isOpen) return false;
    if (!this.doc.file) return this.saveAs();
    let mode = this.modes.get(this.doc.file.path);
    if (!mode) {
      mode = await choose({
        title: t('save.title'),
        symbol: 'floppy',
        text: t('save.text'),
        choices: [
          { value: 'over', icon: 'floppy', label: t('save.over'), detail: t('save.overDetail'), primary: true },
          { value: 'copy', icon: 'copy', label: t('save.copy'), detail: t('save.copyDetail', { name: this.doc.file.name }) },
        ],
      });
      if (!mode) return false;
    }
    const saved = await this.write(mode);
    // The way chosen stays for this file (a copy becomes the file open, and is saved over next time).
    if (saved) this.modes.set(this.doc.file.path, 'over');
    return saved;
  }

  saveAs() {
    return this.write('as');
  }

  saveCopy() {
    return this.doc.file ? this.write('copy') : this.saveAs();
  }

  async write(mode) {
    this.app.tools.commitText();
    this.app.busy(t('save.working'));
    try {
      const bytes = await this.bytes();
      if (!bytes) return false;
      const request = {
        bytes, mode, path: this.doc.file?.path, name: this.doc.title,
        expect: this.doc.file && { size: this.doc.file.size, mtimeMs: this.doc.file.mtimeMs },
      };
      let result = await this.app.call('save', request);
      if (result.ok && result.value.conflict) {
        this.app.idle();
        const replace = await confirmAction({
          title: t('save.conflictTitle'), text: t('save.conflictText', { name: this.doc.file.name }), action: t('save.overwrite'), symbol: 'warning',
        });
        if (!replace) return false;
        result = await this.app.call('save', { ...request, force: true });
      }
      if (!result.ok || result.value.canceled) return false;
      const saved = result.value;
      await this.app.reopenSaved(bytes, saved);
      toast(mode === 'over' ? t('save.done') : t('save.doneAt', { path: saved.path }));
      return true;
    } catch (error) {
      toast(t('save.failed', { error: error.message || String(error) }), 'error');
      return false;
    } finally {
      this.app.idle();
    }
  }

  /** A password and what readers may do, asked in a dialog; null when closed. */
  askProtection() {
    return new Promise((resolve) => {
      let result = null;
      const password = h('input', { class: 'field', type: 'password', autocomplete: 'new-password', spellcheck: 'false' });
      const again = h('input', { class: 'field', type: 'password', autocomplete: 'new-password', spellcheck: 'false' });
      const allow = {};
      const rows = [['print', t('protect.print')], ['copy', t('protect.copy')], ['modify', t('protect.modify')]].map(([name, label]) => {
        allow[name] = h('input', { type: 'checkbox', checked: true, 'data-allow': name });
        return h('label', { class: 'radio-row' }, allow[name], h('span', {}, label));
      });
      const error = h('p', { class: 'field-error', hidden: true });
      const fail = (key) => {
        error.textContent = t(key);
        error.hidden = false;
      };
      const submit = () => {
        const chosen = Object.fromEntries(Object.entries(allow).map(([name, box]) => [name, box.checked]));
        if (password.value !== again.value) return fail('protect.mismatch');
        // AES-256 keeps 127 bytes of a password; line breaks cannot be typed in a single line.
        if (new TextEncoder().encode(password.value.normalize('NFKC')).length > 127) return fail('protect.long');
        if (!password.value && Object.values(chosen).every(Boolean)) return fail('protect.nothing');
        result = { password: password.value, allow: chosen };
        return dialog.close();
      };
      for (const input of [password, again]) {
        input.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          event.stopPropagation();
          submit();
        });
      }
      const dialog = openDialog(
        dialogHead({ title: t('protect.title'), symbol: 'lock' }),
        h('p', {}, t('protect.text')),
        h('div', { class: 'stack' }, t('protect.password'), password),
        h('div', { class: 'stack' }, t('protect.confirm'), again),
        h('p', { class: 'settings-text' }, `${t('protect.keep')} ${t('protect.empty')}`),
        h('h3', {}, t('protect.allow')),
        ...rows,
        h('p', { class: 'settings-text' }, t('protect.forbidNote')),
        error,
        h('div', { class: 'dialog-actions' },
          button({ label: t('common.cancel'), onClick: () => dialog.close() }),
          button({ label: t('protect.action'), class: 'primary', onClick: submit })),
      );
      dialog.classList.add('protect-dialog');
      password.focus();
      dialog.addEventListener('close', () => resolve(result));
    });
  }

  /**
   * A copy protected by a password (AES-256, written by qpdf in the main process), chosen where. The
   * document open stays as it is, unprotected, so it can still be changed and saved.
   */
  async saveProtected() {
    if (!this.doc.isOpen) return;
    this.app.tools.commitText();
    const protect = await this.askProtection();
    if (!protect) return;
    this.app.busy(t('protect.working'));
    try {
      const bytes = await this.bytes();
      if (!bytes) return;
      const result = await this.app.call('save', {
        bytes, mode: 'as', path: this.doc.file?.path, name: `${this.doc.title} (${t('protect.suffix')})`, protect,
      });
      if (result.ok && !result.value.canceled) toast(t('protect.done', { path: result.value.path }));
    } catch (error) {
      toast(t('save.failed', { error: error.message || String(error) }), 'error');
    } finally {
      this.app.idle();
    }
  }

  /**
   * A smaller copy, chosen where: qpdf compresses it again without changing what it shows, or, when
   * asked, turns pictures that are not JPEG yet into JPEG. The document open stays as it is.
   */
  async saveCompressed() {
    if (!this.doc.isOpen) return;
    this.app.tools.commitText();
    const how = await choose({
      title: t('compress.title'),
      symbol: 'compress',
      text: t('compress.text'),
      choices: [
        { value: 'lossless', icon: 'compress', label: t('compress.lossless'), detail: t('compress.losslessDetail'), primary: true },
        { value: 'images', icon: 'image', label: t('compress.images'), detail: t('compress.imagesDetail') },
      ],
    });
    if (!how) return;
    this.app.busy(t('compress.working'));
    try {
      const bytes = await this.bytes();
      if (!bytes) return;
      const made = await this.app.call('compressPdf', bytes, { images: how === 'images' });
      if (!made.ok) return;
      // Compared with the file on disk when nothing changed, else with the document as it would be saved.
      const before = this.doc.file && !this.doc.dirty ? this.doc.file.size : bytes.length;
      const after = made.value.length;
      if (after >= before * 0.98) {
        toast(t('compress.nothing', { size: sizeText(before) }));
        return;
      }
      const result = await this.app.call('save', {
        bytes: made.value, mode: 'as', path: this.doc.file?.path, name: `${this.doc.title} (${t('compress.suffix')})`,
      });
      if (result.ok && !result.value.canceled) {
        toast(t('compress.done', {
          before: sizeText(before), after: sizeText(after), percent: Math.round((1 - after / before) * 100), path: result.value.path,
        }));
      }
    } catch (error) {
      toast(t('save.failed', { error: error.message || String(error) }), 'error');
    } finally {
      this.app.idle();
    }
  }

  /** The selected pages (or the current one) in a new file, chosen where. */
  async extract() {
    const pages = this.app.chosenPages();
    if (!pages.length) return;
    const numbers = pages.map((page) => this.doc.pages.indexOf(page));
    this.app.busy(t('save.working'));
    try {
      const bytes = await this.bytes({ pages, fresh: true });
      if (!bytes) return;
      const result = await this.app.call('save', {
        bytes, mode: 'as', path: this.doc.file?.path, name: `${this.doc.title} - ${t('pages.fileLabel', { pages: rangeLabel(numbers) })}`,
      });
      if (result.ok && !result.value.canceled) toast(t('save.doneAt', { path: result.value.path }));
    } catch (error) {
      toast(t('save.failed', { error: error.message || String(error) }), 'error');
    } finally {
      this.app.idle();
    }
  }

  /** Several files: every N pages, or groups typed by the user ("1-3; 4-6"). */
  async split() {
    const count = this.doc.pages.length;
    if (!count) return;
    const groups = await new Promise((resolve) => {
      let result = null;
      const every = h('input', { class: 'field small', type: 'number', min: 1, max: count, value: 1 });
      const typed = h('input', { class: 'field', placeholder: t('split.groupsPlaceholder'), spellcheck: 'false' });
      const error = h('p', { class: 'field-error', hidden: true });
      const modeEvery = h('input', { type: 'radio', name: 'split', checked: true });
      const modeGroups = h('input', { type: 'radio', name: 'split' });
      typed.addEventListener('focus', () => {
        modeGroups.checked = true;
      });
      every.addEventListener('focus', () => {
        modeEvery.checked = true;
      });
      const submit = () => {
        if (modeEvery.checked) {
          const size = Math.floor(Number(every.value));
          if (!(size >= 1 && size <= count)) {
            error.textContent = t('split.badEvery', { count });
            error.hidden = false;
            return;
          }
          result = splitEvery(count, size);
        } else {
          const parts = typed.value.split(';').map((part) => parseRanges(part, count));
          if (!parts.length || parts.some((part) => !part)) {
            error.textContent = t('split.badGroups', { count });
            error.hidden = false;
            return;
          }
          result = parts;
        }
        dialog.close();
      };
      const dialog = openDialog(
        dialogHead({ title: t('split.title'), symbol: 'split' }),
        h('p', {}, t('split.text', { count })),
        h('label', { class: 'radio-row' }, modeEvery, h('span', {}, t('split.every')), every, h('span', {}, t('split.pages'))),
        h('label', { class: 'radio-row' }, modeGroups, h('span', {}, t('split.groups'))),
        typed,
        error,
        h('div', { class: 'dialog-actions' },
          button({ label: t('common.cancel'), onClick: () => dialog.close() }),
          button({ label: t('split.action'), class: 'primary', onClick: submit })),
      );
      dialog.addEventListener('close', () => resolve(result));
    });
    if (!groups) return;
    const picked = await this.app.call('pickFolder');
    if (!picked.ok || !picked.value) return;
    try {
      for (const [i, group] of groups.entries()) {
        this.app.busy(t('split.working'), i / groups.length);
        const bytes = await this.bytes({ pages: group.map((index) => this.doc.pages[index]), fresh: true });
        if (!bytes) return;
        const name = `${this.doc.title} - ${t('pages.fileLabel', { pages: rangeLabel(group) })}.pdf`;
        const written = await this.app.call('writeFiles', picked.value, [{ name, bytes }]);
        if (!written.ok) return;
      }
      toast(t('split.done', { count: groups.length, dir: picked.value }));
    } catch (error) {
      toast(t('save.failed', { error: error.message || String(error) }), 'error');
    } finally {
      this.app.idle();
    }
  }

  /** Pages as pictures (PNG or JPEG), with their annotations, in a folder chosen. */
  async exportImages(selectedOnly = false) {
    if (!this.doc.isOpen) return;
    const options = await new Promise((resolve) => {
      let result = null;
      const dpi = dropdown({
        class: 'dpi-pick',
        title: t('export.quality'),
        value: this.app.state.exportDpi || 150,
        options: [72, 150, 300].map((value) => ({ value, label: t('export.dpi', { n: value }), detail: t(`export.dpi${value}`) })),
      });
      const format = dropdown({
        class: 'format-pick',
        title: t('export.format'),
        value: 'png',
        options: [{ value: 'png', label: 'PNG', detail: t('export.png') }, { value: 'jpg', label: 'JPEG', detail: t('export.jpg') }],
      });
      const which = dropdown({
        class: 'which-pick',
        title: t('export.which'),
        value: selectedOnly ? 'selected' : 'all',
        options: [
          { value: 'all', label: t('export.all', { count: this.doc.pages.length }) },
          { value: 'selected', label: t('export.selected', { count: this.app.chosenPages().length }) },
        ],
      });
      const dialog = openDialog(
        dialogHead({ title: t('export.title'), symbol: 'image' }),
        h('div', { class: 'stack' }, t('export.which'), which),
        h('div', { class: 'stack' }, t('export.format'), format),
        h('div', { class: 'stack' }, t('export.quality'), dpi),
        h('div', { class: 'dialog-actions' },
          button({ label: t('common.cancel'), onClick: () => dialog.close() }),
          button({
            label: t('export.action'),
            class: 'primary',
            onClick: () => {
              result = { dpi: Number(dpi.value), format: format.value, selected: which.value === 'selected' };
              dialog.close();
            },
          })),
      );
      dialog.addEventListener('close', () => resolve(result));
    });
    if (!options) return;
    this.app.call('setExportDpi', options.dpi);
    const pages = options.selected ? this.app.chosenPages() : this.doc.pages;
    const numbers = pages.map((page) => this.doc.pages.indexOf(page) + 1);
    const picked = await this.app.call('pickFolder');
    if (!picked.ok || !picked.value) return;
    let pdf = null;
    try {
      this.app.busy(t('export.working'), 0);
      const bytes = await this.bytes({ pages, fresh: true });
      if (!bytes) return;
      pdf = await openPdf(bytes, () => null);
      const type = options.format === 'jpg' ? 'image/jpeg' : 'image/png';
      for (let n = 1; n <= pdf.numPages; n += 1) {
        this.app.busy(t('export.working'), (n - 1) / pdf.numPages);
        const page = await pdf.getPage(n);
        const viewport = page.getViewport({ scale: options.dpi / 72 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), canvas, viewport }).promise;
        const name = `${this.doc.title} - ${t('export.page')} ${pad(numbers[n - 1], this.doc.pages.length)}.${options.format}`;
        const written = await this.app.call('writeFiles', picked.value, [{ name, bytes: await canvasBytes(canvas, type) }]);
        if (!written.ok) return;
        canvas.width = 0;
      }
      toast(t('export.done', { count: pdf.numPages, dir: picked.value }));
    } catch (error) {
      toast(t('save.failed', { error: error.message || String(error) }), 'error');
    } finally {
      pdf?.loadingTask.destroy();
      this.app.idle();
    }
  }

  /** Windows' print window, over pictures of the pages with their annotations. */
  async print() {
    if (!this.doc.isOpen) return;
    this.app.tools.commitText();
    const area = document.querySelector('#print-area');
    let pdf = null;
    const urls = [];
    try {
      this.app.busy(t('print.working'), 0);
      const bytes = await this.bytes({ fresh: true });
      if (!bytes) return;
      pdf = await openPdf(bytes, () => null);
      const images = [];
      for (let n = 1; n <= pdf.numPages; n += 1) {
        this.app.busy(t('print.working'), (n - 1) / pdf.numPages);
        const page = await pdf.getPage(n);
        const viewport = page.getViewport({ scale: PRINT_DPI / 72 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), canvas, viewport }).promise;
        const url = URL.createObjectURL(new Blob([await canvasBytes(canvas, 'image/jpeg', 0.92)], { type: 'image/jpeg' }));
        urls.push(url);
        const image = h('img', { src: url, alt: '', class: viewport.width > viewport.height ? 'wide' : '' });
        images.push(image);
        canvas.width = 0;
      }
      area.replaceChildren(...images);
      await Promise.all(images.map((image) => image.decode()));
      this.app.idle();
      await this.app.call('print');
    } catch (error) {
      toast(t('print.failed', { error: error.message || String(error) }), 'error');
    } finally {
      area.replaceChildren();
      for (const url of urls) URL.revokeObjectURL(url);
      pdf?.loadingTask.destroy();
      this.app.idle();
    }
  }
}

