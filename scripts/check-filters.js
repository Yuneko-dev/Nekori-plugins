import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import process from 'node:process';

import {
  HomepageType,
  InputType as T,
  resolveValues,
  SettingPersistence,
} from '@nekori/api/plugin';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Exercise the same V3 field components the Electron renderer uses. No DOM or network.
const bundle = await build({
  stdin: {
    contents:
      "export * from './src/components/filters/input-fields'; export * from './src/lib/filter-utils';",
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  external: ['react', 'react-dom'],
});
const module = { exports: {} };
Function(
  'module',
  'exports',
  'require',
  bundle.outputFiles[0].text,
)(module, module.exports, createRequire(import.meta.url));
const { InputFields, addMultiTextValues, listingRequest, visibleGroupOptions } =
  module.exports;
const card = { type: HomepageType.Custom, title: 'Current', value: 'raw /#' };
const active = { author: '', enabled: false, count: 0 };
assert.deepEqual(listingRequest(card, ''), {
  action: { type: HomepageType.Custom, value: 'raw /#' },
});
assert.deepEqual(listingRequest(card, '', active), {
  query: '',
  filters: active,
});
assert.deepEqual(listingRequest(undefined, '  ', active), {
  query: '',
  filters: active,
});
assert.deepEqual(listingRequest(undefined, ' title ', active), {
  query: ' title ',
  filters: active,
});
assert.deepEqual(listingRequest(undefined, ' title '), { query: ' title ' });
assert.equal(listingRequest(undefined, ' ', {}), undefined);
const options = [
  { label: 'Everything', value: '' },
  { label: 'One', value: 'one' },
  { label: 'Two', value: 'two' },
];
const field = (type, defaultValue, extra) => ({
  key: type,
  label: 'Field: ' + type,
  type,
  defaultValue,
  ...extra,
});
const definitions = [
  {
    type: T.Group,
    label: 'Group A',
    children: [
      field(T.Text, 'title', { autocomplete: true }),
      field(T.MultiText, ['Slice of Life, Comedy'], { autocomplete: true }),
      field(T.Password, ''),
      field(T.Switch, true),
      { type: T.Separator },
      field(T.Checkbox, ['one'], { options }),
      field(T.XCheckbox, { include: ['one'], exclude: ['two'] }, { options }),
      field(T.Picker, 'one', { options }),
      field(T.Radio, '', { options }),
    ],
  },
  field(T.Number, 9, { min: 0, max: 10 }),
  field(T.Range, 8, { min: 0, max: 10, step: 2 }),
  field(T.DateTime, '2026-01-01T00:00:00.000Z'),
  field(T.Color, '#ff9933'),
];

const values = resolveValues(definitions, {
  text: '',
  switch: false,
  picker: '',
  number: 0,
  checkbox: [],
  xcheckbox: { include: ['one'], exclude: ['obsolete'] },
  range: 7,
  color: 'not-a-colour',
  stale: true,
});
assert.equal(values.text, '');
assert.equal(values.switch, false);
assert.equal(values.picker, '');
assert.equal(values.number, 0);
assert.deepEqual(values.checkbox, []);
assert.deepEqual(values.xcheckbox, { include: ['one'], exclude: ['two'] });
assert.equal(values.range, 8);
assert.equal(values.color, '#ff9933');
assert.equal(Object.hasOwn(values, 'stale'), false);
const render = (kind, nodes, resolved) =>
  renderToStaticMarkup(
    React.createElement(InputFields, {
      kind,
      definitions: nodes,
      values: resolved,
      plugin: {},
      set: assert.fail,
    }),
  );
const filters = render('filter', definitions, values);
for (const type of Object.values(T)) {
  if (type !== T.Group && type !== T.Separator)
    assert.ok(filters.includes('Field: ' + type), 'Missing field: ' + type);
}
for (const marker of [
  'Group A',
  '<hr',
  'Slice of Life, Comedy',
  'type="radio"',
  'type="password"',
  'type="datetime-local"',
  'type="range"',
  'type="color"',
])
  assert.ok(filters.includes(marker), 'Missing control: ' + marker);

// Layout groups remain fieldsets. Checkbox filters open on demand, unlike settings.
assert.match(filters, /<legend[^>]*>Group A<\/legend>/);
const groups = definitions[0].children.filter(node =>
  [T.Checkbox, T.XCheckbox].includes(node.type),
);
const closed = render('filter', groups, values);
assert.match(closed, /aria-expanded="false"[^>]*>Field: checkbox</);
assert.match(closed, /aria-expanded="false"[^>]*>Field: xcheckbox</);
assert.doesNotMatch(closed, /Everything|Include|Exclude|type="search"/);
const inline = render('setting', groups, values);
assert.doesNotMatch(inline, /aria-expanded=/);
assert.match(inline, /Everything/);
assert.match(inline, /Include/);
assert.match(inline, /Exclude/);
assert.deepEqual(
  visibleGroupOptions(options, ['two'], ' oNe '),
  options.slice(1),
);
assert.deepEqual(
  visibleGroupOptions(options, values.xcheckbox, 'no match'),
  options.slice(1),
);
assert.deepEqual(
  visibleGroupOptions(options, values.xcheckbox, 'every'),
  options,
);
assert.deepEqual(visibleGroupOptions(options, [], '  '), options);
assert.deepEqual(visibleGroupOptions(options, [], 'no match'), []);

const settings = [
  {
    type: T.Group,
    label: 'Nested settings',
    children: [
      field(T.Text, 'visible', {
        persistence: SettingPersistence.UntilUpdate,
        requiresRestart: true,
      }),
    ],
  },
  field(T.Switch, false, { persistence: SettingPersistence.Session }),
];
const rendered = render('setting', settings, resolveValues(settings, {}));
assert.match(rendered, /This session only/);
assert.match(rendered, /Until plugin update/);
assert.equal(rendered.match(/Restart the app to apply changes/g)?.length, 1);
assert.doesNotMatch(
  render('filter', settings, resolveValues(settings, {})),
  /Restart the app to apply changes/,
);
const noRestart = [field(T.Text, '', { requiresRestart: false })];
assert.doesNotMatch(
  render('setting', noRestart, resolveValues(noRestart, {})),
  /Restart the app to apply changes/,
);
assert.deepEqual(
  addMultiTextValues(
    ['Action'],
    'Slice of Life, Comedy\nAction\n\n  Fantasy  ',
  ),
  ['Action', 'Slice of Life, Comedy', 'Fantasy'],
);
console.log(
  'V3 filter and setting controls, field defaults and dynamic options passed.',
);
