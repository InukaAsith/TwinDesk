# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Inside the helpers of an installed TwinDesk, in the tray: what they're told and say, and what's in their memory. Changes that installation.
$at = "$env:ProgramFiles\TwinDesk"; $bin = "$at\resources\app\windows-helper\bin"
. ([scriptblock]::Create(((Get-Content tools/memory/windows.ps1 -Raw) -split '(?m)^function Window ')[0].Replace('[switch]$Try)', '[switch]$Try)'))) # Tree, Look, Pages
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"; $fw = Split-Path $csc
$um = (Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\UnionMetadata\10.*\Windows.winmd" | Select-Object -Last 1).FullName
New-Item -ItemType Directory -Force look | Out-Null; Copy-Item windows-helper/src look/src -Recurse -Force; Copy-Item tools/memory/look/Look.cs look/src
$p = Get-Content look/src/Program.cs -Raw
$p = $p.Replace('outbox.Add(Json.Write(d));', 'string x = Json.Write(d); Look.Line("says", x); outbox.Add(x);').Replace('string l = line;', 'string l = line; Look.Line("told", l);').Replace('invoker = new Control();', 'AppDomain.MonitoringIsEnabled = true; Look.Start(); invoker = new Control();')
Set-Content look/src/Program.cs $p
$refs = @('System.Web.Extensions.dll', 'System.Management.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll', "$fw\WPF\UIAutomationClient.dll", "$fw\WPF\UIAutomationTypes.dll", "$fw\WPF\WindowsBase.dll", $um, "$fw\System.Runtime.WindowsRuntime.dll", "$fw\System.Runtime.dll", "$fw\System.Threading.Tasks.dll", "$fw\System.Runtime.InteropServices.WindowsRuntime.dll", 'System.Security.dll') | ForEach-Object { "/r:$_" }
& $csc /nologo /optimize+ /platform:anycpu /target:exe /out:look\helper.exe $refs 'look\src\*.cs'; if ($LASTEXITCODE) { exit 1 }
& $csc /nologo /optimize+ /out:look\Floor.exe tools\memory\look\Floor.cs; if ($LASTEXITCODE) { exit 1 }
$w32 = '[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();'
foreach ($k in 'nothing', 'forms', 'hook') {
  $f = Start-Process look\Floor.exe $k -PassThru -WindowStyle Hidden; Start-Sleep 4
  $m = Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "IDProcess=$($f.Id)"; Write-Host ('floor {0}: {1:n1} MB its own; {2}' -f $k, ($m.WorkingSetPrivate / 1MB), [Pages]::Of($f.Id)); Stop-Process $f
}
Copy-Item look\helper.exe "$bin\macshare-winhelper.exe" -Force
function Quit { Tree | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep 2 }
foreach ($v in 'as it is', 'gc') {
  $env:LOOK = $v; Remove-Item "$env:TEMP\look-*.txt" -ErrorAction SilentlyContinue
  Start-Process "$at\TwinDesk.exe" -ArgumentList '--hidden'; Start-Sleep 40; [void](Look "$v")
  foreach ($x in Tree) { if ($x.Name -like 'macshare*') { Write-Host "-- pages of $($x.ProcessId): $([Pages]::Of($x.ProcessId))" } }
  if ($v -eq 'as it is') { Start-Sleep 35 }
  Quit
  Get-ChildItem "$env:TEMP\look-*.txt" | ForEach-Object { Write-Host "-- $($_.Name)"; Get-Content $_ | Select-Object -First 90 }
}
