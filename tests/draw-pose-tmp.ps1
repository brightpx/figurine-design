Add-Type -AssemblyName System.Drawing
$W = 832; $H = 1248
$bmp = New-Object System.Drawing.Bitmap($W, $H)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::Black)

$cx = 416
$joints = @{
  nose      = @($cx, 250)
  neck      = @($cx, 330)
  rShoulder = @(($cx + 90), 350)
  rElbow    = @(($cx + 170), 260)
  rWrist    = @(($cx + 200), 150)
  lShoulder = @(($cx - 90), 350)
  lElbow    = @(($cx - 170), 260)
  lWrist    = @(($cx - 200), 150)
  midHip    = @($cx, 620)
  rHip      = @(($cx + 70), 640)
  rKnee     = @(($cx + 140), 850)
  rAnkle    = @(($cx + 180), 1080)
  lHip      = @(($cx - 70), 640)
  lKnee     = @(($cx - 140), 850)
  lAnkle    = @(($cx - 180), 1080)
}
$limbs = @(
  @('neck', 'rShoulder', 0, 255, 0), @('rShoulder', 'rElbow', 0, 255, 0), @('rElbow', 'rWrist', 0, 255, 0),
  @('neck', 'lShoulder', 255, 128, 0), @('lShoulder', 'lElbow', 255, 128, 0), @('lElbow', 'lWrist', 255, 128, 0),
  @('neck', 'midHip', 255, 0, 0), @('midHip', 'rHip', 0, 255, 255), @('rHip', 'rKnee', 0, 255, 255), @('rKnee', 'rAnkle', 0, 255, 255),
  @('midHip', 'lHip', 255, 255, 0), @('lHip', 'lKnee', 255, 255, 0), @('lKnee', 'lAnkle', 255, 255, 0),
  @('nose', 'neck', 255, 0, 0)
)
foreach ($l in $limbs) {
  $p1 = $joints[$l[0]]; $p2 = $joints[$l[1]]
  $col = [System.Drawing.Color]::FromArgb(255, [int]$l[2], [int]$l[3], [int]$l[4])
  $pen = New-Object System.Drawing.Pen($col, 16)
  $g.DrawLine($pen, [float]$p1[0], [float]$p1[1], [float]$p2[0], [float]$p2[1])
  $pen.Dispose()
}
foreach ($j in $joints.Values) {
  $g.FillEllipse([System.Drawing.Brushes]::White, [float]($j[0] - 12), [float]($j[1] - 12), 24, 24)
}
$g.Dispose()
$out = 'C:\Users\Possawee\figurine-design\data\comfy\input\pose-test.png'
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output ("saved " + $out)
