// The welcome screen of a first start, as in the other apps of the series: language, what PageForge
// does, then the shortcuts worth knowing. The language is saved at once, as in the settings. The main
// process shows the screen again once its file (welcome-done.txt in the app data) is deleted.
import { h, button, icon, call } from './dom.js';
import { t, language } from './i18n.js';
import { LANGUAGES } from '/shared/i18n.mjs';

const STEPS = ['language', 'tour', 'ready'];

/** What PageForge does, one line each. */
const TOUR = [
  ['folderOpen', 'welcome.tourOpen', 'welcome.tourOpenText'],
  ['pen', 'welcome.tourDraw', 'welcome.tourDrawText'],
  ['pages', 'welcome.tourPages', 'welcome.tourPagesText'],
  ['search', 'welcome.tourFind', 'welcome.tourFindText'],
  ['numbers', 'welcome.tourStamps', 'welcome.tourStampsText'],
  ['lock', 'welcome.tourSave', 'welcome.tourSaveText'],
];

/** Shortcuts worth knowing from the start. The shortcuts window shows them all. */
const SHORTCUTS = () => [
  ['Ctrl + K', t('palette.title')],
  ['Ctrl + F', t('find.title')],
  ['Ctrl + S', t('file.save')],
  ['Ctrl + Z', t('edit.undo')],
  ['V T H D', t('welcome.toolKeys')],
  [t('key.escape'), t('sc.escape')],
  [t('key.dropFiles'), t('sc.dropFiles')],
  ['F1', t('shortcuts.title')],
];

export function openWelcome(app) {
  let step = 0;
  const body = h('div', { class: 'welcome-body' });
  const progress = h('span', { class: 'welcome-step' });
  const dots = h('div', { class: 'welcome-dots', 'aria-hidden': 'true' });
  const back = button({ icon: 'back', label: t('welcome.back'), onClick: () => go(step - 1) });
  const next = button({ label: t('welcome.next'), class: 'primary welcome-next', onClick: () => go(step + 1) });
  const skip = button({ label: t('welcome.skip'), class: 'ghost', onClick: () => finish() });

  const dialog = h('dialog', { class: 'welcome' },
    h('header', { class: 'welcome-head' },
      h('img', { src: 'icon.png', alt: '' }),
      h('div', {}, h('h2', {}, t('welcome.title')), progress),
      dots),
    body,
    h('div', { class: 'dialog-actions' }, skip, h('span', { class: 'grow' }), back, next));
  // Escape would leave the screen without its file written: it would come back at every start.
  dialog.addEventListener('cancel', (event) => event.preventDefault());
  document.body.append(dialog);
  dialog.showModal();

  function go(to) {
    if (to >= STEPS.length) {
      finish();
      return;
    }
    step = Math.max(0, to);
    render();
  }

  async function finish() {
    const { ok } = await call('welcomeDone');
    if (!ok) return;
    dialog.close();
    dialog.remove();
  }

  function render() {
    const name = STEPS[step];
    dialog.dataset.step = name;
    progress.textContent = t('welcome.step', { n: step + 1, total: STEPS.length });
    dots.replaceChildren(...STEPS.map((_, i) => h('i', { class: i === step ? 'on' : i < step ? 'done' : '' })));
    back.hidden = step === 0;
    skip.hidden = step === STEPS.length - 1;
    next.replaceChildren(t(step === STEPS.length - 1 ? 'welcome.start' : 'welcome.next'));
    const parts = ({ language: languageStep, tour: tourStep, ready: readyStep })[name]();
    body.replaceChildren(...parts.filter(Boolean));
    // "Suivant" holds the focus unless a choice of the step has it, so Enter goes on through the steps.
    if (!body.contains(document.activeElement)) next.focus();
  }

  function languageStep() {
    return [
      h('h3', {}, t('welcome.languageTitle')),
      h('p', {}, t('welcome.intro')),
      h('div', { class: 'welcome-languages', role: 'radiogroup', 'aria-label': t('settings.language') },
        ...LANGUAGES.map(({ id, name }) => h('label', { class: 'choice' },
          h('input', {
            type: 'radio',
            name: 'language',
            checked: id === language,
            // The page opens again in that language, on this first step.
            onChange: () => app.changeLanguage(id),
          }),
          h('b', {}, name)))),
    ];
  }

  function tourStep() {
    return [
      h('h3', {}, t('welcome.tourTitle')),
      h('div', { class: 'welcome-tour' }, ...TOUR.map(([symbol, title, text]) => h('div', { class: 'welcome-row' },
        icon(symbol), h('span', {}, h('b', {}, t(title)), h('small', {}, t(text)))))),
    ];
  }

  function readyStep() {
    return [
      h('h3', {}, t('welcome.readyTitle')),
      h('p', {}, t('welcome.readyText')),
      h('div', { class: 'keys welcome-keys' }, ...SHORTCUTS().flatMap(([key, text]) => [h('kbd', {}, key), h('span', {}, text)])),
      h('div', { class: 'welcome-more' },
        button({ icon: 'keyboard', label: t('shortcuts.show'), class: 'ghost', onClick: () => call('showShortcuts') })),
    ];
  }

  render();
}
