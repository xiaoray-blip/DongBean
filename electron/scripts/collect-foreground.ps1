# 仅采集前台窗口（无 WMI），供高频轮询；静态硬件信息由主进程缓存合并。
$ErrorActionPreference = 'SilentlyContinue'
$OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir 'foreground-read.ps1')

$payload = Read-ForegroundPayload
if (-not $payload) {
  '{"error":"read"}'
} else {
  $payload | ConvertTo-Json -Compress -Depth 4
}
