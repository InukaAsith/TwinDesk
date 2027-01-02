// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3, see LICENSE.
// The pages' icons, two layers each: a solid shape in the page's colours, and a sheet of frosted glass before it that
// shows the first one blurred. Every icon is a still picture (an SVG image), drawn once and kept, so it costs what any
// picture does. What has no drawing here (a plugin's page, some quick actions) gets its own sign on a glass square;
// for a plugin's page, and a few pages (q), the shape behind is glass too, fainter than the icon itself.
// UI.glassIcon(tile, color, name) puts one on a tile; a plugin's theme (html.skin) shows the plain sign on the colour.
'use strict';

(function () {
  const r = (x, y, w, h, c) => `M${x + c} ${y}h${w - 2 * c}a${c} ${c} 0 0 1 ${c} ${c}v${h - 2 * c}a${c} ${c} 0 0 1-${c} ${c}h-${w - 2 * c}a${c} ${c} 0 0 1-${c}-${c}v-${h - 2 * c}a${c} ${c} 0 0 1 ${c}-${c}z`;
  const o = (x, y, c) => `M${x - c} ${y}a${c} ${c} 0 1 0 ${2 * c} 0a${c} ${c} 0 1 0-${2 * c} 0z`;
  const GEAR = 'M16.02 8.14L18.04 8.37V11.63L16.02 11.86L15.57 12.94L16.83 14.53L14.53 16.83L12.94 15.57L11.86 16.02L11.63 18.04H8.37L8.14 16.02L7.06 15.57L5.47 16.83L3.17 14.53L4.43 12.94L3.98 11.86L1.96 11.63V8.37L3.98 8.14L4.43 7.06L3.17 5.47L5.47 3.17L7.06 4.43L8.14 3.98L8.37 1.96H11.63L11.86 3.98L12.94 4.43L14.53 3.17L16.83 5.47L15.57 7.06ZM12.5 10a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0z';
  // v: one shape with nothing behind it, its colour a light in the glass; q: the shape behind is glass too, fainter than the icon.
  // On 24 x 24. b: behind, f: the glass, m: white lines on it, u: lines beside it in the colour, d: white dots and shapes; c: colours of its own; tf/tb: turned.
  const SIGN = {
    overview: { c: ['#ffb057', '#ff4f7b'], b: 'M10.6 2.3a2.2 2.2 0 0 1 2.8 0l8.2 6.9c1 .9.4 2.5-.9 2.5H3.3c-1.3 0-1.9-1.6-.9-2.5z', f: r(4, 8.5, 16, 13.5, 3.8), d: 'M10 22v-5a2 2 0 0 1 4 0v5z' },
    link: { b: r(8.5, 1, 7, 13, 3.5) + r(10.9, 3.4, 2.2, 8.2, 1.1), f: r(8.2, 9, 7.6, 14, 3.8) + r(10.7, 11.5, 2.6, 9, 1.3), tb: 'rotate(45 12 12)', tf: 'rotate(45 12 12)' },
    message: { b: 'M12 2h5a5 5 0 0 1 5 5v1.5a5 5 0 0 1-2.6 4.4V17l-4-3.5H12a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5z', f: 'M7 7.5h5.5a5 5 0 0 1 5 5v1a5 5 0 0 1-5 5H9.6L5.2 22.3v-4.1A5 5 0 0 1 2 13.5v-1a5 5 0 0 1 5-5z', d: o(6.2, 13, 1.15) + o(9.8, 13, 1.15) + o(13.4, 13, 1.15) },
    call: { b: o(15.6, 8.4, 6.9), f: 'M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 1-.8 1.8-1.8 1.8C10 21.8 2.2 14 2.2 4.8 2.2 3.8 3 3 4 3h3.5c.6 0 1 .4 1 1 0 1.2.2 2.4.6 3.6.1.3 0 .7-.2 1z' },
    photo: { b: r(2.5, 2.5, 17.5, 16, 4), f: 'M2.2 19.2 8 11.4q1-1.3 2 0l2.6 3.3 2.2-2.6q1-1.2 2 0l5.2 6.6c1 1.3.1 3.1-1.5 3.1H3.6c-1.5 0-2.3-1.5-1.4-2.6z', d: o(15.2, 7, 2) },
    apps: { b: r(8.5, 2, 13.5, 13.5, 4), f: r(2, 7, 15, 15, 4.4), d: o(6.9, 11.9, 1.5) + o(12.1, 11.9, 1.5) + o(6.9, 17.1, 1.5) + o(12.1, 17.1, 1.5) },
    deck: { b: r(12.5, 2, 9.5, 9.5, 3) + r(2, 12.5, 9.5, 9.5, 3), f: r(5, 5, 14, 14, 4.2), m: 'M12 9v6M9 12h6' },
    phone: { c: ['#5ef0d0', '#1590ff'], b: r(8.5, 4, 13.5, 12, 3.2), f: r(3, 2.5, 11.5, 19.5, 3.4), m: 'M7.3 18.7h2.9' },
    android: { c: ['#8df07a', '#1fae5b'], b: r(9, 5.5, 13, 14.5, 3), f: r(2, 1.8, 13.4, 20.4, 3.7), d: 'M4.1 14.8a4.6 4.6 0 0 1 9.2 0zM5.5 8.1l1.4 2.4.8-.5-1.4-2.4zM11.9 8.1l-1.4 2.4-.8-.5 1.4-2.4z' + o(6.9, 13.1, .62) + o(10.5, 13.1, .62) + r(7.2, 18.9, 3, .9, .45) }, // the robot on a phone, a tablet behind
    iphone: { b: r(8, 5.5, 14, 14.5, 3), f: r(2.2, 1.8, 11.6, 20.4, 3.5), d: r(5.75, 4.1, 4.5, 1.6, .8) + r(6.3, 19.2, 3.4, .9, .45) }, // its island; an iPad behind
    tv: { b: r(6.5, 2, 15.5, 11.5, 3), f: r(1.8, 5.2, 18, 12.6, 3), u: 'M7.4 21.3h6.8', d: 'M6 14.2a4.8 4.8 0 0 1 9.6 0zM7.4 7.2l1.5 2.5.8-.5-1.5-2.5zM14.2 7.2l-1.5 2.5-.8-.5 1.5-2.5z' + o(8.8, 12.4, .65) + o(12.8, 12.4, .65) }, // the robot on its screen
    display: { c: ['#7fb2ff', '#6a4dff'], b: r(7, 2, 15, 12, 3.4), f: r(2, 6, 16.5, 12, 3.4), u: 'M7 21.3h6.5', m: 'M10.25 14.5V9.7M8 11.7l2.25-2.2 2.25 2.2' },
    receive: { c: ['#63e6ff', '#2f6bff'], b: r(7, 2, 15, 12, 3.4), f: r(2, 6, 16.5, 12, 3.4), u: 'M7 21.3h6.5', m: 'M10.25 9.5v4.8M8 12.3l2.25 2.2 2.25-2.2' },
    cursor: { b: o(9.5, 9, 7.2), f: 'M8.3 7.2 20.8 12c1.3.5 1.2 2.3-.1 2.7l-4.6 1.5-1.9 4.6c-.5 1.3-2.3 1.2-2.7-.1L6.5 9c-.4-1.2.7-2.3 1.8-1.8z' },
    keyboard: { b: r(6, 3.5, 16, 11, 3.4), f: r(2, 8, 18.5, 12.5, 3.6), d: o(6.2, 12.3, 1.05) + o(9.6, 12.3, 1.05) + o(13, 12.3, 1.05) + o(16.4, 12.3, 1.05), m: 'M7.5 16.7h7.5' },
    clipboard: { b: r(8.5, 2, 13, 15, 3.4), f: r(2.5, 6, 14.5, 16, 3.6), m: 'M6.3 11h7M6.3 14.3h7M6.3 17.6h4' },
    activity: { q: 1, b: o(16, 8, 6.2), f: r(2, 5.5, 16.5, 16.5, 4.6), m: 'M5 14.2h2.5l2-4.2 2.7 7.6 1.6-3.4h1.7' },
    folder: { b: 'M3 5.5A2.5 2.5 0 0 1 5.5 3h4.2l2.6 2.6h6.2A2.5 2.5 0 0 1 21 8.1V17H3z', f: r(1.8, 9, 20.4, 12.5, 3.4) },
    files: { b: 'M3 5.5A2.5 2.5 0 0 1 5.5 3h4.2l2.6 2.6h6.2A2.5 2.5 0 0 1 21 8.1V17H3z', f: r(1.8, 9, 20.4, 12.5, 3.4), m: 'M12 18.4v-5.7M9.5 14.9 12 12.5l2.5 2.4' },
    flick: { c: ['#64d2ff', '#5e5ce6'], b: r(9.5, 2, 12.5, 15, 3.4), f: r(6.5, 6.5, 12, 15.5, 3.4), u: 'M1.6 10.5h2.6M1 14.2h3.2M1.6 17.9h2.6', m: 'M12.5 17.6v-6M9.9 14l2.6-2.5 2.6 2.5' },
    shelf: { b: r(6, 2, 12, 12, 3.2), f: 'M2 12.5h5.2c.6 0 1 .3 1.2.8l.5 1.1c.2.5.7.8 1.2.8h3.8c.5 0 1-.3 1.2-.8l.5-1.1c.2-.5.6-.8 1.2-.8H22V18a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4z', m: 'M9.3 6.2h5.4M9.3 9.2h5.4' },
    drive: { b: r(5, 2.5, 14, 13, 3.6), f: r(2, 10.5, 20, 11, 3.6), m: 'M6 16h6', d: o(17.3, 16, 1.3) },
    qr: { c: ['#7fb2ff', '#6a4dff'], b: r(8.5, 2, 13.5, 13.5, 4), f: r(2, 6, 16, 16, 4.4), d: r(5, 9, 4, 4, 1.1) + r(11, 9, 4, 4, 1.1) + r(5, 15, 4, 4, 1.1) + r(11, 15, 1.8, 1.8, 0.6) + r(13.4, 17.4, 1.8, 1.8, 0.6) },
    airplay: { c: ['#ffd60a', '#ff8a00'], b: r(7, 2, 15, 12, 3.4), f: r(2, 5.5, 17, 12.5, 3.4), d: 'M9.7 13.9a1 1 0 0 1 1.6 0l4.6 6.3c.5.7 0 1.6-.8 1.6H5.9c-.8 0-1.3-.9-.8-1.6z' },
    refresh: { c: ['#5ef0d0', '#1f8fa8'], b: o(16, 8, 6), f: r(2, 5.5, 16.5, 16.5, 4.6), m: 'M14.6 12.4a4.6 4.6 0 0 0-8.5-.6M5.9 9.2v2.7h2.7M5.9 15.1a4.6 4.6 0 0 0 8.5.6M14.6 18.3v-2.7h-2.7' }, // App refresh, on the iPhone
    shortcuts: { c: ['#ff7ad0', '#5e5ce6'], b: r(8.5, 2, 13.5, 13.5, 4), f: r(2, 7, 15, 15, 4.4), d: 'M10.9 9.6c.4-.5 1.1-.1 1 .5l-.6 3.1h2.2c.6 0 .9.6.5 1.1l-4.3 5.3c-.4.5-1.1.1-1-.5l.6-3.1H7.1c-.6 0-.9-.6-.5-1.1z' },
    puzzle: { v: 1, f: 'M5.2 8h2.1c-.7-.8-1-1.6-1-2.6a3.2 3.2 0 0 1 6.4 0c0 1-.3 1.8-1 2.6h2.3a3.4 3.4 0 0 1 3.4 3.4v1.9c.8-.7 1.5-1 2.3-1a3.2 3.2 0 0 1 0 6.4c-.8 0-1.5-.3-2.3-1v.9a3.4 3.4 0 0 1-3.4 3.4H5.2a3.4 3.4 0 0 1-3.4-3.4v-7.2A3.4 3.4 0 0 1 5.2 8z' }, // Plugins; and on the phones
    terminal: { q: 1, c: ['#6ee7a8', '#1f9d78'], b: o(17, 7.5, 5.3), f: r(2, 5, 18, 16.5, 4.2), m: 'M6 10.5l3 2.8-3 2.8M11.5 16.5h4' },
    audio: { b: o(15.3, 10, 7), f: 'M4.3 8.5H7l5-4.3c.9-.7 2.2-.1 2.2 1v13.6c0 1.1-1.3 1.7-2.2 1l-5-4.3H4.3a2.3 2.3 0 0 1-2.3-2.3v-2.4a2.3 2.3 0 0 1 2.3-2.3z', m: 'M17.4 7.7q2.4 4.3 0 8.6' },
    general: { q: 1, b: o(16.2, 7.8, 6), f: GEAR, tf: 'translate(-.6 2.2) scale(1.09)' },
    about: { q: 1, b: o(15.7, 8.3, 6.5), f: o(10.5, 13.5, 8.5), m: 'M10.5 13v4.3', d: o(10.5, 9.7, 1.2) },
    bell: { b: o(16.3, 7.3, 5.7), f: 'M10.5 4A6.5 6.5 0 0 1 17 10.5V14l1.7 2.7c.6 1-.1 2.3-1.3 2.3H3.6c-1.2 0-1.9-1.3-1.3-2.3L4 14v-3.5A6.5 6.5 0 0 1 10.5 4z', u: 'M8.8 21.7h3.4' },
    camera: { b: 'M12 11.5l7.3-5c1.1-.8 2.7 0 2.7 1.4v9.2c0 1.4-1.6 2.2-2.7 1.4L12 13.5z' + o(13, 8, 5), f: r(2, 7, 14.5, 13, 4), d: o(9.25, 13.5, 2.4) },
    rezume: { c: ['#ff8fd0', '#7a5cff'], b: r(2, 3.5, 16, 12, 3.2), f: r(10.5, 6.5, 11.5, 15.5, 3.4), d: 'M14.6 11.7c0-.7.7-1.1 1.3-.7l3.3 2.2c.5.3.5 1.1 0 1.4l-3.3 2.2c-.6.4-1.3 0-1.3-.7z' },
    remote: { b: o(15.3, 8.5, 6.5), f: r(4, 2, 11.5, 20, 4.6), m: 'M7.7 15h4.1M7.7 18h4.1', d: o(9.75, 8, 2.2) },
    pad: { b: o(16.2, 7.6, 5.8), f: 'M7 8.3h7.5a5.2 5.2 0 0 1 5.1 4.3l.9 5.2a2.9 2.9 0 0 1-5 2.5L13.3 18H8.2L6 20.3a2.9 2.9 0 0 1-5-2.5l.9-5.2A5.2 5.2 0 0 1 7 8.3z', m: 'M6.8 11.2v3.6M5 13h3.6', d: o(13.2, 14.1, 1.1) + o(15.6, 12, 1.1) },
    globe: { q: 1, c: ['#6ff0c0', '#1f8bff'], b: o(15.5, 8.5, 6.5), f: o(10.5, 13.5, 8.5), m: 'M2.7 13.5h15.6M10.5 5.3c-4.2 4.7-4.2 11.7 0 16.4M10.5 5.3c4.2 4.7 4.2 11.7 0 16.4' },
    multi: { b: r(2, 3, 17, 12.5, 3.4), f: r(10.5, 8, 11.5, 14, 3.4), m: 'M14.8 18.7h2.9' },
    debug: { b: o(16, 8, 6), f: 'M10.5 7a6 6 0 0 1 6 6v3a6 6 0 0 1-12 0v-3a6 6 0 0 1 6-6z', m: 'M10.5 11.5v7', u: 'M2 11.5l2.3 1M2 20l2.5-1.5M19 11.5l-2.3 1M19 20l-2.5-1.5M7.3 4.3l1.3 2.4M13.7 4.3l-1.3 2.4' },
    lock: { b: 'M6 13V8a6 6 0 0 1 12 0v5h-3.2V8a2.8 2.8 0 0 0-5.6 0v5z', f: r(3.5, 9.5, 17, 12.5, 4), m: 'M12 16v2', d: o(12, 15, 1.5) },
    explore: { q: 1, b: o(15.5, 8.5, 6.5), f: o(10.5, 13.5, 8.5), d: 'M14.6 9.4l-2.3 5.9-5.9 2.3 2.3-5.9z' },
    doc: { b: r(8.5, 2, 13, 15, 3.4), f: r(2.5, 6, 14.5, 16, 3.6), m: 'M6.3 11h7M6.3 14.3h7M6.3 17.6h4' },
    moon: { b: o(16, 8, 5.7), f: 'M9.8 4.6c.8-.2 1.4.6 1 1.3a7 7 0 0 0 8.3 10c.8-.2 1.5.6 1 1.3A9.3 9.3 0 1 1 9.8 4.6z' },
    bars: { b: o(8.5, 8.5, 6.5), f: r(2.5, 14.5, 5, 7.5, 1.9) + r(9.5, 9.5, 5, 12.5, 1.9) + r(16.5, 3.5, 5, 18.5, 1.9) },
    sleep: { b: o(8, 15, 5.5), f: 'M8.6 4.8c.8-.2 1.4.6 1 1.3a7 7 0 0 0 8.3 10c.8-.2 1.5.6 1 1.3A9.3 9.3 0 1 1 8.6 4.8z', u: 'M13.6 8.2h3.6l-3.6 4.2h3.6M18.4 2.4h3.2l-3.2 3.7h3.2' },
  };
  // A battery, its charge inside: in tenths, so there are few of them to keep.
  for (let i = 1; i <= 10; i++) SIGN['battery' + i] = { b: o(15.8, 8, 6), f: r(1.5, 7, 18, 13, 4.2) + r(20.3, 11.2, 2.2, 4.6, 1.1), d: r(4.2, 9.7, 2.4 + 1.02 * i, 7.6, 1.2 + Math.min(0.9, i * 0.2)) };
  Object.assign(SIGN, { fullkvm: SIGN.lock, ring: SIGN.bell, notifications: SIGN.bell, dnd: SIGN.moon, show: SIGN.phone, mount: SIGN.drive });

  const PLAIN = ['#8e8e93', '#636366'];
  const made = new Map();
  const PLUG = "<g class='p'"; // how a plugin's sign starts
  // light: a v as light mode shows it (--gl), its glass clearer, the colour in a corner of it.
  function draw(name, colors, sign, light) {
    const plug = SIGN[name] ? SIGN[name].q : String(sign).startsWith(PLUG);
    const s = SIGN[name] || { b: o(16.2, 7.8, 6), f: r(2, 5.5, 16.5, 16.5, 4.6), g: sign };
    const [a, b] = s.c || colors;
    const line = "fill='none' stroke='#fff' stroke-linecap='round' stroke-linejoin='round'";
    const tf = s.tf ? ` transform='${s.tf}'` : '', back = s.b ? `<path d='${s.b}' fill='url(#c)' fill-rule='evenodd'${s.tb ? ` transform='${s.tb}'` : ''}/>` : '';
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='96' height='96' viewBox='0 0 24 24'><defs>`
      + `<linearGradient id='c' gradientUnits='userSpaceOnUse' x1='6' y1='2' x2='19' y2='19'><stop stop-color='${a}'/><stop offset='1' stop-color='${b}'/></linearGradient>`
      + `<linearGradient id='g' x2='.6' y2='1'><stop stop-color='#fff' stop-opacity='.42'/><stop offset='1' stop-color='#fff' stop-opacity='.12'/></linearGradient>`
      + `<linearGradient id='e' x2='1' y2='1'><stop stop-color='#fff' stop-opacity='.9'/><stop offset='.55' stop-color='#fff' stop-opacity='.2'/><stop offset='1' stop-color='#fff' stop-opacity='.45'/></linearGradient>`
      + (s.v ? `<filter id='l' x='-60%' y='-60%' width='220%' height='220%'><feGaussianBlur stdDeviation='${light ? 1.7 : 2.6}'/></filter>` : '')
      + `<filter id='f' x='-40%' y='-40%' width='180%' height='180%'><feGaussianBlur stdDeviation='1.7'/></filter>`
      + `<mask id='o' maskUnits='userSpaceOnUse' x='0' y='0' width='24' height='24'><path d='M0 0h24v24H0z' fill='#fff'/><path d='${s.f}' fill='#000' fill-rule='evenodd'${tf}/></mask>`
      + `<clipPath id='k'><path d='${s.f}' clip-rule='evenodd'${tf}/></clipPath></defs>`
      + (s.v ? '' : `<g mask='url(#o)'>${plug ? `<g opacity='.4'>${back}</g><path d='${s.b}' fill='url(#g)' fill-opacity='.6' stroke='url(#e)' stroke-width='.4' stroke-opacity='.6'/>` : back}</g>`)
      + `<g clip-path='url(#k)'><path d='M0 0h24v24H0z' fill='${b}' fill-opacity='.5'/>${s.v ? `<path d='${light ? o(16.2, 7.8, 6) : o(13.5, 10, 8.6)}' fill='url(#c)' filter='url(#l)'${light ? " fill-opacity='.6'" : ''}/>` : `<g filter='url(#f)'${plug ? " opacity='.55'" : ''}>${back}</g>`}</g>`
      + (s.u ? `<path d='${s.u}' ${line.replace('#fff', 'url(#c)')} stroke-width='1.7'/>` : '')
      + `<path d='${s.f}' fill='url(#g)' stroke='url(#e)' stroke-width='.55' fill-rule='evenodd'${tf}/>`
      + (s.m ? `<path d='${s.m}' ${line} stroke-width='1.7'/>` : '') + (s.d ? `<path d='${s.d}' fill='#fff'/>` : '')
      + (s.g || '') + '</svg>';
    return `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}")`;
  }

  // The app's own icons are ready-made pictures, shared/gi/<hash of the key>.png (shared/icon/make-glass.js draws them, and the
  // list here): nothing is drawn while TwinDesk runs. Another colour or sign, a plugin's, is drawn as an SVG.
  const READY = new Set('108jahf 10bfkkk 11di2it 11s32fk 11u7d8g 12gwr28 12wp6o6 133qbsb 13dvyvk 13tku4u 13w0bwh 13y3mjk 13zgb75 14asf7j 14u339c 155sp7o 15g6w38 16mhxko 16t0hyc 1804yfy 19hb3ls 19kh4ri 19oduj0 19refj2 1aq25g6 1chp442 1cthby8 1ctl74s 1cxd5t2 1d9548y 1eg98g3 1ehd3rn 1fa3ner 1fd8gk8 1fh3ap0 1fvv1w3 1i5nv17 1iszm3h 1it3ejl 1ivuc0m 1jay06a 1k7xu2p 1kpbo44 1ogtf33 1pjzd30 1q2dk3a 1q81g4g 1qydn0v 1rhej5a 1ssd78w 1svxjze 1swmtnu 1t45g3n 1u6omqm 1v48554 1vvc3k2 1wq8qgo 1xdgi72 1xdzoqt 2ft9ca 2k94pz 2ke823 346kn3 37aqnv 3dxrix 58477d 62xrrx 6ims5q 6lp3sp 6nmllp 6vx2ql 7b3xri 8blc32 8qej1d 90las6 9t5yrv b04nob bbdyix byg8hx dhr0my erz9vd f66zut fumy6q gieanz hq4fxm jroxjq k2sraf mg437e mx2hdi o3wvyi stnhuh t683jt t8121o u6v8yn u9auee ue83wq uts4zk w4alha w5sssx wcihs7 wmqses wpu38n wrn31i wxcl25 wyqs8w xnyq99 z04s2y z6s4n0 zyk96l'.split(' '));
  const HERE = typeof document !== 'undefined' && document.currentScript && document.currentScript.src ? new URL('../gi/', document.currentScript.src).href : '';
  const hash = (key) => { let h = 0x811c9dc5; for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0; return h.toString(36); };

  if (typeof UI === 'undefined') window.UI = {}; // the Plugins window has no kit of its own
  UI.giDraw = (key) => { const l = key.startsWith('light|'), [n, a, b] = (l ? key.slice(6) : key).split('|'); return [hash(key), draw(n, [a, b], n, l)]; }; // for make-glass.js
  UI.glassIcon = (tile, color, name) => {
    const found = String(color || '').match(/#[0-9a-f]{6}\b/gi) || PLAIN, colors = [found[0], found[found.length - 1]];
    tile.style.background = color;
    // No drawing here: the tile's own sign (a plugin's page, too), only if it is plain path data.
    const svg = !SIGN[name] && tile.querySelector('svg');
    const box = svg ? (svg.getAttribute('viewBox') || '').split(' ').map(Number) : [];
    const paths = svg ? [...svg.querySelectorAll('path')].map((p) => [p.getAttribute('d') || '', /currentcolor/i.test(p.style.fill)]) : [];
    const plug = String(name).startsWith('p-'); // a plugin's page (shared/ui/ui-plugins.js)
    const k = 12 / box[2];
    const sign = paths.length && box.length === 4 && k > 0 && Number.isFinite(k) && paths.every(([d]) => /^[\w\s.,+-]+$/.test(d))
      ? `${plug ? PLUG : '<g'} transform='translate(4.25 7.75) scale(${k.toFixed(4)}) translate(${-box[0]} ${-box[1]})' stroke-width='${(1.3 / k).toFixed(2)}' fill='none' stroke='#fff' stroke-linecap='round' stroke-linejoin='round'>${paths.map(([d, solid]) => `<path d='${d}'${solid ? " fill='#fff' stroke='none'" : ''}/>`).join('')}</g>` : '';
    if (!SIGN[name] && !sign) { tile.classList.remove('gi'); return; } // a letter, or something else: as it is, on its colour
    const key = [name in SIGN ? name : sign, ...colors].join('|');
    tile.classList.add('gi');
    const picture = (light) => {
      const k2 = light ? 'light|' + key : key;
      if (!made.has(k2)) made.set(k2, HERE && READY.has(hash(k2)) ? `url("${HERE}${hash(k2)}.png")` : draw(name, colors, sign, light));
      return made.get(k2);
    };
    tile.style.setProperty('--gi', picture(false));
    if (SIGN[name] && SIGN[name].v) tile.style.setProperty('--gl', picture(true)); else tile.style.removeProperty('--gl');
  };
})();
