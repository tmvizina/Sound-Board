# Automated push-to-talk latch check (dev tooling).
# Launches the built app with a known transmit config, taps the toggle key
# with keybd_event, and asserts that the app really holds the push-to-talk
# key down system-wide (GetAsyncKeyState) until the next tap. Requires a
# display. The transmit config is injected into data/soundboard.json for the
# run and the original file is restored afterwards.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

$dataFile = Join-Path $root 'data\soundboard.json'
$originalJson = [System.IO.File]::ReadAllText($dataFile)
$store = $originalJson | ConvertFrom-Json

# Caps Lock (uiohook 58) toggles; the app holds ` / ~ (uiohook 41, VK_OEM_3).
$transmit = [pscustomobject]@{
  channels = [pscustomobject]@{
    local = [pscustomobject]@{
      enabled            = $true
      toggleKey          = [pscustomobject]@{ keycode = 58; ctrl = $false; shift = $false; alt = $false }
      pttKey             = [pscustomobject]@{ keycode = 41; ctrl = $false; shift = $false; alt = $false }
      autoReleaseSeconds = 0
    }
    discord = [pscustomobject]@{
      enabled            = $false
      toggleKey          = $null
      pttKey             = $null
      autoReleaseSeconds = 0
    }
  }
  exclusive       = $false
  restoreCapsLock = $true
}
$store | Add-Member -NotePropertyName 'transmit' -NotePropertyValue $transmit -Force
[System.IO.File]::WriteAllText($dataFile, ($store | ConvertTo-Json -Depth 10))

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class KeyProbe {
  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")]
  public static extern short GetAsyncKeyState(int vKey);
  public const uint KEYUP = 0x0002;
  public static void Tap(byte vk) { keybd_event(vk, 0, 0, UIntPtr.Zero); keybd_event(vk, 0, KEYUP, UIntPtr.Zero); }
  // High bit of GetAsyncKeyState = the key is down right now, whoever put it there.
  public static bool IsDown(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
}
"@

Add-Type -AssemblyName System.Windows.Forms
$VK_CAPITAL = 0x14
$VK_OEM_3 = 0xC0   # ` / ~

$capsBefore = [System.Windows.Forms.Control]::IsKeyLocked('CapsLock')

$out = Join-Path $env:TEMP 'sb-transmit-test.log'
Remove-Item $out -ErrorAction SilentlyContinue
$electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
$proc = Start-Process -FilePath $electron -ArgumentList '.' -WorkingDirectory $root `
  -RedirectStandardOutput $out -PassThru -WindowStyle Minimized

try {
  Start-Sleep -Seconds 7   # app boot + hook start

  [KeyProbe]::Tap($VK_CAPITAL)      # latch ON
  Start-Sleep -Milliseconds 800
  $heldWhileLatched = [KeyProbe]::IsDown($VK_OEM_3)
  $capsDuring = [System.Windows.Forms.Control]::IsKeyLocked('CapsLock')

  [KeyProbe]::Tap($VK_CAPITAL)      # latch OFF
  Start-Sleep -Milliseconds 800
  $heldAfterRelease = [KeyProbe]::IsDown($VK_OEM_3)
} finally {
  Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 500
  [System.IO.File]::WriteAllText($dataFile, $originalJson)   # undo injected test config
  # Whatever happened above, never leave the tester's keyboard latched.
  if ([KeyProbe]::IsDown($VK_OEM_3)) {
    [KeyProbe]::keybd_event($VK_OEM_3, 0, [KeyProbe]::KEYUP, [UIntPtr]::Zero)
  }
  if ([System.Windows.Forms.Control]::IsKeyLocked('CapsLock') -ne $capsBefore) {
    [KeyProbe]::Tap($VK_CAPITAL)
  }
}

Start-Sleep -Milliseconds 500
$log = Get-Content $out -Raw
$latchOnOk = $log -match 'TRANSMIT_LATCH local on'
$latchOffOk = $log -match 'TRANSMIT_LATCH local off'
$capsRestoredOk = $capsDuring -eq $capsBefore
Write-Host "latch ON logged             : $latchOnOk"
Write-Host "PTT key held while latched  : $heldWhileLatched"
Write-Host "latch OFF logged            : $latchOffOk"
Write-Host "PTT key released after      : $(-not $heldAfterRelease)"
Write-Host "Caps Lock state restored    : $capsRestoredOk"
if ($latchOnOk -and $heldWhileLatched -and $latchOffOk -and (-not $heldAfterRelease) -and $capsRestoredOk) {
  Write-Host 'TRANSMIT TEST PASS'; exit 0
}
Write-Host '--- app output ---'
Write-Host $log
Write-Host 'TRANSMIT TEST FAIL'
exit 1
