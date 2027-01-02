# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# The installed app's window, as a person sees it: a picture of it may not be one colour.   installed-page.ps1 <setup> [<the one before>]
param($new, $old)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class W {
  public delegate bool F(IntPtr h, IntPtr l);
  [DllImport("user32")] public static extern bool EnumWindows(F f, IntPtr l);
  [DllImport("user32")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] public static extern int GetWindowThreadProcessId(IntPtr h, out int p);
  [DllImport("user32")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, int f);
  [DllImport("user32")] public static extern bool SetProcessDPIAware();
  public struct R { public int l, t, r, b; }
}
'@
[void][W]::SetProcessDPIAware()
function Where-It { $e = Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'TwinDesk*' } | Select-Object -First 1
  "$($e.UninstallString)" -replace '^"([^"]+)".*$', '$1' | Split-Path }
function Shot($what) { # the picture of TwinDesk's window, and how many colours it has
  $h = [IntPtr]::Zero; $ids = @((Get-Process | Where-Object { $_.Path -like "$at\*" }).Id)
  [void][W]::EnumWindows({ param($w, $l) $p = 0; [void][W]::GetWindowThreadProcessId($w, [ref]$p); $r = New-Object W+R; [void][W]::GetWindowRect($w, [ref]$r)
    if ($ids -contains $p -and [W]::IsWindowVisible($w) -and ($r.r - $r.l) -gt 400) { $script:h = $w }; $true }, [IntPtr]::Zero)
  $h = $script:h
  if (!$h -or $h -eq [IntPtr]::Zero) { "$what`: no window"; return 0 }
  [void][W]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x13); Start-Sleep 2
  $r = New-Object W+R; [void][W]::GetWindowRect($h, [ref]$r)
  $b = New-Object Drawing.Bitmap ($r.r - $r.l), ($r.b - $r.t); $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($r.l, $r.t, 0, 0, $b.Size)
  $seen = @{}; for ($x = 20; $x -lt $b.Width - 20; $x += 7) { for ($y = 60; $y -lt $b.Height - 20; $y += 7) { $seen[$b.GetPixel($x, $y).ToArgb()] = 1 } }
  $s = New-Object Drawing.Bitmap $b, 640, ([int](640 * $b.Height / $b.Width)); $m = New-Object IO.MemoryStream; $s.Save($m, [Drawing.Imaging.ImageFormat]::Jpeg)
  Write-Host "$what`: $($b.Width) x $($b.Height), $($seen.Count) colours"
  Write-Host "PICTURE $what $([Convert]::ToBase64String($m.ToArray()))"
  $seen.Count
}
$script:h = [IntPtr]::Zero
if ($old) {
  Start-Process (Resolve-Path $old) -ArgumentList '/S' -Wait; $at = Where-It; "the one before is in $at"
  Start-Process "$at\TwinDesk.exe"; Start-Sleep 25; [void](Shot 'before')
}
$script:h = [IntPtr]::Zero
Start-Process (Resolve-Path $new) -ArgumentList '/S' -Wait; $at = Where-It; "the new one is in $at"
Start-Process "$at\TwinDesk.exe"; Start-Sleep 30
$n = @(Shot 'new')[-1]
Start-Sleep 15; $script:h = [IntPtr]::Zero; $n2 = @(Shot 'later')[-1]
Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like "$at\*" -or $_.Name -like 'msedgewebview2*' } | ForEach-Object { "  $($_.Name) $("$($_.CommandLine)"[0..160] -join '')" }
Get-ChildItem "$env:APPDATA\MacShare" -ErrorAction SilentlyContinue | ForEach-Object { "  $($_.Name)" }
Get-ChildItem "$env:APPDATA\MacShare\logs" -File -ErrorAction SilentlyContinue | ForEach-Object { "== $($_.Name)"; Get-Content $_.FullName -Tail 60 }
# With a module off the window loads other files: it has to open then too.
function Stop-It { Get-Process | Where-Object { $_.Path -like "$at\*" } | Stop-Process -Force; Start-Sleep 3 }
Stop-It
$f = "$env:APPDATA\MacShare\settings.json"; $j = Get-Content $f -Raw | ConvertFrom-Json -AsHashtable; $j['modules'] = @{ off = @('camera') }; [IO.File]::WriteAllText($f, ($j | ConvertTo-Json -Depth 50))
Start-Process "$at\TwinDesk.exe"; Start-Sleep 30; $script:h = [IntPtr]::Zero; $n3 = @(Shot 'module-off')[-1]; Stop-It
$j['modules'] = @{ off = @() }; [IO.File]::WriteAllText($f, ($j | ConvertTo-Json -Depth 50))
# The browser can't have its folder: a file is there, or another browser (with other options) is in it. The window opens all the same.
$w = "$env:APPDATA\MacShare\WebView"; $bad = @(); if ($n3 -lt 12) { $bad += "module-off: $n3 colours" }
foreach ($how in 'spoilt', 'in-use') {
  Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2
  Remove-Item $w, "$w 2" -Recurse -Force -ErrorAction SilentlyContinue
  if ($how -eq 'spoilt') { Set-Content $w 'x' } else {
    $exe = Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe" | Select-Object -Last 1
    Start-Process $exe.FullName -ArgumentList "--user-data-dir=`"$w\EBWebView`"", '--no-first-run', '--lang=de'; Start-Sleep 5
    "  in the folder: $(@(Get-Process msedgewebview2 -ErrorAction SilentlyContinue).Count) processes" }
  Start-Process "$at\TwinDesk.exe"; Start-Sleep 25; $script:h = [IntPtr]::Zero; $x = @(Shot "folder-$how")[-1]; Stop-It
  if ($x -lt 12) { $bad += "$how`: $x colours" }
}
Get-Content "$env:APPDATA\MacShare\logs\TwinDesk.log" -Tail 12 | ForEach-Object { $_.Substring(0, [Math]::Min(200, $_.Length)) }
if ($bad) { throw "the window is blank: $($bad -join ', ')" }
if ($n2 -lt 12) { throw "the window is blank: $n, then $n2 colours" }
"ok   the page is there: $n2 colours"
