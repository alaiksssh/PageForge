// Reading and writing files for the page. The page makes the bytes of a PDF; this side writes them
// safely: into a hidden file first, read back and compared, and only then put in place. An original
// that is replaced goes to the Recycle Bin, never deleted.
const fs = require('node:fs');
const path = require('node:path');

const PDF = ['pdf'];
const PICTURES = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'];
const MAX_BYTES = 1024 * 1024 * 1024; // A PDF bigger than 1 GB would not fit in the page anyway.
const RENAME_TRIES = 10;
const RENAME_WAIT = 300;

const extOf = (file) => path.extname(String(file)).slice(1).toLowerCase();
const isOpenable = (file) => [...PDF, ...PICTURES].includes(extOf(file));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A name not taken in `dir`: "name.pdf", then "name (2).pdf"… `make(n)` gives the name for n. */
function freeName(dir, make) {
  for (let n = 1; ; n += 1) {
    const name = make(n);
    if (!fs.existsSync(path.join(dir, name))) return name;
  }
}

/** What Windows refuses in a file name. */
const cleanName = (name) => String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 180) || 'document';

class Files {
  constructor({ t, trashItem }) {
    this.t = t;
    this.trashItem = trashItem;
  }

  async read(file) {
    if (typeof file !== 'string' || !isOpenable(file)) throw new Error(this.t('main.notOpenable'));
    const full = path.resolve(file);
    let stat;
    try {
      stat = await fs.promises.stat(full);
    } catch {
      throw new Error(this.t('main.missing'));
    }
    if (stat.size > MAX_BYTES) throw new Error(this.t('main.tooBig'));
    const bytes = await fs.promises.readFile(full);
    return {
      path: full,
      dir: path.dirname(full),
      name: path.basename(full, path.extname(full)),
      ext: extOf(full),
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    };
  }

  /**
   * Writes `bytes` (a PDF) to `target`, through a hidden file read back first. An existing `target`
   * goes to the Recycle Bin just before the new file takes its place.
   */
  async writeChecked(target, bytes) {
    const data = Buffer.from(bytes);
    if (data.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error(this.t('main.notPdf'));
    const part = path.join(path.dirname(target), `.${path.basename(target)}.pageforge-part`);
    await fs.promises.writeFile(part, data);
    try {
      const back = await fs.promises.readFile(part);
      if (!back.equals(data)) throw new Error(this.t('main.writeCheck'));
      if (fs.existsSync(target)) await this.trashItem(target);
      for (let attempt = 1; ; attempt += 1) {
        try {
          await fs.promises.rename(part, target);
          break;
        } catch (error) {
          if (attempt === RENAME_TRIES) throw error;
          await wait(RENAME_WAIT);
        }
      }
    } catch (error) {
      await fs.promises.rm(part, { force: true }).catch(() => {});
      throw error;
    }
    const stat = await fs.promises.stat(target);
    return { path: target, size: stat.size, mtimeMs: stat.mtimeMs };
  }

  /**
   * `mode` 'over' replaces the file opened (`path`), unless it changed on disk since it was read
   * (`expect`): then { conflict: true }, and `force` replaces it anyway. 'copy' writes
   * "<name> (modifié).pdf" next to it. 'as' asks where (`pickPath`).
   */
  async save({ bytes, mode, path: current, name, expect, force = false }, { pickPath }) {
    if (mode === 'over') {
      if (typeof current !== 'string' || extOf(current) !== 'pdf') throw new Error(this.t('main.noFile'));
      if (!force && expect && fs.existsSync(current)) {
        const stat = await fs.promises.stat(current);
        if (stat.size !== expect.size || Math.abs(stat.mtimeMs - expect.mtimeMs) > 1) return { conflict: true };
      }
      return this.writeChecked(current, bytes);
    }
    if (mode === 'copy') {
      if (typeof current !== 'string') throw new Error(this.t('main.noFile'));
      const dir = path.dirname(current);
      const base = path.basename(current, path.extname(current)).replace(/ \((?:modifié|edited)(?: \d+)?\)$/, '');
      const suffix = this.t('main.editedSuffix');
      const target = path.join(dir, freeName(dir, (n) => `${base} (${suffix}${n > 1 ? ` ${n}` : ''}).pdf`));
      return this.writeChecked(target, bytes);
    }
    const picked = await pickPath(`${cleanName(name || 'document')}.pdf`, typeof current === 'string' ? path.dirname(current) : null);
    if (!picked) return { canceled: true };
    const target = extOf(picked) === 'pdf' ? picked : `${picked}.pdf`;
    return this.writeChecked(target, bytes);
  }

  /** Several new files in `dir` ({ name, bytes }), none replacing another; their paths. */
  async writeAll(dir, list) {
    if (typeof dir !== 'string' || !fs.existsSync(dir)) throw new Error(this.t('main.missing'));
    const out = [];
    for (const { name, bytes } of list) {
      const clean = cleanName(name);
      const ext = path.extname(clean);
      const base = path.basename(clean, ext);
      const file = path.join(dir, freeName(dir, (n) => (n > 1 ? `${base} (${n})${ext}` : clean)));
      await fs.promises.writeFile(file, Buffer.from(bytes), { flag: 'wx' });
      out.push(file);
    }
    return out;
  }
}

module.exports = { Files, isOpenable, extOf, cleanName, freeName, PICTURES };
