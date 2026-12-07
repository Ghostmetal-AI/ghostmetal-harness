param(
  [Parameter(Mandatory=$true)][string]$SnapshotPath,
  [Parameter(Mandatory=$true)][string]$OutputFolder,
  [Parameter(Mandatory=$true)][string]$ExpectedHash
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
# The Desktop can inherit PowerShell 7's PSModulePath while this worker uses
# Windows PowerShell for Office COM. Load that interpreter's own modules.
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1" -ErrorAction Stop
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1" -ErrorAction Stop
$snapshot=(Resolve-Path -LiteralPath $SnapshotPath).Path
if ((Get-FileHash -LiteralPath $snapshot -Algorithm SHA256).Hash.ToLowerInvariant() -ne $ExpectedHash) {throw 'PRESENTATION_SNAPSHOT_CHANGED'}
New-Item -ItemType Directory -Path $OutputFolder -Force | Out-Null
# PowerPoint is a singleton on some installations. Never quit an existing
# application, and only close the uniquely named snapshot opened by this job.
$previous=@(Get-Process -Name POWERPNT -ErrorAction SilentlyContinue | ForEach-Object {$_.Id})
$app=$null; $pres=$null; $opened=$false; $slides=@(); $prevSecurity=$null
try {
  $app=New-Object -ComObject PowerPoint.Application
  # Force-disable VBA macros and ActiveX controls (msoAutomationSecurityForceDisable = 3),
  # preserving any existing PowerPoint session's setting to restore in finally.
  if ($previous.Count -gt 0) { try { $prevSecurity=$app.AutomationSecurity } catch {} }
  $app.AutomationSecurity=3
  $existing=@(); foreach($p in $app.Presentations){$existing+= [string]$p.FullName}
  if ($existing -contains $snapshot) {throw 'SNAPSHOT_ALREADY_OPEN'}
  $pres=$app.Presentations.Open($snapshot,-1,0,0)
  $opened=$true
  $width=[double]$pres.PageSetup.SlideWidth
  $height=[double]$pres.PageSetup.SlideHeight
  $pxWidth=1600; $pxHeight=[int][math]::Round($pxWidth*$height/$width)
  function Read-Shapes($collection) {
    $items=@()
    foreach($shape in $collection) {
      $text=''; $bounds=$null
      if($shape.HasTextFrame -and $shape.TextFrame.HasText) {
        $text=[string]$shape.TextFrame.TextRange.Text
        try {$tr=$shape.TextFrame2.TextRange; $bounds=@{left=[double]$tr.BoundLeft;top=[double]$tr.BoundTop;width=[double]$tr.BoundWidth;height=[double]$tr.BoundHeight}} catch {}
      }
      $items+=@{id=[int]$shape.Id;name=[string]$shape.Name;type=[int]$shape.Type;rotation=[double]$shape.Rotation;left=[double]$shape.Left;top=[double]$shape.Top;width=[double]$shape.Width;height=[double]$shape.Height;text=$text;text_bounds=$bounds}
      if($shape.Type -eq 6){$items+=@(Read-Shapes $shape.GroupItems)}
    }
    return $items
  }
  foreach($slide in $pres.Slides) {
    $image=Join-Path $OutputFolder ('slide-{0:d3}.png' -f $slide.SlideIndex)
    $slide.Export($image,'PNG',$pxWidth,$pxHeight)
    $slides+=@{slide=[int]$slide.SlideIndex;image=$image;shapes=@(Read-Shapes $slide.Shapes)}
  }
  @{engine='Microsoft PowerPoint';version=[string]$app.Version;width_pt=$width;height_pt=$height;image_width=$pxWidth;image_height=$pxHeight;count=[int]$pres.Slides.Count;source_sha256=$ExpectedHash;slides=$slides} | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath (Join-Path $OutputFolder 'native.json') -Encoding UTF8
} finally {
  if($opened -and $null-ne $pres){$pres.Close()}
  if($null-ne $pres){[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($pres)}
  if($null-ne $app){
    if($previous.Count -gt 0 -and $null-ne $prevSecurity){try{$app.AutomationSecurity=$prevSecurity}catch{}}
    if($previous.Count -eq 0 -and $app.Presentations.Count -eq 0){$app.Quit()}
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app)
  }
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}
if((Get-FileHash -LiteralPath $snapshot -Algorithm SHA256).Hash.ToLowerInvariant() -ne $ExpectedHash){throw 'PRESENTATION_SNAPSHOT_CHANGED'}
