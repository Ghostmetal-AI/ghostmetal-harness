param([Parameter(Mandatory=$true)][string]$ImagePath, [string]$Language = 'ru', [switch]$Capabilities)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
    $ocrDll = Join-Path $env:SystemRoot 'System32\Windows.Media.Ocr.dll'
    if (-not (Test-Path $ocrDll)) {
        @{ available = $false; error = 'Windows Media OCR runtime is not installed.'; engine = 'windows-media-ocr' } | ConvertTo-Json -Compress
        exit 1
    }
    if ($Capabilities) {
        # Bound the WinRT OCR enumeration in-process so Windows Server SKUs
        # without OCR language packs cannot hang non-interactive sessions.
        $probe = [powershell]::Create()
        $null = $probe.AddScript({
            Add-Type -AssemblyName System.Runtime.WindowsRuntime
            $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
            @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag })
        })
        $async = $probe.BeginInvoke()
        if (-not $async.AsyncWaitHandle.WaitOne(10000)) {
            [Console]::Out.WriteLine((@{ available = $false; error = 'Windows Media OCR capability probe timed out.'; engine = 'windows-media-ocr' } | ConvertTo-Json -Compress))
            [Console]::Out.Flush()
            [Environment]::Exit(1)
        }
        $languages = @($probe.EndInvoke($async))
        if ($probe.HadErrors) { $err = $probe.Streams.Error[0].Exception; $probe.Dispose(); throw $err }
        $probe.Dispose()
        @{ ok = $true; result = @{ available = $true; engine = 'windows-media-ocr'; languages = $languages } } | ConvertTo-Json -Depth 4 -Compress
        exit 0
    }
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
    $languages = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag })
    function Await-Operation($Operation, [Type]$ResultType) {
        $method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
            $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and
            $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
        } | Select-Object -First 1
        $task = $method.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
        $task.GetAwaiter().GetResult()
    }
    $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
    $null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
    $resolved = [System.IO.Path]::GetFullPath($ImagePath)
    $file = Await-Operation ([Windows.Storage.StorageFile]::GetFileFromPathAsync($resolved)) ([Windows.Storage.StorageFile])
    $stream = Await-Operation ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
        $decoder = Await-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Await-Operation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        try {
            $lang = New-Object Windows.Globalization.Language($Language)
            $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
            if ($null -eq $engine) { throw "OCR language '$Language' is not installed. Available: $($languages -join ', ')" }
            if ($bitmap.PixelWidth -gt [Windows.Media.Ocr.OcrEngine]::MaxImageDimension -or $bitmap.PixelHeight -gt [Windows.Media.Ocr.OcrEngine]::MaxImageDimension) { throw 'Image exceeds the Windows OCR maximum dimension; render at a lower DPI.' }
            $result = Await-Operation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            $lines = @($result.Lines | ForEach-Object {
                @{ text = $_.Text; words = @($_.Words | ForEach-Object { @{ text = $_.Text; box = @($_.BoundingRect.X, $_.BoundingRect.Y, $_.BoundingRect.Width, $_.BoundingRect.Height) } }) }
            })
            @{ available = $true; engine = 'windows-media-ocr'; language = $engine.RecognizerLanguage.LanguageTag; text = $result.Text; lines = $lines; width = $bitmap.PixelWidth; height = $bitmap.PixelHeight; confidence = $null; requiresVisualVerification = $true } | ConvertTo-Json -Depth 8 -Compress
        } finally { if ($bitmap) { $bitmap.Dispose() } }
    } finally { if ($stream) { $stream.Dispose() } }
} catch {
    @{ available = $false; error = $_.Exception.Message; engine = 'windows-media-ocr' } | ConvertTo-Json -Compress
    exit 1
}
