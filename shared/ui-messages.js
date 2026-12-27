// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Messages page (Mac, PC and Linux): the phone's conversations on the left, one on the right with
// its texts and pictures, and a box to answer (the phone sends it). New messages come as they
// arrive while Messages is on; their alerts are the phone's own notifications (Notifications).
// A picture goes with a text (Attach, dropped or pasted): an MMS from phones that say
// messages.mms, which also answer group conversations; in a chat app, through the phone (chat.pic).
'use strict';

(() => {
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);

// A picture picked here as a JPEG data: URL, at most 1600 px and about 4 MB (the phone makes it
// fit the carrier's MMS limit). On white: a transparent PNG's clear parts don't turn black.
const shrink = (file) => new Promise((resolve, reject) => {
  if (!file || !/^image\//.test(file.type || '')) return reject(new Error('not a picture'));
  const r = new FileReader();
  r.onerror = () => reject(new Error('unreadable'));
  r.onload = () => {
    const img = new Image();
    img.onerror = () => reject(new Error('unreadable'));
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      let q = 0.85;
      let d = c.toDataURL('image/jpeg', q);
      while (d.length > 4500000 && q > 0.4) { q -= 0.15; d = c.toDataURL('image/jpeg', q); }
      resolve(d);
    };
    img.src = String(r.result);
  };
  r.readAsDataURL(file);
});
const imageOf = (list) => [...(list || [])].find((f) => f && /^image\//.test(f.type || ''));

// A compose row's picture: the Attach button, the picture waiting to go (with ×), and drops and
// pastes onto `zone`. enabled(): whether a picture can go to this conversation now.
function attacher({ el, button }, zone, box, enabled) {
  let data = '';
  const input = el('input', { type: 'file', attrs: { accept: 'image/*', hidden: '' } });
  const thumb = el('img', { class: 'hub-attach-img', alt: '' });
  const remove = el('button', { class: 'hub-attach-x', text: '×', attrs: { 'aria-label': tr('Remove picture') } });
  const chip = el('div', { class: 'hub-attach' }, [thumb, remove]);
  chip.hidden = true;
  const btn = button('', () => input.click(), 'small');
  btn.classList.add('hub-attach-btn');
  const clip = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); // a paperclip
  clip.setAttribute('viewBox', '0 0 20 20');
  clip.setAttribute('aria-hidden', 'true');
  const clipPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  clipPath.setAttribute('d', 'M14.5 9.5l-5.3 5.3a3.2 3.2 0 0 1-4.5-4.5l6-6a2.1 2.1 0 0 1 3 3l-6 6a1 1 0 0 1-1.5-1.5l5.3-5.3');
  clip.append(clipPath);
  btn.append(clip);
  btn.title = tr('Attach a picture');
  btn.setAttribute('aria-label', tr('Attach a picture'));
  const set = (d) => { data = d || ''; thumb.src = data; chip.hidden = !data; };
  const take = (file) => {
    if (!file || !enabled()) return;
    shrink(file).then((d) => { set(d); box.focus(); }).catch(() => {});
  };
  input.onchange = () => { take(imageOf(input.files)); input.value = ''; };
  remove.onclick = () => set('');
  zone.addEventListener('dragover', (e) => { if (enabled() && [...(e.dataTransfer.items || [])].some((i) => /^image\//.test(i.type))) { e.preventDefault(); zone.classList.add('hub-drop'); } });
  zone.addEventListener('dragleave', (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('hub-drop'); });
  zone.addEventListener('drop', (e) => { zone.classList.remove('hub-drop'); const f = imageOf(e.dataTransfer.files); if (f && enabled()) { e.preventDefault(); take(f); } });
  box.addEventListener('paste', (e) => { const f = imageOf(e.clipboardData && e.clipboardData.files); if (f && enabled()) { e.preventDefault(); take(f); } });
  return { btn, chip, input, get: () => data, clear: () => set(''), show(on) { btn.hidden = !on; if (!on) set(''); } };
}

UI.tab({
  id: 'messages',
  group: 'Phone',
  order: 6,
  title: tr('Messages'),
  icon: 'message',
  color: 'linear-gradient(#64d2ff, #0a84ff)',
  desc: tr('Read and send your phone’s texts here.'),
  for: ['android'], // an iPhone's: ios-messages, below
  master: { get: (s) => !!(s.hub && s.hub.messages), set: (v) => UI.api.hub({ do: 'set', what: 'messages', on: v }) },
  badge: (s) => (s.hub && s.hub.messages ? (s.hub.unread ? String(s.hub.unread) : 'on') : ''),
  build(body, page) {
    const { el, api } = UI;
    const top = UI.hubTop('messages');
    // This window's own choices (localStorage): which chat apps show, and conversations deleted from
    // the list here (each comes back with a newer message: key -> the time it was deleted at).
    const loadPref = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') || d; } catch (_) { return d; } };
    const keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* this time only */ } };
    let hiddenApps = new Set(loadPref('td.msg.hiddenApps', []));
    let gone = loadPref('td.msg.deleted', {});
    const isGone = (key, at) => !!gone[key] && (at || 0) <= gone[key];
    const forget = (key, at) => {
      gone[key] = Math.max(at || 0, Date.now());
      const keys = Object.keys(gone);
      if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete gone[k];
      keep('td.msg.deleted', gone);
    };
    // Search: one box over each list, for names, numbers and the last message.
    let query = '';
    const matches = (...texts) => !query || texts.some((x) => String(x || '').toLowerCase().includes(query));
    const searchBox = (onInput) => {
      const i = el('input', { type: 'search', class: 'hub-input hub-search', placeholder: tr('Search'), spellcheck: false, attrs: { 'aria-label': tr('Search conversations') } });
      i.addEventListener('input', () => { query = i.value.trim().toLowerCase(); for (const b of boxes) if (b !== i) b.value = i.value; onInput(); });
      boxes.push(i);
      return i;
    };
    const boxes = [];
    // A conversation's picture, with its app's icon in the corner (the phone sends those with notifications).
    const avatar = (name, photo, pkg) => {
      const a = UI.avatar(name, photo);
      const icon = pkg && UI.state && UI.state.notifs && (UI.state.notifs.historyIcons || {})[pkg];
      if (!icon) return a;
      return el('span', { class: 'hub-avatar-wrap' }, [a, el('img', { class: 'hub-avatar-app', src: icon, alt: '' })]);
    };
    const list = el('div', { class: 'hub-threads' });
    const newBtn = UI.button(tr('New message'), () => openNew(), 'small');
    // Back up texts and calls (shared/textbackup.js): where to save is asked, then it all goes there.
    const backupBtn = UI.button(tr('Save…'), async () => {
      if (!UI.api.textBackup) return;
      backupBtn.disabled = true;
      backupRow.setHint(tr('Backing up…'));
      const r = await UI.api.textBackup().catch((e) => ({ ok: false, error: String(e && e.message) }));
      backupBtn.disabled = false;
      backupRow.setHint(r && r.ok ? tr('Saved {messages} messages from {threads} conversations and {calls} calls', { messages: r.messages, threads: r.threads, calls: r.calls })
        : r && r.canceled ? '' : tr(String((r && r.error) || 'The backup didn’t finish')));
    }, 'small');
    const backupRow = UI.row(tr('Back up texts and calls'), '', [backupBtn], { literalHint: true });
    const backupCard = UI.card('', [backupRow]);
    backupCard.hidden = !UI.api.textBackup;
    const head = el('div', { class: 'hub-conv-head', attrs: { 'data-literal': '' } });
    const scroll = el('div', { class: 'hub-conv-scroll' });
    const more = UI.button(tr('Earlier messages'), () => loadThread(openId, true), 'small');
    const bubbles = el('div', { class: 'hub-bubbles', attrs: { 'data-literal': '' } });
    scroll.append(more, bubbles);
    const to = el('input', { type: 'text', class: 'hub-input hub-to', placeholder: tr('To: a number, or several with commas'), spellcheck: false, attrs: { 'aria-label': tr('To') } });
    const box = el('textarea', { class: 'hub-compose', rows: 1, placeholder: tr('Text message'), attrs: { 'aria-label': tr('Message') } });
    const send = UI.button(tr('Send'), () => sendNow(), 'primary');
    const groupNote = el('div', { class: 'hint hub-group-note', text: tr('Answer group conversations on the phone.') });
    // Two SIMs or more on the phone: which one the text goes out on ('' is the phone's default).
    const simPick = UI.select([{ value: '', label: tr('Default SIM') }], () => {});
    simPick.el.setAttribute('aria-label', tr('SIM'));
    simPick.el.hidden = true;
    const conv = el('div', { class: 'hub-conv' });
    const mmsOk = () => !!(UI.state && UI.state.hub && UI.state.hub.perm && UI.state.hub.perm.messages && UI.state.hub.perm.messages.mms);
    const pic = attacher(UI, conv, box, () => mmsOk() && !box.disabled);
    const compose = el('div', { class: 'hub-compose-row' }, [simPick.el, pic.btn, el('div', { class: 'hub-compose-col' }, [pic.chip, box]), send, pic.input]);
    const manageNote = el('div', { class: 'hint hub-group-note', hidden: true }); // why the phone didn't do it
    conv.append(head, scroll, manageNote, groupNote, compose);
    const empty = el('div', { class: 'hub-empty hub-conv-empty', text: tr('Choose a conversation') });
    const textSearch = searchBox(() => { renderList(); paintChats(UI.state, true); });
    // Gone from the list here (it stays on the phone, and comes back with a new message).
    const hideText = () => {
      const t = thread();
      if (!t) return;
      forget('sms:' + t.id, t.at);
      openId = null;
      renderList();
      renderConv();
    };
    // Archive is kept in this window's own choices, as Delete from the list is: the phone doesn't know of it.
    const archived = new Set(loadPref('td.msg.archived', []));
    let showArchived = false;
    const archText = UI.button(tr('Archive'), () => {
      const t = thread();
      if (!t) return;
      if (archived.has(t.id)) archived.delete(t.id); else archived.add(t.id);
      keep('td.msg.archived', [...archived].slice(-1000));
      openId = null;
      renderList();
      renderConv();
    }, 'small');
    // On the phone itself (shared/smsmanage.js): read, unread, and gone for good, asked twice.
    const manage = (a, id) => { manageNote.hidden = true; api.hub({ do: 'text', a, id }); };
    // The rest in a menu, and Delete on the phone asks again in its place.
    const moreText = el('button', { class: 'hub-more', title: tr('More'), attrs: { type: 'button', 'aria-label': tr('More'), 'aria-haspopup': 'menu' } }, [UI.lineIcon('more')]);
    moreText.onclick = () => {
      const t = thread();
      if (!t) return;
      UI.popMenu(moreText, [
        ...(canManage() ? [{ label: t.unread ? tr('Mark as read') : tr('Mark as unread'), icon: UI.lineIcon('show'), run: () => manage(t.unread ? 'read' : 'unread', t.id) }] : []),
        { label: tr('Delete from this list'), icon: UI.lineIcon('clear'), run: hideText },
        ...(canManage() ? [{ label: tr('Delete on the phone'), icon: UI.lineIcon('trash'), danger: true, run: () => setTimeout(() => UI.popMenu(moreText, [{ label: tr('Delete for good?'), icon: UI.lineIcon('trash'), danger: true, run: () => manage('delete', t.id) }])) }] : []),
      ]);
    };
    UI.hubOn('sms.managed', (m) => {
      if (m.ok) {
        if (m.a === 'delete') { threads = threads.filter((t) => t.id !== m.id); if (openId === m.id) openId = null; }
        const t = threads.find((x) => x.id === m.id);
        if (t) t.unread = m.a === 'unread';
        renderList();
        UI.hubAsk({ t: 'sms.threads', n: 80 });
      }
      manageNote.hidden = !!m.ok || openId !== m.id;
      if (!m.ok) manageNote.textContent = tr(m.error || 'Not done');
      renderConv();
    });
    const layout = el('div', { class: 'card hub-msgs' }, [el('div', { class: 'hub-side' }, [el('div', { class: 'hub-side-head' }, [textSearch, newBtn]), list]), conv, empty]);
    // ---- chat apps in one inbox (the switch here, settings.ui.chats): pills on top ----
    // Texts are the phone's SMS and MMS (above); the chat apps are their conversations as the phone
    // sends them (s.chats: shared/chats.js), kept here, or with an older phone their notifications
    // (Notifications on). Answered with their own Reply (notif.reply). All: everything.
    const CHAT = [['all', tr('All')], ['texts', tr('Texts')], ['whatsapp', 'WhatsApp'], ['instagram', 'Instagram'], ['telegram', 'Telegram'], ['messenger', 'Messenger'], ['signal', 'Signal'], ['other', tr('Other apps')]];
    const OPTIONAL = ['messenger', 'signal', 'other']; // their pill only once one of their chats is here
    const appOf = (pkg) => (/^com\.whatsapp/.test(pkg) ? 'whatsapp' : /^(?:org\.telegram|org\.thunderdog\.challegram)/.test(pkg) ? 'telegram' : /^com\.instagram/.test(pkg) ? 'instagram'
      : pkg === 'com.facebook.orca' ? 'messenger' : pkg === 'org.thoughtcrime.securesms' ? 'signal'
      : pkg === 'com.google.android.apps.messaging' || pkg === 'com.samsung.android.messaging' ? 'rcs' : '');
    const APP_NAME = { whatsapp: 'WhatsApp', telegram: 'Telegram', instagram: 'Instagram', messenger: 'Messenger', signal: 'Signal', rcs: tr('Messages (RCS)') };
    let pill = 'texts';
    const pills = el('div', { class: 'msg-pills', attrs: { role: 'tablist' } });
    const pillBtns = CHAT.map(([id, label]) => {
      const b = el('button', { class: 'msg-pill', text: label, attrs: { role: 'tab' } });
      b.onclick = () => { pill = id; chatOpen = ''; chatKey = ''; paintChats(UI.state); if (UI.state) layout.hidden = pill !== 'texts' || !UI.hubReady(UI.state, 'messages'); };
      pills.append(b);
      return [id, b];
    });
    // Which chat apps show (pills and All): in the page's settings.
    const appsPanel = el('div', { class: 'msg-apps' });
    const appsRows = CHAT.filter(([id]) => id !== 'all' && id !== 'texts').concat([['rcs', tr('Messages (RCS)')]]).map(([id, label]) => {
      const sw = UI.switch((v) => {
        if (v) hiddenApps.delete(id); else hiddenApps.add(id);
        keep('td.msg.hiddenApps', [...hiddenApps]);
        if (!v && pill === id) pill = 'all';
        paintChats(UI.state, true);
      }, { label });
      sw.set(!hiddenApps.has(id));
      return UI.row(label, '', [sw]);
    });
    appsPanel.append(...appsRows);
    const chatsSw = UI.switch((v) => api.setChats && api.setChats(v), { label: tr('Chat apps in Messages') });
    const chatsRow = UI.row(tr('Chat apps in Messages'), tr('WhatsApp, Instagram, Telegram and Messenger next to your texts. Reply from here.'), [chatsSw]);
    const chatsCard = UI.card('', [chatsRow]);
    chatsCard.hidden = !api.setChats;
    const shownCard = UI.card(tr('Chat apps shown'), [appsPanel]);
    const chatList = el('div', { class: 'hub-threads' });
    const chatHead = el('div', { class: 'hub-conv-head', attrs: { 'data-literal': '' } });
    const chatScroll = el('div', { class: 'hub-conv-scroll' });
    const chatBubbles = el('div', { class: 'hub-bubbles', attrs: { 'data-literal': '' } });
    chatScroll.append(chatBubbles);
    const chatBox = el('textarea', { class: 'hub-compose', rows: 1, placeholder: tr('Reply'), attrs: { 'aria-label': tr('Reply') } });
    const chatSend = UI.button(tr('Send'), () => chatReply(), 'primary');
    chatBox.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); chatReply(); } });
    const chatNote = el('div', { class: 'hint hub-group-note' });
    const chatConv = el('div', { class: 'hub-conv' });
    const chatPicOk = () => { const t = chatThreads(UI.state).find((x) => x.key === chatOpen); return !!(t && t.msgs && t.pic); };
    const chatPic = attacher(UI, chatConv, chatBox, chatPicOk);
    const chatCompose = el('div', { class: 'hub-compose-row' }, [chatPic.btn, el('div', { class: 'hub-compose-col' }, [chatPic.chip, chatBox]), chatSend, chatPic.input]);
    chatConv.append(chatHead, chatScroll, chatNote, chatCompose);
    const chatEmpty = el('div', { class: 'hub-empty hub-conv-empty', text: tr('Choose a conversation') });
    const chatSearch = searchBox(() => { renderList(); paintChats(UI.state, true); });
    const chatLayout = el('div', { class: 'card hub-msgs' }, [el('div', { class: 'hub-side' }, [el('div', { class: 'hub-side-head' }, [chatSearch]), chatList]), chatConv, chatEmpty]);
    let chatOpen = ''; // app|title
    let chatKey = '';
    // The conversations: the phone's own (s.chats), else from the notifications, one per app and
    // title (the sender or the group).
    const synced = (s) => !!(s && Array.isArray(s.chats));
    function chatThreads(s) {
      const own = synced(s) ? s.chats.map((c) => ({ key: c.key, pkg: c.app, avatar: c.avatar || '', app: appOf(c.app) || 'other', name: appOf(c.app) ? c.name || c.appName : [c.name, c.appName].filter(Boolean).join(', '), group: !!c.group, reply: !!c.reply, pic: !!c.pic, at: c.at, msgs: c.items || [] })) : [];
      const by = new Map();
      for (const h of ((s && s.notifs) || {}).history || []) {
        const app = appOf(h.app);
        if (!app || (synced(s) && app !== 'rcs')) continue; // synced: only RCS from notifications
        if (h.live || BUSY.test(h.body || '') || BUSY.test(h.title || '')) continue; // the app at work, not a message
        const key = app + '|' + (h.title || h.appName);
        const t = by.get(key) || { key, pkg: h.app, avatar: h.avatar || '', app, name: h.title || h.appName, items: [], at: 0 };
        t.items.push(h);
        t.at = Math.max(t.at, h.at);
        by.set(key, t);
      }
      return own.concat([...by.values()]).filter((t) => !hiddenApps.has(t.app) && !isGone(t.key, t.at)).sort((a, b) => b.at - a.at);
    }
    // A chat app's notice that isn't a message: "Sending video…", "Deleting chats… 100%".
    const BUSY = /^(?:sending|uploading|downloading|deleting|backing up|restoring|checking for new messages|preparing|syncing)\b|\b\d{1,3}\s?%\s*$/i;
    // A conversation's last message, as its row shows it.
    function snippetOf(t) {
      if (!t.msgs) return (t.items[0] && t.items[0].body) || '';
      const m = t.msgs[t.msgs.length - 1];
      return m ? m.me ? tr('You: {message}', { message: m.text }) : t.group && m.from ? tr('{sender}: {message}', { sender: m.from, message: m.text }) : m.text : '';
    }
    function chatReply() {
      const t = chatThreads(UI.state).find((x) => x.key === chatOpen);
      const text = chatBox.value.trim();
      const image = chatPic.get();
      if (t && t.msgs && t.pic && image && api.notifReply) {
        api.notifReply({ chat: t.key, text, image });
        chatBox.value = '';
        chatPic.clear();
        return;
      }
      if (!t || !text || !api.notifReply) return;
      if (t.msgs) {
        if (!t.reply) return;
        api.notifReply({ chat: t.key, text });
      } else {
        const last = t.items.find((h) => h.reply);
        if (!last) return;
        api.notifReply({ id: last.id, text });
      }
      chatBox.value = '';
    }
    const threadRow = (name, at, snippet, active, onClick, photo, pkg) => {
      const b = el('button', { class: `hub-thread${active ? ' active' : ''}`, attrs: { 'data-literal': '' } }, [avatar(name, photo, pkg), el('span', { class: 'hub-thread-text' }, [
        el('span', { class: 'hub-thread-top' }, [el('span', { class: 'hub-thread-name', text: name }), el('span', { class: 'hub-thread-time', text: UI.clock(at) })]),
        el('span', { class: 'hub-thread-snippet', text: snippet }),
      ])]);
      b.onclick = onClick;
      return b;
    };
    function paintChats(s, force) {
      if (!s) return;
      if (force) chatKey = '';
      const on = !!(s.ui && s.ui.chats);
      chatsSw.set(on);
      pills.hidden = !on;
      chatsCard.hidden = on || !api.setChats;
      if (!on && pill !== 'texts') pill = 'texts';
      const all = chatThreads(s);
      for (const [id, b] of pillBtns) {
        b.classList.toggle('on', id === pill);
        b.setAttribute('aria-selected', String(id === pill));
        b.hidden = hiddenApps.has(id) || (OPTIONAL.includes(id) && id !== pill && !all.some((t) => t.app === id));
      }
      chatLayout.hidden = pill === 'texts';
      if (pill === 'texts') return;
      const shown = all.filter((t) => (pill === 'all' || t.app === pill) && (matches(t.name, snippetOf(t)) || t.key === chatOpen));
      const sum = (t) => (t.msgs ? [t.msgs.length, t.reply, t.pic, t.msgs.map((m) => m.pic || '').join()] : [t.items.length, t.items.map((h) => (h.replies || []).length)]);
      const k = JSON.stringify([pill, chatOpen, query, shown.map((t) => [t.key, t.at, sum(t), !!t.avatar]), pill === 'all' ? threads.map((t) => t.id + t.at) : 0, (s.notifs || {}).receive, synced(s), Object.keys((s.notifs || {}).historyIcons || {}).length]);
      if (k === chatKey) return;
      chatKey = k;
      // The list: chats, and in All the texts too (opening one goes to Texts).
      const snippet = snippetOf;
      const rows = shown.map((t) => ({ at: t.at, el: threadRow(t.name, t.at, (APP_NAME[t.app] || '') + ', ' + snippet(t), t.key === chatOpen, () => { chatOpen = t.key; paintChats(UI.state); }, t.avatar, t.pkg) }));
      if (pill === 'all') {
        for (const t of visibleThreads()) {
          rows.push({ at: t.at || 0, el: threadRow(t.name || (t.addrs || []).join(', '), t.at, tr('Text · {message}', { message: t.snippet || '' }), false, () => { pill = 'texts'; paintChats(UI.state); layout.hidden = false; openThread(t.id); }, t.photo) });
        }
      }
      rows.sort((a, b) => b.at - a.at);
      chatList.replaceChildren(...rows.map((r) => r.el));
      if (!rows.length) chatList.append(el('div', { class: 'hub-empty', text: query ? tr('Nothing found') : !synced(s) && !(s.notifs || {}).receive ? tr('Turn on Notifications to see chats here') : tr('No chats yet. They show here as messages arrive.') }));
      const t = shown.find((x) => x.key === chatOpen);
      chatConv.hidden = !t;
      chatEmpty.hidden = !!t;
      if (!t) return;
      const del = UI.button(tr('Delete'), () => {
        if (t.msgs && api.notifReply) api.notifReply({ chat: t.key, remove: true }); // off the list kept here (shared/chats.js)
        forget(t.key, t.at); // and from notifications (an older phone): until a newer message
        chatOpen = '';
        paintChats(UI.state, true);
      }, 'small');
      del.classList.add('hub-del');
      del.title = tr('Delete this chat from the list here (it stays on the phone, and comes back with a new message)');
      chatHead.replaceChildren(avatar(t.name, t.avatar, t.pkg), el('div', { class: 'hub-conv-title' }, [el('div', { class: 'hub-conv-name', text: t.name }), el('div', { class: 'hint', text: t.group ? tr('{app} · Group', { app: APP_NAME[t.app] || '' }) : (APP_NAME[t.app] || '') })]), del);
      const msgs = [];
      let lastDay = '';
      for (const m of t.msgs || []) {
        const day = new Date(m.at).toDateString();
        if (day !== lastDay) { lastDay = day; msgs.push(el('div', { class: 'hub-day', text: UI.clock(m.at) })); }
        msgs.push(el('div', { class: `hub-bubble ${m.me ? 'out' : 'in'}`, title: new Date(m.at).toLocaleString() }, [
          t.group && !m.me && m.from ? el('div', { class: 'hub-from', text: m.from }) : null,
          m.pic ? el('div', { class: 'hub-text', text: tr('Picture') }) : null,
          m.text ? el('div', { class: 'hub-text', text: m.text }) : null,
          m.pic && m.pic !== 'sent' ? el('div', { class: 'hub-status', text: m.pic === 'sending' ? tr('Sending…') : m.pic === 'opened' ? tr('Open on the phone: tap Send there') : m.error ? tr('Not sent: {error}', { error: tr(m.error) }) : tr('Not sent') }) : null,
        ]));
      }
      for (const h of t.msgs ? [] : t.items.slice().reverse()) {
        msgs.push(el('div', { class: 'hub-bubble in' }, [el('div', { text: h.body || h.subtitle || '' }), el('div', { class: 'hub-status', text: UI.clock(h.at) })]));
        for (const r of h.replies || []) msgs.push(el('div', { class: 'hub-bubble out' }, [el('div', { text: r.text }), el('div', { class: 'hub-status', text: UI.clock(r.at) })]));
      }
      chatBubbles.replaceChildren(...msgs);
      chatScroll.scrollTop = chatScroll.scrollHeight;
      const canReply = (t.msgs ? t.reply || t.pic : t.items.some((h) => h.reply)) && !!api.notifReply;
      chatCompose.hidden = !canReply;
      chatNote.hidden = canReply;
      chatPic.show(!!(t.msgs && t.pic));
      chatNote.textContent = t.msgs ? tr('Reply here once the phone shows this chat’s notification again.') : tr('Answer this one on the phone: its notification has no Reply.');
    }

    // The messages fill the page; its settings open from the gear at the top (shared/ui-share-lists.js).
    // The gear beside the page's switch opens them; Back returns.
    const show = (on) => { settingsView.hidden = !on; main.hidden = on; if (gear) gear.hidden = on; };
    const gear = UI.gearButton ? UI.headGear(body, UI.gearButton(() => show(true))) : null;
    const bar = el('div', { class: 'msg-bar' }, [pills]);
    const main = el('div', { class: 'msg-main' }, [bar, layout, chatLayout]);
    const settingsView = el('div', { class: 'msg-settings', hidden: true }, [chatsCard, shownCard, backupCard]);
    body.append(top.el, main, settingsView);
    if (gear) settingsView.prepend(UI.el('div', { class: 'feed-back' }, [UI.button(tr('Back'), () => show(false), 'small')]));
    else main.append(chatsCard, shownCard, backupCard);
    chatLayout.hidden = true;

    let threads = [];
    let openId = null; // the conversation shown ('' = a new one)
    let items = []; // its messages, oldest first
    let hasMore = false;
    const parts = new Map(); // MMS picture id -> data: URL
    let pending = []; // sent from here, not yet seen in the phone's store: {ref, body, at, status}
    let refCount = 0;

    const thread = () => threads.find((t) => t.id === openId);
    const canManage = () => !!(UI.state && UI.state.hub && UI.state.hub.link && UI.state.hub.link.can);

    // The texts as listed: not deleted here (until a newer message), and as searched.
    const visibleThreads = () => threads.filter((t) => !isGone('sms:' + t.id, t.at) && (matches(t.name, (t.addrs || []).join(' '), t.snippet) || t.id === openId));

    function renderList() {
      const all = visibleThreads();
      const put = all.filter((t) => archived.has(t.id));
      const shown = all.filter((t) => !archived.has(t.id));
      const row = (t) => {
        const b = el('button', { class: `hub-thread${t.id === openId ? ' active' : ''}${t.unread ? ' unread' : ''}`, attrs: { 'data-literal': '' } }, [
          avatar(t.name, t.photo),
          el('span', { class: 'hub-thread-text' }, [
            el('span', { class: 'hub-thread-top' }, [el('span', { class: 'hub-thread-name', text: t.name || (t.addrs || []).join(', ') }), el('span', { class: 'hub-thread-time', text: UI.clock(t.at) })]),
            el('span', { class: 'hub-thread-snippet', text: t.snippet || '' }),
          ]),
        ]);
        b.onclick = () => openThread(t.id);
        return b;
      };
      const fold = put.length ? [el('button', { class: 'hub-thread', attrs: { 'aria-expanded': String(showArchived || !!query) } }, [el('span', { class: 'hub-thread-text' }, [el('span', { class: 'hub-thread-name', text: tr('Archived ({count})', { count: put.length }) })])])] : [];
      if (fold[0]) fold[0].onclick = () => { showArchived = !showArchived; renderList(); };
      list.replaceChildren(...fold, ...(showArchived || query ? put.map(row) : []), ...shown.map(row));
      if (!all.length) list.append(el('div', { class: 'hub-empty', text: query ? tr('Nothing found') : tr('No conversations') }));
    }

    function renderConv() {
      const t = thread();
      const isNew = openId === '';
      conv.hidden = openId === null;
      empty.hidden = openId !== null;
      to.hidden = !isNew;
      head.replaceChildren(...(isNew ? [to] : t ? [avatar(t.name, t.photo), el('div', { class: 'hub-conv-title' }, [el('div', { class: 'hub-conv-name', text: t.name || t.addrs.join(', ') }), el('div', { class: 'hint', text: t.name ? t.addrs.join(', ') : '' })]), archText, moreText] : []));
      if (t) archText.textContent = archived.has(t.id) ? tr('Unarchive') : tr('Archive');
      const group = !!(t && t.addrs && t.addrs.length > 1);
      groupNote.hidden = !group || mmsOk(); // a phone that sends MMS answers groups too
      pic.show(mmsOk());
      const sims = (UI.state && UI.state.hub && UI.state.hub.perm && UI.state.hub.perm.messages && UI.state.hub.perm.messages.sims) || [];
      simPick.options([{ value: '', label: tr('Default SIM') }, ...sims.map((x) => ({ value: String(x.id), label: x.label }))]);
      simPick.el.hidden = sims.length < 2;
      compose.hidden = group && !mmsOk();
      more.hidden = !hasMore || isNew;
      const atBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 40;
      const shown = items.concat(pending.filter((p) => p.thread === openId).map((p) => ({ id: p.ref, body: p.body, at: p.at, out: true, status: p.status, error: p.error, image: p.image })));
      let lastDay = '';
      const nodes = [];
      for (const m of shown) {
        const day = new Date(m.at).toDateString();
        if (day !== lastDay) { lastDay = day; nodes.push(el('div', { class: 'hub-day', text: UI.clock(m.at) })); }
        const pics = m.image ? [el('img', { class: 'hub-pic', alt: '', src: m.image })] : (m.parts || []).map((p) => {
          const img = el('img', { class: 'hub-pic', alt: '' });
          if (parts.has(p.id)) img.src = parts.get(p.id);
          else { parts.set(p.id, ''); UI.hubAsk({ t: 'sms.part', id: p.id }); }
          img.dataset.part = p.id;
          return img;
        });
        nodes.push(el('div', { class: `hub-bubble ${m.out ? 'out' : 'in'}${m.status === 'failed' ? ' failed' : ''}`, title: new Date(m.at).toLocaleString() }, [
          group && !m.out && (m.fromName || m.from) ? el('div', { class: 'hub-from', text: m.fromName || m.from }) : null,
          ...pics,
          m.body ? el('div', { class: 'hub-text', text: m.body }) : null,
          m.status ? el('div', { class: 'hub-status', text: m.status === 'sending' ? tr('Sending…') : m.status === 'failed' ? m.error ? tr('Not sent: {error}', { error: tr(m.error) }) : tr('Not sent') : '' }) : null,
        ]));
      }
      bubbles.replaceChildren(...nodes);
      if (atBottom || loadingFirst) scroll.scrollTop = scroll.scrollHeight;
      loadingFirst = false;
    }

    let loadingFirst = false;
    function openThread(id) {
      openId = id;
      manageNote.hidden = true;
      items = [];
      hasMore = false;
      loadingFirst = true;
      renderList();
      renderConv();
      loadThread(id, false);
      box.focus();
    }

    function openNew() {
      openId = '';
      items = [];
      hasMore = false;
      renderList();
      renderConv();
      to.value = '';
      to.focus();
    }

    function loadThread(id, earlier) {
      if (!id) return;
      UI.hubAsk({ t: 'sms.thread', id, before: earlier && items.length ? items[0].at : 0, n: 50 });
    }

    function sendNow() {
      const text = box.value.trim();
      const image = pic.get();
      if (!text && !image) return;
      const t = thread();
      // Everyone in it: a group conversation, or numbers typed with commas (MMS only).
      const addrs = openId === '' ? to.value.split(/[,;]/).map((x) => x.trim()).filter(Boolean) : (t && t.addrs) || [];
      const dest = addrs[0];
      if (!dest) return to.focus();
      if ((addrs.length > 1 || image) && !mmsOk()) return;
      const ref = `r${Date.now()}-${refCount++}`;
      pending.push({ ref, body: text, at: Date.now(), status: 'sending', thread: openId, to: dest, image });
      const sim = simPick.el.hidden || simPick.el.value === '' ? undefined : Number(simPick.el.value);
      UI.hubAsk({ t: 'sms.send', to: dest, body: text, ref, sim, ...(addrs.length > 1 ? { addrs: addrs.slice(0, 20) } : {}), ...(image ? { image } : {}) });
      box.value = '';
      pic.clear();
      autosize();
      renderConv();
      scroll.scrollTop = scroll.scrollHeight;
    }

    const autosize = () => { box.style.height = 'auto'; box.style.height = `${Math.min(140, box.scrollHeight)}px`; };
    box.oninput = autosize;
    box.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendNow(); }
    };

    UI.hubOn('sms.threads', (m) => {
      threads = (m.items || []).filter((t) => t && t.id);
      renderList();
      if (openId) renderConv();
    });
    UI.hubOn('sms.thread', (m) => {
      if (m.id !== openId) return;
      const older = (m.items || []).slice().reverse();
      const before = Number(m.before) || 0;
      if (before) {
        const h = scroll.scrollHeight;
        items = older.concat(items);
        hasMore = !!m.more;
        renderConv();
        scroll.scrollTop = scroll.scrollHeight - h; // stay where you were reading
      } else {
        items = older;
        hasMore = !!m.more;
        loadingFirst = true;
        renderConv();
      }
    });
    UI.hubOn('sms.part', (m) => {
      if (!m.data) return;
      parts.set(m.id, m.data);
      for (const img of bubbles.querySelectorAll('img[data-part]')) if (img.dataset.part === m.id) img.src = m.data;
    });
    UI.hubOn('sms.sent', (m) => {
      const p = pending.find((x) => x.ref === m.ref);
      if (!p) return;
      if (m.ok) p.status = 'sent';
      else { p.status = 'failed'; p.error = m.error || ''; }
      // A new conversation: the phone's store has it now.
      if (p.thread === '' && m.ok) setTimeout(() => UI.hubAsk({ t: 'sms.threads', n: 80 }), 800);
      if (openId === p.thread) renderConv();
    });
    let threadsTimer = 0;
    // The phone's copy of one sent from here: the same text, and a picture if it had one.
    const sameAs = (p, msg) => p.body.trim() === String(msg.body || '').trim() && !!p.image === !!(msg.parts && msg.parts.length);
    UI.hubOn('sms.new', (m) => {
      const msg = m.msg || {};
      if (m.thread === openId && !items.some((x) => x.id === msg.id)) {
        if (msg.out) {
          const i = pending.findIndex((p) => p.thread === openId && sameAs(p, msg) && p.status !== 'failed');
          if (i >= 0) pending.splice(i, 1);
        }
        items.push(msg);
        renderConv();
      }
      if (openId === '' && msg.out) { // the new conversation we just started
        const p = pending.find((x) => x.thread === '' && sameAs(x, msg));
        if (p) { pending = pending.filter((x) => x !== p); openId = m.thread; loadThread(openId, false); }
      }
      clearTimeout(threadsTimer);
      threadsTimer = setTimeout(() => UI.hubAsk({ t: 'sms.threads', n: 80 }), 400);
      if (!page.hidden) api.hub({ do: 'seen' });
    });

    let loaded = false;
    let loadedAt = 0;
    const load = () => {
      loaded = true;
      if (Date.now() - loadedAt < 2000) return; // shown and rendered at once: asked once
      loadedAt = Date.now();
      UI.hubAsk({ t: 'sms.threads', n: 80 });
      if (openId) loadThread(openId, false);
    };
    UI.onShown(page, (shown) => {
      if (!shown) return;
      api.hub({ do: 'seen' });
      if (UI.hubReady(UI.state, 'messages')) load();
    });
    renderList();
    renderConv();
    UI.onDeviceChange(() => { // another device: its conversations, not the previous one's
      threads = [];
      openId = null;
      items = [];
      hasMore = false;
      pending = [];
      pic.clear();
      chatPic.clear();
      loaded = false;
      loadedAt = 0;
      renderList();
      renderConv();
      if (!page.hidden && UI.hubReady(UI.state, 'messages')) load();
    });

    // An sms: link opened with TwinDesk (shared/phonelinks.js): a new message to it, ready to send.
    if (UI.api.onPhoneLink) UI.api.onPhoneLink((l) => {
      if (!l || l.kind !== 'sms') return;
      openNew();
      to.value = String(l.number || '');
      box.value = String(l.body || '');
      autosize();
      (to.value ? box : to).focus();
    });

    return (s) => {
      top.render(s);
      paintChats(s);
      const ready = UI.hubReady(s, 'messages');
      layout.hidden = !ready || pill !== 'texts';
      if (!ready) { loaded = false; return; }
      if (!loaded) load();
      const canSend = !(s.hub.perm.messages.missing || []).includes('send');
      send.disabled = !canSend;
      box.disabled = !canSend;
      box.placeholder = canSend ? tr('Text message') : tr('Allow sending on the phone to answer here');
    };
  },
});


