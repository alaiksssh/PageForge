// Every shortcut of PageForge, grouped as on screen: shown in their own window (shortcuts.html) and,
// the first ones, on the welcome screen. PageForge has no shortcuts the user can change.
import { t } from './i18n.js';
import { TOOLS } from './tools.js';

export const shortcutList = () => [
  [t('sc.document'), [
    ['Ctrl + O', t('file.open')],
    ['Ctrl + S', t('file.save')],
    [`Ctrl + ${t('key.shift')} + S`, t('file.saveAs')],
    ['Ctrl + P', t('file.print')],
    ['Ctrl + K', t('palette.title')],
    ['Ctrl + F', t('find.title')],
    [`${t('key.enter')} / ${t('key.shift')} + ${t('key.enter')}`, t('find.nextPrevious')],
    ['Ctrl + Z', t('edit.undo')],
    ['Ctrl + Y', t('edit.redo')],
    ['F1', t('shortcuts.title')],
  ]],
  [t('sc.view'), [
    ['Ctrl + + / Ctrl + -', t('sc.zoom')],
    [t('key.ctrlWheel'), t('sc.zoom')],
    ['Ctrl + 0', t('zoom.fit')],
    [t('key.pages'), t('sc.otherPage')],
    [`Ctrl + ${t('key.homeEnd')}`, t('sc.ends')],
  ]],
  [t('sc.tools'), [
    ...TOOLS.map((tool) => [tool.key, t(`tool.${tool.id}`)]),
    [t('key.escape'), t('sc.escape')],
    [t('key.dblclick'), t('sc.editText')],
    ['← → ↑ ↓', t('sc.nudge')],
    [t('key.delete'), t('sc.deleteMark')],
  ]],
  [t('sc.pagesList'), [
    [t('key.ctrlClick'), t('sc.several')],
    [t('key.shiftClick'), t('sc.range')],
    ['Ctrl + A', t('sc.selectAll')],
    ['↑ ↓', t('sc.otherPage')],
    [t('key.delete'), t('pages.delete')],
    [t('key.drag'), t('sc.reorder')],
    [t('key.dropFiles'), t('sc.dropFiles')],
  ]],
];
