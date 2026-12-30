# The packed preview starts, shows its window and answers on its own port, and leaves an installed TwinDesk's things alone;
# the screen and its log go into seen\.
# -name 'TwinDesk 4 Native' -port 47820 -ready 'Mouse and keys: ready': the one without Node.js (native/engine/app.cpp).
param($name = 'TwinDesk 4 Preview', $port = 47810, $ready = '\[lane\] native', $seenIn = 'seen')
$ErrorActionPreference = 'Stop'
$dir = "$PWD\windows\dist\TwinDesk 4 Preview"
$data = "$env:APPDATA\$name"
New-Item -ItemType Directory -Force $seenIn | Out-Null
$env:TWINDESK_SHELL_LOG = '1'; $env:TWINDESK_SHELL_QUIET = '1'
$left = @('HKCU:\Software\Classes\*\shell\TwinDesk', 'HKCU:\Software\Classes\Directory\shell\TwinDesk')
$left | ForEach-Object { New-Item -Force ($_ -replace '\*', '`*') -ErrorAction SilentlyContinue | Out-Null }
# Its files marked as a browser's download, as they are for who unpacks the zip: nothing may wait for Windows' question.
Get-ChildItem $dir -Recurse -Include *.exe, *.dll | ForEach-Object { Set-Content -LiteralPath $_.FullName -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3" }
$p = Start-Process -PassThru -FilePath "$dir\$name.exe" -RedirectStandardOutput $seenIn\out.txt -RedirectStandardError $seenIn\err.txt
$seen = $false
for ($k = 0; $k -lt 60 -and !$seen; $k++) {
  Start-Sleep 1
  $p.Refresh()
  if ($p.HasExited) { break }
  $seen = $p.MainWindowHandle -ne 0 -and (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
}
Start-Sleep 6
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$i = New-Object System.Drawing.Bitmap $b.Width, $b.Height
[System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$i.Save("$PWD\$seenIn\screen.png")
# And small in the log, for who can't open the artifact.
$small = New-Object System.Drawing.Bitmap $i, ([int](900 * $b.Width / $b.Height)), 900
$m = New-Object IO.MemoryStream
$small.Save($m, [System.Drawing.Imaging.ImageFormat]::Jpeg)
'SEEN screen ' + [Convert]::ToBase64String($m.ToArray())
$mine = @($p.Id); $all = Get-CimInstance Win32_Process
for ($k = 0; $k -lt 6; $k++) { $mine += ($all | Where-Object { $mine -contains $_.ParentProcessId -and $mine -notcontains $_.ProcessId }).ProcessId }
$all | Where-Object { $mine -contains $_.ProcessId } | ForEach-Object { '{0,-28} {1,6} MB' -f $_.Name, [math]::Round($_.WorkingSetSize / 1MB) }
Get-ChildItem $data | Select-Object Name, Length | Format-Table | Out-String | Write-Host
Get-Content $seenIn\out.txt, $seenIn\err.txt | Select-Object -First 120
Copy-Item "$data\logs" $seenIn\logs -Recurse -ErrorAction SilentlyContinue
"packed: $([math]::Round((Get-ChildItem $dir -Recurse | Measure-Object Length -Sum).Sum / 1MB)) MB"
if (!(Test-Path 'HKCU:\Software\Classes\Directory\shell\TwinDesk')) { throw 'the menu of an installed TwinDesk is gone' }
if (!$seen) { throw 'no window, or nothing on its port' }
if (!(Select-String -Quiet -Path $seenIn\out.txt, $seenIn\err.txt -Pattern $ready)) { throw 'the helper (mouse, keyboard, drags) never answered' }
if (!$p.HasExited) { Stop-Process -Id $p.Id -Force }
