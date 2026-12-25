// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Messages: a conversation marked read or unread, or deleted, on the phone itself. Android lets only the
// phone's texting app change its texts, and the shell: so this goes over wireless debugging or the cable.
// The shell's own right to (WRITE_SMS) is on for that moment and put back as it was.
//   manage(adb, serial, 'read'|'unread'|'delete', thread) → {ok, error?}
'use strict';

// One line for the phone's shell. The thread is digits only, checked here as well.
function command(a, thread) {
  if (!/^\d{1,18}$/.test(String(thread))) return null;
  const where = `thread_id=${thread}`;
  const both = (f) => `${f('sms')} && ${f('mms')}`;
  let does;
  if (a === 'read') does = both((s) => `content update --uri content://${s} --bind read:i:1 --bind seen:i:1 --where "${where} AND read=0"`);
  // Unread is said of the newest one that came in, as the texting apps do.
  else if (a === 'unread') {
    does = `id=$(content query --uri content://sms/inbox --projection _id --where "${where}" --sort "date DESC" | sed -n '1s/.*_id=\\([0-9]*\\).*/\\1/p'); `
      + `if [ -n "$id" ]; then content update --uri content://sms/$id --bind read:i:0; `
      + `else id=$(content query --uri content://mms/inbox --projection _id --where "${where}" --sort "date DESC" | sed -n '1s/.*_id=\\([0-9]*\\).*/\\1/p'); [ -n "$id" ] && content update --uri content://mms/$id --bind read:i:0; fi`;
  } else if (a === 'delete') does = both((s) => `content delete --uri content://${s} --where "${where}"`);
  else return null;
  // Done is what the phone's store says after, not that the command ran.
  const left = (s, w) => `content query --uri content://${s} --projection _id --where "${w}" | grep -q '^Row:'`;
  const w = a === 'delete' ? where : `${where} AND read=0`;
  const check = a === 'unread' ? `{ ${left('sms', w)} || ${left('mms', w)}; }` : `! ${left('sms', w)} && ! ${left('mms', w)}`;
  return `was=$(appops get com.android.shell WRITE_SMS | sed -n 's/.*WRITE_SMS: \\([a-z]*\\).*/\\1/p' | head -1); appops set com.android.shell WRITE_SMS allow; `
    + `{ ${does}; } 2>&1; ${check}; r=$?; appops set com.android.shell WRITE_SMS \${was:-default}; exit $r`;
}

async function manage(adb, serial, a, thread) {
  const line = command(a, thread);
  if (!line) return { ok: false, error: 'Not done' };
  if (!adb || !serial) return { ok: false, error: 'Needs wireless debugging or a USB cable (Connection)' };
  const r = await adb.shell(serial, line, { timeout: 15000 });
  // `content` says its errors and still ends well.
  const bad = r.code || /Error while accessing provider|Exception|\[ERROR\]/.test(`${r.out}${r.err}`);
  if (bad) console.log(`[sms] ${a}: ${(r.err || r.out || '').trim().slice(0, 300)}`);
  return bad ? { ok: false, error: 'The phone didn’t allow it' } : { ok: true };
}

module.exports = { manage, command };
