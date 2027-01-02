# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# TwinDesk Portable: it starts from its one file, over the settings that are there, a second start hands over, and once it quits
# nothing of it is left but the settings.   portable.ps1 <the .exe> <version>
param($exe, $version)
$ErrorActionPreference = 'Stop'
$at = "$env:LOCALAPPDATA\TwinDesk-Portable"; $data = "$env:APPDATA\MacShare"
New-Item -ItemType Directory -Force $data | Out-Null
if (!(Test-Path "$data\device.json")) { '{"id":"0123456789abcdef0123456789abcdef"}' | Set-Content "$data\device.json" }
$id = (Get-Content "$data\device.json" -Raw | ConvertFrom-Json).id
function Ours { @(Get-Process | Where-Object { $_.Path -like "$at\*" }) }
$launcher = Start-Process $exe -PassThru
for ($k = 0; $k -lt 120; $k++) { Start-Sleep 1; if (Get-NetTCPConnection -State Listen -LocalPort 47800 -ErrorAction SilentlyContinue) { break } }
$c = Get-NetTCPConnection -State Listen -LocalPort 47800 -ErrorAction SilentlyContinue | Select-Object -First 1
if (!$c) { Get-ChildItem "$data\logs" -ErrorAction SilentlyContinue | ForEach-Object { Get-Content $_.FullName -Tail 40 }; throw "nothing on its port; running: $((Ours).Name)" }
Start-Sleep 15
$p = Get-Process -Id $c.OwningProcess
if ($p.Name -ne 'TwinDesk Engine' -or $p.Path -notlike "$at\*") { throw "its port belongs to $($p.Path)" }
if ((Get-Content "$at\resources\app\release" -Raw).Trim() -ne $version) { throw 'another version' }
if ((Get-Content "$data\device.json" -Raw | ConvertFrom-Json).id -ne $id) { throw 'it is another device now' }
if (@(Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'TwinDesk*' }).Count) { throw 'it installed something' }
$again = Start-Process $exe -PassThru
if (!$again.WaitForExit(120000)) { throw 'the second start stays' }
if (!(Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) { throw 'the second start took the first one down' }
Ours | Stop-Process -Force -ErrorAction SilentlyContinue
if (!$launcher.WaitForExit(60000)) { throw 'its launcher stays' }
if (Test-Path "$at\TwinDesk.exe") { throw 'its files stay' }
"ok   TwinDesk Portable $version on $env:PROCESSOR_ARCHITECTURE"
