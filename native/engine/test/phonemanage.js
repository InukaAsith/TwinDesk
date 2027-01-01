// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonemanage.cpp against shared/phoneapps.js: the same commands to a made-up phone and the same replies to the page.
//   node native/engine/test/phonemanage.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process'), path = require('path'), assert = require('assert');
const { PhoneApps, argsFor } = require('../../../shared/phoneapps.js');
const exe = path.resolve(process.argv[2]), scenes = Number(process.argv[3]) || 500;
let seed = Number(process.argv[4]) || 1; const first = seed;
const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) / 0x800000; }, pick = (l) => l[Math.floor(rnd() * l.length)], maybe = (p) => rnd() < p, some = (l, p) => l.filter(() => maybe(p));
const PKGS = ['com.whatsapp', 'com.a.b', 'com.corp.mail', 'com.came.with', 'com.my.home', 'com.my.keys', 'com.my.sms', 'com.android.settings', 'com.twindesk.android', 'a.b_c'], USERS = [0, 10, 11, 95, 150, 999];
const png = 'data:image/png;base64,AAAA', err = () => pick(['', '', '', 'Error: no\n', 'java.lang.SecurityException: x', 'Failure [DELETE_FAILED_DEVICE_POLICY_MANAGER]', 'one\n two \n', 'Unknown command: x', 'é'.repeat(250)]);
const code = () => (maybe(0.9) ? 0 : pick([1, -1, 255]));
const comp = () => pick(PKGS) + '/' + pick(['.Main', 'com.x.Y', '$z', '']);
const users = () => 'Users:\n' + some(USERS, 0.6).map((u) => `\tUserInfo{${u}:${pick(['Owner', 'Work profile', 'XSpace', 'Secure Folder', 'Anna'])}:${pick(['4c13', '1030', '10b0', '1090'])}}${maybe(0.8) ? ' running' : ''}\n`).join('');
const dump = () => 'Users:\n' + USERS.map((u) => `  UserInfo{${u}:x:1030} serialNo=${u}\n    Type: ${pick(['android.os.usertype.profile.MANAGED', 'android.os.usertype.profile.CLONE', 'android.os.usertype.full.SECONDARY'])}\n    State: ${pick(['RUNNING_UNLOCKED', 'RUNNING_LOCKED', '-1'])}\n`).join('');
const acts = (p) => ['2 activities found:', ...some(PKGS, p).flatMap((x) => ['  Activity #0:', '    priority=0 match=0x108000', `    ${x}/${pick(['.Main', x + '.Main'])}`])].join('\n') + '\n';
const list = (p) => some(PKGS, p).map((x) => `package:${x}${pick(['', '\r', ' '])}\n`).join('');
const pkg = (x) => (maybe(0.1) ? '' : `${maybe(0.3) ? 'Key Set Manager:\n  [x]\n' : ''}Packages:\n  Package [${x}] (abc):\n    versionCode=1 minSdk=2\n${maybe(0.9) ? `    versionName=${pick(['1.2.3', ' 9 beta ', 'é'.repeat(70), ''])}${pick(['', '\r'])}\n` : ''}`
  + `    ${pick(['flags', 'pkgFlags', 'privateFlags'])}=[ ${pick(['SYSTEM HAS_CODE', 'HAS_CODE', 'SYSTEM_EXT', 'HAS_CODE\n SYSTEM'])} ]\n`
  + USERS.filter(() => maybe(0.9)).map((u) => `    User ${u}: ceDataInode=1 ${maybe(0.9) ? 'installed=' + maybe(0.8) : 'notinstalled=true'} hidden=false stopped=${maybe(0.5)} enabled=${pick([0, 1, 2, 3, 'x2'])} instant=false\n`).join('')
  + (maybe(0.5) ? `\nHidden system packages:\n  Package [${x}] (def):\n    versionName=0.1\n    flags=[ SYSTEM ]\n` : ''));
