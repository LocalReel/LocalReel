# W2 single-entry desktop build: web UI -> core -> Electron pack -> verified
# release package -> Inno Setup. Produces an unsigned offline test Setup.
# No release, tag, upload or signing is performed by this script.
param(
    [string]$Version,
    [string]$OutputDir,
    [string]$BuildRoot,
    [string]$FfmpegDir,
    [string]$Iscc,
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = Split-Path -Parent $PSScriptRoot
$workspace = Split-Path -Parent $root
. (Join-Path $PSScriptRoot 'native.ps1')

if (-not $Version) {
    $Version = (Get-Content -LiteralPath (Join-Path $root 'components.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
}
if (-not $BuildRoot) { $BuildRoot = Join-Path $root 'build\desktop-v1' }
if (-not $OutputDir) { $OutputDir = Join-Path $workspace 'output\desktop-v1-review\builds\w2' }
$core = Join-Path $workspace 'localreel-core'
$web = Join-Path $workspace 'localreel-web'
$desktop = Join-Path $root 'desktop'
$cargo = if ($env:CARGO) { $env:CARGO } else { Join-Path $env:USERPROFILE '.cargo\bin\cargo.exe' }
$npm = if ($env:NPM) { $env:NPM } else { 'C:\Program Files\nodejs\npm.cmd' }
if (-not (Test-Path -LiteralPath $cargo)) { throw "cargo not found: $cargo" }
if (-not (Test-Path -LiteralPath $npm)) { throw "npm not found: $npm" }

if (-not $Iscc) {
    $candidates = @(
        $env:ISCC,
        (Join-Path $workspace '.tools\InnoSetup6\ISCC.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
        'C:\Program Files (x86)\Inno Setup 6\ISCC.exe'
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) { $Iscc = $candidate; break }
    }
}
if (-not $Iscc -or -not (Test-Path -LiteralPath $Iscc)) {
    throw 'ISCC.exe not found; pass -Iscc or place Inno Setup 6 under .tools\InnoSetup6'
}

if (-not $FfmpegDir) {
    foreach ($candidate in @(
        $env:LOCALREEL_FFMPEG_DIR,
        'C:\ProgramData\chocolatey\lib\ffmpeg-full\tools\ffmpeg\bin',
        'C:\ProgramData\chocolatey\lib\ffmpeg\tools\ffmpeg\bin'
    )) {
        if ($candidate -and (Test-Path -LiteralPath (Join-Path $candidate 'ffmpeg.exe'))) {
            $FfmpegDir = $candidate
            break
        }
    }
}
if (-not $FfmpegDir -or -not (Test-Path -LiteralPath (Join-Path $FfmpegDir 'ffmpeg.exe')) -or
    -not (Test-Path -LiteralPath (Join-Path $FfmpegDir 'ffprobe.exe'))) {
    throw 'bundled ffmpeg.exe/ffprobe.exe not found; pass -FfmpegDir with both binaries'
}

if (-not $SkipBuild) {
    Push-Location -LiteralPath $web
    try {
        Invoke-Native -Label 'web build' { & $npm run build }
    } finally { Pop-Location }

    Push-Location -LiteralPath $core
    try {
        $env:LOCALREEL_WEB_DIR = $web
        Invoke-Native -Label 'core release build' { & $cargo build --locked -p localreel-server --profile release }
        Invoke-Native -Label 'lifecycle release build' { & $cargo build --locked --release -p localreel-lifecycle --bins }
    } finally { Pop-Location }

    $server = Join-Path $core 'target\release\localreel.exe'
    if (-not (Test-Path -LiteralPath $server)) { throw "missing $server" }
    Copy-Item -LiteralPath $server -Destination (Join-Path $desktop 'resources\server\localreel.exe') -Force
    $serverVersion = (Invoke-Native -Label 'server version' -Capture { & $server --version }).Trim()
    if ($serverVersion -ne "localreel $Version") {
        throw "server version mismatch: expected localreel $Version, got $serverVersion"
    }

    Push-Location -LiteralPath $desktop
    try {
        Invoke-Native -Label 'desktop pack' { & $npm run pack }
    } finally { Pop-Location }
}

$serverExe = Join-Path $core 'target\release\localreel.exe'
$maintenanceExe = Join-Path $core 'target\release\localreel-maintenance.exe'
$launcherExe = Join-Path $core 'target\release\localreel-launcher.exe'
$unpacked = Join-Path $desktop 'out\win-unpacked'
foreach ($required in @($serverExe, $maintenanceExe, $launcherExe, (Join-Path $unpacked 'LocalReel.exe'))) {
    if (-not (Test-Path -LiteralPath $required)) { throw "missing build output: $required" }
}
$serverVersion = (Invoke-Native -Label 'server version' -Capture { & $serverExe --version }).Trim()
if ($serverVersion -ne "localreel $Version") {
    throw "server version mismatch: expected localreel $Version, got $serverVersion"
}

New-Item -ItemType Directory -Force -Path $BuildRoot | Out-Null
$payload = Join-Path $BuildRoot 'payload'
$package = Join-Path $BuildRoot 'package'
$stage = Join-Path $BuildRoot 'stage'
foreach ($dir in @($payload, $package, $stage)) {
    if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
}

# 1. Release payload: Electron desktop, bundled Core, FFmpeg, licenses.
$desktopTarget = Join-Path $payload 'desktop'
Copy-Item -LiteralPath $unpacked -Destination $desktopTarget -Recurse
$ffmpegTarget = Join-Path $payload 'ffmpeg'
New-Item -ItemType Directory -Force -Path (Join-Path $ffmpegTarget 'bin') | Out-Null
foreach ($name in @('ffmpeg.exe', 'ffprobe.exe')) {
    Copy-Item -LiteralPath (Join-Path $FfmpegDir $name) -Destination (Join-Path (Join-Path $ffmpegTarget 'bin') $name)
}
$ffmpegRoot = Split-Path -Parent $FfmpegDir
foreach ($name in @('LICENSE', 'LICENSE.txt', 'README.txt', 'COPYING', 'COPYING.GPLv3')) {
    $candidate = Join-Path $ffmpegRoot $name
    if (Test-Path -LiteralPath $candidate) {
        Copy-Item -LiteralPath $candidate -Destination (Join-Path $ffmpegTarget $name)
    }
}
Copy-Item -LiteralPath (Join-Path $root 'LICENSE') -Destination (Join-Path $payload 'LICENSE')
Copy-Item -LiteralPath (Join-Path $root 'README.md') -Destination (Join-Path $payload 'README.md')

# 2. Verified release package with manifest hashes.
Invoke-Native -Label 'lifecycle pack' {
    & $maintenanceExe pack --source $payload --out $package --version $Version --entry 'desktop/LocalReel.exe'
} | ForEach-Object { Write-Host $_ }

# 3. Inno stage: stable entry, stable maintenance binary, installation input
#    package. Inno never writes releases/ itself.
Copy-Item -LiteralPath $launcherExe -Destination (Join-Path $stage 'LocalReel.exe')
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'maintenance') | Out-Null
Copy-Item -LiteralPath $maintenanceExe -Destination (Join-Path $stage 'maintenance\localreel-maintenance.exe')
Copy-Item -LiteralPath $package -Destination (Join-Path $stage 'maintenance\payload') -Recurse

# 4. Compile the user-level offline Setup.
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$license = Join-Path $root 'installer\license.rtf'
$icon = Join-Path $root 'installer\localreel.ico'
$iss = Join-Path $root 'installer\localreel-desktop.iss'
Invoke-Native -Label 'Inno Setup compile' {
    & $Iscc "/DMyAppVersion=$Version" "/DStageDir=$stage" "/DOutputDir=$OutputDir" "/DLicenseFile=$license" "/DSetupIcon=$icon" $iss
}

$setup = Join-Path $OutputDir "LocalReel-Setup-$Version-windows-x64.exe"
if (-not (Test-Path -LiteralPath $setup)) { throw "Setup was not produced: $setup" }
Copy-Item -LiteralPath (Join-Path $package 'release.json') -Destination (Join-Path $OutputDir 'release-manifest.json') -Force
$info = [ordered]@{
    builtAtUtc = (Get-Date).ToUniversalTime().ToString('o')
    version = $Version
    unsigned = $true
    setup = [ordered]@{
        path = $setup
        bytes = (Get-Item -LiteralPath $setup).Length
        sha256 = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    inputs = [ordered]@{
        server = [ordered]@{ bytes = (Get-Item $serverExe).Length; sha256 = (Get-FileHash -LiteralPath $serverExe -Algorithm SHA256).Hash.ToLowerInvariant() }
        maintenance = [ordered]@{ bytes = (Get-Item $maintenanceExe).Length; sha256 = (Get-FileHash -LiteralPath $maintenanceExe -Algorithm SHA256).Hash.ToLowerInvariant() }
        launcher = [ordered]@{ bytes = (Get-Item $launcherExe).Length; sha256 = (Get-FileHash -LiteralPath $launcherExe -Algorithm SHA256).Hash.ToLowerInvariant() }
        desktopExe = [ordered]@{ bytes = (Get-Item (Join-Path $unpacked 'LocalReel.exe')).Length; sha256 = (Get-FileHash -LiteralPath (Join-Path $unpacked 'LocalReel.exe') -Algorithm SHA256).Hash.ToLowerInvariant() }
        releaseManifest = [ordered]@{ bytes = (Get-Item (Join-Path $package 'release.json')).Length; sha256 = (Get-FileHash -LiteralPath (Join-Path $package 'release.json') -Algorithm SHA256).Hash.ToLowerInvariant() }
        ffmpeg = [ordered]@{ sha256 = (Get-FileHash -LiteralPath (Join-Path $ffmpegTarget 'bin\ffmpeg.exe') -Algorithm SHA256).Hash.ToLowerInvariant() }
        ffprobe = [ordered]@{ sha256 = (Get-FileHash -LiteralPath (Join-Path $ffmpegTarget 'bin\ffprobe.exe') -Algorithm SHA256).Hash.ToLowerInvariant() }
    }
}
$info | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 (Join-Path $OutputDir 'build-info.json')
Write-Host "LocalReel Setup: $setup"
Write-Host "SHA-256: $($info.setup.sha256)"
