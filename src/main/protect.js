// Password protection of a PDF with qpdf (Apache-2.0): pdf-lib cannot encrypt. qpdf ships with the
// app (vendor/qpdf in the sources, resources/qpdf once installed). It gets its arguments on its
// standard input ("@-"), so the password never shows in the list of running programs; the PDF goes
// through a private temporary folder, removed afterwards. The result is read back by qpdf with the
// password before it is handed over.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const TIMEOUT = 5 * 60 * 1000;
const MAX_PASSWORD = 127; // Bytes kept by AES-256 (PDF 2.0) passwords.

/** qpdf.exe: next to the app once installed, in vendor/qpdf when run from the sources. */
function qpdfPath({ packaged, resourcesPath }) {
  return packaged ? path.join(resourcesPath, 'qpdf', 'qpdf.exe') : path.join(__dirname, '../../vendor/qpdf/qpdf.exe');
}

/** Runs qpdf with `args` given one per line on its standard input. Resolves to { code, out, err }. */
function runQpdf(exe, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, ['@-'], { windowsHide: true, timeout: TIMEOUT });
    const out = [];
    const err = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }));
    child.stdin.end(`${args.join('\n')}\n`, 'utf8');
  });
}

/** Why a password cannot be used, or null. Lines are arguments for qpdf: no line breaks. */
function passwordProblem(password) {
  if (typeof password !== 'string') return 'type';
  if (/[\r\n\u0000]/.test(password)) return 'chars';
  if (Buffer.byteLength(password.normalize('NFKC'), 'utf8') > MAX_PASSWORD) return 'long';
  return null;
}

/**
 * The bytes of `bytes` protected with AES-256. `password` is asked to open the file ('' for none);
 * `allow` says what a reader may do: { print, copy, modify }. What is forbidden is held by a random
 * owner password that nobody knows: the user keeps the unprotected file to change it.
 */
async function protectPdf(exe, bytes, { password = '', allow = {} } = {}, t = (key) => key) {
  if (passwordProblem(password)) throw new Error(t('main.badPassword'));
  const forbids = allow.print === false || allow.copy === false || allow.modify === false;
  if (!password && !forbids) throw new Error(t('main.nothingToProtect'));
  if (!fs.existsSync(exe)) throw new Error(t('main.noQpdf'));
  const work = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pageforge-protect-'));
  try {
    const input = path.join(work, 'in.pdf');
    const output = path.join(work, 'out.pdf');
    await fs.promises.writeFile(input, Buffer.from(bytes));
    const owner = crypto.randomBytes(24).toString('base64url');
    const made = await runQpdf(exe, [
      '--encrypt', `--user-password=${password}`, `--owner-password=${owner}`, '--bits=256',
      `--print=${allow.print === false ? 'none' : 'full'}`,
      `--extract=${allow.copy === false ? 'n' : 'y'}`,
      `--modify=${allow.modify === false ? 'none' : 'all'}`,
      '--', input, output,
    ]);
    // 3: done, with warnings about the input.
    if (made.code !== 0 && made.code !== 3) throw new Error(t('main.protectFailed', { reason: made.err.trim() || made.code }));
    // Read back with the password: AES-256 (R = 6), the password opens it, the same number of pages.
    const check = await runQpdf(exe, [`--password=${password}`, '--check', output]);
    const pages = await runQpdf(exe, [`--password=${password}`, '--show-npages', output]);
    const before = await runQpdf(exe, ['--show-npages', input]);
    if ((check.code !== 0 && check.code !== 3) || !/^R = 6$/m.test(check.out) || !/Supplied password is user password/.test(check.out)
      || pages.code !== 0 || pages.out.trim() !== before.out.trim()) {
      throw new Error(t('main.protectCheck'));
    }
    const result = await fs.promises.readFile(output);
    return new Uint8Array(result.buffer, result.byteOffset, result.byteLength);
  } finally {
    await fs.promises.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

/** Runs `task(input, output)` with `bytes` written to a private temporary folder, removed afterwards. */
async function inWork(bytes, task) {
  const work = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pageforge-qpdf-'));
  try {
    const input = path.join(work, 'in.pdf');
    const output = path.join(work, 'out.pdf');
    await fs.promises.writeFile(input, Buffer.from(bytes));
    return await task(input, output);
  } finally {
    await fs.promises.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

const done = (result) => result.code === 0 || result.code === 3; // 3: done, with warnings about the input.

/** Reads `output` back: it must pass qpdf's check, be unencrypted and have as many pages as `input`. */
async function checkSame(exe, input, output, inputPassword = '') {
  const check = await runQpdf(exe, ['--check', output]);
  const pages = await runQpdf(exe, ['--show-npages', output]);
  const before = await runQpdf(exe, [`--password=${inputPassword}`, '--show-npages', input]);
  return done(check) && /File is not encrypted/.test(check.out) && pages.code === 0 && before.code === 0
    && pages.out.trim() === before.out.trim();
}

const asBytes = (data) => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

/**
 * The bytes of a protected PDF without its protection, its text and pages as they are: pdf-lib cannot
 * write an encrypted file. `password` is the one the user gave to open it ('' for a file that opens
 * without one but forbids changes).
 */
async function unlockPdf(exe, bytes, password = '', t = (key) => key) {
  if (typeof password !== 'string' || /[\r\n\u0000]/.test(password)) throw new Error(t('main.badPassword'));
  if (!fs.existsSync(exe)) throw new Error(t('main.noQpdf'));
  return inWork(bytes, async (input, output) => {
    const made = await runQpdf(exe, [`--password=${password}`, '--decrypt', '--', input, output]);
    if (!done(made)) throw new Error(t('main.unlockFailed', { reason: made.err.trim() || made.code }));
    if (!(await checkSame(exe, input, output, password))) throw new Error(t('main.unlockFailed', { reason: 'check' }));
    return asBytes(await fs.promises.readFile(output));
  });
}

/**
 * The same PDF made smaller without changing what it shows: streams compressed again at the highest
 * level, objects grouped, resources no page uses removed. With `images`, pictures that are not JPEG
 * yet become JPEG (quality 80): smaller, with a slight loss.
 */
async function compressPdf(exe, bytes, { images = false } = {}, t = (key) => key) {
  if (!fs.existsSync(exe)) throw new Error(t('main.noQpdf'));
  return inWork(bytes, async (input, output) => {
    const made = await runQpdf(exe, [
      '--compress-streams=y', '--recompress-flate', '--compression-level=9', '--object-streams=generate',
      '--remove-unreferenced-resources=yes',
      ...(images ? ['--optimize-images', '--jpeg-quality=80'] : []),
      '--', input, output,
    ]);
    if (!done(made)) throw new Error(t('main.compressFailed', { reason: made.err.trim() || made.code }));
    if (!(await checkSame(exe, input, output))) throw new Error(t('main.compressFailed', { reason: 'check' }));
    return asBytes(await fs.promises.readFile(output));
  });
}

module.exports = { qpdfPath, protectPdf, unlockPdf, compressPdf, passwordProblem, runQpdf };