const sizes = () => (maybe(0.2) ? '' : `Latency: 1ms\nPackage Names: ${JSON.stringify(PKGS)}${pick(['', ' ', '\r'])}\nApp Sizes: [${PKGS.map(() => pick([1, 2e9, '"5"', 'null'])).join(',')}]\nApp Data Sizes: [${PKGS.map(() => pick([1, 77])).join(',')}]${maybe(0.1) ? 'x' : ''}\nCache Sizes: [${maybe(0.1) ? '1,' : PKGS.map(() => pick([0, 1e6])).join(',')}]\n`);
function phone() {
  const say = {}, put = (k, out, c = code()) => { say[k] = { code: c, out, err: err() }; };
  const list2 = (u) => ['am force-stop', 'pm clear', 'pm disable-user', 'pm enable', 'pm uninstall', 'pm uninstall -k'].forEach((c) => PKGS.forEach((x) => put(`${c} --user ${u} ${x}`, pick(['Success\n', 'Success\n', '', `Package ${x} new state: disabled-user\n`, `Package ${x} new state: enabled\n`, 'Package new state: default', 'Failure [x]\n', ' Success', 'Error: x']))));
  put('pm list users', maybe(0.95) ? users() : ''), put('dumpsys user', dump()), put('dumpsys diskstats', sizes()), put('dumpsys webviewupdate', pick(['', `  Current WebView package (name, version): (${pick(PKGS)}, 1)\n`, 'Current WebView package is null', `Current WebView package: ${pick(PKGS)}\n`, 'Current WebView package (x): (, 1)\nCurrent WebView package (y): (a.b_c, 2)']));
  for (const a of ['-s -u', '-s', '-s -d', '-3 -d']) put(`pm list packages ${a} --user 0`, list(0.5));
  for (const x of PKGS) put('dumpsys package ' + x, pkg(x));
  for (const u of USERS) {
    list2(u), put(`cmd package query-activities --brief --user ${u} -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`, acts(0.5)), put(`pm list packages -3 --user ${u}`, list(0.5));
    put(`cmd package resolve-activity --brief --user ${u} -a android.intent.action.MAIN -c android.intent.category.HOME`, pick([`priority=0\n${comp()}\n`, 'com.my.home/.Home\n', 'android/com.android.internal.app.ResolverActivity\n', '', 'No activity found']));
    put(`cmd package query-activities --brief --user ${u} -a android.intent.action.MAIN -c android.intent.category.HOME`, maybe(0.8) ? acts(0.2) : '');
    put(`settings get --user ${u} secure default_input_method`, pick([comp(), 'com.my.keys/.Ime\n', 'null\n', '', 'x']));
    for (const [s, r] of [['sms', 'SMS'], ['dialer', 'DIALER']]) put(`settings get --user ${u} secure ${s}_default_application`, pick([pick(PKGS) + '\n', 'null\n', ''])), put(`cmd role get-role-holders --user ${u} android.app.role.${r}`, pick([pick(PKGS) + '\n', 'com.my.sms;com.a.b\n', '']));
    for (const x of PKGS) put(argsFor('appInfo', x, u).join(' '), pick(['Starting: Intent\n', 'Error: no']));
  }
  for (const u of USERS) for (const x of PKGS) for (const c of ['pm uninstall -k', 'cmd package install-existing']) put(`${c} --user ${u} ${x}`, pick(['Success\n', `Package ${x} installed for user: ${u}\n`, '']));
  return say;
}
const prof = () => some([10, 11, 999], 0.6).map((user) => ({ user, quiet: false, apps: some(PKGS, 0.5).map((id) => ({ id, name: 'N ' + id, icon: pick(['', png]) })) }));
const id = () => pick([pick(PKGS), pick(PKGS), `${pick(PKGS)}@${pick(USERS)}`, `${pick(PKGS)}@${pick(USERS)}`, pick(['', 'com', 'com.a.b; reboot', 'com.a@x', 7, null, undefined])]);
const ask = () => { const o = { a: pick(['users', 'users', 'list', 'info', 'info', 'info', 'appInfo', 'pin', 'manage', 'manage', 'stop', 'clear', 'off', 'on', 'uninstall', 'uninstall', 'remove', 'restore', 'no']), id: id() };
  if (o.a === 'pin' && typeof o.id === 'number') o.id = 'x';
  if (maybe(0.5)) o.dev = maybe(0.9) ? 'D1' : 'D2'; if (maybe(0.8)) o.sure = pick([true, true, true, 1]); if (maybe(0.3)) o.keepData = true; if (maybe(0.3)) o.fresh = true; if (o.a === 'manage') o.on = maybe(0.8); if (maybe(0.5)) o.name = pick(['An app', '', 'é'.repeat(120)]); return maybe(0.98) ? o : pick([null, 5]); };
