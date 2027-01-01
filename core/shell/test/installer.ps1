# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# TwinDesk 4's installer over the TwinDesk people have: it takes its place, keeps its device and its pairings, starts, goes over
# itself while it runs, and the uninstaller takes it out.   installer.ps1 <the new setup> <the old setup> <version>
param($new, $old, $version)
$ErrorActionPreference = 'Stop'
$at = "$env:ProgramFiles\TwinDesk"; $data = "$env:APPDATA\MacShare"
function Entry { @(Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'TwinDesk*' }) }
function Put($exe) { $p = Start-Process $exe -ArgumentList '/S' -PassThru; if (!$p.WaitForExit(240000)) { throw "$exe doesn't end" }; if ($p.ExitCode) { throw "$exe ended with $($p.ExitCode)" } }
function Ours { @(Get-Process | Where-Object { $_.Path -like "$at\*" }) }
function Runs {
  Start-Process "$at\TwinDesk.exe"
  for ($k = 0; $k -lt 60; $k++) { Start-Sleep 1; if (Get-NetTCPConnection -State Listen -LocalPort 47800 -ErrorAction SilentlyContinue) { break } }
  Start-Sleep 5
  $c = Get-NetTCPConnection -State Listen -LocalPort 47800 -ErrorAction SilentlyContinue | Select-Object -First 1
  if (!$c) { Get-ChildItem "$data\logs" -ErrorAction SilentlyContinue | ForEach-Object { Get-Content $_.FullName -Tail 40 }; throw "nothing on its port; running: $((Ours).Name)" }
  Start-Sleep 20 # what comes up later may not take it down
  if (!(Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue)) { Get-WinEvent -FilterHashtable @{LogName='Application'; ProviderName='Application Error'} -ErrorAction SilentlyContinue | Select-Object -First 2 | ForEach-Object Message; throw 'it ended by itself' }
  (Get-Process -Id $c.OwningProcess).Name
}
Put $old
"the old one: $((Entry).DisplayVersion), run by $(Runs)"
$id = (Get-Content "$data\device.json" -Raw | ConvertFrom-Json).id
if (!$id) { throw 'the old one kept no device id' }
$cert = (Get-ChildItem $data -File | Where-Object { $_.Name -match 'identity|cert' } | ForEach-Object { "$($_.Name) $((Get-FileHash $_.FullName).Hash)" }) -join "`n"
Put $new # over the one that runs
$e = Entry
if ($e.Count -ne 1 -or $e[0].DisplayVersion -ne $version) { throw "Installed apps: $($e.DisplayName -join ', ') $($e.DisplayVersion -join ', ')" }
if (Test-Path "$at\resources\app\app.pack") { throw 'the old app is still there' }
if (Get-ChildItem $at -Filter '*.pak') { throw 'Electron is still there' }
$by = Runs
if ($by -ne 'TwinDesk Engine') { throw "its port belongs to $by" }
if ((Get-Content "$data\device.json" -Raw | ConvertFrom-Json).id -ne $id) { throw 'it is another device now: the pairings are lost' }
$now = (Get-ChildItem $data -File | Where-Object { $_.Name -match 'identity|cert' } | ForEach-Object { "$($_.Name) $((Get-FileHash $_.FullName).Hash)" }) -join "`n"
if ($now -ne $cert) { throw "its certificate changed: the pairings are lost`n$cert`n$now" }
"the new one: $version, run by $((Ours).Name -join ', '), the same device"
if (!(Get-NetFirewallRule -DisplayName 'TwinDesk Engine' -ErrorAction SilentlyContinue)) { throw 'no firewall rule' }
Put $new
if ((Ours).Count) { throw "the old one still runs: $((Ours).Name)" }
'over itself: ok; ' + (Runs)
Start-Process "$at\Uninstall TwinDesk.exe" -ArgumentList '/S' -Wait
for ($k = 0; $k -lt 120 -and ((Test-Path "$at\TwinDesk.exe") -or (Entry)); $k++) { Start-Sleep -Milliseconds 500 } # it goes on as a copy of itself
if ((Test-Path "$at\TwinDesk.exe") -or (Entry)) { throw "left: $(Get-ChildItem $at -Recurse -ErrorAction SilentlyContinue | Select-Object -First 5)" }
if (!(Test-Path "$data\device.json")) { throw 'the settings went with it' }
'ok   the installer'
