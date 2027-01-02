// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web's Plugins: the pages the computer's plugins have for a phone (shared/plugin-phone.js), as the phone
// apps show them (PluginPages.kt). Loaded by web/app.js when there is one, or a plugin asks something.
//   A page is a stranger here: its frame has an origin of its own (sandbox) and only its own files
//   (shared/web/webhub.js _plugin); it reaches its plugin, and this device, only by the messages below.
'use strict';

(window.TDParts = window.TDParts || {}).plugins = (kit) => {
  const { el, btn, row, card, toast, haptic, send, pcName, online, tr, icon } = kit;
  const KEEP = 256 * 1024;
  let pages = [], open = null, q = 0, box = null, sig = '';
  const waits = new Map(); // q → answer
  const asks = new Map(); // plugin:i → its card

  const pic = (p, size) => {
    const c = /^#[0-9a-f]{3,8}$/i.test(p.color) ? p.color : '';
    const i = p.icon || {}, NS = 'http://www.w3.org/2000/svg';
    if (!i.line && !i.fill) return kit.tile('plugins', c ? [c, c] : kit.color('plugins'), size);
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 64 64');
    for (const k of ['line', 'fill']) if (typeof i[k] === 'string') { const d = document.createElementNS(NS, 'path'); d.setAttribute('d', i[k]); d.setAttribute('class', k); s.append(d); }
    return el('span', { class: 'tile pl-i', style: `width:${size}px;height:${size}px;border-radius:${Math.round(size * 0.27)}px;background:${c || kit.color('plugins')[0]}` }, [s]);
  };

  function build(host) {
    host.querySelector('.desc').textContent = tr('From the plugins on {name}. They run there.', { name: pcName() });
    host.querySelector('.desc').hidden = false;
    box = el('div');
    host.append(box);
    sig = '';
    return paint;
  }
  function paint() {
    const k = JSON.stringify([pages.map((p) => [p.p, p.title, p.desc, p.color, p.url]), online()]);
    if (!box || k === sig) return;
    sig = k;
    box.replaceChildren(card('', pages.map((p) => { const r = row(p.title || p.name, p.desc || '', [el('span', { class: 'chev', text: '›' })], () => show(p)); r.classList.add('more-row'); r.prepend(pic(p, 30)); return r; })));
  }

  // ---- a page ----
  function show(p) {
    if (!kit.needOnline()) return;
    shut();
    const look = { dark: document.documentElement.classList.contains('dark'), accent: kit.accent(), os: 'web', name: kit.model, away: false, can: can(p) };
    const f = el('iframe', { sandbox: 'allow-scripts', name: JSON.stringify(look), src: p.url, title: p.title || p.name, referrerpolicy: 'no-referrer' });
    const v = el('div', { class: 'overlay pl-view' }, [
      el('header', {}, [el('button', { type: 'button', 'aria-label': tr('Back'), onclick: () => back() }, [icon('back', 20)]), pic(p, 24), el('b', { text: p.title || p.name })]),
      el('div', { class: 'pl-body' }, [f]),
    ]);
    open = { p, f, el: v, on: false };
    document.body.append(v);
  }
  // Back: in the page if it takes it, else out of it. One that doesn't answer is left.
  function back() {
    const o = open;
    if (!o || !o.on) return shut();
    o.f.contentWindow.postMessage({ td: 'back' }, '*');
    o.leave = setTimeout(() => { if (open === o) shut(); }, 400);
  }
  function shut() {
    if (!open) return;
    const o = open;
    open = null;
    clearTimeout(o.leave);
    if (o.on) send({ t: 'plugin.ph', k: 'close', p: o.p.p });
    if (o.lock) o.lock.release().catch(() => {});
    if (o.motion) removeEventListener('devicemotion', o.motion);
    if (o.turned && screen.orientation) try { screen.orientation.unlock(); } catch (_) { /* wasn't */ }
    waits.clear();
    o.el.remove();
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) back(); });

  const can = (p) => (p.uses || []).filter((u) => ({ clipboard: !!navigator.clipboard, share: !!navigator.share, open: true, notify: true, motion: isSecureContext && typeof DeviceMotionEvent === 'function' && !DeviceMotionEvent.requestPermission && kit.mobile })[u]);
  const NEEDS = { '@copy': 'clipboard', '@paste': 'clipboard', '@share': 'share', '@open': 'open', '@voice': 'voice', '@motion': 'motion', '@record': 'record', '@stopRecord': 'record' };
  const post = (o, i, e, v, ...more) => { if (open === o) o.f.contentWindow.postMessage({ td: [i, e, v, ...more] }, '*'); };

  addEventListener('message', (e) => {
    const o = open, m = e.data;
    if (!o || e.source !== o.f.contentWindow || !m || typeof m !== 'object') return;
    if (m.td === 'ready') { o.on = true; send({ t: 'plugin.ph', k: 'open', p: o.p.p }); o.f.focus(); }
    if (m.td === 'back') { clearTimeout(o.leave); if (!m.ok) shut(); }
    if (m.td !== 'call' || typeof m.op !== 'string' || typeof m.i !== 'number') return;
    let a = {};
    try { a = JSON.parse(m.a) || {}; } catch (_) { /* nothing with it */ }
    if (m.op.startsWith('@')) { own(o, m.op, a).then((v) => post(o, m.i, '', v === undefined ? true : v), (x) => post(o, m.i, String((x && x.message) || x), null)); return; }
    if (!online()) { post(o, m.i, tr('The computer didn’t answer.'), null); return; }
    const n = ++q;
    waits.set(n, (r) => post(o, m.i, r.e ? (r.e === 'off' ? tr('The computer didn’t answer.') : r.e) : '', r.e ? null : r.d));
    send({ t: 'plugin.ph', k: 'call', q: n, p: o.p.p, op: m.op.slice(0, 60), a });
  });

  // This device's own things; what the plugin's manifest doesn't name is refused, as on a phone.
  async function own(o, op, a) {
    const need = NEEDS[op], uses = o.p.uses || [];
    if (need && !uses.includes(need)) throw new Error(`phone.uses: ${need}`);
    if (need && !can(o.p).includes(need)) throw new Error('not in this browser');
    const str = (v, n) => String(v === undefined || v === null ? '' : v).slice(0, n);
    const at = `td.plugin.${kit.pcId()}.${o.p.p}.`;
    switch (op) {
      case '@haptic': haptic(); return true;
      case '@awake': if (o.lock) { o.lock.release().catch(() => {}); o.lock = null; } if (a.on && navigator.wakeLock) { const l = await navigator.wakeLock.request('screen').catch(() => null); if (open === o) o.lock = l; else if (l) l.release(); } return true;
      case '@turn': if (screen.orientation && screen.orientation.lock) { o.turned = true; if (a.how === 'any') screen.orientation.unlock(); else await screen.orientation.lock(a.how === 'landscape' ? 'landscape' : 'portrait').catch(() => {}); } return true;
      case '@copy': if (!(await kit.copyText(str(a.text, 400000)))) throw new Error('not copied'); return true;
      case '@paste': return { text: (await navigator.clipboard.readText()).slice(0, 400000) };
      case '@share': await navigator.share({ title: str(a.title, 200), text: str(a.text, 100000) }).catch(() => {}); return true;
      case '@open': { let u = null; try { u = new URL(str(a.url, 2000)); } catch (_) { /* not one */ } if (!u || u.protocol !== 'https:') throw new Error('an https address'); window.open(u.href, '_blank', 'noopener,noreferrer'); return true; }
      case '@motion': {
        if (o.motion) removeEventListener('devicemotion', o.motion);
        o.motion = null;
        if (!a.on) return true;
        const D = Math.PI / 180;
        o.motion = (e) => { const dt = (e.interval > 1 ? e.interval / 1000 : e.interval) || 0.016, r = e.rotationRate || {}, g = e.accelerationIncludingGravity || {}, n = Math.hypot(g.x || 0, g.y || 0, g.z || 0) || 1; if (r.beta == null) return; post(o, -2, '', r.beta * D * dt, r.gamma * D * dt, r.alpha * D * dt, (g.x || 0) / n, (g.y || 0) / n, (g.z || 0) / n, dt); };
        addEventListener('devicemotion', o.motion);
        return true;
      }
      case '@get': return { v: localStorage.getItem(at + str(a.key, 100)) || '' };
      case '@set': {
        const key = at + str(a.key, 100), v = str(a.v, KEEP + 1);
        let all = v.length;
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k !== key && k.startsWith(at)) all += localStorage.getItem(k).length; }
        if (all > KEEP) throw new Error('full');
        if (v) localStorage.setItem(key, v); else localStorage.removeItem(key);
        return true;
      }
      case '@close': setTimeout(shut, 0); return true;
      case '@kept': return {};
      case '@keep': throw new Error('phone.away');
      default: throw new Error(`no ${op}`);
    }
  }

  // ---- what a plugin asks or says ----
  function ask(m) {
    const key = `${m.p}:${m.i}`;
    if (asks.has(key)) return;
    const say = (ok) => { haptic(); send({ t: 'plugin.ph', k: 'asked', p: m.p, i: m.i, ok }); gone(key); };
    const c = el('div', { class: 'pl-ask', role: 'alertdialog', 'aria-label': m.title }, [el('b', { text: m.title }), m.text ? el('span', { text: m.text }) : null,
      el('div', { class: 'dk-btns' }, [btn(m.no || tr('Deny'), () => say(false), 'small'), btn(m.yes || tr('Allow'), () => say(true), 'small primary')])]);
    asks.set(key, c);
    document.body.append(c);
  }
  function gone(key) { const c = asks.get(key); if (c) c.remove(); asks.delete(key); }

  function on(m) {
    if (m.t === 'closed') { for (const [, f] of waits) f({ e: 'off' }); waits.clear(); for (const k of [...asks.keys()]) gone(k); return; }
    if (m.t !== 'plugin.ph') return;
    switch (m.k) {
      case 'pages':
        pages = m.pages || [];
        if (open) { const now = pages.find((p) => p.p === open.p.p); if (!now) shut(); else if (now.ver !== open.p.ver) show(now); else if (open.on) { send({ t: 'plugin.ph', k: 'open', p: now.p }); } }
        paint();
        return;
      case 'state': if (open && open.p.p === m.p) post(open, -1, '', m.s); return;
      case 'a': { const f = waits.get(m.q); waits.delete(m.q); if (f) f(m); return; }
      case 'ask': ask(m); return;
      case 'unask': gone(`${m.p}:${m.i}`); return;
      case 'notify': if (!document.hidden) toast([m.title, m.text].filter(Boolean).join(': ')); return;
      default:
    }
  }
  return { build, on };
};
