// pdf.js, set up once: its worker, fonts and character maps come from the app itself (protocol.js),
// never from the network. It reads and draws; pdf-lib (pdfWrite.mjs) writes.
import * as pdfjs from '/vendor/pdfjs/build/pdf.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/build/pdf.worker.mjs';

const OPTIONS = {
  cMapUrl: '/vendor/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
  wasmUrl: '/vendor/pdfjs/wasm/',
  iccUrl: '/vendor/pdfjs/iccs/',
  isEvalSupported: false,
  enableXfa: false,
};

export const { AnnotationMode } = pdfjs;
// 100 % shows a page at its printed size: a point is 1/72 inch, a CSS pixel 1/96.
export const PX_PER_PT = 96 / 72;

/**
 * Opens PDF bytes. pdf.js takes the buffer it is given away to its worker: it gets a copy, so the
 * bytes stay for pdf-lib. `askPassword(retry)` gives the password of a protected file, or null.
 */
export async function openPdf(bytes, askPassword) {
  const task = pdfjs.getDocument({ ...OPTIONS, data: bytes.slice() });
  let canceled = false;
  task.onPassword = async (give, reason) => {
    const password = await askPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    if (password !== null) {
      give(password);
      return;
    }
    canceled = true;
    task.destroy();
  };
  try {
    return await task.promise;
  } catch (error) {
    // No password given: nothing to say, the file simply stays closed.
    if (canceled) throw Object.assign(new Error('canceled'), { canceled: true });
    throw error;
  }
}

/**
 * Draws a page on `canvas`, `scale` CSS pixels per point, sharp on this screen. Returns the task, whose
 * `cancel()` stops it (a page scrolled away). `rotation` is the whole turn of the page.
 */
export function drawPage(page, canvas, { scale, rotation, forms = false, ratio = devicePixelRatio || 1 }) {
  const viewport = page.getViewport({ scale: scale * ratio, rotation });
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const task = page.render({
    canvasContext: canvas.getContext('2d', { alpha: false }),
    canvas,
    viewport,
    annotationMode: forms ? AnnotationMode.ENABLE_FORMS : AnnotationMode.ENABLE,
  });
  return task;
}

/** The size in CSS pixels and the transforms of a page at `scale` and `rotation`. */
export const viewportOf = (page, scale, rotation) => page.getViewport({ scale, rotation });

export { pdfjs };
