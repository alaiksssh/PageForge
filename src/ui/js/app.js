import { h, button, icon, call, toast } from './dom.js';
import { applyTheme } from './themes.js';
import { installTooltips } from './tooltip.js';
import { showMenu } from './menu.js';
import { openSettings, choose, askText } from './dialogs.js';
import { announceUpdate, openUpdate, installFromStatus, onUpdateShare, updateShare } from './update.js';
import { Doc } from './doc.js';
import { PagesView } from './pages.js';
import { Rail } from './rail.js';
import { Tools } from './tools.js';
import { Output } from './output.js';
import { Find } from './find.js';
import { Stamps } from './stamps.js';
import { openPalette } from './palette.js';
import { openWelcome } from './welcome.js';
import { t } from './i18n.js';
import { movePages, rotatePages, deletePages, duplicatePages, insertPages } from '/shared/docModel.mjs';

const listeners = new Set();
const REOPEN = 'pageforge.reopen';

const app = {
  state: { signatures: [], recent: [] },
  call,

  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** Asked by pdf.js for a protected file. */
const askPassword = (name, retry) => askText({
  title: t('password.title'),
  text: retry ? t('password.wrong', { name }) : t('password.text', { name }),
  type: 'password',
  symbol: 'lock',
  action: t('password.open'),
});

const doc = new Doc({ askPassword });
app.doc = doc;

// The window: a bar with the file, a bar of tools, the pages in small, the pages, a status bar.
const fileName = h('span', { class: 'file-name' });
const versionTag = h('small', { class: 'version' });
const saveButton = button({ icon: 'floppy', label: t('file.save'), class: 'ghost', title: `${t('file.save')} (Ctrl+S)`, onClick: () => app.output.save() });
const saveMore = button({
  icon: 'down', title: t('file.saveMore'), class: 'ghost save-more',
  onClick: (event) => showMenu({
    anchor: event.currentTarget,
    items: [
      { icon: 'floppy', label: t('file.save'), hint: 'Ctrl+S', run: () => app.output.save() },
      { icon: 'copy', label: t('file.saveCopy'), run: () => app.output.saveCopy() },
      { icon: 'download', label: t('file.saveAs'), hint: `Ctrl+${t('key.shift')}+S`, run: () => app.output.saveAs() },
      { icon: 'lock', label: t('file.saveProtected'), run: () => app.output.saveProtected() },
      { icon: 'compress', label: t('file.saveCompressed'), run: () => app.output.saveCompressed() },
    ],
  }),
});
const docButtons = [
  h('div', { class: 'split-button' }, saveButton, saveMore),
  button({ icon: 'printer', title: `${t('file.print')} (Ctrl+P)`, class: 'ghost', onClick: () => app.output.print() }),
  button({ icon: 'image', title: t('pages.exportImages'), class: 'ghost', onClick: () => app.output.exportImages() }),
];
const topbar = h('header', { class: 'topbar drag-region' },
  h('div', { class: 'brand' }, h('img', { src: 'icon.png', alt: '' }), 'PageForge', versionTag),
  button({ icon: 'folderOpen', label: t('file.open'), title: `${t('file.open')} (Ctrl+O)`, class: 'ghost', onClick: () => app.openPicked() }),
  ...docButtons,
  h('div', { class: 'title-zone' }, fileName),
  button({ icon: 'command', title: `${t('palette.title')} (Ctrl+K)`, class: 'ghost palette-button', onClick: () => openPalette(app) }),
  button({ icon: 'gear', title: t('settings.title'), class: 'ghost', onClick: () => openSettings(app) }));

const undoButton = button({ icon: 'undo', title: `${t('edit.undo')} (Ctrl+Z)`, class: 'ghost', onClick: () => doc.undo() });
const redoButton = button({ icon: 'redo', title: `${t('edit.redo')} (Ctrl+Y)`, class: 'ghost', onClick: () => doc.redo() });
const zoomLabel = h('button', { class: 'zoom-label', title: t('zoom.fit'), onClick: () => app.view.fit() });
const pageTools = h('div', { class: 'tool-group' },
  button({ icon: 'rotateLeft', title: t('pages.rotateLeft'), class: 'ghost', onClick: () => app.rotate(-90) }),
  button({ icon: 'rotateRight', title: t('pages.rotateRight'), class: 'ghost', onClick: () => app.rotate(90) }),
  button({ icon: 'duplicate', title: t('pages.duplicate'), class: 'ghost', onClick: () => app.duplicate() }),
  button({ icon: 'trash', title: t('pages.delete'), class: 'ghost', onClick: () => app.deletePages() }),
  h('span', { class: 'tool-line' }),
  button({ icon: 'filePlus', title: t('pages.insert'), class: 'ghost', onClick: () => app.insertPicked() }),
  button({ icon: 'extract', title: t('pages.extract'), class: 'ghost', onClick: () => app.output.extract() }),
  button({ icon: 'split', title: t('split.title'), class: 'ghost', onClick: () => app.output.split() }),
  button({ icon: 'numbers', title: t('stamps.title'), class: 'ghost stamps-button', onClick: () => app.stamps.open() }));
const zoomTools = h('div', { class: 'tool-group zoom' },
  button({ icon: 'search', title: `${t('find.title')} (Ctrl+F)`, class: 'ghost find-button', onClick: () => app.find.open() }),
  button({ icon: 'zoomOut', title: `${t('zoom.out')} (Ctrl+-)`, class: 'ghost', onClick: () => app.view.setZoom(app.view.zoom / 1.2) }),
  zoomLabel,
  button({ icon: 'zoomIn', title: `${t('zoom.in')} (Ctrl++)`, class: 'ghost', onClick: () => app.view.setZoom(app.view.zoom * 1.2) }));

const railRoot = h('aside', { class: 'rail' });
const viewRoot = h('main', { class: 'view', tabindex: -1 });
const empty = h('div', { class: 'empty' });
const status = h('footer', { id: 'status', role: 'status' });
const busyBox = h('div', { class: 'busy', hidden: true }, h('span', { class: 'status-spin' }), h('span', { class: 'busy-text' }), h('progress', { max: 1 }));

app.tools = new Tools(app);
app.find = new Find(app);
app.stamps = new Stamps(app);
const toolbar = h('div', { class: 'toolbar' },
  h('div', { class: 'tool-group' }, undoButton, redoButton), h('span', { class: 'tool-line' }),
  app.tools.el, app.tools.options, h('div', { class: 'spacer' }), pageTools, h('span', { class: 'tool-line' }), zoomTools);

document.querySelector('#app').append(topbar, toolbar, h('div', { class: 'work' }, railRoot, viewRoot, empty, app.find.el), status, busyBox);
app.view = new PagesView(viewRoot, app);
app.rail = new Rail(railRoot, app);
app.output = new Output(app);

/** The pages the page tools work on: those selected in the list, or the one in view. */
app.chosenPages = () => {
  const chosen = doc.pages.filter((page) => doc.selected.has(page.key));
  if (chosen.length) return chosen;
  const current = doc.pages.find((page) => page.key === app.view.current);
  return current ? [current] : [];
};
const chosenKeys = () => app.chosenPages().map((page) => page.key);

app.rotate = (delta) => {
  const keys = chosenKeys();
  if (keys.length) doc.change('pages', () => { doc.pages = rotatePages(doc.pages, keys, delta); });
};
app.duplicate = () => {
  const keys = chosenKeys();
  if (keys.length) doc.change('pages', () => { doc.pages = duplicatePages(doc.pages, keys); });
};
app.deletePages = () => {
  const keys = chosenKeys();
  if (!keys.length) return;
  if (keys.length >= doc.pages.length) {
    toast(t('pages.cannotDeleteAll'), 'error');
    return;
  }
  doc.change('pages', () => {
    doc.pages = deletePages(doc.pages, keys);
    doc.selected = new Set();
  });
};
app.movePages = (keys, to) => {
  if (!keys.length) return;
  const next = movePages(doc.pages, keys, to);
  if (next.every((page, i) => page === doc.pages[i])) return;
  doc.change('pages', () => { doc.pages = next; });
};

app.pageClicked = (key) => {
  if (doc.selected.size && !doc.selected.has(key)) {
    doc.selected = new Set();
    doc.emit('select');
  }
};

app.currentChanged = (key) => {
  app.rail.showCurrent(key);
  app.refreshStatus();
};

/** A long task: a line and a bar at the bottom, over everything; `share` from 0 to 1 when known. */
app.busy = (text, share = null) => {
  busyBox.hidden = false;
  busyBox.querySelector('.busy-text').textContent = text;
  const bar = busyBox.querySelector('progress');
  if (share === null) bar.removeAttribute('value');
  else bar.value = share;
};
app.idle = () => {
  busyBox.hidden = true;
};

/** Reads files and gives them to `use`; a file that cannot be read is said and skipped. */
async function readAll(paths) {
  const out = [];
  for (const path of paths) {
    const result = await call('readFile', path);
    if (result.ok) out.push(result.value);
  }
  return out;
}

/** Asks what to do with changes not saved; true when the way is clear. */
async function leaveChanges() {
  if (!doc.dirty) return true;
  app.tools.commitText();
  const answer = await choose({
    title: t('unsaved.title'),
    text: t('unsaved.text', { name: doc.title || t('file.untitled') }),
    symbol: 'warning',
    tint: 'warn',
    choices: [
      { value: 'save', icon: 'floppy', label: t('unsaved.save'), primary: true },
      { value: 'drop', icon: 'trash', label: t('unsaved.drop') },
    ],
  });
  if (answer === 'save') return app.output.save();
  return answer === 'drop';
}

/** Opens files: the first one (or the first picture) is the document, the others are added to it. */
app.openPaths = async (paths) => {
  if (!paths.length || !(await leaveChanges())) return;
  app.busy(t('file.opening'));
  try {
    const [first, ...rest] = await readAll(paths);
    if (!first) return;
    await doc.openFile(first);
    for (const read of rest) await addRead(read, doc.pages.length);
    if (rest.length) doc.history.clear();
  } catch (error) {
    if (!error?.canceled) toast(t('file.cannotOpen', { error: error.message || String(error) }), 'error');
  } finally {
    app.idle();
  }
};

async function addRead(read, at) {
  const pages = await doc.addFile(read);
  doc.change('pages', () => {
    doc.pages = insertPages(doc.pages, pages, at);
    doc.selected = new Set(pages.map((page) => page.key));
  });
  return pages;
}

/** Files put into the document at `at`, or open as the document when none is open. */
app.insertPaths = async (paths, at) => {
  if (!paths.length) return;
  if (!doc.isOpen) {
    await app.openPaths(paths);
    return;
  }
  app.busy(t('file.opening'));
  try {
    let place = at;
    let first = null;
    for (const read of await readAll(paths)) {
      const pages = await addRead(read, place);
      first ??= pages[0];
      place += pages.length;
    }
    if (first) setTimeout(() => app.view.scrollTo(first.key), 50);
  } catch (error) {
    if (!error?.canceled) toast(t('file.cannotOpen', { error: error.message || String(error) }), 'error');
  } finally {
    app.idle();
  }
};

app.openPicked = async () => {
  const { ok, value } = await call('pickFiles', 'all');
  if (ok && value.length) await app.openPaths(value);
};

/** After the selected pages, or the one in view, or at the end. */
app.insertPicked = async () => {
  const { ok, value } = await call('pickFiles', 'all');
  if (!ok || !value.length) return;
  const chosen = app.chosenPages();
  const at = chosen.length ? doc.pages.indexOf(chosen[chosen.length - 1]) + 1 : doc.pages.length;
  await app.insertPaths(value, at);
};

/** After a save: the file saved is the document now, at the same page and zoom. */
app.reopenSaved = async (bytes, saved) => {
  const index = app.view.currentIndex();
  const { zoom, fitWidth } = app.view;
  await doc.replaceWithSaved(bytes, saved);
  app.view.zoom = zoom;
  app.view.fitWidth = fitWidth;
  await app.view.layout();
  const page = doc.pages[Math.min(index, doc.pages.length - 1)];
  if (page) app.view.scrollTo(page.key);
};

app.changeLanguage = async (id) => {
  const { ok } = await call('setLanguage', id);
  if (!ok) return;
  if (doc.dirty) {
    toast(t('settings.languageLater'));
    return;
  }
  // The page opens again in that language, on the same file.
  if (doc.file) sessionStorage.setItem(REOPEN, doc.file.path);
  call('reload');
};

/** The title of the window and its bar, the buttons that depend on the document. */
function refreshFrame() {
  const name = doc.isOpen ? (doc.title || t('file.untitled')) : '';
  fileName.textContent = name ? `${name}${doc.dirty ? ' •' : ''}` : '';
  fileName.title = doc.file?.path || '';
  call('setTitle', name);
  window.bridge.setDirty(doc.dirty);
  undoButton.disabled = !doc.history.canUndo;
  redoButton.disabled = !doc.history.canRedo;
  document.body.classList.toggle('has-doc', doc.isOpen);
  for (const el of [...docButtons, toolbar]) el.toggleAttribute('inert', !doc.isOpen);
  empty.hidden = doc.isOpen;
  railRoot.hidden = !doc.isOpen;
  viewRoot.hidden = !doc.isOpen;
}

app.refreshStatus = () => {
  zoomLabel.textContent = t('zoom.percent', { n: Math.round(app.view.zoom * 100) });
  const parts = [];
  if (doc.isOpen) {
    parts.push(h('span', { class: 'status-item' }, icon('file'),
      t('status.page', { n: app.view.currentIndex() + 1, count: doc.pages.length })));
    if (doc.selected.size > 1) parts.push(h('span', { class: 'status-item' }, t('status.selected', { count: doc.selected.size })));
    const flat = doc.sources.some((source) => source.flattened);
    if (flat) parts.push(h('span', { class: 'status-item low' }, icon('lock'), t('protected.status')));
  }
  parts.push(h('span', { class: 'grow' }));
  const update = app.state.update;
  if (update) {
    const share = updateShare(update);
    parts.push(h('span', { class: 'status-item status-update' },
      h('button', { class: 'status-open', onClick: () => openUpdate(app) }, icon('refresh'),
        update.ready ? t('update.ready', { version: update.version })
          : update.offered || update.failed ? t('update.available', { version: update.version })
            : update.waiting ? t('update.statusWaiting', { version: update.version })
              : t('update.statusDownloading', { version: update.version })),
      !update.ready && !update.offered && !update.failed && h('span', { class: 'status-bar' }, h('i', { style: { width: `${Math.round(share * 100)}%` } })),
      update.ready && h('button', { class: 'status-link', title: t('update.restartTitle'), onClick: () => installFromStatus() }, t('update.restart'))));
  }
  status.replaceChildren(...parts);
};
onUpdateShare(() => app.refreshStatus());

/** The screen without a document: open, drop, or one of the last files. */
function renderEmpty() {
  const recent = (app.state.recent || []).filter((item) => item.here).slice(0, 8);
  empty.replaceChildren(h('div', { class: 'empty-card' },
    h('img', { src: 'icon.png', alt: '', class: 'empty-logo' }),
    h('h1', {}, t('empty.title')),
    h('p', {}, t('empty.text')),
    h('div', { class: 'empty-actions' },
      button({ icon: 'folderOpen', label: t('file.open'), class: 'primary', onClick: () => app.openPicked() }),
      button({
        icon: 'image', label: t('empty.fromPictures'),
        onClick: async () => {
          const { ok, value } = await call('pickFiles', 'pictures');
          if (ok && value.length) await app.openPaths(value);
        },
      })),
    recent.length > 0 && h('div', { class: 'recent' },
      h('h2', {}, icon('clock'), t('empty.recent')),
      ...recent.map((item) => h('button', {
        class: 'recent-item',
        title: item.path,
        onClick: () => app.openPaths([item.path]),
        onContextmenu: (event) => {
          event.preventDefault();
          showMenu({
            x: event.clientX,
            y: event.clientY,
            items: [
              { icon: 'folder', label: t('empty.reveal'), run: () => call('reveal', item.path) },
              { icon: 'close', label: t('empty.forget'), run: () => call('forgetRecent', item.path) },
            ],
          });
        },
      }, icon('file'), h('span', {}, h('b', {}, item.name), h('small', {}, item.path.slice(0, -item.name.length - 1))))))));
}

doc.on((what) => {
  app.find.changed(what);
  if (what === 'all' || what === 'pages') {
    if (what === 'all') {
      app.tools.selection = null;
      if (!doc.isOpen) app.view.clear();
    }
    if (app.tools.selection && !doc.pages.some((page) => page.key === app.tools.selection.key)) app.tools.selection = null;
    app.view.layout();
    app.rail.render();
    if (what === 'all') app.view.refreshFields();
  } else if (what === 'annots') {
    app.view.paintAllMarks();
    app.rail.render();
    app.tools.render();
  } else if (what === 'forms') {
    app.view.refreshFields();
  } else if (what === 'select') {
    app.rail.paintSelection();
  }
  refreshFrame();
  app.refreshStatus();
});

function receive(state) {
  if (state.theme !== app.state.theme || state.accent !== app.state.accent) applyTheme(state.theme, state.accent);
  app.state = state;
  versionTag.textContent = state.version ? `v${state.version}` : '';
  for (const listener of [...listeners]) listener();
  if (!doc.isOpen) renderEmpty();
  app.tools.render();
  app.refreshStatus();
  announceUpdate(app);
}

// The update window waits while a long task runs.
app.updateWaits = () => !busyBox.hidden;

installTooltips();
window.bridge.onChanged(receive);
window.bridge.onOpenFiles((paths) => app.openPaths(paths));
window.bridge.onCloseAsked(async () => {
  if (await leaveChanges()) call('closeNow');
});
const initial = await call('state');
if (initial.ok) receive(initial.value);
refreshFrame();
if (initial.ok && initial.value.welcome) openWelcome(app);

// Files given at start (Explorer, FileDeck, HubStation), or the file open before a change of language.
const reopen = sessionStorage.getItem(REOPEN);
sessionStorage.removeItem(REOPEN);
const given = await call('pageReady');
const startWith = [...(given.ok ? given.value : []), ...(reopen ? [reopen] : [])];
if (startWith.length) await app.openPaths(startWith);

addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open], .menu')) return;
  const typing = event.target.closest?.('input, textarea, select, [contenteditable]');
  const key = event.key.toLowerCase();
  const ctrl = event.ctrlKey && !event.altKey;
  const run = (fn) => {
    event.preventDefault();
    fn();
  };
  if (ctrl && key === 'o') return run(() => app.openPicked());
  if (ctrl && key === 'k') return run(() => openPalette(app));
  if (event.key === 'F1') return run(() => call('showShortcuts'));
  if (!doc.isOpen) return undefined;
  if (ctrl && key === 'f') return run(() => app.find.open());
  if (event.key === 'F3' && app.find.isOpen) return run(() => app.find.step(event.shiftKey ? -1 : 1));
  if (ctrl && key === 's') return run(() => (event.shiftKey ? app.output.saveAs() : app.output.save()));
  if (ctrl && key === 'p') return run(() => app.output.print());
  if (typing) return undefined;
  if (ctrl && key === 'z' && !event.shiftKey) return run(() => doc.undo());
  if (ctrl && (key === 'y' || (key === 'z' && event.shiftKey))) return run(() => doc.redo());
  if (ctrl && (key === '+' || key === '=')) return run(() => app.view.setZoom(app.view.zoom * 1.2));
  if (ctrl && key === '-') return run(() => app.view.setZoom(app.view.zoom / 1.2));
  if (ctrl && key === '0') return run(() => app.view.fit());
  if (app.tools.key(event)) return event.preventDefault();
  const pages = doc.pages;
  const go = (index) => app.view.scrollTo(pages[Math.max(0, Math.min(pages.length - 1, index))].key);
  if (event.key === 'PageDown' && !ctrl) return run(() => go(app.view.currentIndex() + 1));
  if (event.key === 'PageUp' && !ctrl) return run(() => go(app.view.currentIndex() - 1));
  if (event.key === 'Home' && ctrl) return run(() => go(0));
  if (event.key === 'End' && ctrl) return run(() => go(pages.length - 1));
  return undefined;
});

// Files dropped on the window: open, or with a document open, added at its end or opened in its place
// (the list of pages takes them where they are dropped).
addEventListener('dragover', (event) => {
  event.preventDefault();
  if ([...event.dataTransfer.types].includes('Files')) document.body.classList.add('dropping');
});
addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) document.body.classList.remove('dropping');
});
addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('dropping');
  const paths = window.bridge.pathsOf([...event.dataTransfer.files]);
  if (!paths.length) return;
  if (!doc.isOpen) {
    app.openPaths(paths);
    return;
  }
  choose({
    title: t('drop.title'),
    symbol: 'filePlus',
    choices: [
      { value: 'add', icon: 'filePlus', label: t('drop.add'), detail: t('drop.addDetail'), primary: true },
      { value: 'open', icon: 'folderOpen', label: t('drop.open'), detail: t('drop.openDetail') },
    ],
  }).then((answer) => {
    if (answer === 'add') app.insertPaths(paths, doc.pages.length);
    else if (answer === 'open') app.openPaths(paths);
  });
});

