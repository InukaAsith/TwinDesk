// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick between two of TwinDesk without Node.js, each on a screen of its own with a pointer that's really there: Try it, a file dragged over the
// edge (the small animation and the large one, which goes along with the pointer), and one thrown at an edge the mouse doesn't cross: held,
// moved along it, taken back, and let go, when it's in Downloads there. With `real` the window program draws them, and FILM=<folder> keeps
// what the two screens showed.
//   node native/engine/test/app-flick.js [twindesk-engine] [several] [real]   needs Xvfb, picom, xdotool, GTK 3's headers and the helper built
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const args = process.argv.slice(2), several = args.includes('several'), real = args.includes('real'), film = process.env.FILM || '', ROOT = path.join(__dirname, '../../..');
const exe = args.find((a) => !['several', 'real'].includes(a)) || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdflick-')), others = [], base = 48500 + (several ? 40 : 0) + (real ? 80 : 0), at0 = 140 + (several ? 2 : 0) + (real ? 4 : 0);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
const build = (out, src, libs) => { const r = cp.spawnSync('sh', ['-c', `cc -O1 -o "${path.join(home, out)}" "${src}" ${libs}`], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return path.join(home, out); };
const start = (name, n) => {
  const data = path.join(home, name), into = path.join(home, name + '-in'), display = ':' + (at0 + n), port = base + n * 10;
  for (const d of [data, into]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, clipboard: { enabled: false }, files: { receivedFolder: into, edgeDrag: true, dropToMac: true, acceptFromMac: true, flickThrow: true },
    kvm: { mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, pcSide: name === 'a' ? 'left' : 'right', resistancePx: 0, speed: 1 } }));
  if (several) fs.writeFileSync(path.join(data, 'multi.json'), JSON.stringify({ on: true }));
  others.push(cp.spawn('Xvfb', [display, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  const env = { ...process.env, TWINDESK_SHELL_QUIET: '1', DISPLAY: display, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', MACSHARE_HELPER_TEST_XTEST: name === 'a' ? '1' : '0' };
  return async () => {
    others.push(cp.spawn('picom', ['--backend', 'xrender', '--config', '/dev/null'], { env, stdio: 'ignore' }));
    if (real) { const f = path.join(home, 'sky.png'); if (!fs.existsSync(f)) cp.spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'gradients=s=1280x800:c0=0x204080:c1=0x40a090', '-frames:v', '1', f]); others.push(cp.spawn('ffplay', ['-loglevel', 'quiet', '-noborder', '-left', '0', '-top', '0', '-loop', '0', f], { env, stdio: 'ignore' })); }
    await sleep(400);
    const w = Object.assign(new Win(exe, path.join(ROOT, 'linux'), data, env), { into, display, port, env });
    if (real) others.push({ kill: ((r) => () => r.then((x) => x.end()))(require('./realshell.js')(w, /flick(-edge)?\.html/, env)) });
    else { w.answers.thumb = w.answers.image; const on = w._on.bind(w); w._on = (m) => { if (m.op === 'cursor') { const [x, y] = xdo(w, 'getmouselocation', '--shell').split('\n').map((l) => Number(l.split('=')[1])); w.answers.cursor = { x, y }; } on(m); }; }
    return w;
  };
};
const xdo = (w, ...a) => String(cp.spawnSync('xdotool', a.map(String), { env: { ...process.env, DISPLAY: w.display } }).stdout).trim();
// What Flick's windows were told since `clear`.
const pages = (w) => { const l = w.seen || (w.seen = new Map()); for (const s of w.small.values()) if (/flick/.test(s.url)) l.set(s.id, s); return [...l.values()]; };
const told = (w) => pages(w).flatMap((s) => s.said.filter((m) => m.c === 'plugin-msg').map((m) => ({ ...m.a[0], page: /edge/.test(s.url) ? 'edge' : 'own' })));
const dos = (w) => told(w).map((m) => m.do).filter((d, k, l) => d !== l[k - 1]).join(' ');
const clear = (...l) => { for (const w of l) for (const s of pages(w)) s.said.length = 0; };
// Its page says it's done, as it does by itself when it's really there.
const over = async (...l) => { if (!real) for (const w of l) for (const s of pages(w)) if (!s.gone) s.say('plugin-page', { close: true }); for (const w of l) await until('gone from the screen', () => !pages(w).some((s) => !s.gone), 9000); };
const shoot = (name, ...l) => { if (film) for (const w of l) others.push(cp.spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'x11grab', '-video_size', '1280x800', '-framerate', '12', '-i', w.display, '-t', '3.4', '-vf', 'scale=426:-1,tile=6x7', '-frames:v', '1', path.join(film, `${name}-${l.indexOf(w) ? 'there' : 'here'}.png`)], { stdio: 'ignore' })); };

