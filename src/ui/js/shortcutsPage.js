// The window of the shortcuts (shortcuts.html), opened from the settings, the palette, the welcome
// screen or F1. It takes the language and theme given in its address.
import { h } from './dom.js';
import { applyTheme } from './themes.js';
import { shortcutList } from './shortcuts.js';
import { translatePage } from './i18n.js';

const params = new URLSearchParams(location.search);
applyTheme(params.get('theme'), params.get('accent'));
translatePage();

document.querySelector('#shortcuts').replaceChildren(...shortcutList().map(([group, keys]) => h('section', {},
  h('h2', { class: 'caption' }, group),
  h('div', { class: 'keys' }, ...keys.flatMap(([key, text]) => [h('kbd', {}, key), h('span', {}, text)])))));

addEventListener('keydown', (event) => {
  if (event.key === 'Escape') window.close();
});
