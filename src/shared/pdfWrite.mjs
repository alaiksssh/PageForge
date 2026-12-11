// Writes the edited document as a PDF, with pdf-lib. The page gives the module itself (`lib`), so the
// same code runs in the window and in the node tests.
//
// Two ways, chosen per document:
// - in place: the opened file is loaded and its page tree rebuilt, so its form, outline (bookmarks),
//   and metadata stay as they were. Used when the opened file has a form or bookmarks.
// - fresh: a new file into which the pages are copied. Pages removed then take nothing with them, so
//   the file gets smaller. Used otherwise, and for extracts and splits.
// Annotations are drawn into the page (they stay as they are in every reader), except notes, which
// stay real PDF notes so that readers show them as notes.

const HIGHLIGHT_OPACITY = 0.35;
const LINE_HEIGHT = 1.2;
const NOTE_SIZE = 20;

/** Thrown for a protected PDF: pdf-lib cannot write one. */
export class ProtectedError extends Error {
  constructor() {
    super('protected');
    this.code = 'protected';
  }
}

/** '#rrggbb' as pdf-lib wants it. */
export function colorOf(lib, hex = '#000000') {
  const value = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1] || '000000';
  const n = Number.parseInt(value, 16);
  return lib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

async function loadSource(lib, bytes) {
  try {
    return await lib.PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    if (/encrypted/i.test(error?.message || '')) throw new ProtectedError();
    throw error;
  }
}

/** Whether a PDF has form fields or bookmarks, which only the in-place way keeps. */
function needsInPlace(lib, doc) {
  const catalog = doc.catalog;
  const outlines = catalog.get(lib.PDFName.of('Outlines'));
  let fields = 0;
  try {
    fields = doc.getForm().getFields().length;
  } catch {
    // A broken form is left as it is.
  }
  return fields > 0 || Boolean(outlines);
}

/** Puts the values typed in the form into its fields; a field that refuses its value keeps its own. */
export function fillForm(lib, doc, values = {}) {
  const names = Object.keys(values);
  if (!names.length) return [];
  const form = doc.getForm();
  const refused = [];
  for (const name of names) {
    const value = values[name];
    const field = form.getFieldMaybe(name);
    if (!field) {
      refused.push(name);
      continue;
    }
    try {
      if (field instanceof lib.PDFTextField) field.setText(value == null ? '' : String(value));
      else if (field instanceof lib.PDFCheckBox) (value ? field.check() : field.uncheck());
      else if (field instanceof lib.PDFRadioGroup) {
        if (value == null || value === 'Off') field.clear();
        else field.select(String(value));
      } else if (field instanceof lib.PDFDropdown || field instanceof lib.PDFOptionList) {
        if (value == null || value === '') field.clear();
        else field.select(String(value));
      }
    } catch {
      refused.push(name);
    }
  }
  return refused;
}

/** Draws the appearance of the fields now, or asks the readers to draw them when a font cannot. */
function refreshAppearances(lib, doc) {
  try {
    const form = doc.getForm();
    if (!form.getFields().length) return;
    form.updateFieldAppearances();
  } catch {
    doc.getForm().acroForm.dict.set(lib.PDFName.of('NeedAppearances'), lib.PDFBool.True);
  }
}

const FONTS = { helvetica: 'Helvetica', times: 'TimesRoman', courier: 'Courier' };

/** A text the font can write: what it cannot becomes '?'. */
function writable(font, text) {
  const known = new Set(font.getCharacterSet());
  return [...String(text)].map((ch) => (ch === '\n' || known.has(ch.codePointAt(0)) ? ch : '?')).join('');
}