async function real(q) {
  const log = [], todo = [], ph = { apps: q.apps, users: [], profiles: q.profiles }; let now = 1e6, cur = null, manage = q.manage;
  const was = Date.now; Date.now = () => now;
  const adb = { run: (a, { timeout }) => { log.push([a, timeout]); return new Promise((ok) => todo.push(() => ok(q.says[a.slice(3).join(' ')] || { code: 0, out: '', err: '' }))); } };
  const p = new PhoneApps({ views: () => (q.pins ? { pin: (i, n) => log.push(['pin', i, n]) } : {}), settings: () => ({ manageApps: manage }), save: (s) => { manage = s.manageApps; log.push(s); }, phone: () => cur });
  const turn = () => new Promise((ok) => setImmediate(ok)), all = async () => { await turn(); while (todo.length) { todo.shift()(); await turn(); } };
  const ofs = {};
  for (const a of q.acts) {
    now += a.wait;
    cur = a.phone && { adb: a.phone.serial ? adb : null, serial: a.phone.serial, dev: a.phone.dev, of: ofs[a.phone.of] ||= {}, phone: ph, profiles: a.phone.profiles ? () => { log.push('profiles'); return new Promise((ok) => todo.push(() => { ph.profiles = q.later; ok(); })); } : null };
    p.act(a.o).then((r) => log.push(JSON.parse(JSON.stringify({ r }))));
    await (a.over ? turn() : all());
  }
  await all(); Date.now = was;
  return log;
}
(async () => {
  const l = Array.from({ length: scenes }, () => {
    let of = 1;
    return { says: phone(), apps: some(PKGS, 0.5).map((i) => ({ id: i, name: 'App ' + i, icon: pick(['', png]) })), profiles: prof(), later: prof(), manage: pick([['D1'], ['D1'], ['D1', 'D3'], [], Array.from({ length: 32 }, (_, k) => 'x' + k)]), pins: maybe(0.5),
      acts: Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => ({ wait: pick([0, 10, 70000]), over: maybe(0.15), phone: maybe(0.97) ? { serial: maybe(0.96) ? 'S1' : '', dev: 'D1', of: maybe(0.9) ? of : ++of, profiles: maybe(0.6) } : null, o: ask() })) };
  });
  const got = cp.execFileSync(exe, [], { input: l.map((q) => JSON.stringify(q) + '\n').join(''), encoding: 'utf8', maxBuffer: 1e9, timeout: 60000 }).trim().split('\n').map((x) => JSON.parse(x));
  let n = 0;
  for (let k = 0; k < l.length; k++) {
    const want = JSON.parse(JSON.stringify(await real(l[k]))); n += want.length;
    try { assert.deepStrictEqual(got[k], want); } catch (e) { const at = want.findIndex((x, i) => { try { assert.deepStrictEqual(got[k][i], x); return false; } catch (_) { return true; } }); console.log(`FAIL phonemanage, seed ${first}, scene ${k}, at ${at}\n${JSON.stringify(l[k].acts)}\nwant ${JSON.stringify(want.slice(Math.max(0, at - 1), at + 2)).slice(0, 900)}\ngot  ${JSON.stringify(got[k].slice(Math.max(0, at - 1), at + 2)).slice(0, 900)}`); process.exit(1); }
  }
  console.log(`a phone's apps managed: ${l.length} scenes, ${n} the same (seed ${first})`);
})();
