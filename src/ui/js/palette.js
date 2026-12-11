// The command palette (Ctrl+K), as in the other apps of the series: a few letters find a command, a
// tool, a recent file, a theme; a number goes to that page. Its items are built when it opens.
import { h, icon, call } from './dom.js';
import { t, language } from './i18n.js';
import { rankItems, pageAsked } from '/shared/palette.mjs';
import { LANGUAGES } from '/shared/i18n.mjs';
import { THEME_BASES, THEME_ACCENTS } from './themes.js';
import { openSettings } from './dialogs.js';
import { TOOLS } from './tools.js';

function itemsOf(app) {
  const { doc } = app;
  const open = doc.isOpen;
  const command = (symbol, label, run, hint = '') => ({ icon: symbol, label, run, hint, weight: 0 });
  const withDoc = open ? (list) => list : () => [];
  return [
    command('folderOpen', t('file.open'), () => app.openPicked(), 'Ctrl+O'),
    ...withDoc([
      command('floppy', t('file.save'), () => app.output.save(), 'Ctrl+S'),
      command('copy', t('file.saveCopy'), () => app.output.saveCopy()),
      command('download', t('file.saveAs'), () => app.output.saveAs(), `Ctrl+${t('key.shift')}+S`),
      command('lock', t('file.saveProtected'), () => app.output.saveProtected()),
      command('compress', t('file.saveCompressed'), () => app.output.saveCompressed()),
      command('printer', t('file.print'), () => app.output.print(), 'Ctrl+P'),
      command('image', t('pages.exportImages'), () => app.output.exportImages()),
      command('search', t('find.title'), () => app.find.open(), 'Ctrl+F'),
      command('numbers', t('stamps.title'), () => app.stamps.open()),
      command('undo', t('edit.undo'), () => doc.undo(), 'Ctrl+Z'),
      command('redo', t('edit.redo'), () => doc.redo(), 'Ctrl+Y'),
      command('rotateLeft', t('pages.rotateLeft'), () => app.rotate(-90)),
      command('rotateRight', t('pages.rotateRight'), () => app.rotate(90)),
      command('duplicate', t('pages.duplicate'), () => app.duplicate()),
      command('trash', t('pages.delete'), () => app.deletePages()),
      command('filePlus', t('pages.insert'), () => app.insertPicked()),
      command('extract', t('pages.extract'), () => app.output.extract()),
      command('split', t('split.title'), () => app.output.split()),
      command('zoomIn', t('zoom.in'), () => app.view.setZoom(app.view.zoom * 1.2), 'Ctrl++'),
      command('zoomOut', t('zoom.out'), () => app.view.setZoom(app.view.zoom / 1.2), 'Ctrl+-'),
      command('fit', t('zoom.fit'), () => app.view.fit(), 'Ctrl+0'),
      ...TOOLS.map((tool) => ({
        ...command(tool.icon, t(`tool.${tool.id}`), () => app.tools.setTool(tool.id), tool.key), detail: t('palette.tool'), weight: 1,
      })),
    ]),
    command('gear', t('settings.title'), () => openSettings(app)),
    command('keyboard', t('shortcuts.show'), () => call('showShortcuts'), 'F1'),
    ...THEME_BASES.map((theme) => ({ ...command('palette', t('palette.theme', { name: theme.name }), () => call('setTheme', theme.id)), weight: 2 })),
    ...THEME_ACCENTS.map((accent) => ({ ...command('palette', t('palette.accent', { name: accent.name }), () => call('setAccent', accent.id)), weight: 2 })),
    ...LANGUAGES.filter(({ id }) => id !== language)
      .map(({ id, name }) => ({ ...command('text', name, () => app.changeLanguage(id)), detail: t('settings.language'), weight: 2 })),
    ...(app.state.recent || []).filter((item) => item.here).map((item) => ({
      icon: 'clock',
      label: item.name,
      detail: t('palette.recent'),
      keywords: item.path,
      weight: 3,
      run: () => app.openPaths([item.path]),
    })),
  ];
}

export function openPalette(app) {
  if (document.querySelector('dialog[open]')) return;
  const items = itemsOf(app);
  let shown = [];
  let active = 0;

  const list = h('div', { class: 'palette-list', role: 'listbox' });
  const input = h('input', {
    class: 'field palette-input',
    placeholder: t('palette.placeholder'),
    'aria-label': t('palette.title'),
    spellcheck: 'false',
    onInput: () => {
      active = 0;
      render();
    },
    onKeydown: (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!shown.length) return;
        active = (active + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
        paint();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        run(shown[active]);
      }
    },
  });
  const dialog = h('dialog', { class: 'palette' }, input, list,
    h('div', { class: 'palette-keys' }, t('palette.keys')));
  dialog.addEventListener('close', () => dialog.remove());
  // A click outside the box closes it, as in other apps.
  dialog.addEventListener('pointerdown', (event) => {
    if (event.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();
  input.focus();

  function run(item) {
    if (!item) return;
    dialog.close();
    item.run();
  }

  /** A number typed goes to that page, first in the list. */
  function goItem() {
    const n = pageAsked(input.value);
    const pages = app.doc.pages;
    if (!n || n > pages.length) return [];
    return [{ icon: 'file', label: t('palette.goTo', { n }), detail: t('palette.pageOf', { count: pages.length }), run: () => app.view.scrollTo(pages[n - 1].key) }];
  }

  function render() {
    shown = [...goItem(), ...rankItems(items, input.value)];
    list.replaceChildren(...(shown.length ? shown.map((item, i) => h('button', {
      class: 'palette-item',
      role: 'option',
      tabindex: -1,
      onPointermove: () => {
        if (active === i) return;
        active = i;
        paint();
      },
      onClick: () => run(item),
    }, icon(item.icon), h('span', { class: 'palette-label' }, item.label),
    item.detail && h('small', {}, item.detail),
    item.hint && h('kbd', {}, item.hint))) : [h('p', { class: 'palette-empty' }, t('palette.nothing'))]));
    paint();
  }

  function paint() {
    [...list.children].forEach((el, i) => el.setAttribute('aria-selected', String(i === active)));
    list.children[active]?.scrollIntoView({ block: 'nearest' });
  }

  render();
}
