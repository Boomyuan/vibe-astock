# 在控制台里用半块字符 + ANSI 24 位色画一张图（被 Show-Cover.ps1 调用，也可单独用来看效果）。
#
# 思路：控制台没有图像 API，唯一能在文字窗口里画图的办法是逐格上色。
#   一个字符格 = 宽 1、高 2 个像素，用半块字符 ▀（U+2580）：
#   上半个像素走「前景色」，下半个走「背景色」，于是每一格都是两颗独立的点。
#   整行拼成一条字符串，行内同色相邻像素合并（只重发变化的那一路 SGR），整幅一次写出。
# 缩图是「等比缩小后居中留黑」而不是裁切：窗口窄、行数少的时候，裁切会把人的头切掉，
#   留黑至少整张图都在。取像素用最近邻 —— 只碰 Bitmap.GetPixel，GDI+ 绘图在部分机器上不可用。
param(
  [Parameter(Mandatory = $true)][string]$Image,
  [int]$Cols = 0,
  [int]$Rows = 0
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

if (-not (Test-Path -LiteralPath $Image)) { throw "图不存在：$Image" }

$winW = 110
$winH = 32
try { if ([Console]::WindowWidth -gt 20) { $winW = [Console]::WindowWidth; $winH = [Console]::WindowHeight } } catch { }

$bmp = $null
try {
  $bmp = [System.Drawing.Bitmap]::FromFile((Resolve-Path -LiteralPath $Image).Path)
  $aspect = $bmp.Height / $bmp.Width    # 高/宽

  if (-not $Cols) { $Cols = [Math]::Max(48, $winW - 1) }
  if (-not $Rows) {
    $Rows = [int][Math]::Round($Cols * $aspect / 2)     # 字符格高宽比 ≈ 2:1
    $maxRows = [Math]::Max(10, $winH - 9)               # 下面还要写字标和启动提示
    if ($Rows -gt $maxRows) { $Rows = $maxRows }
  }
  $Cols = [Math]::Max(24, [Math]::Min($Cols, 220))
  $Rows = [Math]::Max(6, [Math]::Min($Rows, 60))

  # 等比装进 列数 x (行数*2) 的格子，居中，四周留黑
  $pixelRows = $Rows * 2
  $scale = [Math]::Min($Cols / $bmp.Width, $pixelRows / $bmp.Height)
  $drawW = [Math]::Max(1, [int][Math]::Round($bmp.Width * $scale))
  $drawH = [Math]::Max(1, [int][Math]::Round($bmp.Height * $scale))
  $offX = [int][Math]::Floor(($Cols - $drawW) / 2)
  $offY = [int][Math]::Floor(($pixelRows - $drawH) / 2)

  $esc = [char]27
  $half = [char]0x2580
  $out = New-Object System.Text.StringBuilder

  for ($y = 0; $y -lt $Rows; $y++) {
    $lastFg = -1
    $lastBg = -1
    $ty = [Math]::Min($bmp.Height - 1, [int](($y * 2 - $offY) * $bmp.Height / [Math]::Max(1, $drawH)))
    $by = [Math]::Min($bmp.Height - 1, [int](($y * 2 + 1 - $offY) * $bmp.Height / [Math]::Max(1, $drawH)))
    $topIn = (($y * 2) -ge $offY) -and (($y * 2) -lt ($offY + $drawH))
    $botIn = (($y * 2 + 1) -ge $offY) -and (($y * 2 + 1) -lt ($offY + $drawH))
    for ($x = 0; $x -lt $Cols; $x++) {
      $px = $x - $offX
      if (-not ($topIn -or $botIn) -or $px -lt 0 -or $px -ge $drawW) {
        [void]$out.Append(' ')
        continue
      }
      $sx = [Math]::Min($bmp.Width - 1, [int]($px * $bmp.Width / [Math]::Max(1, $drawW)))
      if ($topIn) { $t = $bmp.GetPixel($sx, $ty) } else { $t = $null }
      if ($botIn) { $b = $bmp.GetPixel($sx, $by) } else { $b = $null }
      # 压到 4 位（-band 0xF8）：相邻像素更容易撞成同色，转义序列少一大截
      if ($t) { $tr = $t.R -band 0xF8; $tg = $t.G -band 0xF8; $tb = $t.B -band 0xF8 } else { $tr = 0; $tg = 0; $tb = 0 }
      if ($b) { $br = $b.R -band 0xF8; $bg = $b.G -band 0xF8; $bb = $b.B -band 0xF8 } else { $br = 0; $bg = 0; $bb = 0 }
      $fgv = ($tr -shl 16) -bor ($tg -shl 8) -bor $tb
      $bgv = ($br -shl 16) -bor ($bg -shl 8) -bor $bb
      if ($bgv -ne $lastBg) { [void]$out.Append("$esc[48;2;$br;$bg;$bb" + 'm'); $lastBg = $bgv }
      if ($fgv -ne $lastFg) { [void]$out.Append("$esc[38;2;$tr;$tg;$tb" + 'm'); $lastFg = $fgv }
      [void]$out.Append($half)
    }
    [void]$out.Append("$esc[0m")
    if ($y -lt $Rows - 1) { [void]$out.Append("`n") }
  }
} finally {
  if ($bmp) { $bmp.Dispose() }
}

[Console]::Out.Flush()
return $out.ToString()
