# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# TwinDesk 4's installer over the TwinDesk people have: it takes its place, keeps its device and its pairings, starts, goes over
# itself while it runs, and the uninstaller takes it out.   installer.ps1 <the new setup> <the old setup> <version>
param($new, $old, $version)
$ErrorActionPreference = 'Stop'
$at = "$env:ProgramFiles\TwinDesk"; $data = "$env:APPDATA\MacShare"
function Entry { @(Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'TwinDesk*' }) }
function Put($exe) { # minutes on Windows on ARM, where each of its PowerShell lines is emulated
  $t = Get-Date; $p = Start-Process $exe -ArgumentList '/S' -PassThru
  if (!$p.WaitForExit(900000)) {
    Get-CimInstance Win32_Process | Where-Object { $_.CreationDate -ge $t } | Sort-Object CreationDate | ForEach-Object { "  $($_.CreationDate.ToString('HH:mm:ss')) $($_.ProcessId) of $($_.ParentProcessId): $($_.Name) $($_.CommandLine)" } | Out-Host
    throw "$exe doesn't end"
  }
  if ($p.ExitCode) { throw "$exe ended with $($p.ExitCode)" }
  "  $(Split-Path $exe -Leaf): $([int]((Get-Date) - $t).TotalSeconds) s" | Out-Host
}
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
# Where the one that's installed is: its entry says it (on ARM the installer, a 32-bit program, may not take the usual folder).
function At {
  $f = "$((Entry)[0].UninstallString)" -replace '^"([^"]+)".*$', '$1' | Split-Path
  if (!(Test-Path "$f\TwinDesk.exe")) { throw "no TwinDesk.exe in '$f': $(Entry | Out-String)$(Get-ChildItem $f, "$env:ProgramFiles\TwinDesk", "${env:ProgramFiles(x86)}\TwinDesk" -ErrorAction SilentlyContinue | Out-String)" }
  $f
}
Put $old
$at = At; "it is in $at"
"the old one: $((Entry).DisplayVersion), run by $(Runs)"
$id = (Get-Content "$data\device.json" -Raw | ConvertFrom-Json).id
if (!$id) { throw 'the old one kept no device id' }
$cert = (Get-ChildItem $data -File | Where-Object { $_.Name -match 'identity|cert' } | ForEach-Object { "$($_.Name) $((Get-FileHash $_.FullName).Hash)" }) -join "`n"
Put $new # over the one that runs
$e = Entry
if ($e.Count -ne 1 -or $e[0].DisplayVersion -ne $version) { throw "Installed apps: $($e.DisplayName -join ', ') $($e.DisplayVersion -join ', ')" }
if ((At) -ne $at) { throw "the new one went to $(At), the old one was in $at" }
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
for ($k = 0; $k -lt 1200 -and ((Test-Path "$at\TwinDesk.exe") -or (Entry)); $k++) { Start-Sleep -Milliseconds 500 } # it goes on as a copy of itself
if ((Test-Path "$at\TwinDesk.exe") -or (Entry)) { throw "left: $(Get-ChildItem $at -Recurse -ErrorAction SilentlyContinue | Select-Object -First 5)" }
if (!(Test-Path "$data\device.json")) { throw 'the settings went with it' }
'ok   the installer'
