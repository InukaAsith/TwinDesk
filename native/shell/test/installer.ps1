# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# The installer of the app without Node.js (windows/installer/native.nsi), from the folder `build.js native` made: made, put in
# silently, started from where it is, put over the running one, and taken out.
$ErrorActionPreference = 'Stop'
$name = 'TwinDesk 4 Native'; $root = Resolve-Path "$PSScriptRoot\..\..\.."; $dist = "$root\windows\dist"; $out = "$dist\TwinDesk-4-Setup.exe"
$nsis = "${env:ProgramFiles(x86)}\NSIS\makensis.exe"
if (!(Test-Path $nsis)) { choco install nsis -y --no-progress | Select-Object -Last 2 }
& $nsis -V2 "-DFROM=$dist\TwinDesk 4 Preview" '-DVERSION=4.0.0' "-DOUT=$out" "$root\windows\installer\native.nsi"
if ($LASTEXITCODE) { throw 'makensis' }
'{0:n0} MB' -f ((Get-Item $out).Length / 1MB)
$at = "$env:LOCALAPPDATA\Programs\$name"; $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$name"
function Put { Start-Process $out -ArgumentList '/S' -Wait; foreach ($f in "$name.exe", "$name Engine.exe", 'app\native\engine\page-state.json') { if (!(Test-Path "$at\$f")) { throw "not there: $f" } } }
function Ours { @(Get-Process | Where-Object { $_.Path -like "$at\*" }) }
Put
Start-Process "$at\$name.exe"
Start-Sleep 12
if ((Ours).Count -lt 2) { throw "it doesn't run: $((Ours).Name)" }
"runs: $((Ours).Name -join ', ')"
Put # over the one that runs
if ((Ours).Count) { throw 'the old one still runs' }
if ((Get-ItemProperty $key).DisplayVersion -ne '4.0.0') { throw 'not in Installed apps' }
Start-Process "$at\Uninstall $name.exe" -ArgumentList '/S' -Wait
for ($k = 0; $k -lt 40 -and (Test-Path $at); $k++) { Start-Sleep -Milliseconds 500 } # it goes on as a copy of itself
if ((Test-Path $at) -or (Test-Path $key)) { throw "left: $(Get-ChildItem $at -Recurse -ErrorAction SilentlyContinue | Select-Object -First 5)" }
'ok   the installer'
