// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Portable's launcher: electron-builder's portable.nsi, changed so it never deletes the files
// of a TwinDesk that still runs (#949). As it comes, it clears the one folder every start unpacks to,
// before unpacking and once the process it started ends. A second start (it hands over and quits) and
// TwinDesk's own restart (a language, a mode) then took the running app's files away. Here:
//
//   folder    under %LOCALAPPDATA%, not Temp: Windows cleans Temp up by itself.
//   start     one launcher at a time has the folder (a mutex, while TwinDesk runs). Another one waits
//             for it to be unpacked and starts TwinDesk from there (which hands over), or takes the
//             folder once it's free.
//   end       the folder goes when no TwinDesk runs from it any more: its .exe can't be deleted before.
//
// electron-builder has no option for this (`include` is for its installers only), so the script is
// changed on its way to makensis. A new electron-builder whose portable.nsi differs stops the build.
'use strict';

const READY = '$INSTDIR\\portable-ready'; // written once everything is unpacked, deleted after the .exe

const HEAD = `  StrCpy $INSTDIR "$PLUGINSDIR\\app"
  !ifdef UNPACK_DIR_NAME
    StrCpy $INSTDIR "$TEMP\\\${UNPACK_DIR_NAME}"
  !endif

  RMDir /r $INSTDIR
  SetOutPath $INSTDIR
`;

const ENV = `  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_DIR", "$EXEDIR").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_FILE", "$EXEPATH").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_APP_FILENAME", "\${APP_FILENAME}").r0'
  \${StdUtils.GetAllParameters} $R0 0
`;

const RUN = `\tExecWait "$INSTDIR\\\${APP_EXECUTABLE_FILENAME} $R0" $0
  SetErrorLevel $0

  SetOutPath $EXEDIR
\tRMDir /r $INSTDIR
`;

const NEW_HEAD = `  StrCpy $INSTDIR "$LOCALAPPDATA\\\${UNPACK_DIR_NAME}"
${ENV}
  # $2: half seconds waited for another launcher
  ReadEnvStr $1 USERNAME
  StrCpy $2 0
  \${Do}
    System::Call 'kernel32::CreateMutex(p 0, i 0, t "\${UNPACK_DIR_NAME}-$1") p.r3 ?e'
    Pop $4
    \${If} $4 == 0
      \${ExitDo}
    \${EndIf}
    System::Call 'kernel32::CloseHandle(p r3)'
    \${If} \${FileExists} "${READY}"
      ClearErrors
      Exec '"$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" $R0'
      \${IfNot} \${Errors}
        Quit
      \${EndIf}
    \${EndIf}
    \${If} $2 >= 360
      Quit
    \${EndIf}
    IntOp $2 $2 + 1
    Sleep 500
  \${Loop}

  # Still running from there, its launcher gone (ended in Task Manager): nothing to unpack.
  Delete "$INSTDIR\\\${APP_EXECUTABLE_FILENAME}"
  \${If} \${FileExists} "$INSTDIR\\\${APP_EXECUTABLE_FILENAME}"
  \${AndIf} \${FileExists} "${READY}"
    Goto run
  \${EndIf}

  RMDir /r $INSTDIR
  SetOutPath $INSTDIR
`;

const NEW_RUN = `  FileOpen $3 "${READY}" w
  FileClose $3
run:
  \${StdUtils.GetAllParameters} $R0 0 # again: unpacking uses $R0
  ExecWait '"$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" $R0' $0
  SetErrorLevel $0

  # Its restart, or a start that came as it quit, runs from the same folder.
  \${Do}
    Delete "$INSTDIR\\\${APP_EXECUTABLE_FILENAME}"
    \${IfNot} \${FileExists} "$INSTDIR\\\${APP_EXECUTABLE_FILENAME}"
      \${ExitDo}
    \${EndIf}
    Sleep 1000
  \${Loop}
  Delete "${READY}"

  SetOutPath $EXEDIR
  RMDir /r $INSTDIR
`;

// electron-builder's portable.nsi in, TwinDesk's out.
function launcher(script) {
  let s = script.replace(/\r\n/g, '\n');
  for (const [from, to] of [[ENV, ''], [HEAD, NEW_HEAD], [RUN, NEW_RUN]]) {
    if (s.split(from).length !== 2) throw new Error('electron-builder’s portable.nsi has changed: update windows/installer/portable-launcher.js\nNot found (once):\n' + from);
    s = s.replace(from, () => to);
  }
  return s;
}

// Every portable build from now on in this process gets it.
function install() {
  const { NsisTarget } = require('app-builder-lib/out/targets/nsis/NsisTarget');
  const finalScript = NsisTarget.prototype.computeFinalScript;
  if (typeof finalScript !== 'function') throw new Error('electron-builder has changed: update windows/installer/portable-launcher.js');
  NsisTarget.prototype.computeFinalScript = function (script, ...rest) {
    return finalScript.call(this, this.isPortable ? launcher(script) : script, ...rest);
  };
}

module.exports = { launcher, install };
