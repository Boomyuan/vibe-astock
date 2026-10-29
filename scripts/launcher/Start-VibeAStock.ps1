# Vibe AStock v2 桌面启动器（Windows PowerShell 5.1 兼容）
#
# 分工：VibeAStock.cmd 先用 Show-Cover.ps1 在**当前窗口**画封面（PS 里再开一个 PS
# 会多出一个黑窗口），然后 -FromCmd 调用本脚本；没走 .cmd 直接双击本脚本时，这里自己补画。
#
#   1 封面：半块字符 + ANSI 24 位色（Render-Cover.ps1）
#   2 服务已在跑 → 直接开浏览器
#   3 没跑 → 交给 scripts\start.cmd（它负责端口、健康检查、拉起 API 与界面）
#
# 改动注意：
#   - 不要在这里加 Start-Process 去开新控制台：用户要的是「双击一个新窗口，封面就是封面」。
#   - 关掉这个窗口就该停服务，所以服务在本进程的子进程树里跑（start.ps1 自己管树）。
param(
  [switch]$FromCmd,
  [switch]$Fast,
  [switch]$NoOpen
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$uiPort = 5940
$uiUrl = "http://127.0.0.1:$uiPort"
$coverImage = Join-Path $root 'desktop\public\cover-open.jpg'

# 控制台要能承载 24 位色和方块字符
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { chcp 65001 > $null } catch { }

function Test-Ui {
  $client = $null
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect('127.0.0.1', $uiPort, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne(800)) { return $false }
    $client.EndConnect($iar)
    return $client.Connected
  } catch { return $false } finally { if ($client) { $client.Close() } }
}

function Write-Caption {
  param([string]$Line1 = '', [string]$Line2 = '')
  if ($Line1) { Write-Host ''; Write-Host "  $Line1" -ForegroundColor White }
  if ($Line2) { Write-Host "  $Line2" -ForegroundColor DarkGray }
  Write-Host ''
}

# ---- 1. 封面（.cmd 已经画过就跳过）------------------------------------------
if (-not $FromCmd -and -not $Fast) {
  $show = Join-Path $PSScriptRoot 'Show-Cover.ps1'
  if (Test-Path -LiteralPath $show) {
    & $show -Image $coverImage
  } else {
    Write-Caption 'Vibe AStock v2  ·  A 股短线复盘与跟踪工作台' ('-' * 62)
  }
}

# ---- 2. 已跑着就直接开浏览器 --------------------------------------------------
if (Test-Ui) {
  if (-not $NoOpen) { Start-Process $uiUrl }
  Write-Caption "已在运行 - 已打开 $uiUrl" '（这个窗口可以关掉，服务不受影响）'
  Start-Sleep -Seconds 4
  exit 0
}

# ---- 3. 起服务 ---------------------------------------------------------------
Write-Caption '正在启动本地服务，第一次启动会慢一些。' '请保持这个窗口打开：关掉它服务就停了。'
Set-Location -LiteralPath $root
& (Join-Path $root 'scripts\start.cmd')
$code = $LASTEXITCODE
if ($code -ne 0) {
  Write-Host ''
  Write-Host '  [START FAILED] 把上面的信息复制给助手。' -ForegroundColor Red
  Write-Host ''
  Read-Host '  按回车关闭'
  exit 1
}
Write-Host ''
Write-Host '  服务已停止。' -ForegroundColor DarkGray
Read-Host '  按回车关闭'
exit 0
