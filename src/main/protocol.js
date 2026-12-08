// pageforge://app/ serves the page and the two PDF libraries, from fixed folders only: the page never
// reads a file of the disk through it (files come through the bridge, files.js).
const fs = require('node:fs/promises');
const path = require('node:path');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf',
  '.icc': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8',
};

// The libraries live in node_modules, packed with the app (they are dependencies).
const packageDir = (name) => path.dirname(require.resolve(`${name}/package.json`));

function roots() {
  const src = path.join(__dirname, '..');
  const pdfjs = packageDir('pdfjs-dist');
  return {
    ui: path.join(src, 'ui'),
    shared: path.join(src, 'shared'),
    'vendor/pdfjs': pdfjs,
    'vendor/pdf-lib': path.join(packageDir('pdf-lib'), 'dist'),
  };
}

/** The file asked for, or null when it is outside the folders served. */
function resolve(pathname, folders = roots()) {
  const parts = decodeURIComponent(pathname).replace(/^\/+/, '');
  for (const [prefix, dir] of Object.entries(folders).sort((a, b) => b[0].length - a[0].length)) {
    if (parts !== prefix && !parts.startsWith(`${prefix}/`)) continue;
    const file = path.resolve(dir, parts.slice(prefix.length + 1));
    return file.startsWith(dir + path.sep) ? file : null;
  }
  return null;
}

function createHandler() {
  const folders = roots();
  return async (request) => {
    const url = new URL(request.url);
    if (url.host !== 'app') return new Response(null, { status: 404 });
    const file = resolve(url.pathname, folders);
    if (!file) return new Response(null, { status: 404 });
    try {
      const body = await fs.readFile(file);
      return new Response(body, {
        headers: { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  };
}

module.exports = { createHandler, resolve };
