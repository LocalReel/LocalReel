# Compile the real Inno callbacks against tiny disposable releases. This build
# cannot register an application or create links outside the disposable root.
param([string]$EvidenceDir)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$repo = Split-Path -Parent $PSScriptRoot
$workspace = Split-Path -Parent $repo
if (!$EvidenceDir) { $EvidenceDir = Join-Path $workspace 'output\desktop-v1-review\functional' }
$dir = Join-Path ([IO.Path]::GetFullPath($EvidenceDir)) ("run-" + [guid]::NewGuid().ToString('N').Substring(0,10))
$root = Join-Path $dir '本地 视频'
$stage = Join-Path $dir 'stage'
$helper = Join-Path $workspace 'localreel-core\target\release\localreel-maintenance.exe'
$compiler = Join-Path $workspace '.tools\InnoSetup6\ISCC.exe'
$installer = Join-Path $repo 'installer\localreel-desktop.iss'
$results = Join-Path $dir 'results.log'
New-Item -ItemType Directory -Path "$stage\maintenance","$dir\media","$dir\data" -Force | Out-Null
Write-Output $dir
Copy-Item -LiteralPath $helper -Destination "$stage\maintenance\localreel-maintenance.exe"
Copy-Item -LiteralPath "$workspace\localreel-core\target\release\localreel-launcher.exe" -Destination "$stage\LocalReel.exe"
function Assert-Result([bool]$Ok, [string]$Label) {
    if (!$Ok) { throw "FAIL $Label ($dir)" }
    "PASS $Label" | Tee-Object -FilePath $results -Append
}
function Assert-BrandIcon([string]$Exe) {
    $icon = [IO.File]::ReadAllBytes("$repo\installer\localreel.ico")
    $binary = [IO.File]::ReadAllBytes($Exe)
    # A byte-for-byte comparison also catches a generic or outdated brand icon.
    $count = [BitConverter]::ToUInt16($icon, 4)
    Assert-Result ($count -gt 0) 'brand icon contains images'
    for ($i = 0; $i -lt $count; $i++) {
        $entry = 6 + 16 * $i
        $size = [BitConverter]::ToInt32($icon, $entry + 8)
        $offset = [BitConverter]::ToInt32($icon, $entry + 12)
        $found = [LocalReelIconCheck]::Contains($binary, $icon, $offset, $size)
        Assert-Result $found "launcher icon image $i"
    }
}
Add-Type -TypeDefinition @"
using System;
public static class LocalReelIconCheck {
    public static bool Contains(byte[] exe, byte[] icon, int offset, int size) {
        return exe.AsSpan().IndexOf(icon.AsSpan(offset, size)) >= 0;
    }
}
"@
function Invoke-Fixture([string]$Exe, [string]$Label, [bool]$ExpectSuccess, [string]$Extra = '') {
    $argsLine = "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=`"$dir\$Label.log`" $Extra"
    $proc = Start-Process -FilePath $Exe -ArgumentList $argsLine -WindowStyle Hidden -PassThru -Wait
    Assert-Result (($proc.ExitCode -eq 0) -eq $ExpectSuccess) "$Label exit=$($proc.ExitCode)"
}
function Assert-Version([string]$Expected) {
    $current = (Get-Content "$root\state\active.json" -Raw -Encoding UTF8 | ConvertFrom-Json).current
    Assert-Result ($current.version -eq $Expected) "active $Expected"
    Assert-Result ((Get-Content "$root\releases\$($current.release_id)\desktop\LocalReel.exe" -Raw).Trim() -eq $Expected) "payload $Expected"
}
foreach ($v in '1.0.0','1.1.0') {
    $s = "$dir\$v"
    New-Item -ItemType Directory -Path "$s\source\desktop","$s\maintenance" -Force | Out-Null
    Set-Content -LiteralPath "$s\source\desktop\LocalReel.exe" -Value $v -Encoding utf8
    Copy-Item "$stage\LocalReel.exe" $s
    Copy-Item "$stage\maintenance\localreel-maintenance.exe" "$s\maintenance"
    & $helper pack --source "$s\source" --out "$s\maintenance\payload" --version $v --entry 'desktop/LocalReel.exe' | Out-Null
    if ($LASTEXITCODE) { throw 'fixture packaging failed' }
    & $compiler /Q "/DMyAppVersion=$v" "/DStageDir=$s" "/DOutputDir=$dir" "/DFixtureRoot=$root" $installer
    if ($LASTEXITCODE) { throw 'ISCC failed' }
}
$a = "$dir\LocalReel-Setup-1.0.0-windows-x64.exe"
$b = "$dir\LocalReel-Setup-1.1.0-windows-x64.exe"
$uninstall = "$root\unins000.exe"
Set-Content "$dir\media\original.mp4" 'original' -Encoding utf8
Set-Content "$dir\data\library.db" 'database' -Encoding utf8
$before = (Get-FileHash "$dir\media\original.mp4","$dir\data\library.db").Hash -join ','
$storage = "$root-profile\storage-v1.json"
$parent = "$dir\个人 文件"
New-Item -ItemType Directory -Path $parent | Out-Null
Invoke-Fixture $a updateWithoutInstall $false '/LRUPDATE=1'
New-Item -ItemType Directory -Path "$dir\data\LocalReel-Thumbnails" | Out-Null
Invoke-Fixture $a refuseOccupiedCache $false "/LRthumbnails=`"$dir\data`""
Assert-Result (!(Test-Path -LiteralPath $storage)) 'failed setup writes no storage choices'
Invoke-Fixture $a fresh $true "/LRdata=`"$parent`" /LRthumbnails=`"$parent`" /LRtranscodes=`"$parent`""
$locations = Get-Content -LiteralPath $storage -Raw -Encoding UTF8 | ConvertFrom-Json
Assert-Result ($locations.initial -and $locations.pending.data -eq "$parent\LocalReel-Data" -and
    $locations.pending.thumbnails -eq "$parent\LocalReel-Thumbnails" -and
    $locations.pending.transcodes -eq "$parent\LocalReel-Transcodes") 'first install storage choices'
$storageHash = (Get-FileHash -LiteralPath $storage).Hash
Assert-Version '1.0.0'
$shell = New-Object -ComObject WScript.Shell
$legacy = $shell.CreateShortcut("$root\legacy.lnk")
$legacy.TargetPath = "$root\custom.exe"
$legacy.Save()
Invoke-Fixture $a repair $true
Assert-Version '1.0.0'
Assert-Result (Test-Path "$root\legacy.lnk") 'custom shortcut retained'
$legacy.TargetPath = "$root\desktop\LocalReel.exe"
$legacy.Save()
$held = [IO.File]::Open("$root\state\desktop.lock",'OpenOrCreate','ReadWrite','ReadWrite')
try {
    Invoke-Fixture $b busy $false
    Invoke-Fixture $uninstall busyUninstall $false
    Assert-Version '1.0.0'
} finally { $held.Dispose() }
Invoke-Fixture $b upgrade $true '/LRUPDATE=1'
Assert-Result ([bool](Select-String -LiteralPath "$dir\upgrade.log" -SimpleMatch 'Existing installation detected')) 'upgrade detected the existing root'
Assert-Result ((Get-FileHash -LiteralPath $storage).Hash -eq $storageHash) 'repair and upgrade preserve storage choices'
Assert-Version '1.1.0'
Assert-Result (!(Test-Path "$root\legacy.lnk")) 'obsolete link removed'
$link = $shell.CreateShortcut("$root\fixture-menu.lnk")
Assert-Result ($link.TargetPath -eq "$root\LocalReel.exe" -and $link.IconLocation -eq "$root\LocalReel.exe,0") 'stable shortcut icon'
Assert-Result ((Get-Item "$root\LocalReel.exe").VersionInfo.ProductName -eq 'LocalReel') 'launcher product resources'
Assert-BrandIcon "$root\LocalReel.exe"
Invoke-Fixture $a downgrade $false
Assert-Version '1.1.0'
Invoke-Fixture $uninstall refusePurge $false '/REMOVE_DATA=1'
Assert-Version '1.1.0'
Invoke-Fixture $uninstall uninstall $true
Assert-Result ((Get-FileHash -LiteralPath $storage).Hash -eq $storageHash) 'storage choices survive uninstall'
Assert-Result (!(Test-Path "$root\LocalReel.exe") -and !(Test-Path "$root\state\active.json")) 'registration-free removal'
Invoke-Fixture $b reinstall $true
Assert-Version '1.1.0'
Set-Content "$root\unknown.txt" 'keep me' -Encoding utf8
Invoke-Fixture $uninstall removeAgain $true
Assert-Result ((Get-Content "$root\unknown.txt" -Raw).Trim() -eq 'keep me') 'unknown file retained'
New-Item -ItemType Directory -Path "$root\state" -Force | Out-Null
Invoke-Fixture $b unknownRoot $false
Assert-Result (!(Test-Path "$root\state\desktop.lock")) 'refused unknown root before creating a desktop lock'
Assert-Result ((Get-Content "$root\unknown.txt" -Raw).Trim() -eq 'keep me') 'refusal preserved unknown file'
Assert-Result (((Get-FileHash "$dir\media\original.mp4","$dir\data\library.db").Hash -join ',') -eq $before) 'media and library unchanged'

# A separate fresh installation with no custom locations keeps the defaults.
$defaultRoot = Join-Path $dir 'defaults'
& $compiler /Q "/DMyAppVersion=1.0.0" "/DStageDir=$dir\1.0.0" "/DOutputDir=$dir" "/DFixtureRoot=$defaultRoot" $installer
if ($LASTEXITCODE) { throw 'ISCC failed' }
Invoke-Fixture $a defaults $true
Assert-Result (!(Test-Path -LiteralPath "$defaultRoot-profile\storage-v1.json")) 'default locations require no override'
Invoke-Fixture "$defaultRoot\unins000.exe" removeDefaults $true
