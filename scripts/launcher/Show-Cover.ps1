# 画封面 + 写字标：给 VibeAStock.cmd 在**当前**这个窗口里调用，画完就退。
#
# 为什么单独一个脚本：主体启动逻辑在 PowerShell 里，如果由 .cmd 另起一个 PowerShell
# 去画图，双击时就会冒出两个窗口。所以这里只负责「往当前控制台写像素」，
# 服务仍由 .cmd 交给 start.cmd 拉起。
[CmdletBinding()]
param(
  [string]$Image = '',
  [int]$Cols = 0,
  [int]$Rows = 0
)

$ErrorActionPreference = 'Stop'

try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { chcp 65001 > $null } catch { }

& (Join-Path $PSScriptRoot 'Render-Cover.ps1') -Image $Image -Cols $Cols -Rows $Rows

Write-Host ''
Write-Host '  Vibe AStock v2' -NoNewline -ForegroundColor White
Write-Host '  ·  A 股短线复盘与跟踪工作台' -ForegroundColor DarkGray
Write-Host ('  ' + ('-' * 60)) -ForegroundColor DarkGray
Write-Host ''
