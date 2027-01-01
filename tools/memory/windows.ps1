# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# What an installed TwinDesk 4 takes on Windows: each program's memory of its own (Task Manager's column) in the tray, with the
# window open, and in the tray again; and what its files weigh.   windows.ps1 [-Most <MB in the tray>] [-Open <MB with the window>] [-Try]
# -Try: the window once more with each of the browser's settings below, next to each other.
param([double]$Most = 0, [double]$Open = 0, [string]$Extra = '', [switch]$Try)
$ErrorActionPreference = 'Stop'
$at = "$env:ProgramFiles\TwinDesk"
function Tree {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, ExecutablePath, CommandLine
  $ours = @($all | Where-Object { $_.ExecutablePath -like "$at\*" -or ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -like '*TwinDesk*') }) # a browser of an administrator's app isn't its child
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
  [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr w, uint m, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr w, out R r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  public struct R { public int l, t, r, b; }'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Pages { // a process's own pages in memory, by what they are
  [StructLayout(LayoutKind.Sequential)] struct M { public IntPtr Base, Alloc; public uint AllocProtect, Pad; public IntPtr Size; public uint State, Protect, Type, Pad2; }
  [StructLayout(LayoutKind.Sequential)] struct X { public IntPtr At; public ulong Flags; }
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool b, int c);
  [DllImport("kernel32.dll")] static extern IntPtr VirtualQueryEx(IntPtr p, IntPtr at, out M m, IntPtr n);
  [DllImport("psapi.dll")] static extern bool QueryWorkingSetEx(IntPtr p, [In, Out] X[] x, int n);
  [DllImport("psapi.dll", CharSet = CharSet.Unicode)] static extern uint GetMappedFileNameW(IntPtr p, IntPtr at, System.Text.StringBuilder s, uint n);
  public static string Of(int id) {
    IntPtr p = OpenProcess(0x410, false, id); var sum = new Dictionary<string, long>(); M m; long at = 0;
    while (VirtualQueryEx(p, (IntPtr)at, out m, (IntPtr)Marshal.SizeOf(typeof(M))) != IntPtr.Zero) {
      long size = (long)m.Size;
      if (m.State == 0x1000) {
        var x = new X[size / 4096]; for (int i = 0; i < x.Length; i++) x[i].At = (IntPtr)((long)m.Base + i * 4096L);
        QueryWorkingSetEx(p, x, x.Length * 16); long own = 0; foreach (var k in x) if ((k.Flags & 1) != 0 && (k.Flags & (1UL << 15)) == 0) own += 4096;
        string kind = m.Type == 0x20000 ? ((m.Protect & 0xF0) != 0 ? "code made" : (m.Protect & 0x100) != 0 || size < 1 << 16 ? "small and stacks" : "data") : m.Type == 0x40000 ? "mapped" : "image";
        if (m.Type == 0x1000000 && own > 0) { var n = new System.Text.StringBuilder(600); GetMappedFileNameW(p, m.Base, n, 600); kind = System.IO.Path.GetFileName(n.ToString()); }
        long v; sum.TryGetValue(kind, out v); sum[kind] = v + own;
      }
      at = (long)m.Base + size;
    }
    var l = new List<KeyValuePair<string, long>>(sum); l.Sort((a, b) => b.Value.CompareTo(a.Value)); var r = new List<string>();
    foreach (var k in l) if (k.Value >= 65536 && r.Count < 16) r.Add(k.Key + " " + (k.Value / 1048576.0).ToString("0.00"));
    return string.Join(", ", r.ToArray());
  }
}
'@
function Window { for ($k = 0; $k -lt 60; $k++) { $w = [T.W]::FindWindowW('TwinDeskWindow', 'TwinDesk'); if ($w -ne [IntPtr]::Zero) { return $w }; Start-Sleep -Milliseconds 500 }; throw 'no window' }

