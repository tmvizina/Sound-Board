# Automated global-hotkey check (dev tooling).
# Launches the built app, injects real numpad keystrokes with keybd_event
# (which RegisterHotKey-based shortcuts receive exactly like physical keys),
# and asserts the HOTKEY_FIRED console markers appear. Requires a display.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class KeySender {
  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public const uint KEYUP = 0x0002;
  public static void Tap(byte vk) { keybd_event(vk, 0, 0, UIntPtr.Zero); keybd_event(vk, 0, KEYUP, UIntPtr.Zero); }
}
"@

Add-Type -AssemblyName System.Windows.Forms
if (-not [System.Windows.Forms.Control]::IsKeyLocked('NumLock')) {
  Write-Host 'NumLock is off - toggling it on for the test'
  [KeySender]::Tap(0x90)  # VK_NUMLOCK
  Start-Sleep -Milliseconds 300
}

$out = Join-Path $env:TEMP 'sb-hotkey-test.log'
Remove-Item $out -ErrorAction SilentlyContinue
$electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
$proc = Start-Process -FilePath $electron -ArgumentList '.' -WorkingDirectory $root `
  -RedirectStandardOutput $out -PassThru -WindowStyle Minimized

try {
  Start-Sleep -Seconds 7   # app boot + shortcut registration

  [KeySender]::Tap(0x67)   # VK_NUMPAD7 -> expect binding numpad7
  Start-Sleep -Milliseconds 600

  # Ctrl+Alt+Num0 -> expect stop-all
  [KeySender]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)          # Ctrl down
  [KeySender]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)          # Alt down
  [KeySender]::Tap(0x60)                                          # Numpad0
  [KeySender]::keybd_event(0x12, 0, [KeySender]::KEYUP, [UIntPtr]::Zero)
  [KeySender]::keybd_event(0x11, 0, [KeySender]::KEYUP, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 900
} finally {
  Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
}

Start-Sleep -Milliseconds 500
$log = Get-Content $out -Raw
$numpadOk = $log -match 'HOTKEY_FIRED numpad7'
$stopOk = $log -match 'HOTKEY_FIRED stop-all'
Write-Host "numpad7 fired : $numpadOk"
Write-Host "stop-all fired: $stopOk"
if ($numpadOk -and $stopOk) { Write-Host 'HOTKEY TEST PASS'; exit 0 }
Write-Host '--- app output ---'
Write-Host $log
Write-Host 'HOTKEY TEST FAIL'
exit 1