/** Draws the annotations of one page onto it. */
async function drawAnnots(lib, doc, page, annots, fonts) {
  const font = async (name) => {
    const id = FONTS[name] || FONTS.helvetica;
    fonts[id] ??= await doc.embedFont(lib.StandardFonts[id]);
    return fonts[id];
  };
  for (const annot of annots) {
    const color = colorOf(lib, annot.color);
    const width = annot.width || 2;
    if (annot.type === 'highlight' || annot.type === 'rect' || annot.type === 'ellipse' || annot.type === 'image') {
      const [x1, y1, x2, y2] = annot.rect;
      const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
      if (annot.type === 'highlight') {
        page.drawRectangle({ ...box, color, opacity: HIGHLIGHT_OPACITY, blendMode: lib.BlendMode.Multiply });
      } else if (annot.type === 'rect') {
        page.drawRectangle({ ...box, borderColor: color, borderWidth: width });
      } else if (annot.type === 'ellipse') {
        page.drawEllipse({
          x: box.x + box.width / 2, y: box.y + box.height / 2, xScale: box.width / 2, yScale: box.height / 2,
          borderColor: color, borderWidth: width,
        });
      } else {
        const data = String(annot.data);
        const image = data.startsWith('data:image/png') ? await doc.embedPng(data) : await doc.embedJpg(data);
        page.drawImage(image, box);
      }
    } else if (annot.type === 'ink') {
      if (annot.points.length < 2) continue;
      const path = annot.points.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${-y}`).join(' ');
      page.drawSvgPath(path, { x: 0, y: 0, borderColor: color, borderWidth: width, borderLineCap: lib.LineCapStyle.Round });
    } else if (annot.type === 'line' || annot.type === 'arrow') {
      const start = { x: annot.x1, y: annot.y1 };
      const end = { x: annot.x2, y: annot.y2 };
      page.drawLine({ start, end, thickness: width, color, lineCap: lib.LineCapStyle.Round });
      if (annot.type === 'arrow') {
        const angle = Math.atan2(end.y - start.y, end.x - start.x);
        const size = Math.max(8, width * 4);
        for (const side of [-1, 1]) {
          const a = angle + Math.PI - side * Math.PI / 7;
          page.drawLine({ start: end, end: { x: end.x + size * Math.cos(a), y: end.y + size * Math.sin(a) }, thickness: width, color, lineCap: lib.LineCapStyle.Round });
        }
      }
    } else if (annot.type === 'text') {
      const used = await font(annot.font);
      page.drawText(writable(used, annot.text), {
        x: annot.x, y: annot.y, size: annot.size, font: used, color, lineHeight: annot.size * LINE_HEIGHT,
        rotate: lib.degrees(annot.rot || 0), opacity: annot.opacity ?? 1,
      });
    } else if (annot.type === 'note') {
      const [r, g, b] = [color.red, color.green, color.blue];
      const note = doc.context.obj({
        Type: 'Annot',
        Subtype: 'Text',
        Rect: [annot.x, annot.y - NOTE_SIZE, annot.x + NOTE_SIZE, annot.y],
        Contents: lib.PDFHexString.fromText(String(annot.text || '')),
        Name: 'Comment',
        C: [r, g, b],
        F: 4,
        M: lib.PDFString.fromDate(new Date()),
      });
      page.node.addAnnot(doc.context.register(note));
    }
  }
}

/**
 * The bytes of the PDF made of `pages`. `sources` are { id, bytes }; `forms` the values typed per
 * source id. `fresh` asks for a new file even when the opened one has a form (extracts, splits).
 */
export async function buildPdf(lib, { sources, pages, forms = {}, fresh = false, title = '' }) {
  const loaded = new Map();
  const load = async (id) => {
    if (!loaded.has(id)) {
      const source = sources.find((item) => item.id === id);
      if (!source) throw new Error(`Unknown source ${id}`);
      const doc = await loadSource(lib, source.bytes);
      fillForm(lib, doc, forms[id]);
      refreshAppearances(lib, doc);
      loaded.set(id, doc);
    }
    return loaded.get(id);
  };

  const mainId = sources[0]?.id;
  let out;
  let inPlace = false;
  if (!fresh && mainId !== undefined && pages.some((page) => page.src === mainId)) {
    const main = await load(mainId);
    inPlace = needsInPlace(lib, main);
    if (inPlace) out = main;
  }
  if (!out) {
    out = await lib.PDFDocument.create();
    // The title and author of the opened file stay with its pages.
    if (mainId !== undefined && pages.some((page) => page.src === mainId)) {
      const main = await load(mainId);
      for (const [get, set] of [['getTitle', 'setTitle'], ['getAuthor', 'setAuthor'], ['getSubject', 'setSubject']]) {
        const value = main[get]();
        if (value) out[set](value);
      }
    }
  }
  if (title) out.setTitle(title);

  // Pages from each source, copied together; a page of the opened file used once is kept as it is in place.
  const own = inPlace ? out.getPages() : [];
  const usedOwn = new Set();
  const made = new Array(pages.length);
  const wanted = new Map(); // Source id -> [index in `pages`, page index in source].
  pages.forEach((page, i) => {
    if (inPlace && page.src === mainId && !usedOwn.has(page.index)) {
      usedOwn.add(page.index);
      made[i] = own[page.index];
      return;
    }
    if (!wanted.has(page.src)) wanted.set(page.src, []);
    wanted.get(page.src).push([i, page.index]);
  });
  for (const [id, list] of wanted) {
    const from = await load(id);
    const copies = await out.copyPages(from, list.map(([, index]) => index));
    list.forEach(([i], n) => {
      made[i] = copies[n];
    });
  }
  if (inPlace) {
    for (let i = out.getPageCount() - 1; i >= 0; i -= 1) out.removePage(i);
  }
  const fonts = {};
  for (const [i, page] of pages.entries()) {
    const placed = out.addPage(made[i]);
    if (page.rotate) placed.setRotation(lib.degrees((placed.getRotation().angle + page.rotate) % 360));
    if (page.annots?.length) await drawAnnots(lib, out, placed, page.annots, fonts);
  }
  try {
    return await out.save({ useObjectStreams: true });
  } catch (error) {
    // A field whose text the standard font cannot write: readers draw it themselves.
    if (!inPlace) throw error;
    out.getForm().acroForm.dict.set(lib.PDFName.of('NeedAppearances'), lib.PDFBool.True);
    return out.save({ useObjectStreams: true, updateFieldAppearances: false });
  }
}

/** A one-page PDF made of a picture (JPEG or PNG bytes), on an A4 sheet turned like the picture. */
export async function pictureToPdf(lib, bytes, type) {
  const doc = await lib.PDFDocument.create();
  const image = type === 'png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  const landscape = image.width > image.height;
  const [w, h] = landscape ? [841.89, 595.28] : [595.28, 841.89];
  const margin = 24;
  const scale = Math.min((w - 2 * margin) / image.width, (h - 2 * margin) / image.height, 1);
  const page = doc.addPage([w, h]);
  const width = image.width * scale;
  const height = image.height * scale;
  page.drawImage(image, { x: (w - width) / 2, y: (h - height) / 2, width, height });
  return doc.save();
}