function Past($w) { # the first start's "Get started"
  $r = New-Object T.W+R; [void][T.W]::GetWindowRect($w, [ref]$r)
  [void][T.W]::SetCursorPos($r.l + 603, $r.t + 585); Start-Sleep -Milliseconds 300
  [T.W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [T.W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
}
function Picture($name) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $p = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  [System.Drawing.Graphics]::FromImage($p).CopyFromScreen(0, 0, 0, 0, $p.Size); New-Item -ItemType Directory -Force pictures | Out-Null; $p.Save("$PWD\pictures\$name.png")
}
function Quit { Tree | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep 2 }

$args_ = @('--hidden') + @($Extra -split ' ' | Where-Object { $_ })
Start-Process "$at\TwinDesk.exe" -ArgumentList $args_
Start-Sleep 25; $tray = Look 'the tray, just started'
foreach ($p in Tree) { Write-Host "-- its own pages of $($p.Name) $($p.ProcessId): $([Pages]::Of($p.ProcessId))" }
Start-Process "$at\TwinDesk.exe"; $w = Window
Start-Sleep 8; Past $w; Start-Sleep 12; Picture window; $with = Look 'the window open'
Start-Sleep 25; $with = Look 'the window open, a while later'
[void][T.W]::PostMessageW($w, 0x10, 0, 0)
Start-Sleep 15; $again = Look 'the tray again'
Start-Sleep 25; $again = Look 'the tray again, a while later'
Quit
if ($Try) {
  $off = '--disable-features=msSmartScreenProtection,CalculateNativeWinOcclusion,msWebOOUI,msPdfOOUI,GetDisplayMediaRequiresUserActivation,WebRtcHideLocalIpsWithMdns'
  $ways = [ordered]@{
    'as it is' = ''
    'graphics in the browser' = '--in-process-gpu'
    'network in the browser' = '--enable-features=NetworkServiceInProcess2'
    'no crash reporter' = '--disable-breakpad --disable-crash-reporter'
    'V8 for size' = '--js-flags=--optimize-for-size'
    'storage and audio in the browser' = "$off,StorageServiceOutOfProcess,AudioServiceOutOfProcess"
    'no spare page, no extras' = "$off,SpareRendererForSitePerProcess,msEdgeExtensions,Translate,OptimizationHints,MediaRouter,msUndersideButton,AutofillServerCommunication --disable-extensions --disable-sync --disable-default-apps"
    'all but the graphics' = "$off,StorageServiceOutOfProcess,AudioServiceOutOfProcess,SpareRendererForSitePerProcess,Translate,OptimizationHints,MediaRouter --enable-features=NetworkServiceInProcess2 --disable-breakpad --disable-crash-reporter --js-flags=--optimize-for-size --disable-extensions"
    'all' = "$off,StorageServiceOutOfProcess,AudioServiceOutOfProcess,SpareRendererForSitePerProcess,Translate,OptimizationHints,MediaRouter --enable-features=NetworkServiceInProcess2 --disable-breakpad --disable-crash-reporter --js-flags=--optimize-for-size --disable-extensions --in-process-gpu"
  }
  foreach ($k in $ways.Keys) {
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $ways[$k]
    Start-Process "$at\TwinDesk.exe" -ArgumentList $args_; Start-Sleep 5
    Start-Process "$at\TwinDesk.exe"; $w = Window; Start-Sleep 22
    Picture ($k -replace '\W+', '-'); [void](Look "try: $k"); Quit
  }
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $null
}
Write-Host '== the files'
Get-ChildItem $at -Recurse -File | Sort-Object Length -Descending | Select-Object -First 40 | ForEach-Object { Write-Host ('{0,8:n2} MB  {1}' -f ($_.Length / 1MB), $_.FullName.Substring($at.Length + 1)) }
Write-Host ('{0,8:n1} MB in all' -f ((Get-ChildItem $at -Recurse -File | Measure-Object Length -Sum).Sum / 1MB))
if ($Most -and $again -gt $Most) { throw "the tray takes $again MB, more than $Most" }
if ($Open -and $with -gt $Open) { throw "the window takes $with MB, more than $Open" }
