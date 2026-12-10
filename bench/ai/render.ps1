# 問題集（questions.json）の問題を、画面の切り抜きのような画像にする（「画面から」の聞き方を試すため）。
# Windows PowerShell 5.1 で動かす：powershell -NoProfile -ExecutionPolicy Bypass -File bench\ai\render.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $dir 'images'
New-Item -ItemType Directory -Force $out | Out-Null
$qs = Get-Content -Raw -Encoding UTF8 (Join-Path $dir 'questions.json') | ConvertFrom-Json
$font = New-Object Drawing.Font('Yu Gothic UI', 15)
$mono = New-Object Drawing.Font('Consolas', 14)
foreach ($q in $qs) {
  $text = $q.q -replace '```', ''
  $lines = $text -split "`n"
  $h = 40 + 30 * $lines.Count
  $b = New-Object Drawing.Bitmap 820, $h
  $g = [Drawing.Graphics]::FromImage($b)
  $g.TextRenderingHint = [Drawing.Text.TextRenderingHint]::ClearTypeGridFit
  $g.Clear([Drawing.Color]::White)
  $y = 18
  foreach ($l in $lines) {
    $f = if ($q.kind -eq 'code' -and $l -notmatch '[ぁ-んァ-ヶ一-龠]') { $mono } else { $font }
    $g.DrawString($l, $f, [Drawing.Brushes]::Black, (New-Object Drawing.RectangleF 16, $y, 790, 30))
    $y += 30
  }
  $b.Save((Join-Path $out ($q.id + '.png')), [Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $b.Dispose()
}
"$($qs.Count) 枚"
