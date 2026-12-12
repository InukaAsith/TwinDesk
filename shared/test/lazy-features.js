// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Features with a switch that's off until turned on (or can be turned off) aren't loaded while off:
// their modules are required only where they're made (load…() in main.js, loadPad), never at the
// top of a main.js.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const LAZY = {
  'windows/main.js': ['gamepad', 'vcam', 'phone-remote', 'activity', 'mic'],
  'linux/main.js': ['a2dp', 'gamepad', 'vcam', 'phone-remote', 'activity', 'mic'],
  'mac/main.js': ['vcam', 'phone-remote', 'activity', 'mic'],
  'windows/mesh/main.js': ['mic'],
  'linux/mesh/main.js': ['mic'],
  'mac/mesh/main.js': ['mic'],
  // Move windows: its code loads only once a window moves
  'windows/pcapps.js': ['movewin'],
  'linux/pcapps.js': ['movewin'],
  'mac/appsend.js': ['movewin'],
};

for (const [file, mods] of Object.entries(LAZY)) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  for (const line of src.split('\n')) {
    if (!/^(const|let|var)\b.*require\(/.test(line)) continue; // top level only
    for (const m of mods) assert.ok(!new RegExp(`require\\(['"][./]*(shared/)?${m}(\\.js)?['"]\\)`).test(line), `${file} loads ${m} at start: ${line.trim()}`);
  }
  for (const m of mods) assert.ok(new RegExp(`require\\(['"][./]*(shared/)?${m}(\\.js)?['"]\\)`).test(src), `${file}: ${m} is never loaded`);
}

// ReZume (the ReZume plugin) loads its engine and shelf only once it's turned on, not when the plugin starts.
{
  const src = fs.readFileSync(path.join(ROOT, 'shared', 'plugins', 'rezume', 'main.js'), 'utf8');
  for (const line of src.split('\n')) if (/^(const|let|var)\b.*require\(['"]\.\/(engine|shelf)\.js['"]\)/.test(line)) assert.fail(`the ReZume plugin loads ${line.trim()} at start`);
  const inLoad = src.slice(src.indexOf('function loadNow()'));
  assert.ok(/require\('\.\/engine\.js'\)/.test(inLoad) && /require\('\.\/shelf\.js'\)/.test(inLoad), 'the ReZume plugin loads its engine and shelf in loadNow');
}

// Phone media (the Phone media plugin) loads what plays on the phone and the Bluetooth speaker only once
// each one's switch is on, not when the plugin starts.
{
  const src = fs.readFileSync(path.join(ROOT, 'shared', 'plugins', 'phone-media', 'main.js'), 'utf8');
  for (const line of src.split('\n')) if (/^\s{0,2}(const|let|var)\b.*require\(['"]\.\/(nowplaying|btaudio)\.js['"]\)/.test(line)) assert.fail(`the Phone media plugin loads ${line.trim()} at start`);
  assert.ok(/const loadNp = [\s\S]*require\('\.\/nowplaying\.js'\)[\s\S]*const loadBt = [\s\S]*require\('\.\/btaudio\.js'\)/.test(src), 'the Phone media plugin loads them in loadNp and loadBt');
}

// Camera sharing (the Camera sharing plugin) loads its CamShare (or CamMulti) only once Camera is on.
{
  const src = fs.readFileSync(path.join(ROOT, 'shared', 'plugins', 'camera', 'main.js'), 'utf8');
  for (const line of src.split('\n')) if (/^\s{0,2}(const|let|var)\b.*require\(['"]\.\/(camshare|cam-multi)\.js['"]\)/.test(line)) assert.fail(`the Camera sharing plugin loads ${line.trim()} at start`);
  const inLoad = src.slice(src.indexOf('const load = () => {'), src.indexOf('const apply = () => {'));
  assert.ok(/require\('\.\/camshare\.js'\)/.test(inLoad) && /require\('\.\/cam-multi\.js'\)/.test(inLoad), 'the Camera sharing plugin loads them in load');
}

// Terminal (the Terminal plugin, Windows and Linux): one-to-one, this computer → the other loads only once
// its switch is on.
{
  const src = fs.readFileSync(path.join(ROOT, 'shared', 'plugins', 'terminal', 'main.js'), 'utf8');
  for (const line of src.split('\n')) if (/^\s{0,2}(const|let|var) \w+ = (\w+\.\w+ \|\| )?require\(`\$\{dir\}\/terminal\.js`\)/.test(line)) assert.fail(`the Terminal plugin loads ${line.trim()} at start`);
  assert.ok(/const loadTerminal = \(\) => [^\n]*require\(`\$\{dir\}\/terminal\.js`\)/.test(src), 'the Terminal plugin loads terminal.js in loadTerminal');
  const one = src.slice(src.indexOf('const loadOne = () => {'));
  assert.ok(/!S\.get\(\)\.enabled\) return terminal;\n\s*const Terminal = loadTerminal\(\);/.test(one), 'one-to-one: only once it is on');
}

// Turned off, Camera stays loaded (stopped): the tab's switch shows the setting, not that it's loaded
// (it was on: true whenever CamShare existed, so the switch couldn't be turned off).
for (const file of Object.keys(LAZY)) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  assert.ok(!/camShare\.state, on: true/.test(src), `${file}: Camera's switch shows on whenever CamShare is loaded`);
}

console.log('lazy-features: passed');
