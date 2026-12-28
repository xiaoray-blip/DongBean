$ErrorActionPreference = 'SilentlyContinue'

$OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir 'foreground-read.ps1')

$fgPayload = Read-ForegroundPayload
$fg = $fgPayload.foregroundProcess
$fgPath = $fgPayload.foregroundExePath
$fgProduct = $fgPayload.foregroundProductName
$fgTitle = $fgPayload.foregroundWindowTitle

$os = Get-CimInstance Win32_OperatingSystem
$cpus = @(Get-CimInstance Win32_Processor)
$cpu = $cpus[0]
$cs = Get-CimInstance Win32_ComputerSystem
$cores = 0
foreach ($c in $cpus) { $cores += [int]$c.NumberOfLogicalProcessors }

$upSec = 0
if ($os -and $os.LastBootUpTime) {
  try {
    $bootDt = $os.LastBootUpTime
    if (-not ($bootDt -is [datetime])) { $bootDt = [datetime]$bootDt }
    $upSec = [int][math]::Floor(((Get-Date) - $bootDt).TotalSeconds)
    if ($upSec -lt 0) { $upSec = 0 }
  } catch {}
}

$batteryPercent = $null
$powerLineStatus = $null
try {
  Add-Type -AssemblyName System.Windows.Forms
  $ps = [System.Windows.Forms.SystemInformation]::PowerStatus
  $pct = $ps.BatteryLifePercent
  if ($pct -ge 0 -and $pct -le 100) { $batteryPercent = [int]$pct }
  $pls = $ps.PowerLineStatus.ToString()
  if ($pls) { $powerLineStatus = $pls }
} catch {}

$videoAdapterName = $null
try {
  $vg = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -and $_.Name -notmatch 'Microsoft Basic Render Driver' } |
    Select-Object -First 1)
  if ($vg -and $vg.Count -gt 0 -and $vg[0].Name) {
    $videoAdapterName = [string]$vg[0].Name.Trim()
  }
} catch {}

$obj = [ordered]@{
  foregroundProcess       = if ($fg) { $fg } else { $null }
  foregroundExePath       = if ($fgPath) { $fgPath } else { $null }
  foregroundProductName   = if ($fgProduct) { $fgProduct } else { $null }
  foregroundWindowTitle   = if ($fgTitle) { $fgTitle } else { $null }
  foregroundPageUrl       = if ($fgPayload.foregroundPageUrl) { $fgPayload.foregroundPageUrl } else { $null }
  osCaption               = if ($os) { $os.Caption } else { "" }
  osBuild                 = if ($os) { [string]$os.BuildNumber } else { "" }
  cpuModel                = if ($cpu) { $cpu.Name.Trim() } else { "" }
  logicalProcessors       = [int]$cores
  totalMemoryMb           = if ($cs -and $cs.TotalPhysicalMemory) { [int]([math]::Round($cs.TotalPhysicalMemory / 1MB)) } else { 0 }
  locale                  = (Get-Culture).Name
  sessionUptimeSeconds    = [int]$upSec
  batteryPercent          = $batteryPercent
  powerLineStatus         = $powerLineStatus
  videoAdapterName        = if ($videoAdapterName) { $videoAdapterName } else { $null }
}

$obj | ConvertTo-Json -Compress -Depth 4
