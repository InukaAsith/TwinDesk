// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Messages › Back up texts and calls: the phone's conversations, every message in each (asked page by
// page: sms.thread … before), and its call history, into one JSON file on this computer. Nothing on the
// phone changes, and a phone app of any version answers (the same questions the Messages and Calls
// pages ask). The phone answers for up to 300 conversations and the 300 newest calls.
//   await collect({ request, texts, calls, onProgress }) → {threads, calls, messages}
//     request(msg, type, match?) → the phone's answer of that type (match(answer) → true for this one)
//   fileOf(data, {phone, at}) → the file's text
'use strict';

const MAX_THREADS = 300;
const PAGE = 200;
const MAX_PAGES = 500; // a conversation's pages at most (100 000 messages)

const item = (m) => ({
  id: String(m.id || ''), at: Number(m.at) || 0, out: !!m.out, from: m.from ? String(m.from) : undefined,
  body: typeof m.body === 'string' ? m.body : '', status: m.status || undefined,
  ...(Array.isArray(m.parts) && m.parts.length ? { parts: m.parts.map((p) => ({ type: String(p.type || '') })) } : {}),
});

const keyOf = (m) => (m.id ? `id:${m.id}` : JSON.stringify([m.at, m.out, m.from || '', m.body, m.status || '', m.parts || null]));

async function collect({ request, texts = true, calls = true, onProgress = () => {} }) {
  const out = { threads: [], calls: [], messages: 0 };
  if (texts) {
    const r = await request({ t: 'sms.threads', n: MAX_THREADS }, 'sms.threads');
    const list = Array.isArray(r && r.items) ? r.items : [];
    let done = 0;
    for (const t of list) {
      const id = String(t.id || '');
      if (!id) continue;
      const msgs = [];
      const seen = new Map(); // message key -> times kept, for the overlap below: one with no id is
      // told apart by its contents, and identical ones stay as many times as they first came
      let before = 0;
      for (let page = 0; page < MAX_PAGES; page++) {
        const a = await request({ t: 'sms.thread', id, before, n: PAGE }, 'sms.thread', (m) => String(m.id) === id && (Number(m.before) || 0) === before);
        const items = Array.isArray(a && a.items) ? a.items : [];
        // The phone answers with the messages older than `before`, so the next page is asked from
        // just after this page's oldest time, not from it: messages sharing that time (an MMS's is
        // whole seconds) would otherwise be skipped, and the ones already kept come again and are
        // dropped as already kept. A page with nothing new ends it (more than a page at one time).
        const overlap = new Map(seen);
        const fresh = items.map(item).filter((m) => {
          const n = overlap.get(keyOf(m)) || 0;
          if (!n) return true;
          overlap.set(keyOf(m), n - 1);
          return false;
        });
        for (const m of fresh) seen.set(keyOf(m), (seen.get(keyOf(m)) || 0) + 1);
        msgs.unshift(...fresh); // each page is older than the one before it
        if (!a || !a.more || !items.length || !fresh.length) break;
        const oldest = Math.min(...items.map((m) => Number(m.at) || 0));
        if (oldest + 1 === before) break;
        before = oldest + 1;
      }
      msgs.sort((x, y) => x.at - y.at);
      out.threads.push({ id, name: t.name || '', addrs: Array.isArray(t.addrs) ? t.addrs.map(String) : [], messages: msgs });
      out.messages += msgs.length;
      onProgress({ threads: ++done, of: list.length, messages: out.messages });
    }
  }
  if (calls) {
    const r = await request({ t: 'call.log', n: 300 }, 'call.log');
    out.calls = (Array.isArray(r && r.items) ? r.items : []).map((c) => ({
      number: String(c.number || ''), name: c.name ? String(c.name) : '', type: String(c.type || ''), at: Number(c.at) || 0, duration: Number(c.dur) || 0,
    }));
  }
  return out;
}

function fileOf(data, { phone = '', at = Date.now() } = {}) {
  return JSON.stringify({
    app: 'TwinDesk', kind: 'texts-and-calls', v: 1, phone, exportedAt: new Date(at).toISOString(),
    conversations: data.threads, calls: data.calls,
  }, null, 1) + '\n';
}

module.exports = { collect, fileOf, PAGE, MAX_THREADS };
