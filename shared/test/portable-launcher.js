// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Portable's launcher (windows/installer/portable-launcher.js, #949): nothing is deleted before
// it knows no TwinDesk runs from the folder, and another electron-builder script stops the build.
// Run with: node shared/test/portable-launcher.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { launcher } = require('../../windows/installer/portable-launcher.js');

// electron-builder 26.0.12's portable.nsi: the parts that are changed.
const SCRIPT = `Section
  StrCpy $INSTDIR "$PLUGINSDIR\\app"
  !ifdef UNPACK_DIR_NAME
    StrCpy $INSTDIR "$TEMP\\\${UNPACK_DIR_NAME}"
  !endif

  RMDir /r $INSTDIR
  SetOutPath $INSTDIR

  !insertmacro extractEmbeddedAppPackage

  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_DIR", "$EXEDIR").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_FILE", "$EXEPATH").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_APP_FILENAME", "\${APP_FILENAME}").r0'
  \${StdUtils.GetAllParameters} $R0 0

\tExecWait "$INSTDIR\\\${APP_EXECUTABLE_FILENAME} $R0" $0
  SetErrorLevel $0

  SetOutPath $EXEDIR
\tRMDir /r $INSTDIR
SectionEnd
`;

function check(script, what) {
  const s = launcher(script);
  const at = (text, from = 0) => { const i = s.indexOf(text, from); assert(i >= 0, `${what}: ${text}`); return i; };
  assert(!s.includes('$TEMP\\'), `${what}: not in Temp, which Windows cleans up`);
  const wipe = at('RMDir /r $INSTDIR'), run = at('\nrun:'), wait = at('ExecWait', run), last = s.lastIndexOf('RMDir /r $INSTDIR');
  assert(at('CreateMutex') < wipe, `${what}: one launcher at a time`);
  assert(at('Goto run') < wipe, `${what}: a TwinDesk still there is kept`);
  assert(at('extractEmbeddedAppPackage') > wipe && at('FileOpen $3 "$INSTDIR\\portable-ready"') < run, `${what}: ready once unpacked`);
  assert(at('GetAllParameters', run) < wait, `${what}: the arguments again, after unpacking`);
  const gone = at('Delete "$INSTDIR\\${APP_EXECUTABLE_FILENAME}"', wait);
  assert(gone < at('Delete "$INSTDIR\\portable-ready"', wait) && gone < last, `${what}: at the end, only once nothing runs from it`);
  assert.strictEqual(s.split('RMDir /r $INSTDIR').length, 3, `${what}: cleared nowhere else`);
}

check(SCRIPT, 'as known');
check(SCRIPT.replace(/\n/g, '\r\n'), 'with CRLF');
assert.throws(() => launcher(SCRIPT.replace('SetErrorLevel $0', 'SetErrorLevel 0')), /portable\.nsi has changed/);
assert.throws(() => launcher(launcher(SCRIPT)), /portable\.nsi has changed/);

// The installed electron-builder's own, where there is one.
const own = path.join(__dirname, '..', '..', 'windows', 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'portable.nsi');
if (fs.existsSync(own)) check(fs.readFileSync(own, 'utf8'), 'installed electron-builder');
console.log('portable-launcher: ok');
