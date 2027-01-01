# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# What an installed TwinDesk 4 takes on Windows: each program's memory of its own (Task Manager's column) in the tray, with the
# window open, and in the tray again; and what its files weigh.   windows.ps1 [-Most <MB in the tray>] [-Open <MB with the window>]
param([double]$Most = 0, [double]$Open = 0, [string]$Extra = '')
$ErrorActionPreference = 'Stop'
$at = "$env:ProgramFiles\TwinDesk"
function Tree {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, ExecutablePath, CommandLine
  $ours = @($all | Where-Object { $_.ExecutablePath -like "$at\*" })
  for ($grew = $true; $grew;) {
    $more = @($all | Where-Object { $p = $_; $ours.ProcessId -contains $p.ParentProcessId -and $ours.ProcessId -notcontains $p.ProcessId })
    $grew = $more.Count -gt 0; $ours += $more
  }
  $ours
}
function Look($what) {
  $perf = @{}; Get-CimInstance Win32_PerfRawData_PerfProc_Process | ForEach-Object { $perf[[int]$_.IDProcess] = $_ }
  $sum = 0; $commit = 0
  Write-Host "== $what"
  foreach ($p in Tree) {
    $m = $perf[[int]$p.ProcessId]; if (!$m) { continue }
    $ws = $m.WorkingSetPrivate / 1MB; $c = $m.PrivateBytes / 1MB; $sum += $ws; $commit += $c
    $kind = if ($p.CommandLine -match '--type=([\w-]+)') { $matches[1] + $(if ($p.CommandLine -match '--utility-sub-type=([\w.]+)') { ' ' + $matches[1] }) } elseif ($p.ExecutablePath -like "$at\*") { ($p.CommandLine -replace '^("[^"]*"|\S+)\s*', '') } else { '' }
    Write-Host ('{0,8:n1} MB its own  {1,8:n1} MB asked for  {2,8:n1} MB in all  {3,4} threads  {4} {5}' -f $ws, $c, ($m.WorkingSet / 1MB), $m.ThreadCount, $p.Name, $kind)
  }
  Write-Host ('{0,8:n1} MB its own  {1,8:n1} MB asked for  together' -f $sum, $commit)
  $sum
}
Add-Type -Name W -Namespace T -MemberDefinition '
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowW(string c, string t);
  [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr w, uint m, IntPtr a, IntPtr b);'
function Window { for ($k = 0; $k -lt 60; $k++) { $w = [T.W]::FindWindowW('TwinDeskWindow', 'TwinDesk'); if ($w -ne [IntPtr]::Zero) { return $w }; Start-Sleep -Milliseconds 500 }; throw 'no window' }

$args_ = @('--hidden') + @($Extra -split ' ' | Where-Object { $_ })
Start-Process "$at\TwinDesk.exe" -ArgumentList $args_
Start-Sleep 25; $tray = Look 'the tray, just started'
Start-Process "$at\TwinDesk.exe"; $w = Window
Start-Sleep 20; $with = Look 'the window open'
Start-Sleep 25; $with = Look 'the window open, a while later'
[void][T.W]::PostMessageW($w, 0x10, 0, 0)
Start-Sleep 15; $again = Look 'the tray again'
Start-Sleep 25; $again = Look 'the tray again, a while later'
Tree | Where-Object { $_.ExecutablePath -like "$at\*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Write-Host '== the files'
Get-ChildItem $at -Recurse -File | Sort-Object Length -Descending | Select-Object -First 40 | ForEach-Object { Write-Host ('{0,8:n2} MB  {1}' -f ($_.Length / 1MB), $_.FullName.Substring($at.Length + 1)) }
Write-Host ('{0,8:n1} MB in all' -f ((Get-ChildItem $at -Recurse -File | Measure-Object Length -Sum).Sum / 1MB))
if ($Most -and $again -gt $Most) { throw "the tray takes $again MB, more than $Most" }
if ($Open -and $with -gt $Open) { throw "the window takes $with MB, more than $Open" }
