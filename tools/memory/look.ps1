# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# What each thing the Windows helper starts with, and each thing it's asked at the start, takes: helpers by themselves, each without one of them.
. ([scriptblock]::Create(((Get-Content tools/memory/windows.ps1 -Raw) -split '(?m)^function Window ')[0])) # Pages
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"; $fw = Split-Path $csc
$um = (Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\UnionMetadata\10.*\Windows.winmd" | Select-Object -Last 1).FullName
$refs = @('System.Web.Extensions.dll', 'System.Management.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll', "$fw\WPF\UIAutomationClient.dll", "$fw\WPF\UIAutomationTypes.dll", "$fw\WPF\WindowsBase.dll", $um, "$fw\System.Runtime.WindowsRuntime.dll", "$fw\System.Runtime.dll", "$fw\System.Threading.Tasks.dll", "$fw\System.Runtime.InteropServices.WindowsRuntime.dll", 'System.Security.dll') | ForEach-Object { "/r:$_" }
$main = (Get-Content windows-helper/src/Program.cs -Raw) -replace "`r", ''
function Build($name, [string[]]$without) {
  $p = $main
  foreach ($w in $without) { if (!$p.Contains($w)) { throw "not there: $w" }; $p = $p.Replace($w, '') }
  New-Item -ItemType Directory -Force "look\$name" | Out-Null; Set-Content "look\$name\Program.cs" $p
  $src = @(Get-ChildItem windows-helper\src\*.cs | Where-Object { $_.Name -ne 'Program.cs' } | ForEach-Object FullName)
  & $csc /nologo /optimize+ /platform:anycpu /target:exe "/out:look\$name\h.exe" $refs "look\$name\Program.cs" $src; if ($LASTEXITCODE) { throw $name }
}
$usb = 'if (!agent) UsbWatch.Init(Emit);'; $guard = 'if (!agent) StartCursorGuard();'; $flash = 'capture.Flash = new Flash();'; $notif = 'if (!agent) Notifs.Emit = Emit;'
$win = [regex]::Match($main, 'if \(!agent\) AppWindows\.Watch\(.*\}\);').Value; $clip = [regex]::Match($main, 'if \(!agent\) \{ try \{ clipWatch = .*\*/ \}').Value + ' }'
$drop = "dropEdge = new DropEdge(dragRelay);`n                dropEdge.Emit = Emit;"; $start = 'capture.Start();'
$recover = "HideCursor.PrepareRecovery();"; $alone = 'HideCursor.RecoverIfAlone();'; $wait = 'HideCursor.WaitForGuard();'
$all = @($usb, $guard, $flash, $notif, $win, $clip, $drop)
$made = [ordered]@{ 'as it is' = @(); 'no usb' = @($usb); 'no guard' = @($guard, $wait, $recover, $alone); 'no flash' = @($flash); 'no notifs' = @($notif); 'no windows' = @($win); 'no clipboard' = @($clip); 'no drop' = @($drop); 'no hooks' = @($start); 'none of them' = $all; 'none, no hooks' = $all + $start }
foreach ($k in $made.Keys) { Build $k $made[$k] }
foreach ($k in 'ngen', 'ngen none') { Copy-Item "look\$(if ($k -eq 'ngen') { 'as it is' } else { 'none of them' })" "look\$k" -Recurse; $t = Get-Date; & "$fw\ngen.exe" install "$PWD\look\$k\h.exe" /silent | Out-Null; Write-Host "ngen: $LASTEXITCODE, $(((Get-Date) - $t).TotalSeconds) s" }
Copy-Item 'look\as it is' 'look\not concurrent' -Recurse
Set-Content 'look\not concurrent\h.exe.config' '<configuration><runtime><gcConcurrent enabled="false"/></runtime></configuration>'
$ask = [ordered]@{
  'helloCan' = '{"id":1,"cmd":"helloCan"}'; 'notifWatch' = '{"on":false,"self":["org.macshare.windows"],"id":2,"cmd":"notifWatch"}'; 'wfdCaps' = '{"id":4,"cmd":"wfdCaps"}'
  'bleStart' = '{"info":"{\"id\":\"e9\",\"name\":\"x\",\"os\":\"win\",\"port\":47800,\"fp\":\"ae\"}","persist":false,"id":3,"cmd":"bleStart"}'; 'blpScan' = '{"on":true,"cmd":"blpScan"}'; 'ping' = '{"id":9,"cmd":"ping"}'
}
function Run($what) { # name → program and what it's told
  $on = @()
  foreach ($k in $what.Keys) {
    $i = New-Object Diagnostics.ProcessStartInfo "$PWD\look\$($what[$k][0])\h.exe"; $i.UseShellExecute = $false; $i.RedirectStandardInput = $true; $i.RedirectStandardOutput = $true; $i.CreateNoWindow = $true
    $p = [Diagnostics.Process]::Start($i); $on += , @($k, $p); Start-Sleep -Milliseconds 700
    foreach ($l in $what[$k][1]) { $p.StandardInput.WriteLine($l) }; $p.StandardInput.Flush()
  }
  Start-Sleep 9
  foreach ($x in $on) {
    $m = Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "IDProcess=$($x[1].Id)"
    Write-Host ('{0,-16} {1,5:n1} MB its own, {2} threads; {3}' -f $x[0], ($m.WorkingSetPrivate / 1MB), $m.ThreadCount, [Pages]::Of($x[1].Id))
  }
  foreach ($x in $on) { $x[1].StandardInput.Close() }; Start-Sleep 2; foreach ($x in $on) { if (!$x[1].HasExited) { $x[1].Kill() } }
}
$a = [ordered]@{}; foreach ($k in @($made.Keys) + 'ngen', 'ngen none', 'not concurrent') { $a[$k] = @($k, @()) }
$b = [ordered]@{}; foreach ($k in $ask.Keys) { $b["told $k"] = @('as it is', @($ask[$k])) }; $b['told all'] = @('as it is', @($ask.Values)); $b['ngen, told all'] = @('ngen', @($ask.Values))
Write-Host '== first'; Run ([ordered]@{ first = @('as it is', @()) })
Write-Host '== what it starts'; Run $a
Write-Host '== what it is asked'; Run $b
