// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/dockstub.js: a Dock bundle whose app name has # or ? (C# Tools) keeps its whole path in the
// Dock's file URL, and a bundle the Dock keeps under that name is recognised, not swept away.
// Run: node --test mac/test/dockstub-url.test.js
'use strict';

const assert = require('assert');
const { test } = require('node:test');
const Module = require('module');

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: {} };
  return load.call(this, id, ...args);
};
const { fileUrl, dockPaths } = require('../dockstub.js');
Module._load = load;

const DIR = '/Users/x/Applications/MacShare Apps/C# Tools?.app';

test('the Dock URL keeps # and ? in the path', () => {
  const url = fileUrl(DIR);
  assert.strictEqual(new URL(url).pathname, '/Users/x/Applications/MacShare%20Apps/C%23%20Tools%3F.app/');
  assert.strictEqual(decodeURIComponent(new URL(url).pathname), `${DIR}/`);
});

test('a kept bundle with # and ? in its name is recognised from defaults output', () => {
  const out = `(\n    {\n        "tile-data" = {\n            "file-data" = {\n                "_CFURLString" = "${fileUrl(DIR)}";\n                "_CFURLStringType" = 15;\n            };\n        };\n    }\n)`;
  assert.deepStrictEqual([...dockPaths(out)], [DIR]);
});

test('percent, quotes and plain names round trip too', () => {
  const dirs = ['/Users/x/Applications/MacShare Apps/100% Fun.app', '/Users/x/Applications/MacShare Apps/Say "Hi".app', '/Users/x/Applications/MacShare Apps/Notes.app'];
  // defaults escapes the quote inside its quoted string
  const out = dirs.map((d) => `"_CFURLString" = "${fileUrl(d).replace(/"/g, '\\"')}";`).join('\n');
  assert.deepStrictEqual([...dockPaths(out)], dirs);
});
