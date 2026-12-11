import { h, button, icon, call } from './dom.js';
import { THEME_BASES, THEME_ACCENTS, previewOf } from './themes.js';
import { BASES, accentOn } from '/shared/themes.mjs';
import { dropdown } from './menu.js';
import { t, language } from './i18n.js';
import { LANGUAGES } from '/shared/i18n.mjs';

export function openDialog(...children) {
  const dialog = h('dialog', {}, ...children);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export function dialogHead({ title, symbol, tint = 'accent' }) {
  return h('header', { class: 'dialog-head', style: { '--tint': `var(--${tint})` } },
    h('span', { class: 'badge-icon' }, icon(symbol)),
    h('h2', {}, title));
}

/** With `confirmFirst`, Enter confirms at once. */
export function confirmAction({ title, text, action, symbol = 'trash', danger = true, confirmFirst = false }) {
  return new Promise((resolve) => {
    let result = false;
    const dialog = openDialog(
      dialogHead({ title, symbol, tint: danger ? 'low' : 'accent' }),
      h('p', {}, text),
      h('div', { class: 'dialog-actions' },
        button({ label: t('common.cancel'), autofocus: !confirmFirst, onClick: () => dialog.close() }),
        button({
          label: action,
          autofocus: confirmFirst,
          class: danger ? 'danger solid' : 'primary',
          onClick: () => {
            result = true;
            dialog.close();
          },
        })),
    );
    dialog.addEventListener('close', () => resolve(result));
  });
}

/**
 * Several ways out: `choices` are { value, label, detail, icon, primary }. Resolves to the value
 * chosen, or null when the dialog is closed.
 */
export function choose({ title, text, symbol, choices, tint }) {
  return new Promise((resolve) => {
    let result = null;
    const dialog = openDialog(
      dialogHead({ title, symbol, tint }),
      text && h('p', {}, text),
      h('div', { class: 'choices' }, ...choices.map((choice) => h('button', {
        class: `choice-row ${choice.primary ? 'primary-choice' : ''}`,
        autofocus: choice.primary,
        onClick: () => {
          result = choice.value;
          dialog.close();
        },
      },
      choice.icon && icon(choice.icon),
      h('span', {}, h('b', {}, choice.label), choice.detail && h('small', {}, choice.detail))))),
      h('div', { class: 'dialog-actions' }, button({ label: t('common.cancel'), onClick: () => dialog.close() })),
    );
    dialog.addEventListener('close', () => resolve(result));
  });
}

/** A line of text, or with `multiline` a box of several lines (Ctrl+Enter validates). */
export function askText({ title, text, value = '', action = t('common.ok'), symbol = 'pencil', multiline = false, type = 'text', placeholder }) {
  return new Promise((resolve) => {
    let result = null;
    const input = multiline
      ? h('textarea', { class: 'field area', spellcheck: 'true', rows: 5, placeholder })
      : h('input', { class: 'field', type, spellcheck: 'false', placeholder });
    input.value = value;
    const submit = () => {
      result = input.value;
      dialog.close();
    };
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || (multiline && !event.ctrlKey)) return;
      // Closing restores focus to the opener, which this Enter would otherwise click.
      event.preventDefault();
      event.stopPropagation();
      submit();
    });
    const dialog = openDialog(
      dialogHead({ title, symbol }),
      text && h('p', {}, text),
      input,
      h('div', { class: 'dialog-actions' },
        button({ label: t('common.cancel'), onClick: () => dialog.close() }),
        button({ label: action, class: 'primary', onClick: submit })),
    );
    input.select();
    dialog.addEventListener('close', () => resolve(result));
  });
}

export function openSettings(app) {
  const themes = h('div', { class: 'themes', role: 'radiogroup', 'aria-label': t('settings.background') });
  const accents = h('div', { class: 'accents', role: 'radiogroup', 'aria-label': t('settings.accent') });
  const signatures = h('div', { class: 'signature-list' });
  const render = () => {
    const accent = THEME_ACCENTS.find((item) => item.id === app.state.accent) || THEME_ACCENTS[0];
    const preview = (id) => {
      const { bg, surface, text } = BASES[id].colors;
      return h('span', { class: 'theme-preview', style: { '--a': bg, '--b': surface, '--c': accentOn(id, accent.id), '--d': text } },
        h('i'), h('i'), h('i'));
    };
    themes.replaceChildren(...THEME_BASES.map((theme) => {
      const on = (app.state.theme || 'grey') === theme.id;
      const look = theme.auto
        ? h('span', { class: 'theme-split' }, preview(BASES[theme.id].auto.dark), preview(BASES[theme.id].auto.light))
        : preview(theme.id);
      return h('button', {
        class: `theme ${on ? 'active' : ''}`, role: 'radio', 'aria-checked': String(on), 'data-theme': theme.id, title: theme.name,
        onClick: () => call('setTheme', theme.id),
      }, look, h('span', {}, theme.name));
    }));
    accents.replaceChildren(...THEME_ACCENTS.map((item) => {
      const on = accent.id === item.id;
      return h('button', {
        class: `accent ${on ? 'active' : ''}`, role: 'radio', 'aria-checked': String(on), 'aria-label': item.name,
        'data-accent': item.id, title: item.name,
        style: { '--swatch': previewOf(app.state.theme || 'grey', item.id).accent },
        onClick: () => call('setAccent', item.id),
      });
    }));
    const saved = app.state.signatures || [];
    signatures.replaceChildren(...(saved.length
      ? saved.map((data, i) => h('div', { class: 'signature-row' },
        h('img', { src: data, alt: '' }),
        button({ icon: 'trash', title: t('signature.remove'), class: 'ghost', onClick: () => call('removeSignature', i) })))
      : [h('p', { class: 'settings-text' }, t('signature.none'))]));
  };

  const dialog = openDialog(
    dialogHead({ title: t('settings.title'), symbol: 'gear' }),
    h('h3', {}, t('settings.language')),
    dropdown({
      class: 'language',
      title: t('settings.language'),
      value: language,
      options: LANGUAGES.map(({ id, name }) => ({ value: id, label: name })),
      onChange: (id) => app.changeLanguage(id),
    }),
    h('h3', {}, t('settings.theme')),
    h('div', { class: 'stack' }, t('settings.background'), themes),
    h('div', { class: 'stack' }, t('settings.accent'), accents),
    h('h3', {}, t('signature.saved')),
    signatures,
    h('h3', {}, t('shortcuts.title')),
    button({ icon: 'keyboard', label: t('shortcuts.show'), class: 'settings-shortcuts', onClick: () => call('showShortcuts') }),
    h('div', { class: 'dialog-actions' },
      button({ label: t('common.close'), class: 'primary', autofocus: true, onClick: () => dialog.close() })),
  );
  dialog.classList.add('settings-dialog');
  render();
  dialog.addEventListener('close', app.subscribe(render));
}
