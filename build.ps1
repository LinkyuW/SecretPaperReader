param(
    [string]$VendorRoot = (Join-Path $PSScriptRoot '.vendor'),
    [string]$BuildRoot = (Join-Path $PSScriptRoot '.build'),
    [string]$Destination = (Join-Path $PSScriptRoot 'dist'),
    [switch]$SmokeTest
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
New-Item -ItemType Directory -Path $VendorRoot, $BuildRoot, $Destination -Force | Out-Null
$VendorRoot = (Resolve-Path -LiteralPath $VendorRoot).Path
$BuildRoot = (Resolve-Path -LiteralPath $BuildRoot).Path
$Destination = (Resolve-Path -LiteralPath $Destination).Path

& node (Join-Path $PSScriptRoot 'fetch-vendor.mjs') $VendorRoot
if ($LASTEXITCODE -ne 0) { throw 'Dependency download failed.' }
$PdfRoot = Join-Path $VendorRoot 'pdfjs\package'
if (!(Test-Path -LiteralPath (Join-Path $PdfRoot 'build\pdf.worker.mjs'))) {
    New-Item -ItemType Directory -Path (Join-Path $VendorRoot 'pdfjs') -Force | Out-Null
    & tar.exe -xf (Join-Path $VendorRoot 'pdfjs.tgz') -C (Join-Path $VendorRoot 'pdfjs')
    if ($LASTEXITCODE -ne 0) { throw 'PDF.js unpacking failed.' }
}
$KatexRoot = Join-Path $VendorRoot 'katex\package'
if (!(Test-Path -LiteralPath (Join-Path $KatexRoot 'dist\katex.mjs'))) {
    New-Item -ItemType Directory -Path (Join-Path $VendorRoot 'katex') -Force | Out-Null
    & tar.exe -xf (Join-Path $VendorRoot 'katex.tgz') -C (Join-Path $VendorRoot 'katex')
    if ($LASTEXITCODE -ne 0) { throw 'KaTeX unpacking failed.' }
}
$WebViewRoot = Join-Path $VendorRoot 'webview2'
if (!(Test-Path -LiteralPath (Join-Path $WebViewRoot 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'))) {
    Expand-Archive -LiteralPath (Join-Path $VendorRoot 'webview2.zip') -DestinationPath $WebViewRoot -Force
}

& node (Join-Path $PSScriptRoot 'create-sample.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Sample generation failed.' }

$Package = Join-Path $BuildRoot 'package'
$Web = Join-Path $Package 'web'
$Pdf = Join-Path $Web 'pdfjs'
$Fonts = Join-Path $Web 'fonts'
$Katex = Join-Path $Web 'katex'
New-Item -ItemType Directory -Path $Package, $Web, $Pdf, $Fonts, $Katex, (Join-Path $Katex 'fonts') -Force | Out-Null
foreach ($name in @('index.html', 'style.css', 'reader.mjs', 'layout.mjs', 'glyph-repair.mjs', 'inline-math.mjs', 'translation.mjs', 'translation-service.mjs', 'paper-translation.mjs', 'paper-cache.mjs', 'appearance.mjs', 'highlights.mjs', 'mineru.mjs', 'reading-position.mjs', 'sample.pdf')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "web\$name") -Destination $Web -Force
}
foreach ($name in @('pdf.mjs', 'pdf.worker.mjs')) {
    Copy-Item -LiteralPath (Join-Path $PdfRoot "build\$name") -Destination $Pdf -Force
}
foreach ($name in @('cmaps', 'iccs', 'standard_fonts', 'wasm', 'LICENSE')) {
    Copy-Item -LiteralPath (Join-Path $PdfRoot $name) -Destination $Pdf -Recurse -Force
}
foreach ($name in @('katex.mjs', 'katex.min.css')) {
    Copy-Item -LiteralPath (Join-Path $KatexRoot "dist\$name") -Destination $Katex -Force
}
Get-ChildItem -LiteralPath (Join-Path $KatexRoot 'dist\fonts') -Filter '*.woff2' -File |
    Copy-Item -Destination (Join-Path $Katex 'fonts') -Force
Copy-Item -LiteralPath (Join-Path $KatexRoot 'LICENSE') -Destination $Katex -Force
foreach ($name in @('crimson-text.woff2', 'crimson-text-semibold.woff2', 'crimson-text-license.txt',
    'source-sans.woff2', 'source-sans-semibold.woff2', 'source-sans-license.txt')) {
    Copy-Item -LiteralPath (Join-Path $VendorRoot $name) -Destination $Fonts -Force
}
$References = Join-Path $WebViewRoot 'lib\net462'
foreach ($name in @('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll')) {
    Copy-Item -LiteralPath (Join-Path $References $name) -Destination $Package -Force
}
Copy-Item -LiteralPath (Join-Path $WebViewRoot 'LICENSE.txt') -Destination (Join-Path $Package 'WebView2-LICENSE.txt') -Force
Copy-Item -LiteralPath (Join-Path $WebViewRoot 'NOTICE.txt') -Destination (Join-Path $Package 'WebView2-NOTICE.txt') -Force
foreach ($architecture in @('arm64', 'x64', 'x86')) {
    $target = Join-Path $Package "native\$architecture"
    New-Item -ItemType Directory -Path $target -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $WebViewRoot "runtimes\win-$architecture\native\WebView2Loader.dll") -Destination $target -Force
}

Add-Type -AssemblyName System.Drawing
$IconPath = Join-Path $BuildRoot 'app.ico'
$Bitmap = [System.Drawing.Bitmap]::new(32, 32)
$Graphics = [System.Drawing.Graphics]::FromImage($Bitmap)
$Accent = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(36, 92, 73))
$Highlight = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(178, 220, 195))
$IconFile = $null
$Icon = $null
try {
    $Graphics.SmoothingMode = 'AntiAlias'
    $Graphics.FillEllipse($Accent, 0, 0, 32, 32)
    $Graphics.FillRectangle([System.Drawing.Brushes]::White, 8, 6, 16, 20)
    $Graphics.FillRectangle($Highlight, 11, 11, 10, 2)
    $Graphics.FillRectangle($Highlight, 11, 15, 10, 2)
    $Graphics.FillRectangle($Highlight, 11, 19, 7, 2)
    $Icon = [System.Drawing.Icon]::FromHandle($Bitmap.GetHicon())
    $IconFile = [System.IO.File]::Create($IconPath)
    $Icon.Save($IconFile)
} finally {
    if ($IconFile) { $IconFile.Dispose() }
    if ($Icon) { $Icon.Dispose() }
    $Highlight.Dispose()
    $Accent.Dispose()
    $Graphics.Dispose()
    $Bitmap.Dispose()
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$PackageFile = Join-Path $BuildRoot 'reader-package.zip'
if (Test-Path -LiteralPath $PackageFile) { Remove-Item -LiteralPath $PackageFile }
[System.IO.Compression.ZipFile]::CreateFromDirectory($Package, $PackageFile, 'Optimal', $false)

$Compiler = Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $Compiler)) {
    $Compiler = Join-Path $env:windir 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
$ExeName = if ($SmokeTest) { 'PaperWindow-smoke.exe' } else { 'PaperWindow.exe' }
$OutputFile = Join-Path $Destination $ExeName
$CompilerArgs = @(
    '/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/codepage:65001',
    "/out:$OutputFile", "/resource:$PackageFile,reader-package.zip", "/win32icon:$IconPath",
    '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll',
    '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', '/reference:System.Web.Extensions.dll',
    '/reference:System.Net.Http.dll', '/reference:System.Security.dll',
    "/reference:$References\Microsoft.Web.WebView2.Core.dll",
    "/reference:$References\Microsoft.Web.WebView2.WinForms.dll",
    (Join-Path $PSScriptRoot 'Program.cs'), (Join-Path $PSScriptRoot 'ReaderWindow.cs'),
    (Join-Path $PSScriptRoot 'ReaderChrome.cs'), (Join-Path $PSScriptRoot 'ScreenColorPicker.cs'),
    (Join-Path $PSScriptRoot 'DesktopColor.cs'), (Join-Path $PSScriptRoot 'AzureTranslator.cs'),
    (Join-Path $PSScriptRoot 'MineruParser.cs'), (Join-Path $PSScriptRoot 'MineruCredentialStore.cs'),
    (Join-Path $PSScriptRoot 'ReaderVisibility.cs')
)
if ($SmokeTest) { $CompilerArgs += '/define:SMOKE_TEST' }
& $Compiler @CompilerArgs
if ($LASTEXITCODE -ne 0) { throw 'Application compilation failed.' }
Write-Output $OutputFile
