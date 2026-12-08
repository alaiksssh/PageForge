// Making a signature: drawn with the mouse or a pen, typed and written in a handwriting font, or taken
// from a picture (a scanned or photographed signature, whose light paper becomes transparent).
// The result is a PNG with a transparent background, cut to the ink, kept in the settings (main.js).
import { h, button, toast } from './dom.js';
import { openDialog, dialogHead } from './dialogs.js';
import { t } from './i18n.js';

const WIDTH = 560;
const HEIGHT = 200;
const INK = '#14246b';
const SCRIPT = '"Segoe Script", "Lucida Handwriting", "Brush Script MT", cursive';

/** The part of a canvas that holds ink, as a PNG; null when it is empty. */
function cropped(canvas) {
  const ctx = canvas.getContext('2d');
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] < 8) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) return null;
  const pad = 6;
  left = Math.max(0, left - pad);
  top = Math.max(0, top - pad);
  const out = document.createElement('canvas');
  out.width = Math.min(width, right + pad) - left;
  out.height = Math.min(height, bottom + pad) - top;
  out.getContext('2d').drawImage(canvas, left, top, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

/**
 * Clears the light paper around the ink of an opaque picture, in place. The paper is the light tone most
 * of the picture has (a photo of white paper is often grey), so the cut follows it: pixels near it become
 * transparent, pixels much darker stay as they are, and the ones between fade, which keeps edges smooth.
 * A picture that already has transparent parts is left as it is: its author chose them.
 */
export function clearPaper(image) {
  const { data } = image;
  const pixels = data.length / 4;
  const light = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 250) return false;
    light[Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])] += 1;
  }
  // The paper: the tone below which 85 % of the pixels lie (ink rarely covers more than 15 %).
  let paper = 0;
  for (let seen = 0; paper < 255 && seen + light[paper] < pixels * 0.85; paper += 1) seen += light[paper];
  const clear = paper - 30;
  const solid = paper - 90;
  for (let i = 0; i < data.length; i += 4) {
    const tone = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (tone >= clear) data[i + 3] = 0;
    else if (tone > solid) data[i + 3] = Math.round((255 * (clear - tone)) / (clear - solid));
  }
  return true;
}

/** Resolves to the PNG of the new signature, or null. */
export function drawSignature() {
  return new Promise((resolve) => {
    let result = null;
    const ratio = 2; // Drawn at twice the size, so it stays sharp when printed.
    const canvas = h('canvas', { class: 'signature-pad', width: WIDTH * ratio, height: HEIGHT * ratio });
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    let last = null;
    const point = (event) => {
      const box = canvas.getBoundingClientRect();
      return [((event.clientX - box.left) * WIDTH) / box.width, ((event.clientY - box.top) * HEIGHT) / box.height];
    };
    canvas.addEventListener('pointerdown', (event) => {
      canvas.setPointerCapture(event.pointerId);
      last = point(event);
      typed.value = '';
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!last) return;
      const next = point(event);
      // A pen that presses harder draws thicker; a mouse draws at 2.6.
      ctx.lineWidth = event.pressure && event.pointerType === 'pen' ? 1 + event.pressure * 3.5 : 2.6;
      ctx.beginPath();
      ctx.moveTo(...last);
      ctx.lineTo(...next);
      ctx.stroke();
      last = next;
    });
    const stop = () => {
      last = null;
    };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    const clear = () => ctx.clearRect(0, 0, WIDTH, HEIGHT);
    const typed = h('input', { class: 'field', placeholder: t('signature.typePlaceholder'), spellcheck: 'false' });
    typed.addEventListener('input', () => {
      clear();
      if (!typed.value.trim()) return;
      ctx.fillStyle = INK;
      let size = 64;
      ctx.font = `${size}px ${SCRIPT}`;
      while (size > 18 && ctx.measureText(typed.value).width > WIDTH - 40) {
        size -= 2;
        ctx.font = `${size}px ${SCRIPT}`;
      }
      ctx.textBaseline = 'middle';
      ctx.fillText(typed.value, 20, HEIGHT / 2);
    });
    // A picture is fitted into the whole pad at its full resolution, centred, then its paper cleared.
    const picker = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/bmp', hidden: true });
    picker.addEventListener('change', async () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (!file) return;
      let bitmap;
      try {
        bitmap = await createImageBitmap(file);
      } catch {
        toast(t('signature.pictureBad'), 'error');
        return;
      }
      typed.value = '';
      clear();
      const scale = Math.min(canvas.width / bitmap.width, canvas.height / bitmap.height);
      const [w, h2] = [bitmap.width * scale, bitmap.height * scale];
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h2) / 2, w, h2);
      bitmap.close();
      const box = [Math.floor((canvas.width - w) / 2), Math.floor((canvas.height - h2) / 2), Math.ceil(w), Math.ceil(h2)];
      const image = ctx.getImageData(...box);
      if (clearPaper(image)) ctx.putImageData(image, box[0], box[1]);
      ctx.restore();
    });
    const dialog = openDialog(
      dialogHead({ title: t('signature.title'), symbol: 'signature' }),
      h('p', {}, t('signature.text')),
      canvas,
      h('div', { class: 'signature-type' }, typed, picker, button({
        icon: 'image',
        label: t('signature.picture'),
        title: t('signature.pictureTitle'),
        onClick: () => picker.click(),
      }), button({ icon: 'eraser', label: t('signature.clear'), onClick: () => {
        typed.value = '';
        clear();
      } })),
      h('div', { class: 'dialog-actions' },
        button({ label: t('common.cancel'), onClick: () => dialog.close() }),
        button({
          label: t('signature.keep'),
          class: 'primary',
          onClick: () => {
            result = cropped(canvas);
            dialog.close();
          },
        })),
    );
    dialog.classList.add('signature-dialog');
    dialog.addEventListener('close', () => resolve(result));
  });
}
