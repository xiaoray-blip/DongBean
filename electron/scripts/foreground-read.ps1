# 共享前台读取：Win32 基础信息 + UI Automation 浏览器地址栏 URL
$ErrorActionPreference = 'SilentlyContinue'

function Ensure-WinFgType {
  try {
    if ([WinFg]::GetForegroundWindow) { return $true }
  } catch {}
  try {
    $cacheDll = Join-Path $env:TEMP 'playmate-winfg.dll'
    if (Test-Path -LiteralPath $cacheDll) {
      Add-Type -Path $cacheDll -ErrorAction Stop
    } else {
      Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out int lpdwProcessId);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
}
'@ -OutputAssembly $cacheDll -OutputType Library
    }
    return $true
  } catch {
    return $false
  }
}

function Test-BrowserProcessName {
  param([string]$Name)
  if (-not $Name) { return $false }
  $p = $Name.ToLower().Replace('.exe', '')
  return $p -match '^(chrome|msedge|edge|firefox|brave|opera|vivaldi|waterfox|arc)$' -or
    $p -match 'chrome|msedge|firefox|brave|opera|vivaldi'
}

function Test-UrlLikeValue {
  param([string]$Val)
  if (-not $Val) { return $false }
  $v = $Val.Trim().ToLower()
  if ($v.StartsWith('http://') -or $v.StartsWith('https://')) { return $true }
  return $v.Contains('.com') -or $v.Contains('.cn') -or $v.Contains('.net') -or $v.Contains('.org') -or $v.Contains('.io')
}

function Test-SkipBrowserScheme {
  param([string]$Val)
  if (-not $Val) { return $true }
  $v = $Val.Trim().ToLower()
  return $v.StartsWith('about:') -or $v.StartsWith('chrome://') -or $v.StartsWith('edge://') -or $v.StartsWith('brave://') -or $v.StartsWith('devtools://')
}

function Test-AddressBarName {
  param([string]$Name)
  if (-not $Name) { return $false }
  $n = $Name.ToLower()
  return $n.Contains('address') -or $n.Contains('search') -or $n.Contains('omnibox') -or $n.Contains('url') -or $n.Contains('地址') -or $n.Contains('搜索')
}

function Get-BrowserAddressUrl {
  param([IntPtr]$Hwnd)
  if ($Hwnd -eq [IntPtr]::Zero) { return $null }
  try {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes -ErrorAction Stop
  } catch {
    return $null
  }
  try {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
    if (-not $root) { return $null }

    $editType = [System.Windows.Automation.ControlType]::Edit
    $condEdit = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      $editType
    )
    $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condEdit)
    if (-not $edits) { return $null }

    $best = $null
    $bestScore = 0

    foreach ($el in $edits) {
      try {
        $name = [string]$el.Current.Name
        $score = 0
        if (Test-AddressBarName $name) { $score += 4 }
        $val = $null
        try {
          $vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
          if ($vp) { $val = [string]$vp.Current.Value }
        } catch {}
        if (-not $val -or $val.Trim().Length -lt 4) { continue }
        $val = $val.Trim()
        if (-not (Test-UrlLikeValue $val)) { continue }
        if (Test-SkipBrowserScheme $val) { continue }
        if (Test-AddressBarName $name) { $score += 2 }
        if ($val.Length -gt 12) { $score += 1 }
        if ($score -gt $bestScore) {
          $bestScore = $score
          $best = $val
        }
      } catch {}
    }
    return $best
  } catch {
    return $null
  }
}

function Read-ForegroundPayload {
  if (-not (Ensure-WinFgType)) { return $null }

  $fg = $null
  $fgPath = $null
  $fgProduct = $null
  $fgTitle = $null
  $fgUrl = $null
  $hwnd = [IntPtr]::Zero

  try {
    $hwnd = [WinFg]::GetForegroundWindow()
    if ($hwnd -ne [IntPtr]::Zero) {
      $sb = New-Object System.Text.StringBuilder 1024
      $len = [WinFg]::GetWindowText($hwnd, $sb, $sb.Capacity)
      if ($len -gt 0) { $fgTitle = $sb.ToString().Trim() }
    }
    [int]$procId = 0
    [void][WinFg]::GetWindowThreadProcessId($hwnd, [ref]$procId)
    if ($procId -gt 0) {
      $pr = Get-Process -Id $procId -ErrorAction SilentlyContinue
      if ($pr) {
        $fg = $pr.ProcessName
        if ($pr.Path -and ([string]$pr.Path).Trim().Length -gt 0) {
          $fgPath = [string]$pr.Path.Trim()
          try {
            $vi = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($fgPath)
            if ($vi -and $vi.ProductName -and $vi.ProductName.Trim().Length -gt 0) {
              $fgProduct = $vi.ProductName.Trim()
            }
          } catch {}
        }
      }
    }
    if (Test-BrowserProcessName $fg) {
      $fgUrl = Get-BrowserAddressUrl -Hwnd $hwnd
    }
  } catch {}

  [ordered]@{
    foregroundProcess       = if ($fg) { $fg } else { $null }
    foregroundExePath       = if ($fgPath) { $fgPath } else { $null }
    foregroundProductName   = if ($fgProduct) { $fgProduct } else { $null }
    foregroundWindowTitle   = if ($fgTitle) { $fgTitle } else { $null }
    foregroundPageUrl       = if ($fgUrl) { $fgUrl } else { $null }
  }
}

function ConvertTo-ForegroundJson {
  param($Payload)
  if (-not $Payload) {
    return "{`"error`":`"read`"}"
  }
  $Payload | ConvertTo-Json -Compress -Depth 4
}