// An iPhone's messages (Windows and Linux): what its notifications say (shared/ancslog.js), by who sent them.
// Texts are answered through the iPhone's own Messages (shared/ancstext.js); chat apps' only there. Only what came
// while TwinDesk ran.
if (UI.api.ancsDo) UI.tab({
  id: 'ios-messages',
  variantOf: 'messages',
  group: 'Phone',
  order: 6,
  title: tr('Messages'),
  icon: 'message',
  color: 'linear-gradient(#64d2ff, #0a84ff)',
  desc: tr('Read the messages your iPhone gets here, and answer texts, over Bluetooth.'),
  for: ['ios'],
  ancs: true,
  master: { get: (s) => !!(s.ancs && s.ancs.notif && s.ancs.mode !== 'app'), set: (v) => UI.api.setAncs({ notif: v }) },
  badge: (s) => (s.ancs && s.ancs.notif && s.ancs.mode !== 'app' ? (s.ancs.unread ? String(s.ancs.unread) : 'on') : ''),
  build(body, page) {
    const { el, api } = UI;
    const send = (m) => api.ancsDo(m);
    const link = UI.iphone.linkCard('notif');
    let threads = [];
    let open = null; // the conversation's key
    let which = 'all';
    let query = '';
    const search = el('input', { type: 'search', class: 'hub-input hub-search', placeholder: tr('Search'), spellcheck: false, attrs: { 'aria-label': tr('Search conversations') } });
    search.oninput = () => { query = search.value.trim().toLowerCase(); paint(); };
    const pills = UI.segmented([{ value: 'all', label: tr('All') }, { value: 'sms', label: tr('Texts') }, { value: 'chat', label: tr('Chats') }], (v) => { which = v; pills.set(v); paint(); });
    pills.set('all');
    const clear = UI.button(tr('Clear'), () => { open = null; send({ do: 'clear', what: 'texts' }); }, 'small grow');
    const list = el('div', { class: 'hub-threads' });
    const head = el('div', { class: 'hub-conv-head', attrs: { 'data-literal': '' } });
    const bubbles = el('div', { class: 'hub-bubbles', attrs: { 'data-literal': '' } });
    const scroll = el('div', { class: 'hub-conv-scroll' }, [bubbles]);
    const note = el('div', { class: 'hint hub-group-note' });
    const box = el('textarea', { class: 'hub-compose', rows: 1, placeholder: tr('Reply'), attrs: { 'aria-label': tr('Reply'), maxlength: '2000' } });
    const go = UI.button(tr('Send'), () => answer(), 'primary');
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); answer(); } });
    const compose = el('div', { class: 'hub-compose-row' }, [box, go]);
    const conv = el('div', { class: 'hub-conv', hidden: true }, [head, scroll, note, compose]);
    const drafts = new Map(); // conversation -> what's written and not sent
    const says = new Map(); // conversation -> why the last one didn't go
    let sending = '';
    const here = /Linux/.test(navigator.platform || '') ? tr('this computer') : tr('this PC');
    const WHY = {
      refused: tr('The iPhone doesn’t allow it yet: Settings › Bluetooth › ⓘ beside {computer} › Show Message Notifications.', { computer: here })
        + (/Linux/.test(navigator.platform || '') ? ` ${tr('Not there? iOS offers it only to a car or headset: put {line} under [General] in /etc/bluetooth/main.conf, restart Bluetooth and pair the iPhone again.', { line: 'Class = 0x000408' })}` : ''),
      none: tr('The iPhone doesn’t offer its messages over Bluetooth. Pair it again from its Bluetooth settings.'),
      away: tr('The iPhone couldn’t be reached. Keep it near, with Bluetooth on.'),
      who: tr('TwinDesk couldn’t tell which number this is, so it sent nothing. Reply on the iPhone.'),
      group: tr('Reply to group messages on the iPhone.'),
    };
    function answer() {
      const key = open;
      const text = box.value.trim();
      if (!key || !text || sending) return;
      sending = key;
      says.delete(key);
      paint();
      Promise.resolve(send({ do: 'reply', key, text })).catch(() => null).then((r) => {
        sending = '';
        if (r && r.ok) { drafts.delete(key); if (open === key) box.value = ''; }
        else says.set(key, r && r.maybe ? tr('No answer from the iPhone: look there whether it was sent before sending it again.') : WHY[r && r.why] || tr('It wasn’t sent. Try again.'));
        paint();
        if (open === key) { scroll.scrollTop = scroll.scrollHeight; box.focus(); }
      });
    }
    const none = el('div', { class: 'hub-empty hub-conv-empty', text: tr('Choose a conversation') });
    const bar = el('div', { class: 'msg-bar' }, [pills.el, clear]);
    const layout = el('div', { class: 'card hub-msgs' }, [el('div', { class: 'hub-side' }, [el('div', { class: 'hub-side-head' }, [search]), list]), conv, none]);
    const main = el('div', { class: 'msg-main' }, [bar, layout]);
    body.append(link.el, main);

    const appOf = (x) => (x.sms ? tr('Text message') : x.appName || x.app.split('.').pop());
    function paint() {
      const rows = threads.filter((x) => (which === 'all' || (which === 'sms') === x.sms) && (!query || x.name.toLowerCase().includes(query) || x.items.some((m) => m.text.toLowerCase().includes(query))));
      list.replaceChildren(...rows.map((x) => {
        const last = x.items[x.items.length - 1];
        const b = el('button', { class: `hub-thread${x.key === open ? ' active' : ''}${x.unread ? ' unread' : ''}`, attrs: { 'data-literal': '' } }, [UI.avatar(x.name), el('span', { class: 'hub-thread-text' }, [
          el('span', { class: 'hub-thread-top' }, [el('span', { class: 'hub-thread-name', text: x.name }), el('span', { class: 'hub-thread-time', text: UI.clock(x.at) })]),
          el('span', { class: 'hub-thread-snippet', text: `${x.sms ? '' : `${appOf(x)} · `}${last.text}` }),
        ])]);
        b.onclick = () => { if (open) drafts.set(open, box.value); open = x.key; box.value = drafts.get(open) || ''; if (x.unread) send({ do: 'seen', key: x.key }); paint(); scroll.scrollTop = scroll.scrollHeight; };
        return b;
      }));
      if (!rows.length) list.append(el('div', { class: 'hub-empty', text: query ? tr('Nothing found') : tr('Messages that come while TwinDesk runs show here') }));
      clear.hidden = !threads.length;
      const x = threads.find((y) => y.key === open);
      conv.hidden = !x;
      none.hidden = !!x;
      if (!x) return;
      const end = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 40;
      head.replaceChildren(UI.avatar(x.name), el('div', { class: 'hub-conv-title' }, [el('div', { class: 'hub-conv-name', text: x.name }), el('div', { class: 'hint', text: appOf(x) })]));
      const at = [...x.items].reverse().find((m) => !m.mine);
      const can = x.sms && !!(UI.state.ancs && UI.state.ancs.replies) && !!at && !at.from;
      compose.hidden = !can;
      box.disabled = go.disabled = sending !== '';
      go.textContent = sending === x.key ? tr('Sending…') : tr('Send');
      note.textContent = can ? says.get(x.key) || '' : x.sms ? WHY.group : tr('Reply in the app on the iPhone: only text messages can be answered here.');
      note.hidden = !note.textContent;
      bubbles.replaceChildren(...x.items.map((m) => el('div', { class: `hub-bubble ${m.mine ? 'out' : 'in'}` }, [m.from ? el('div', { class: 'hub-from', text: m.from }) : null, el('div', { class: 'hub-text', text: m.text }), el('div', { class: 'hub-status', text: m.maybe ? `${UI.clock(m.at)} · ${tr('Not sure it was sent')}` : UI.clock(m.at) })].filter(Boolean))));
      if (end) scroll.scrollTop = scroll.scrollHeight;
    }
    let stamp = -1;
    const render = (s) => {
      const a = s.ancs || {};
      link.update(s);
      if (page.hidden || a.stamp === stamp) return;
      stamp = a.stamp;
      Promise.resolve(send({ do: 'log' })).then((l) => {
        threads = (l && l.threads) || [];
        const x = threads.find((y) => y.key === open);
        if (x && x.unread && !page.hidden && document.hasFocus()) send({ do: 'seen', key: open });
        paint();
      });
    };
    UI.onShown(page, (shown) => { if (shown) { stamp = -1; render(UI.state); } });
    return render;
  },
});

})();
