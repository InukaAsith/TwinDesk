// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Dock icons' bundles and macshare:// links of the native app next to today's mac/dockstub.js and shared/foldermenu.js.
//   node native/engine/test/appmacdock.js <appmacdock-test>
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), Module = require('module');
const ROOT = path.join(__dirname, '../../..'), exe = path.resolve(process.argv[2]);
const at = fs.mkdtempSync(path.join(os.tmpdir(), 'tddock-')), home = (n) => path.join(at, n);
let bad = 0;
const same = (what, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) bad++, console.log(`FAIL ${what}:\n  ${a.slice(0, 1500)}\n  not ${b.slice(0, 1500)}`); };
// Today's, in a folder of its own with a stub beside it, and its home there.
const stub = path.join(at, 'mac-helper/.build/release/macshare-dockstub');
fs.mkdirSync(path.dirname(stub), { recursive: true }); fs.mkdirSync(path.join(at, 'mac')); fs.mkdirSync(home('js')); fs.mkdirSync(home('c'));
fs.writeFileSync(stub, '#!/bin/sh\n[ "$MACSHARE_DOCKSTUB" = 1 ] || exit 3\nread a; [ "$a" = \'menu ["One","Two"]\' ] && echo activate; echo focus 1; echo quit; read b; [ "$b" = exit ] && exit 0; exit 4\n', { mode: 0o755 });
fs.copyFileSync(path.join(ROOT, 'mac/dockstub.js'), path.join(at, 'mac/dockstub.js'));
const load = Module._load; Module._load = (n, ...a) => (n === 'electron' ? { app: {} } : load(n, ...a));
os.homedir = () => home('js');
const today = require(path.join(at, 'mac/dockstub.js')), menu = require(path.join(ROOT, 'shared/foldermenu.js'));
const ask = (list) => cp.execFileSync(exe, [home('c'), stub], { input: list.map((x) => JSON.stringify(x) + '\n').join(''), maxBuffer: 1e8 }).toString().trim().split('\n').map((l) => JSON.parse(l));
const tree = (base) => { const o = {}; const go = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) { const p = path.join(d, f.name); if (f.isDirectory()) go(p); else if (f.name !== 'macshare-stamp' && !p.includes('_CodeSignature') && f.name !== 'dockstub') o[path.relative(base, p)] = fs.readFileSync(p).toString('base64'); else o[path.relative(base, p)] = f.name === 'dockstub' ? fs.statSync(p).mode & 0o777 : 1; } }; go(base); return o; };

(async () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const apps = [{ id: 'a|b', name: 'Notes', icon: PNG }, { id: 'C:\\x & <y>', name: 'Notes', icon: '' }, { id: 'phone:com.a', name: 'C# / Tools: ?' }, { id: 'n' }, { id: 'é', name: 'Ünï çödé' + '😀'.repeat(40), icon: 'data:image/png;base64,' }, { id: 'k', name: 'Kept', keep: true }, { id: 'k', name: 'Kept' }];
  const js = []; for (const a of apps) js.push(path.relative(home('js'), await today.bundle(a, a.keep)));
  same('the bundles', ask(apps.map((a) => ({ op: 'bundle', ...a }))).map((p) => path.relative(home('c'), p)), js);
  same('what is in them', tree(home('c')), tree(home('js')));
  const urls = ['/a/b.app', '/Users/x/Applications/MacShare Apps/C# Tools?.app', '/é/%41 (1)!.app'];
  same('their addresses', ask(urls.map((dir) => ({ op: 'url', dir }))), urls.map(today.fileUrl));
  const texts = ['', `({"tile-data" = {"file-data" = {"_CFURLString" = "file:///a/C%23%20x.app/"; "_CFURLStringType" = 15;};};}, { _CFURLString = "file://localhost/b/\\"q\\".app/";}, {"_CFURLString"="file:///bad%zz/";}, {_CFURLString = plain;})`, '"_CFURLString" = "file:///\\\\U00e9.app/";'];
  const paths = (l) => [...l].sort();
  same('what the Dock keeps', ask(texts.map((text) => ({ op: 'paths', text }))).map(paths), texts.map((t) => paths(today.dockPaths(t))));
  // On a Mac the Dock there is read, which keeps none of these.
  await today.sweep(); ask([{ op: 'sweep' }]);
  same('swept', tree(home('c')), tree(home('js')));

  // Finder's Quick Actions: as they are now, over an older one, and not again.
  const finder = require(path.join(ROOT, 'mac/finder.js'));
  for (const h of ['js', 'c']) fs.mkdirSync(path.join(home(h), 'Library/Services/Share with phone (TwinDesk).workflow/Contents'), { recursive: true });
  finder.install(); same('the Quick Actions', [ask([{ op: 'services' }]), ask([{ op: 'services' }])], [[true], [false]]);
  same('what they are', tree(home('c')), tree(home('js')));

  const f = path.join(at, 'a file é.txt'), d = path.join(at, 'a folder'); fs.writeFileSync(f, ''); fs.mkdirSync(d);
  const hex = (s) => Buffer.from(s).toString('hex');
  const links = []; for (const what of ['send-files', 'qr-share', 'share-folder']) for (const h of [hex(f), hex(d), hex(d + '/'), hex(d).toUpperCase(), hex('/nowhere/at all'), hex('relative'), 'zz', 'abc', '', hex(d + '/../a folder')]) links.push(`macshare://${what}?h=${h}`, `macshare:${what}?x=1&h=${h}`, `macshare:///${what}?h=${h}#z`);
  const old = (url) => { for (const [what, v] of [['qr', menu.sendFromUrl(url, 'qr-share')], ['send', menu.sendFromUrl(url)], ['share', menu.fromUrl(url)]]) if (v !== null) return { what, value: v, paths: [] }; return { what: '', value: '', paths: [] }; };
  const got = ask(links.map((url) => ({ op: 'link', url }))); links.forEach((u, k) => same(u, got[k], old(u)));
  same('others', ask(['macshare://send?p=%2Fa%20b&p=c&p=/d+e', 'macshare://pc-app/phone%3Acom.a', 'macshare://pc-app/', 'https://x/send-files?h=00'].map((url) => ({ op: 'link', url }))),
    [{ what: 'files', value: '', paths: ['/a b', '/d e'] }, { what: 'app', value: 'phone:com.a', paths: [] }, { what: '', value: '', paths: [] }, { what: '', value: '', paths: [] }]);

  if (process.platform !== 'win32') {
    same('one that runs', ask([{ op: 'run', id: 'r', name: 'Runs' }])[0], 'activate0;focus1;quit0;');
    same('… its bundle goes after it', fs.existsSync(path.join(home('c'), 'Library/Application Support/TwinDesk/Dock Apps.noindex/Runs.app')), false);
  }
  fs.rmSync(at, { recursive: true, force: true });
  if (!bad) console.log(`The Dock's icons and links: ${links.length + 12} the same`);
  process.exit(bad ? 1 : 0);
})();
