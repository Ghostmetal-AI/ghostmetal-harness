[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$AssetsDirectory,
    [Parameter(Mandatory)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null

$assets = @(
    @{ Name = 'brand-dark'; Bg = [Drawing.Color]::FromArgb(17, 17, 17) },
    @{ Name = 'brand-dark-2x'; Bg = [Drawing.Color]::FromArgb(17, 17, 17) },
    @{ Name = 'header-dark'; Bg = [Drawing.Color]::FromArgb(17, 17, 17) },
    @{ Name = 'uninstaller-sidebar'; Bg = [Drawing.Color]::FromArgb(11, 11, 10) }
)

foreach ($entry in $assets) {
    $srcPath = Join-Path $AssetsDirectory "$($entry.Name).png"
    $dstPath = Join-Path $OutputDirectory "$($entry.Name).bmp"
    $image = [Drawing.Image]::FromFile($srcPath)
    try {
        $bitmap = [Drawing.Bitmap]::new($image.Width, $image.Height, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
        try {
            $graphics = [Drawing.Graphics]::FromImage($bitmap)
            try {
                $graphics.Clear($entry.Bg)
                $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::HighQuality
                $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                $graphics.DrawImage($image, 0, 0, $image.Width, $image.Height)
            } finally {
                $graphics.Dispose()
            }
            $bitmap.Save($dstPath, [Drawing.Imaging.ImageFormat]::Bmp)
        } finally {
            $bitmap.Dispose()
        }
    } finally {
        $image.Dispose()
    }
}
