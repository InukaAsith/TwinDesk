# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# TwinDesk 4 Pro's installer over the Pro people have, with its service on (System-wide): the service takes the new engine in, the
# login screen's program runs, and the uninstaller takes the services away.   installer-pro.ps1 <the new setup> <the old setup>
param($new, $old)
$ErrorActionPreference = 'Stop'
$at = "$env:ProgramFiles\TwinDesk"; $data = "$env:APPDATA\MacShare"; $kvm = "$at\resources\app\windows\fullkvm\bin\twindesk-fullkvm.exe"; $pd = "$env:ProgramData\TwinDesk"
function Put($exe) { $p = Start-Process $exe -ArgumentList '/S' -PassThru; if (!$p.WaitForExit(240000)) { throw "$exe doesn't end" }; if ($p.ExitCode) { throw "$exe ended with $($p.ExitCode)" } }
function Kvm { $o = & $kvm @args 2>&1; if ($LASTEXITCODE) { throw "twindesk-fullkvm $args : $LASTEXITCODE $o" }; $o }
function Runs($port) { Start-Process "$at\TwinDesk.exe"; for ($k = 0; $k -lt 60; $k++) { Start-Sleep 1; if (Get-NetTCPConnection -State Listen -LocalPort 47800 -ErrorAction SilentlyContinue) { break } }; Start-Sleep 15 }
function Logs { Get-ChildItem $pd -Recurse -Filter *.log -ErrorAction SilentlyContinue | ForEach-Object { "## $($_.Name)"; Get-Content $_.FullName -Tail 40 }; if (Test-Path "$data\logs\TwinDesk.log") { '## TwinDesk.log'; Get-Content "$data\logs\TwinDesk.log" -Tail 40 } }
try {
  Put $old; Runs
  Kvm --apply system "$at\TwinDesk.exe" $data "$at\TwinDesk.exe"
  Start-Sleep 5; "the old one: $(Kvm --state)"
  Put $new
  $s = Kvm --state; "the new one: $s"
  if ($s -notmatch '"system","active":true') { throw 'its service does not run' }
  $c = Get-Content "$pd\fullkvm.json" -Raw | ConvertFrom-Json
  if ($c.client -ne "$at\TwinDesk Engine.exe" -or $c.runtime -notlike '*twindesk-machine.exe') { throw "the service lets in $($c.client), runs $($c.runtime)" }
  $n = (Get-CimInstance Win32_Service | Where-Object { $_.PathName -like '*--node*' }).PathName
  if ($n -notlike '*twindesk-machine.exe*') { throw "the login screen runs $n" }
  Runs
  "processes: $((Get-Process | Where-Object { $_.Path -like "$at\*" }).Name -join ', ')"
  $l = (Get-ChildItem $pd -Recurse -Filter *.log | Get-Content) -join "`n"
  if ($l -match 'refused a client: .*Engine') { throw 'the service refused the engine' }
  # The login screen's program by itself, on a copy of what the service gave it.
  $env:TWINDESK_MACHINE_DIR = Join-Path $env:RUNNER_TEMP 'machine'; Copy-Item "$pd\machine" $env:TWINDESK_MACHINE_DIR -Recurse
  Get-Process 'TwinDesk', 'TwinDesk Engine' -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 3
  $m = Start-Process "$at\resources\app\windows\fullkvm\bin\twindesk-machine.exe" -PassThru -NoNewWindow -RedirectStandardOutput m.txt -RedirectStandardError e.txt
  Start-Sleep 10; $gone = $m.HasExited; if (!$gone) { $m.Kill() }; Get-Content m.txt, e.txt
  if ($gone) { throw "the login screen's program ended: $($m.ExitCode)" }
  foreach ($to in 'simple', 'off', 'system') { Kvm --apply $to "$at\TwinDesk Engine.exe" $data "$at\resources\app\windows\fullkvm\bin\twindesk-machine.exe"; Start-Sleep 3; "$to : $(Kvm --state)"; if ((Kvm --state) -notmatch "`"$to`"") { throw "not $to" } }
  Logs
  Start-Process "$at\Uninstall TwinDesk.exe" -ArgumentList '/S' -Wait
  for ($k = 0; $k -lt 120 -and (Test-Path "$at\TwinDesk.exe"); $k++) { Start-Sleep -Milliseconds 500 }
  Start-Sleep 5
  if (Get-CimInstance Win32_Service | Where-Object { $_.PathName -like '*twindesk-fullkvm*' }) { throw 'its services are still there' }
  'ok   the Pro installer'
} catch { Logs; throw }
