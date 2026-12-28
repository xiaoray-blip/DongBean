# 常驻前台采集 worker：Win32 + UIA 地址栏 + 前台切换事件（SetWinEventHook）
$ErrorActionPreference = 'SilentlyContinue'
$OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir 'foreground-read.ps1')

try {
  $hookDll = Join-Path $env:TEMP 'playmate-fg-hook.dll'
  if (-not (Test-Path -LiteralPath $hookDll)) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class FgHook {
  public const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
  public delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);
  [DllImport("user32.dll")]
  public static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);
  [DllImport("user32.dll")]
  public static extern bool UnhookWinEvent(IntPtr hWinEventHook);
  public const uint WINEVENT_OUTOFCONTEXT = 0;
  private static WinEventDelegate _proc;
  private static IntPtr _hook = IntPtr.Zero;
  private static int _pending = 0;
  public static void Install(Action onChange) {
    if (_hook != IntPtr.Zero) return;
    _proc = (hWinEventHook, eventType, hwnd, idObject, idChild, dwEventThread, dwmsEventTime) => {
      Interlocked.Exchange(ref _pending, 1);
      try { onChange(); } catch {}
    };
    _hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, IntPtr.Zero, _proc, 0, 0, WINEVENT_OUTOFCONTEXT);
  }
  public static int TakePending() {
    return Interlocked.Exchange(ref _pending, 0);
  }
  public static void Uninstall() {
    if (_hook != IntPtr.Zero) {
      UnhookWinEvent(_hook);
      _hook = IntPtr.Zero;
    }
  }
}
'@ -OutputAssembly $hookDll -OutputType Library -ReferencedAssemblies System.Threading
  } else {
    Add-Type -Path $hookDll
  }

  [FgHook]::Install({
    [Console]::Out.WriteLine('{"type":"event"}')
    [Console]::Out.Flush()
  })
} catch {
  # 无 Hook 时仍可用 poll 轮询
}

[Console]::Out.WriteLine('{"type":"ready"}')
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $cmd = $line.Trim().ToLower()
  if ($cmd -eq 'exit') { break }
  if ($cmd -eq 'poll' -or $cmd -eq 'event') {
    $payload = Read-ForegroundPayload
    if ($payload) {
      $payload.type = if ($cmd -eq 'event') { 'event' } else { 'poll' }
      [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 4))
    } else {
      [Console]::Out.WriteLine('{"type":"' + $cmd + '","error":"read"}')
    }
    [Console]::Out.Flush()
  }
}

try { [FgHook]::Uninstall() } catch {}
