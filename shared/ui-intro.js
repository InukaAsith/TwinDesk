// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The intro (Mac, Windows, Linux; the phone apps draw the same story natively): on the first start of
// a new install, and once after an update, before the tour. TwinDesk opens on a phone; a light goes
// from it to a laptop, whose lid opens; the cursor of the logo crosses to a PC; the view goes around
// as a tablet and a TV join; then the name, and Get started / Show me around / Skip.
// Nothing here is an image or a video: the devices are CSS boxes in 3D and the logo is SVG, so the
// installers grow by this text only. No words but the last: All your devices. TwinDesk. Esc, Skip or a click on Skip ends it; with Reduce motion the
// last frame shows at once.
//   TwinIntro.play(document.body, { onDone(choice) {} })  choice: 'start' | 'tour' | 'skip'
'use strict';

(function () {
  const t = (s) => (window.I18n ? I18n.t(s) : s);
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, cls, kids = [], style = '') => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (style) e.style.cssText = style;
    for (const k of [].concat(kids)) if (k) e.append(k);
    return e;
  };

  const CSS = `
.ti{position:fixed;inset:0;z-index:9999;background:radial-gradient(120% 90% at 50% 110%,#16213d 0%,#070910 55%,#030407 100%);color:#f5f5f7;font:15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;overflow:hidden;user-select:none}
.ti-stage{position:absolute;inset:0;perspective:1400px;perspective-origin:50% 0%}
.ti-cam{position:absolute;left:50%;top:50%;transform-style:preserve-3d}
.ti-world{position:absolute;transform-style:preserve-3d}
.ti-world *{transform-style:preserve-3d}
.ti-at{position:absolute;left:0;top:0}
.ti-f{position:absolute;left:0;top:0;backface-visibility:hidden}
.ti-floor{position:absolute;left:-900px;top:-900px;width:1800px;height:1800px;transform:translateY(150px) rotateX(90deg);background:radial-gradient(closest-side,rgba(61,139,255,.16),rgba(61,139,255,.04) 55%,transparent 72%);border-radius:50%}
.ti-floor::after{content:'';position:absolute;inset:0;border-radius:50%;background:repeating-radial-gradient(circle,rgba(255,255,255,.05) 0 1px,transparent 1px 60px);-webkit-mask:radial-gradient(closest-side,#000 30%,transparent 70%);mask:radial-gradient(closest-side,#000 30%,transparent 70%)}
.ti-scr{position:absolute;overflow:hidden;background:#05070c;border-radius:inherit}
.ti-scr>.on{position:absolute;inset:0;opacity:0;background:linear-gradient(160deg,#1d3a8a 0%,#3d1d78 48%,#0c1430 100%)}
.ti-scr>.on::before{content:'';position:absolute;inset:-20%;background:radial-gradient(40% 35% at 30% 30%,rgba(100,180,255,.55),transparent 70%),radial-gradient(45% 40% at 75% 70%,rgba(191,90,242,.45),transparent 70%)}
.ti-glass{position:absolute;inset:0;background:linear-gradient(115deg,rgba(255,255,255,.10) 0%,transparent 38%);pointer-events:none}
.ti-ui{position:absolute;opacity:0}
.ti-win{position:absolute;border-radius:6%/9%;background:linear-gradient(160deg,rgba(255,255,255,.55),rgba(255,255,255,.22));border:1px solid rgba(255,255,255,.7);box-shadow:0 6px 18px rgba(0,0,0,.35);opacity:0}
.ti-beam{position:absolute;left:0;top:-2px;height:4px;transform-origin:0 50%;border-radius:2px;background:linear-gradient(90deg,rgba(61,139,255,0),#7cc4ff 40%,#fff 50%,#7cc4ff 60%,rgba(61,139,255,0));box-shadow:0 0 14px 3px rgba(61,139,255,.75);opacity:0}
.ti-pulse{position:absolute;left:-12px;top:-12px;width:24px;height:24px;border-radius:50%;background:radial-gradient(#fff,#7cc4ff 40%,transparent 70%);opacity:0}
.ti-logo{position:absolute;left:50%;top:50%;width:180px;height:180px;margin:-90px 0 0 -90px}
.ti-title{position:absolute;left:0;right:0;bottom:5%;text-align:center;opacity:0}
.ti-title h1{margin:0;font-size:min(48px,6.4vh);font-weight:700;letter-spacing:-.02em;background:linear-gradient(180deg,#fff,#b9c6e6);-webkit-background-clip:text;background-clip:text;color:transparent}
.ti-mark{width:min(108px,10vh);height:min(108px,10vh);margin:0 auto min(12px,1.2vh);filter:drop-shadow(0 12px 30px rgba(0,0,0,.6)) drop-shadow(0 0 30px rgba(10,132,255,.2))}.ti-mark>*{width:100%;height:100%;display:block}.ti-logo>*{width:100%;height:100%;display:block}
.ti-title p.ti-pre{margin:0 0 2px;font-size:20px;color:#a9b2c8;letter-spacing:.01em}
.ti-btns{display:flex;gap:10px;justify-content:center}
.ti-btns button{font:inherit;font-size:15px;padding:10px 22px;border-radius:12px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.08);color:#fff;cursor:pointer;backdrop-filter:blur(10px)}
.ti-btns button.pri{background:#0a84ff;border-color:#0a84ff;box-shadow:0 8px 30px rgba(10,132,255,.45)}
.ti-btns button:hover{filter:brightness(1.15)}
.ti-btns button:focus-visible{outline:2px solid #fff;outline-offset:2px}
.ti-skip{position:absolute;top:18px;right:20px;font:inherit;font-size:13px;color:#a9b2c8;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:20px;padding:5px 14px;cursor:pointer}
.ti-cap{position:absolute;left:0;right:0;top:12%;text-align:center;font-size:20px;color:#dfe6f5;opacity:0;letter-spacing:.01em}
`;

  // A box: six faces around its centre (w × h × d), the front given its own class/children.
  function box(w, h, d, { color = '#1c1e24', edge = '#2b2e36', radius = 0, front = null } = {}) {
    const b = el('div', 'ti-at');
    const face = (fw, fh, tr, bg, kids) => {
      const f = el('div', 'ti-f', kids, `width:${fw}px;height:${fh}px;margin:${-fh / 2}px 0 0 ${-fw / 2}px;transform:${tr};background:${bg};border-radius:${radius}px`);
      b.append(f);
      return f;
    };
    const fr = face(w, h, `translateZ(${d / 2}px)`, color, front);
    face(w, h, `rotateY(180deg) translateZ(${d / 2}px)`, `linear-gradient(160deg,#3a3d46,#191a1f)`);
    face(d, h, `rotateY(90deg) translateZ(${w / 2}px)`, edge).style.borderRadius = '0';
    face(d, h, `rotateY(-90deg) translateZ(${w / 2}px)`, edge).style.borderRadius = '0';
    face(w, d, `rotateX(90deg) translateZ(${h / 2}px)`, edge).style.borderRadius = '0';
    face(w, d, `rotateX(-90deg) translateZ(${h / 2}px)`, edge).style.borderRadius = '0';
    b.front = fr;
    return b;
  }
  // A screen to put on a front face: dark, then lit; a glass sheen on top.
  function screen(inset, radius) {
    const on = el('div', 'on');
    const s = el('div', 'ti-scr', [on], `inset:${inset}px;border-radius:${radius}px`);
    s.append(el('div', 'ti-glass'));
    s.on = on;
    return s;
  }
  // A window of the logo on a screen (x, y, w, h in % of it).
  const win = (x, y, w, h) => el('div', 'ti-win', [], `left:${x}%;top:${y}%;width:${w}%;height:${h}%`);
  const place = (node, x, y, z, ry = 0, rx = 0) => { node.style.transform = `translate3d(${x}px,${y}px,${z}px) rotateY(${ry}deg) rotateX(${rx}deg)`; return node; };

  function logoSvg() {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 512 512');
    s.innerHTML = `<defs><linearGradient id="tiG1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9dbe0"/><stop offset="1" stop-color="#8d9099"/></linearGradient><linearGradient id="tiG2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9a9da6"/><stop offset="1" stop-color="#4a4d56"/></linearGradient></defs>
<rect class="tiw2" x="198" y="178" width="236" height="204" rx="22" fill="url(#tiG2)" stroke="#e8eaf0" stroke-width="3" opacity=".95"/>
<g class="tiw2" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"><path d="M342 203h18"/><rect x="372" y="195" width="14" height="14" rx="1"/><path d="M400 194l16 16m0-16l-16 16"/></g>
<rect class="tiw1" x="78" y="106" width="238" height="206" rx="22" fill="url(#tiG1)" stroke="#f4f5f8" stroke-width="3"/>
<g class="tiw1"><circle cx="106" cy="132" r="8" fill="#ff5f57"/><circle cx="130" cy="132" r="8" fill="#febc2e"/><circle cx="154" cy="132" r="8" fill="#28c840"/></g>
<path class="ticur" d="M222 206l0 112 28-25 21 46 22-10-21-45 37-3z" fill="#fff" stroke="#1a1838" stroke-width="10" stroke-linejoin="round"/>`;
    return s;
  }


  // Each screen in the manner of its system (no logos): an Android phone, a Mac, a Windows PC, an iPad,
  // a TV. ui(): a piece that comes in when the screen lights (x, y, w, h in % of the screen).
  const ui = (css, kids = []) => el('div', 'ti-ui', kids, css);
  const at = (x, y, w, h) => `left:${x}%;top:${y}%;width:${w}%;height:${h}%;`;
  const txt = (s, css) => { const d = el('div', '', [], css); d.textContent = s; return d; };
  const PAL = ['#ff6b6b', '#ffd166', '#06d6a0', '#4cc9f0', '#a78bfa', '#f472b6', '#60a5fa', '#34d399', '#fb923c', '#f87171', '#818cf8', '#2dd4bf'];
  const grad = (i) => `linear-gradient(150deg,${PAL[i % PAL.length]},${PAL[(i + 3) % PAL.length]})`;
  function theme(scr, kind) {
    const on = scr.on;
    if (kind === 'android') {
      on.style.background = 'radial-gradient(90% 60% at 20% 10%,#6fd3c4 0%,transparent 60%),radial-gradient(90% 70% at 90% 100%,#8b7cf6 0%,transparent 60%),#2a3b55';
      scr.append(ui(at(6, 2, 88, 4) + 'display:flex;justify-content:space-between;font:600 6px system-ui;color:#fff', [txt('12:30', ''), txt('▴ ▮', 'opacity:.9')]),
        ui(at(10, 11, 80, 15) + 'font:300 22px system-ui;color:#fff;letter-spacing:-.02em', [txt('12:30', '')]),
        ui(at(10, 26, 60, 4) + 'font:500 5.5px system-ui;color:rgba(255,255,255,.85)', [txt('Fri, Dec 20', '')]));
      for (let i = 0; i < 8; i++) scr.append(ui(at(10 + (i % 4) * 21, 50 + Math.floor(i / 4) * 13, 14, 7) + `border-radius:50%;background:${grad(i)}`));
      for (let i = 0; i < 4; i++) scr.append(ui(at(10 + i * 21, 78, 14, 7) + `border-radius:50%;background:${grad(i + 5)}`));
      scr.append(ui(at(8, 88, 84, 5) + 'border-radius:20px;background:rgba(255,255,255,.85)'), ui(at(38, 96, 24, 1) + 'border-radius:2px;background:#fff'));
    } else if (kind === 'ipad') {
      on.style.background = 'radial-gradient(80% 60% at 80% 0%,#ff9a8b 0%,transparent 60%),radial-gradient(90% 70% at 0% 100%,#4f6bed 0%,transparent 60%),#6a3fa0';
      scr.append(ui(at(5, 2, 90, 3) + 'display:flex;justify-content:space-between;font:600 6px system-ui;color:#fff', [txt('9:41', ''), txt('100%', '')]));
      for (let i = 0; i < 16; i++) scr.append(ui(at(10 + (i % 4) * 21, 12 + Math.floor(i / 4) * 16, 14, 10.5) + `border-radius:22%;background:${grad(i)}`));
      scr.append(ui(at(12, 84, 76, 11) + 'border-radius:12px;background:rgba(255,255,255,.3);backdrop-filter:blur(2px)'));
      for (let i = 0; i < 5; i++) scr.append(ui(at(16 + i * 14, 86, 10, 7) + `border-radius:22%;background:${grad(i + 7)}`));
    } else if (kind === 'mac') {
      on.style.background = 'radial-gradient(70% 90% at 15% 110%,#ff8a5c 0%,transparent 55%),radial-gradient(90% 80% at 85% 0%,#5b7cfa 0%,transparent 60%),linear-gradient(160deg,#3c2a7a,#1c2350)';
      scr.append(ui(at(0, 0, 100, 4.5) + 'background:rgba(255,255,255,.22);display:flex;gap:8px;align-items:center;padding-left:3%;font:600 5.5px system-ui;color:#fff', [txt('Finder', ''), txt('File', 'opacity:.8'), txt('Edit', 'opacity:.8'), txt('View', 'opacity:.8')]));
      const w = ui(at(16, 14, 58, 56) + 'border-radius:8px;background:rgba(246,247,250,.92);box-shadow:0 8px 20px rgba(0,0,0,.4);overflow:hidden');
      w.append(el('div', '', [], 'position:absolute;left:0;right:0;top:0;height:13%;background:#e6e8ee'),
        ...['#ff5f57', '#febc2e', '#28c840'].map((c, i) => el('div', '', [], `position:absolute;top:4%;left:${4 + i * 5}%;width:3.2%;aspect-ratio:1;border-radius:50%;background:${c}`)),
        el('div', '', [], 'position:absolute;left:0;top:13%;bottom:0;width:24%;background:#dfe2ea'),
        ...[0, 1, 2, 3].map((i) => el('div', '', [], `position:absolute;left:30%;right:8%;top:${22 + i * 16}%;height:7%;border-radius:3px;background:rgba(60,70,90,${0.18 - i * 0.03})`)));
      scr.append(w, ui(at(22, 86, 56, 10) + 'border-radius:9px;background:rgba(255,255,255,.28)'));
      for (let i = 0; i < 8; i++) scr.append(ui(at(25 + i * 6.4, 87.5, 5, 7) + `border-radius:22%;background:${grad(i + 2)}`));
    } else if (kind === 'win') {
      on.style.background = 'radial-gradient(60% 70% at 50% 55%,#7cc4ff 0%,#2f6fde 35%,transparent 70%),linear-gradient(180deg,#0b2a6b,#0a1838)';
      const w = ui(at(14, 10, 56, 62) + 'border-radius:6px;background:rgba(243,245,249,.94);box-shadow:0 10px 24px rgba(0,0,0,.45);overflow:hidden');
      const bar = el('div', '', [], 'position:absolute;left:0;right:0;top:0;height:11%;display:flex;justify-content:flex-end;gap:9%;padding-right:4%;align-items:center;font:500 7px system-ui;color:#333');
      for (const c of ['—', '□', '✕']) bar.append(txt(c, ''));
      w.append(bar, ...[0, 1, 2, 3].map((i) => el('div', '', [], `position:absolute;left:8%;right:${10 + i * 8}%;top:${22 + i * 15}%;height:7%;border-radius:3px;background:rgba(40,60,100,${0.2 - i * 0.03})`)));
      scr.append(w, ui(at(52, 30, 40, 42) + 'border-radius:6px;background:rgba(243,245,249,.7);box-shadow:0 10px 24px rgba(0,0,0,.35)'));
      scr.append(ui(at(0, 91, 100, 9) + 'background:rgba(30,40,70,.75)'));
      for (let i = 0; i < 6; i++) scr.append(ui(at(36 + i * 5, 92.5, 3.6, 6) + `border-radius:3px;background:${i ? grad(i + 4) : 'rgba(255,255,255,.85)'}`));
      scr.append(ui(at(90, 93.5, 8, 4) + 'font:500 5px system-ui;color:#fff;text-align:right', [txt('12:30', '')]));
    } else if (kind === 'tv') {
      on.style.background = 'linear-gradient(180deg,#141a2c,#0b0f1c)';
      scr.append(ui(at(5, 5, 60, 6) + 'display:flex;gap:14px;font:600 7px system-ui;color:#c9d2ea', [txt('For you', 'color:#fff;border-bottom:1.5px solid #fff'), txt('Movies', ''), txt('Shows', ''), txt('Apps', '')]),
        ui(at(85, 4, 10, 7) + 'border-radius:50%;background:' + grad(4) + ';width:5%'),
        ui(at(5, 16, 90, 46) + 'border-radius:8px;background:radial-gradient(60% 90% at 75% 40%,#f59e0b,transparent 60%),radial-gradient(70% 90% at 20% 80%,#7c3aed,transparent 60%),#1e293b'),
        ui(at(9, 42, 34, 6) + 'border-radius:3px;background:rgba(255,255,255,.9)'), ui(at(9, 51, 18, 5) + 'border-radius:6px;background:rgba(255,255,255,.25)'));
      for (let i = 0; i < 5; i++) scr.append(ui(at(5 + i * 18.5, 68, 16.5, 22) + `border-radius:6px;background:${grad(i + 1)}`));
    }
  }

  // The devices, around the centre (px; y grows down, the floor at 150).
  function build(world) {
    const D = {};
    // Phone, in front.
    const ph = box(78, 160, 9, { color: '#111318', radius: 14, edge: '#2d3038' });
    const phs = screen(4, 11); ph.front.append(phs);
    theme(phs, 'android');
    D.phone = place(ph, 0, 62, 210, 0, -8); D.phone.scr = phs;
    // Laptop, right: a base on the floor and a lid hinged at its back edge.
    const lap = el('div', 'ti-at');
    // The base: a deck seen from both sides (keys and trackpad), and its front edge.
    const base = el('div', 'ti-at');
    const deck = el('div', '', [
      el('div', '', [], 'position:absolute;left:7%;right:7%;top:8%;height:50%;border-radius:6px;background:repeating-linear-gradient(90deg,#24262c 0 16px,#3a3e46 16px 18px),#24262c;box-shadow:inset 0 0 0 2px #3a3e46'),
      el('div', '', [], 'position:absolute;left:32%;right:32%;bottom:8%;height:27%;border-radius:7px;background:linear-gradient(180deg,#c3c8d1,#a9afba);box-shadow:inset 0 0 0 1px rgba(0,0,0,.15)'),
    ], 'position:absolute;left:-150px;top:-98px;width:300px;height:196px;border-radius:12px;background:linear-gradient(180deg,#c9ced7,#9aa0ab);transform:translate3d(0,146px,0) rotateX(90deg);box-shadow:0 0 0 1px #7d838e');
    const lip = el('div', '', [], 'position:absolute;left:-150px;top:-4px;width:300px;height:8px;border-radius:0 0 8px 8px;background:linear-gradient(180deg,#8b919c,#5d626b);transform:translate3d(0,150px,98px)');
    base.append(deck, lip);
    const hinge = el('div', 'ti-at'); hinge.style.transform = 'translate3d(0,146px,-98px)';
    const lid = box(300, 196, 6, { color: '#0b0c10', radius: 12, edge: '#7d838e' });
    lid.style.transform = 'translate3d(0,-98px,0)';
    const ls = screen(8, 6); lid.front.append(ls);
    theme(ls, 'mac');
    hinge.append(lid);
    hinge.style.transform += ' rotateX(-88deg)'; // closed
    lap.append(base, hinge);
    D.lap = place(lap, 300, 0, -30, -28); D.lap.hinge = hinge; D.lap.scr = ls;
    // PC monitor, left: a screen on a stand.
    const mon = el('div', 'ti-at');
    const panel = box(380, 220, 14, { color: '#08090c', radius: 10, edge: '#24262c' });
    panel.style.transform = 'translate3d(0,-40px,0)';
    const ms = screen(7, 5); panel.front.append(ms);
    theme(ms, 'win');
    const neck = box(30, 110, 14, { color: '#2b2e35', edge: '#24262c' }); neck.style.transform = 'translate3d(0,92px,-18px)';
    const foot = box(150, 10, 90, { color: '#2b2e35', edge: '#33363e', radius: 4 }); foot.style.transform = 'translate3d(0,145px,-10px)';
    mon.append(neck, foot, panel);
    D.mon = place(mon, -310, 0, -40, 28); D.mon.scr = ms;
    // Tablet, back left, leaning.
    const tab = box(130, 176, 7, { color: '#111318', radius: 16, edge: '#2d3038' });
    const ts = screen(7, 9); tab.front.append(ts); theme(ts, 'ipad');
    D.tab = place(tab, -190, 66, 110, 22, -4); D.tab.scr = ts;
    // TV, back right: a slim 16:9 panel with a thin bezel on a centre stand, its home screen a banner
    // and a row of app tiles.
    const tv = el('div', 'ti-at');
    const tvp = box(480, 272, 7, { color: '#050608', radius: 4, edge: '#1d1f24' });
    tvp.style.transform = 'translate3d(0,-46px,0)';
    const tvs = screen(4, 2); tvp.front.append(tvs);
    theme(tvs, 'tv');
    const tneck = box(36, 52, 12, { color: '#2b2e35', edge: '#24262c' }); tneck.style.transform = 'translate3d(0,116px,-6px)';
    const tbase = el('div', '', [], 'position:absolute;left:-110px;top:-38px;width:220px;height:76px;border-radius:38px;background:linear-gradient(180deg,#3a3d46,#24262c);transform:translate3d(0,146px,-6px) rotateX(90deg)');
    tv.append(tneck, tbase, tvp);
    D.tv = place(tv, 70, 0, -660, -4); D.tv.scr = tvs;
    world.append(D.phone, D.lap, D.mon, D.tab, D.tv);
    for (const k of Object.keys(D)) D[k].style.visibility = 'hidden';
    return D;
  }

  // A light between two points in the world (px).
  function beam(world, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    const yaw = Math.atan2(-dz, dx) * 180 / Math.PI;
    const pitch = Math.asin(dy / len) * 180 / Math.PI;
    const holder = el('div', 'ti-at');
    holder.style.transform = `translate3d(${a[0]}px,${a[1]}px,${a[2]}px) rotateY(${yaw}deg) rotateZ(${pitch}deg)`;
    const line = el('div', 'ti-beam', [], `width:${len}px`);
    const dot = el('div', 'ti-pulse');
    holder.append(line, dot);
    world.append(holder);
    return { line, dot, len };
  }

  function play(root = document.body, { onDone = () => {}, icon = '', reduce = matchMedia('(prefers-reduced-motion: reduce)').matches } = {}) {
    // icon: the app's own icon (each app's assets/sidebar-icon@4x.png, already in the installer); without it, the drawn logo.
    const mk = () => { if (!icon) return logoSvg(); const i = document.createElement('img'); i.src = icon; i.alt = ''; i.draggable = false; return i; };
    if (!document.getElementById('ti-css')) { const s = el('style'); s.id = 'ti-css'; s.textContent = CSS; document.head.append(s); }
    const wrap = el('div', 'ti');
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', t('Welcome to TwinDesk'));
    const stage = el('div', 'ti-stage');
    const cam = el('div', 'ti-cam');
    const world = el('div', 'ti-world');
    world.append(el('div', 'ti-floor'));
    cam.append(world); stage.append(cam);
    const D = build(world);
    const logo = el('div', 'ti-logo', [mk()]);
    const cap = el('div', 'ti-cap');
    const mark = el('div', 'ti-mark', [mk()]);
    const title = el('div', 'ti-title', [mark, el('p', 'ti-pre', [document.createTextNode(t('All your devices.'))]), el('h1', '', [document.createTextNode('TwinDesk')]), el('div', '', [], 'height:22px')]);
    const btn = (label, choice, pri) => { const b = el('button', pri ? 'pri' : '', [document.createTextNode(t(label))]); b.onclick = () => end(choice); return b; };
    const btns = el('div', 'ti-btns', [btn('Get started', 'start', true), btn('Show me around', 'tour'), btn('Skip', 'skip')]);
    title.append(btns);
    const skip = el('button', 'ti-skip', [document.createTextNode(t('Skip intro'))]);
    wrap.append(stage, logo, cap, title, skip);
    root.append(wrap);

    const anims = [];
    let done = false;
    const A = (node, frames, opts) => { const a = node.animate(frames, { fill: 'both', easing: 'cubic-bezier(.45,0,.2,1)', ...opts }); anims.push(a); return a; };
    // Grow in, by transform only: opacity or a filter on a device would draw it as one flat picture
    // (its laptop base and stand feet would vanish), even after the animation.
    const show = (node, at, dur = 700) => { const b = node.style.transform; A(node, [{ transform: `${b} scale3d(.5,.5,.5) translateY(80px)`, visibility: 'hidden' }, { transform: `${b} scale3d(.5,.5,.5) translateY(80px)`, visibility: 'visible', offset: .01 }, { transform: b, visibility: 'visible' }], { delay: at, duration: dur, easing: 'cubic-bezier(.2,.9,.3,1.12)' }); };
    const light = (scr, at) => { A(scr.on, [{ opacity: 0 }, { opacity: 1 }], { delay: at, duration: 600 }); scr.querySelectorAll('.ti-win,.ti-ui').forEach((w, i) => A(w, [{ opacity: 0, transform: 'translateY(10%) scale(.9)' }, { opacity: 1, transform: 'none' }], { delay: at + 250 + Math.min(i, 8) * 90, duration: 500 })); };
    const zap = (bm, at, dur = 650) => {
      A(bm.line, [{ opacity: 0, transform: 'scaleX(0)' }, { opacity: 1, transform: 'scaleX(1)', offset: .6 }, { opacity: .35, transform: 'scaleX(1)' }], { delay: at, duration: dur + 500 });
      A(bm.dot, [{ opacity: 0, transform: 'translateX(0)' }, { opacity: 1, offset: .15 }, { opacity: 1, offset: .85 }, { opacity: 0, transform: `translateX(${bm.len}px)` }], { delay: at, duration: dur, easing: 'cubic-bezier(.6,0,.3,1)' });
    };
    const capAt = (text, at, dur) => setTimer(() => { cap.textContent = t(text); A(cap, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none', offset: .15 }, { opacity: 1, offset: .85 }, { opacity: 0 }], { duration: dur }); }, at);
    const timers = [];
    const setTimer = (f, ms) => timers.push(setTimeout(f, ms));

    // Centres of the screens, for the lights.
    const P = { phone: [0, 62, 215], lap: [300, 50, -30], mon: [-310, -40, -40], tab: [-190, 66, 110], tv: [70, -46, -660] };

    // The camera: close on the phone, back, around, then up to the whole desk.
    cam.style.transform = 'translateZ(0)';
    A(world, [
      { transform: 'translateZ(560px) translateY(-40px) rotateX(-6deg) rotateY(0deg)', offset: 0 },
      { transform: 'translateZ(520px) translateY(-40px) rotateX(-6deg) rotateY(0deg)', offset: .14 },
      { transform: 'translateZ(160px) translateY(-10px) rotateX(-12deg) rotateY(10deg)', offset: .3 },
      { transform: 'translateZ(120px) translateY(0) rotateX(-12deg) rotateY(40deg)', offset: .46 },
      { transform: 'translateZ(-40px) translateY(20px) rotateX(-16deg) rotateY(200deg)', offset: .68 },
      { transform: 'translateZ(-180px) translateY(40px) rotateX(-12deg) rotateY(360deg)', offset: .86 },
      { transform: 'translateZ(-340px) translateY(-60px) rotateX(-6deg) rotateY(360deg)', offset: 1 },
    ], { duration: 11000 });
    // A slow drift after, so the end isn't still.
    // 0–1.4 s: the logo, its cursor clicks.
    A(logo.firstChild, [{ opacity: 0, transform: 'scale(.6) rotate(-6deg)' }, { opacity: 1, transform: 'none' }], { duration: 900, easing: 'cubic-bezier(.2,.9,.25,1.2)' });
    if (logo.querySelector('.ticur')) A(logo.querySelector('.ticur'), [{ transform: 'translate(70px,60px)', opacity: 0 }, { transform: 'none', opacity: 1, offset: .6 }, { transform: 'scale(.92)', transformOrigin: '222px 206px', offset: .8 }, { transform: 'none' }], { delay: 300, duration: 1000 });
    // 1.4–2.2 s: the logo becomes the phone's screen.
    A(logo, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.35) translateY(60px)' }], { delay: 1450, duration: 650 });
    show(D.phone, 1450, 600);
    light(D.phone.scr, 1700);
    // 2.6–4.2 s: to the laptop; its lid opens.
    show(D.lap, 2500, 600);
    A(D.lap.hinge, [{ transform: 'translate3d(0,146px,-98px) rotateX(-88deg)' }, { transform: 'translate3d(0,146px,-98px) rotateX(-8deg)' }], { delay: 2900, duration: 1100, easing: 'cubic-bezier(.3,.1,.2,1)' });
    zap(beam(world, P.phone, P.lap), 3300);
    light(D.lap.scr, 3800);
    // 4.6–6 s: the PC; the cursor crosses from the laptop to it.
    show(D.mon, 4500, 600);
    zap(beam(world, P.lap, P.mon), 5000, 800);
    light(D.mon.scr, 5600);
    const cur = el('div', 'ti-at'); cur.append(logoCursor()); world.append(cur);
    A(cur, [{ transform: `translate3d(${P.lap[0]}px,${P.lap[1]}px,${P.lap[2] + 30}px)`, opacity: 0 }, { opacity: 1, offset: .1 }, { transform: `translate3d(${P.mon[0]}px,${P.mon[1]}px,${P.mon[2] + 30}px)`, opacity: 1, offset: .85 }, { transform: `translate3d(${P.mon[0]}px,${P.mon[1]}px,${P.mon[2] + 30}px)`, opacity: 0 }], { delay: 5000, duration: 1500 });
    // 6.6–8.6 s: around the desk: the tablet and the TV join.
    show(D.tab, 6700, 700); zap(beam(world, P.mon, P.tab), 7000); light(D.tab.scr, 7500);
    show(D.tv, 7300, 700); zap(beam(world, P.tab, P.tv), 7700, 800); light(D.tv.scr, 8300);
    zap(beam(world, P.tv, P.phone), 8400, 800);
    zap(beam(world, P.phone, P.mon), 8700, 700);
    // 9.4 s on: the name and the choices.
    A(title, [{ opacity: 0, transform: 'translateY(20px)' }, { opacity: 1, transform: 'none' }], { delay: 9400, duration: 900 });
    A(skip, [{ opacity: 1 }, { opacity: 0, visibility: 'hidden' }], { delay: 9400, duration: 400 });
    setTimer(() => btns.querySelector('.pri').focus({ preventScroll: true }), 10000);

    function finishNow() { for (const a of anims) { try { a.finish(); } catch (_) { /* infinite: none */ } } timers.forEach(clearTimeout); cap.style.opacity = '0'; }
    function end(choice) {
      if (done) return; done = true;
      document.removeEventListener('keydown', onKey, true);
      wrap.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 450, fill: 'forwards' }).onfinish = () => wrap.remove();
      onDone(choice);
    }
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); end('skip'); } };
    document.addEventListener('keydown', onKey, true);
    skip.onclick = () => end('skip');
    if (reduce) finishNow();
    return { skipToEnd: finishNow, end, el: wrap };
  }

  function logoCursor() {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 120 180');
    s.setAttribute('width', '34'); s.setAttribute('height', '51');
    s.style.cssText = 'position:absolute;left:0;top:0;filter:drop-shadow(0 0 10px rgba(124,196,255,.9))';
    s.innerHTML = '<path d="M10 8v128l32-29 24 53 26-11-24-52 42-3z" fill="#fff" stroke="#1a1838" stroke-width="10" stroke-linejoin="round"/>';
    return s;
  }

  window.TwinIntro = { play };
})();