(async () => {
  if (film) fs.mkdirSync(film, { recursive: true });
  const makeA = start('a', 0), makeB = start('b', 1);
  const xt = build('xt', path.join(ROOT, 'linux-helper/dev/xt.c'), '-lX11 -lXtst'), source = build('source', path.join(__dirname, 'dragsource.c'), '$(pkg-config --cflags --libs gtk+-3.0)');
  await sleep(500);
  const [a, b] = await Promise.all([makeA(), makeB()]);
  const say = () => { for (const [n, w] of [['A', a], ['B', b]]) console.log(`---- ${n}\n` + w.log.split('\n').slice(-40).join('\n')); };
  const clean = () => { for (const w of [a, b]) if (w.code === null) w.p.kill('SIGKILL'); for (const s of others.reverse()) s.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long'); say(); clean(); process.exit(2); }, 110000).unref();
  const mouse = (...l) => cp.spawnSync(xt, l.map(String), { env: { ...process.env, DISPLAY: a.display } }), button = (down) => xdo(a, down ? 'mousedown' : 'mouseup', '1');
  const id = (w) => w.state.device.id, mode = (w) => w.state.kvmState.mode;
  let right = true; // where B is
  const x = (from) => (right ? 1279 - from : from); // so far from that edge
  const y0 = 300;
  // The file is taken and goes towards the edge; `throwing`: as far away from it first as a throw needs.
  const take = async () => { mouse('move', 200, 200); await sleep(100); button(true); await sleep(100); for (let k = 0; k < 6; k++) { mouse('move', 200 + 8 * k, 210); await sleep(20); } };
  const go = async (from, to, y = y0, by = 60) => { for (let d = from; by > 0 ? d > to : d < to; d -= by) { mouse('move', x(d), y); await sleep(12); } mouse('move', x(to), y); };
  const back = async () => { for (let k = 0; k < 80 && mode(a) !== 'home'; k++) { mouse('rel', right ? -40 : 40, 0); await sleep(25); } };
  try {
    await Promise.all([a.up(), b.up()]);
    await step('paired', async () => {
      b.call('connectAddress', '127.0.0.1:' + a.port);
      await until('a request', () => a.state.pairing && a.state.pairing.phase === 'request'); await until('the code', () => b.state.pairing && b.state.pairing.code);
      await b.call('confirmCode'); await a.call('respondPair', true);
      if (several) { await until('connected', () => a.state.mesh.connectedIds.length && b.state.mesh.connectedIds.length); for (const [w, o] of [[a, b], [b, a]]) for (const d of ['in', 'out']) for (const f of ['files', 'input']) await w.call('setConsent', id(o), f, d, true); }
      await until('connected', () => /Connected:/.test(a.log) && /Connected:/.test(b.log)); await sleep(1200);
    });
    const from = path.join(home, 'from'), pic = path.join(from, 'A picture.png'), doc = path.join(from, 'Grüße.pdf');
    fs.mkdirSync(from); cp.spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x400', '-frames:v', '1', pic]); fs.writeFileSync(doc, crypto.randomBytes(300000));
    const src = cp.spawn(source, [pic, doc], { env: { ...process.env, DISPLAY: a.display, GDK_BACKEND: 'x11' }, stdio: ['ignore', 'pipe', 'inherit'] });
    let said = ''; src.stdout.on('data', (d) => { said += d; }); others.push(src);
    await until('the window to drag from', () => /up/.test(said));
    for (const [what, l, want] of [['Try it, going', [false], 'hold go'], ['Try it, coming', [true], 'hold go'], ['Try it, a drag', [true, true], 'go']]) await step(what, async () => {
      clear(a); mouse('move', 900, 500); shoot(what.replace(/\W+/g, '-'), a);
      const why = await a.call('flickPreview', ...l); is(why === '', why);
      await until(() => 'shown: ' + dos(a), () => [want, real && 'go'].includes(dos(a).replace(/ pics/g, '')), 5000);
      const m = told(a)[0]; is(m.side === 'right' && Math.abs(m.y + 0 - (l[1] ? 230 : 500)) < 2 && m.leaving === !l[0] && m.page === (l[1] ? 'edge' : 'own'), m);
      await over(a);
    });
    await step('off: nothing is drawn, and it says so', async () => { await a.call('setFiles', { flick: 'none' }); const why = await a.call('flickPreview', true); is(why === 'Animation is off', why); await a.call('setFiles', { flick: 'glow' }); });
    // (With the real one, a page that isn't loaded within 0.9 s is let go without having been held, as in today's.)
    if (several) right = !/watching sides: left/.test(a.log); // which side it's on there's by their ids
    await step('carried over the edge: the small one on both, with its picture', async () => {
      clear(a, b); shoot('carried-small', a, b);
      await take(); await go(right ? 900 : 190, 0); for (let k = 0; k < 60 && mode(a) !== 'driving'; k++) { mouse('move', x(0), y0 + (k % 2)); await sleep(40); }
      await until('driving', () => mode(a) === 'driving', 3000);
      await until(() => `shown: ${dos(a)} | ${dos(b)}`, () => /^go/.test(dos(a)) && /^go/.test(dos(b)), 4000);
      const [m, t] = [told(a)[0], told(b)[0]];
      is(m.page === 'edge' && t.page === 'edge' && m.leaving && !t.leaving && t.drag && !t.flick && t.count === 2 && m.side === (right ? 'right' : 'left') && t.side === (right ? 'left' : 'right'), [m, t]);
      await until('its picture', () => told(b).some((q) => q.do === 'pics' && /^data:image\/jpeg;base64,/.test(q.files[0].thumb) && !q.files[1].thumb), 4000);
      await back(); await until('home', () => mode(a) === 'home', 4000); button(false); await over(a, b);
    });
    await step('the large one: it goes along with the pointer there, and is dropped', async () => {
      for (const w of [a, b]) await w.call('setFiles', { dragStyle: 'glow' });
      clear(a, b); shoot('carried-large', a, b);
      await take(); await go(right ? 900 : 190, 0); for (let k = 0; k < 60 && mode(a) !== 'driving'; k++) { mouse('move', x(0), y0 + (k % 2)); await sleep(40); }
      await until('driving', () => mode(a) === 'driving', 3000); await until('a drag there', () => b.state.files.drag.state === 'dragging', 5000);
      for (let k = 0; k < 14; k++) { mouse('rel', k < 7 ? 25 : -25, -18); await sleep(40); }
      await until(() => 'shown there: ' + dos(b), () => told(b).filter((m) => m.do === 'follow').length > 3, 3000);
      is(told(b)[0].page === 'own' && told(a)[0].page === 'own' && told(a)[0].leaving, told(b)[0]);
      const l = told(b).filter((m) => m.do === 'follow'); is(Math.abs(l[l.length - 1].y - l[0].y) + Math.abs(l[l.length - 1].x - l[0].x) > 30, l);
      button(false); await until(() => 'dropped: ' + dos(b), () => / drop$/.test(dos(b)), 4000);
      await until('the files there', () => fs.existsSync(path.join(b.into, 'A picture.png')) && fs.existsSync(path.join(b.into, 'Grüße.pdf')), 8000);
      await back(); await until('home', () => mode(a) === 'home', 4000); await over(a, b);
    });
    for (const w of [a, b]) await w.call('setKvm', { mouse: false }); // not shared: what's thrown at the edge is let go there
    await sleep(600);
    await step('thrown at an edge the mouse doesn’t cross: held there, along it, and taken back', async () => {
      clear(a, b); shoot('thrown-back', a, b);
      await take(); await go(700, 200); await go(200, 420, y0, -40); await go(420, 0, y0, 50); for (let k = 0; k < 40 && !/^hold/.test(dos(b)); k++) { mouse('move', x(0), y0 + (k % 3)); await sleep(30); }
      await until(() => `held: ${dos(a)} | ${dos(b)}`, () => /^hold/.test(dos(a)) && /^hold/.test(dos(b)), 3000);
      for (let k = 0; k < 20; k++) { mouse('move', x(0), y0 + k * 6); await sleep(30); }
      await until(() => `moved: ${dos(a)} | ${dos(b)}`, () => / at/.test(dos(a)) && / at/.test(dos(b)), 3000);
      is(told(a)[0].leaving && !told(b)[0].leaving && told(b)[0].side === (right ? 'left' : 'right'), told(b)[0]);
      await sleep(700); for (let d = 0; d < 400; d += 40) { mouse('move', x(d), y0 + 120); await sleep(15); }
      await until(() => `taken back: ${dos(a)} | ${dos(b)}`, () => / off$/.test(dos(a)) && / off$/.test(dos(b)), 3000);
      button(false); await over(a, b); is(fs.readdirSync(b.into).length === 2, fs.readdirSync(b.into).join());
    });
    await step('thrown and let go: it comes out there, and is in Downloads', async () => {
      clear(a, b); shoot('thrown', a, b);
      const n = b.small.size;
      await take(); await go(700, 200); await go(200, 420, y0, -40); await go(420, 0, y0, 50); for (let k = 0; k < 40 && !/^hold/.test(dos(b)); k++) { mouse('move', x(0), y0 + (k % 3)); await sleep(30); }
      await until(() => `held: ${dos(a)} | ${dos(b)}`, () => /^hold/.test(dos(a)) && /^hold/.test(dos(b)), 3000);
      await sleep(600); button(false);
      await until(() => `gone over: ${dos(a)} | ${dos(b)}`, () => / go$/.test(dos(a)) && / go$/.test(dos(b)), 3000);
      await until('there: ' + fs.readdirSync(b.into).join(), () => fs.readdirSync(b.into).length === 4, 8000);
      const hud = (w, re) => [...w.small.values()].some((s) => /hud\.html/.test(s.url) && s.said.some((m) => m.c === 'hud' && re.test((m.a[0].text || {}).key)));
      await until('told here and there', () => hud(a, /^Sent \{file\}/) && hud(b, /^Received \{count\} files/), 4000);
      await over(a, b); return n + ' windows before';
    });
    await step('they quit', async () => { const c = await Promise.all([a.quit(), b.quit()]); is(c.every((q) => q === 0), c); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) say();
  await sleep(film ? 1500 : 0); clean();
  process.exit(bad ? 1 : 0);
})();
