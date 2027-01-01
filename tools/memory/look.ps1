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
$late = 'HideCursor.RecoverIfAlone();'; $guard = 'if (!agent && !beside) StartCursorGuard();'; $wait = 'HideCursor.WaitForGuard();'; $prep = 'if (!beside) HideCursor.PrepareRecovery();'
$drop = "dropEdge = new DropEdge(dragRelay);`n                dropEdge.Emit = Emit;"; $flash = 'capture.Flash = new Flash();'; $start = 'capture.Start();'
$win = [regex]::Match($main, 'if \(!agent\) AppWindows\.Watch\(.*\}\);').Value; $clip = [regex]::Match($main, 'if \(!agent\) \{ try \{ clipWatch = .*\*/ \}').Value + ' }'
$made = [ordered]@{ 'as it is' = @(); 'no alone' = @($late); 'no launch' = @($guard, $wait); 'no events' = @($prep, $guard, $wait); 'none three' = @($prep, $guard, $wait, $late); 'bare' = @($prep, $guard, $wait, $late, $drop, $flash, $win, $clip); 'bare, no hooks' = @($prep, $guard, $wait, $late, $drop, $flash, $win, $clip, $start) }
foreach ($k in $made.Keys) { Build $k $made[$k] }
$tidy = 'new System.Threading.Timer(delegate { GC.Collect(2, GCCollectionMode.Forced, true); GC.WaitForPendingFinalizers(); GC.Collect(2, GCCollectionMode.Forced, true); long v = 1; HeapSetInformation(IntPtr.Zero, 3, ref v, (IntPtr)8); }, null, 4000, -1);'
$m2 = $main; $main = $main.Replace('invoker = new Control();', "keepT = $tidy invoker = new Control();").Replace('static Control invoker;', 'static object keepT; [DllImport("kernel32.dll")] static extern bool HeapSetInformation(IntPtr h, int c, ref long v, IntPtr n); static Control invoker;')
Build 'tidy' @(); $main = $m2
$all = @('{"id":1,"cmd":"helloCan"}', '{"on":false,"self":["org.macshare.windows"],"id":2,"cmd":"notifWatch"}', '{"id":4,"cmd":"wfdCaps"}', '{"info":"{\"id\":\"e9\",\"name\":\"x\",\"os\":\"win\",\"port\":47800,\"fp\":\"ae\"}","persist":false,"id":3,"cmd":"bleStart"}', '{"on":true,"cmd":"blpScan"}')
Copy-Item windows-helper/bin/twindesk-cursor.exe look -ErrorAction SilentlyContinue; Get-ChildItem look -Directory | Where-Object { $_.Name -ne 'src' } | ForEach-Object { if (Test-Path look/twindesk-cursor.exe) { Copy-Item look/twindesk-cursor.exe $_.FullName } }
function Run($what) { # name → program and what it's told
  $on = @()
  foreach ($k in $what.Keys) {
    $i = New-Object Diagnostics.ProcessStartInfo "$PWD\look\$($what[$k][0])\h.exe"; $i.UseShellExecute = $false; $i.Arguments = $what[$k][2]; $i.RedirectStandardInput = $true; $i.RedirectStandardOutput = $true; $i.CreateNoWindow = $true
    $p = [Diagnostics.Process]::Start($i); $on += , @($k, $p); Start-Sleep -Milliseconds 700
    foreach ($l in $what[$k][1]) { $p.StandardInput.WriteLine($l) }; $p.StandardInput.Flush()
  }
  Start-Sleep 9
  foreach ($x in $on) {
    $m = Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "IDProcess=$($x[1].Id)"
    Write-Host ('{0,-18} {1,5:n1} MB its own, {2} threads; {3}' -f $x[0], ($m.WorkingSetPrivate / 1MB), $m.ThreadCount, [Pages]::Of($x[1].Id))
  }
  foreach ($x in $on) { $x[1].StandardInput.Close() }; Start-Sleep 2; foreach ($x in $on) { if (!$x[1].HasExited) { $x[1].Kill() } }
}
$a = [ordered]@{}; foreach ($k in @($made.Keys) + 'tidy') { $a[$k] = @($k, @(), '') }
$b = [ordered]@{ 'beside' = @('as it is', @(), '--beside'); 'beside, all' = @('as it is', $all, '--beside'); 'beside tidy all' = @('tidy', $all, '--beside'); 'beside no alone' = @('no alone', $all, '--beside'); 'beside hello' = @('as it is', @($all[0]), '--beside'); 'beside wfd' = @('as it is', @($all[2]), '--beside'); 'beside ble' = @('as it is', @($all[3]), '--beside'); 'beside blp' = @('as it is', @($all[4]), '--beside') }
Run ([ordered]@{ first = @('as it is', @(), '') })
foreach ($n in 1, 2) { Write-Host "== the mouse's"; Run $a; Write-Host '== the second'; Run $b }
# 
