# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# An installed TwinDesk 4 whose engine is killed while the pointer is hidden gives it back.   pointer.ps1 [-Say]: only says so
param([switch]$Say)
$ErrorActionPreference = 'Stop'; $at = "$env:ProgramFiles\TwinDesk"
Add-Type -Name P -Namespace T -MemberDefinition '
  [StructLayout(LayoutKind.Sequential)] struct I { public int icon, x, y; public IntPtr mask, colour; }
  [DllImport("user32.dll")] static extern IntPtr LoadCursorW(IntPtr i, IntPtr n);
  [DllImport("user32.dll")] static extern bool GetIconInfo(IntPtr c, out I i);
  [DllImport("user32.dll")] static extern bool SetSystemCursor(IntPtr c, uint id);
  [DllImport("user32.dll")] static extern IntPtr CreateCursor(IntPtr i, int x, int y, int w, int h, byte[] a, byte[] b);
  [DllImport("gdi32.dll")] static extern int GetBitmapBits(IntPtr b, int n, byte[] to);
  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint a, uint p, IntPtr v, uint w);
  public static bool Gone() { // a cursor of one colour that is see-through all over
    I i; if (!GetIconInfo(LoadCursorW(IntPtr.Zero, (IntPtr)32512), out i)) throw new System.Exception("no pointer"); if (i.colour != IntPtr.Zero) return false;
    var b = new byte[256]; int n = GetBitmapBits(i.mask, 256, b); for (int k = 0; k < n; k++) if (b[k] != (k < n / 2 ? 255 : 0)) return false; return n > 0; }
  public static bool Hide() { var a = new byte[128]; for (int k = 0; k < 128; k++) a[k] = 255; return SetSystemCursor(CreateCursor(IntPtr.Zero, 0, 0, 32, 32, a, new byte[128]), 32512); }'
Start-Process "$at\TwinDesk.exe" -ArgumentList '--hidden'; Start-Sleep 15
$with = @(Get-Process macshare-winhelper*, twindesk-cursor | ForEach-Object { "$($_.Name) $($_.Id)" }); Write-Host "running: $($with -join ', ')"
$told = 0
foreach ($h in Get-Process macshare-winhelper*) {
  $e = $null
  if ([Threading.EventWaitHandle]::TryOpenExisting("Local\TwinDesk.CursorRecovery.$($h.Id)", [ref]$e)) { [void]$e.Set(); $e.Close(); $told++ } # as HideCursor.Hide does
}
if ([T.P]::Gone()) { throw 'no pointer to begin with' }
if (![T.P]::Hide() -or ![T.P]::Gone()) { throw 'it did not hide' }
Get-Process 'TwinDesk Engine' | Stop-Process -Force; Start-Sleep 5
$gone = [T.P]::Gone()
Write-Host "helpers that can hide it: $told; the pointer after the engine was killed: $(if ($gone) { 'GONE' } else { 'back' }); left: $(@(Get-Process macshare-winhelper*, twindesk-cursor -ErrorAction SilentlyContinue).Count)"
[void][T.P]::SystemParametersInfo(0x57, 0, [IntPtr]::Zero, 0)
Get-Process | Where-Object { $_.Path -like "$at\*" } | Stop-Process -Force; Start-Sleep 2
# Known, and only said: the guard ends with the engine's job (docs/native-progress.md, memory).

# One left hidden by something that is gone comes back with the next helper, unless another helper is running: it may be hidden by that one.
$helper = "$at\resources\app\windows-helper\bin\macshare-winhelper.exe"
function Helper { $i = New-Object Diagnostics.ProcessStartInfo $helper; $i.UseShellExecute = $false; $i.RedirectStandardInput = $true; $i.RedirectStandardOutput = $true; $i.CreateNoWindow = $true; $p = [Diagnostics.Process]::Start($i); [void]$p.StandardOutput.ReadLine(); $p }
if (![T.P]::Hide()) { throw 'it did not hide' }
$a = Helper; $alone = [T.P]::Gone()
if (![T.P]::Hide()) { throw 'it did not hide again' }
$b = Helper; $beside = [T.P]::Gone()
foreach ($p in $a, $b) { $p.StandardInput.Close(); if (!$p.WaitForExit(5000)) { $p.Kill() } }
[void][T.P]::SystemParametersInfo(0x57, 0, [IntPtr]::Zero, 0)
Write-Host "a helper alone: $(if ($alone) { 'GONE' } else { 'back' }); beside another: $(if ($beside) { 'left alone' } else { 'BACK' })"
if (($alone -or !$beside) -and !$Say) { throw 'not as it should be' }
