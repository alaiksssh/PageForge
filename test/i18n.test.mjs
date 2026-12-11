import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DICTIONARIES, LANGUAGES, translator } from '../src/shared/i18n.mjs';
import { ICONS } from '../src/ui/js/icons.js';

const { en } = DICTIONARIES;
const placeholders = (text) => [...JSON.stringify(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const shape = (text) => (typeof text === 'object' ? Object.keys(text).sort().join() : 'text');

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'locales' ? [] : sources(file);
    return /\.(m?js|html)$/.test(entry.name) ? [fs.readFileSync(file, 'utf8')] : [];
  });
}
const code = sources(path.resolve('src')).join('\n');

// Keys built from a value in the code: tools, fonts, export qualities, places of page numbers; themes
// and colours by name.
const families = /^(tool\.(select|text|highlight|pen|rect|ellipse|line|arrow|note|signature)|font\.|export\.dpi\d|stamps\.(top|bottom)|theme\.|accent\.)/;

test('every language has the keys, plural forms and placeholders of English', () => {
  assert.deepEqual(LANGUAGES.map((language) => language.id).sort(), Object.keys(DICTIONARIES).sort());
  for (const [id, words] of Object.entries(DICTIONARIES)) {
    assert.deepEqual(Object.keys(words).sort(), Object.keys(en).sort(), id);
    for (const [key, text] of Object.entries(en)) {
      assert.equal(shape(words[key]), shape(text), `${id} ${key}`);
      assert.deepEqual(placeholders(words[key]), placeholders(text), `${id} ${key}`);
    }
  }
});

test('every key the code asks for exists', () => {
  const used = new Set();
  for (const match of code.matchAll(/\bt\(\s*'([\w.]+)'/g)) used.add(match[1]);
  for (const match of code.matchAll(/'([a-z]+\.[\w.]+)'/g)) if (/^(update|unsaved|save|split|export)\./.test(match[1])) used.add(match[1]);
  const missing = [...used].filter((key) => !Object.hasOwn(en, key));
  assert.deepEqual(missing, []);
});

test('no key of the dictionaries is left unused', () => {
  const unused = Object.keys(en).filter((key) => !code.includes(`'${key}'`) && !code.includes(`"${key}"`) && !families.test(key));
  assert.deepEqual(unused, []);
});

test('the French words follow French rules', () => {
  const french = translator('fr');
  assert.equal(french.t('status.selected', { count: 1 }), '1 page sélectionnée');
  assert.equal(french.t('zoom.percent', { n: 50 }), '50 %');
});

test('every icon the code names exists', () => {
  const named = new Set([...code.matchAll(/\bicon(?:\(|: )'(\w+)'/g)].map((match) => match[1]));
  assert.deepEqual([...named].filter((name) => !ICONS[name]), []);
});
