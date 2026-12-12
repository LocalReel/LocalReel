param(
    [string]$Stage,
    [string]$Version,
    [string]$Output,
    [switch]$SkipValidation
)

# Build the per-user MSI from a staged product directory.
#
# One package, two features: "Core" (server, tray, browser UI) is always
# installed, "DesktopShell" (the Electron window) is a checkbox in the wizard and
# can be added or removed later from Apps & Features -> Modify. There is exactly
# one UpgradeCode, so an upgrade is an upgrade and not a product swap.
#
# The wizard is WixUI_Mondo: license, install directory, feature tree, ready,
# finish. Uninstalling goes through the maintenance wizard, where Remove asks
# whether to delete the library (default: keep).
#
# Unattended:
#   msiexec /i localreel-x.y.z-x64.msi /qn                      # both features
#   msiexec /i localreel-x.y.z-x64.msi /qn ADDLOCAL=Core        # server only
#   msiexec /x localreel-x.y.z-x64.msi /qn REMOVE_DATA=1        # delete the library
#
# Requires WiX 5 plus the UI extension:
#   dotnet tool install --global wix --version 5.0.2
#   wix extension add -g WixToolset.UI.wixext/5.0.2

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'native.ps1')

if (-not $Stage) {
    $candidate = Get-ChildItem -LiteralPath (Join-Path $root 'dist') -Directory -Filter 'localreel-*-x64' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    if (-not $candidate) {
        throw 'no staged product found; run scripts\compose.ps1 first or pass -Stage'
    }
    $Stage = $candidate.FullName
}
$exe = Join-Path $Stage 'localreel.exe'
if (-not (Test-Path -LiteralPath $exe)) {
    throw "missing $exe; compose the product first"
}

if (-not $Version) {
    $Version = if ((Split-Path -Leaf $Stage) -match '^localreel-(.+)-x64$') {
        $Matches[1]
    } else {
        throw 'could not infer the version from the stage directory; pass -Version'
    }
}

# WiX 3 sets $env:WIX to its install *directory*, and the v3 executables are
# candle.exe/light.exe, not `wix`. Only accept a real executable so a machine
# with WiX 3 installed still builds through the .NET tool.
function Resolve-Wix {
    $candidates = @()
    if ($env:WIX) {
        $candidates += $env:WIX
        $candidates += (Join-Path $env:WIX 'wix.exe')
    }
    $candidates += (Join-Path $env:USERPROFILE '.dotnet\tools\wix.exe')
    $command = Get-Command wix -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { $candidates += $command.Source }
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf) -and $candidate -match '\.exe$') {
            return $candidate
        }
    }
    throw 'wix.exe not found; install with: dotnet tool install --global wix --version 5.0.2'
}

$wix = Resolve-Wix

$extension = 'WixToolset.UI.wixext'
# `wix extension list` writes its table to stderr; with the preference at Stop
# and the caller capturing output, that used to abort the script.
$installed = Invoke-Native -Label 'wix extension list' -Capture {
    & $wix extension list -g
}
if ($installed -notmatch [regex]::Escape($extension)) {
    $wixVersion = (Invoke-Native -Label 'wix --version' -Capture { & $wix --version }) -replace '\+.*$', ''
    Write-Host "installing $extension/$wixVersion ..."
    Invoke-Native -Label "wix extension add $extension" {
        & $wix extension add -g "$extension/$wixVersion"
    }
}

if (-not $Output) {
    $Output = Join-Path $root "dist\localreel-$Version-x64.msi"
}
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Output) | Out-Null
if (Test-Path -LiteralPath $Output) { Remove-Item -LiteralPath $Output -Force }

$licenseRtf = Join-Path $root 'installer\license.rtf'
$icon = Join-Path $root 'installer\localreel.ico'
if (-not (Test-Path -LiteralPath $icon)) {
    throw "missing $icon"
}
if (-not (Test-Path -LiteralPath (Join-Path $root 'installer\remove-data.ps1'))) {
    throw 'missing installer\remove-data.ps1 (the uninstall helper)'
}

# Optional ffmpeg payload: generate components only for files that were staged,
# so a package without bundled ffmpeg still builds an empty group.
$ffmpegWxs = Join-Path ([System.IO.Path]::GetTempPath()) ("localreel-ffmpeg-" + [guid]::NewGuid().ToString('N') + ".wxs")
$builder = New-Object System.Text.StringBuilder
[void]$builder.AppendLine('<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs">')
[void]$builder.AppendLine('  <Fragment>')
[void]$builder.AppendLine('    <ComponentGroup Id="FfmpegComponents">')
$ffmpegFiles = @(
    @{ Id = 'FfmpegExe'; Directory = 'FfmpegBinFolder'; Path = 'ffmpeg\bin\ffmpeg.exe' },
    @{ Id = 'FfprobeExe'; Directory = 'FfmpegBinFolder'; Path = 'ffmpeg\bin\ffprobe.exe' },
    @{ Id = 'FfmpegNotice'; Directory = 'FfmpegFolder'; Path = 'ffmpeg\NOTICE.txt' },
    @{ Id = 'FfmpegLicense'; Directory = 'FfmpegFolder'; Path = 'ffmpeg\LICENSE' },
    @{ Id = 'FfmpegReadme'; Directory = 'FfmpegFolder'; Path = 'ffmpeg\README.txt' }
)
foreach ($file in $ffmpegFiles) {
    if (Test-Path -LiteralPath (Join-Path $Stage $file.Path)) {
        [void]$builder.AppendLine(
            ('      <Component Id="{0}" Directory="{1}" Guid="*"><File Id="{0}File" Source="$(var.SourceDir)\{2}" /></Component>' -f $file.Id, $file.Directory, $file.Path)
        )
    }
}
[void]$builder.AppendLine('    </ComponentGroup>')
[void]$builder.AppendLine('  </Fragment>')
[void]$builder.AppendLine('</Wix>')
[System.IO.File]::WriteAllText($ffmpegWxs, $builder.ToString(), (New-Object System.Text.UTF8Encoding($false)))

# Desktop shell payload: harvested as a component group when the stage carries
# one. Without it the DesktopShell feature installs nothing, which keeps a
# component-only build usable.
$desktopDir = Join-Path $Stage 'desktop'
$hasDesktop = Test-Path -LiteralPath (Join-Path $desktopDir 'LocalReel.exe')
$desktopWxs = Join-Path ([System.IO.Path]::GetTempPath()) ("localreel-desktop-" + [guid]::NewGuid().ToString('N') + ".wxs")
if ($hasDesktop) {
    & (Join-Path $PSScriptRoot 'harvest-desktop.ps1') -Root $desktopDir -Out $desktopWxs
    $files = (Get-ChildItem -LiteralPath $desktopDir -Recurse -File).Count
    Write-Host "desktop shell: $files files ride along as the DesktopShell feature"
} else {
    $empty = @'
<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs">
  <Fragment>
    <ComponentGroup Id="DesktopComponents" />
  </Fragment>
</Wix>
'@
    [System.IO.File]::WriteAllText($desktopWxs, $empty, (New-Object System.Text.UTF8Encoding($false)))
    Write-Warning 'no desktop shell staged; the DesktopShell feature will be empty'
}

# The product keeps the UpgradeCode it has always had (the server edition), so
# existing installs upgrade in place; the old desktop product is named separately
# so an upgrade from it removes that entry instead of leaving two.
$upgradeCode = '58A5C330-4BBB-475F-B6D2-58C0699B7551'
$legacyDesktopUpgradeCode = '8F1C5B52-6C3E-4A0D-9A64-0C7B6D2E9F31'

try {
    Invoke-Native -Label 'wix build' {
        & $wix build (Join-Path $root 'installer\localreel.wxs') $ffmpegWxs $desktopWxs `
            -arch x64 `
            -ext $extension `
            -d "SourceDir=$Stage" `
            -d "InstallerDir=$(Join-Path $root 'installer')" `
            -d "Version=$Version" `
            -d "ProductName=LocalReel" `
            -d "UpgradeCode=$upgradeCode" `
            -d "LegacyDesktopUpgradeCode=$legacyDesktopUpgradeCode" `
            -d "LicenseRtf=$licenseRtf" `
            -d "IconFile=$icon" `
            -o $Output
    }
} finally {
    Remove-Item -LiteralPath $ffmpegWxs -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $desktopWxs -Force -ErrorAction SilentlyContinue
}

$info = Get-Item -LiteralPath $Output
Write-Host "MSI: $($info.FullName) ($([math]::Round($info.Length / 1MB, 2)) MiB)"

if (-not $SkipValidation) {
    # Administrative extract proves the payload is complete.
    $extract = Join-Path ([System.IO.Path]::GetTempPath()) ("localreel-msi-" + [guid]::NewGuid())
    New-Item -ItemType Directory -Path $extract | Out-Null
    try {
        $arguments = @('/a', "`"$Output`"", '/qn', "TARGETDIR=`"$extract`"")
        $process = Start-Process -FilePath 'msiexec.exe' -ArgumentList $arguments -Wait -PassThru
        if ($process.ExitCode -ne 0) {
            throw "msiexec administrative extract failed with $($process.ExitCode)"
        }
        foreach ($expected in @('localreel.exe', 'localreel-desktop.exe', 'remove-data.ps1')) {
            $found = Get-ChildItem -LiteralPath $extract -Recurse -Filter $expected -File | Select-Object -First 1
            if (-not $found) { throw "administrative extract did not produce $expected" }
        }
        Write-Host 'extract check: localreel.exe, localreel-desktop.exe, remove-data.ps1'
    } finally {
        Remove-Item -LiteralPath $extract -Recurse -Force -ErrorAction SilentlyContinue
    }

    # The package has to carry the shape the plan promises, not just files:
    # two features, the one upgrade code, the opt-in property and the uninstall
    # question. Reading the tables is the cheapest way to prove that.
    $installer = New-Object -ComObject WindowsInstaller.Installer
    $database = $installer.OpenDatabase($Output, 0)

    function Query-One {
        param($Database, [string]$sql)
        $view = $Database.OpenView($sql)
        $view.Execute()
        $row = $view.Fetch()
        $view.Close()
        return $row
    }

    $features = @()
    $view = $database.OpenView("SELECT ``Feature`` FROM ``Feature``")
    $view.Execute()
    while ($row = $view.Fetch()) { $features += $row.StringData(1) }
    $view.Close()
    if (-not ($features -contains 'Core' -and $features -contains 'DesktopShell')) {
        throw "MSI features are [$($features -join ', ')]; expected Core and DesktopShell"
    }

    $dialogs = 0
    $view = $database.OpenView("SELECT ``Dialog`` FROM ``Dialog``")
    $view.Execute()
    while ($row = $view.Fetch()) { $dialogs++ }
    $view.Close()
    if ($dialogs -lt 8) { throw "MSI contains only $dialogs dialogs; expected the WixUI_Mondo wizard" }

    $hasDeleteDialog = $false
    $view = $database.OpenView("SELECT ``Dialog`` FROM ``Dialog`` WHERE ``Dialog``='DeleteDataDlg'")
    $view.Execute()
    if ($view.Fetch()) { $hasDeleteDialog = $true }
    $view.Close()
    if (-not $hasDeleteDialog) { throw 'MSI is missing the uninstall question (DeleteDataDlg)' }

    $view = $database.OpenView("SELECT ``Action`` FROM ``CustomAction`` WHERE ``Action``='RemoveDataFolder'")
    $view.Execute()
    $hasAction = [bool]$view.Fetch()
    $view.Close()
    if (-not $hasAction) { throw 'MSI is missing the RemoveDataFolder action' }

    # Windows Installer keeps its rollback script in <volume>\Config.Msi and
    # picks the volume from ROOTDRIVE, which defaults to the drive with the most
    # free space. This action pins it to the system drive; without it a machine
    # with a large media drive fails every install on a Config.Msi it cannot
    # write (error 1926, "Could not set file security ... Error: 5").
    $root = $database.OpenView("SELECT ``Type``,``Target`` FROM ``CustomAction`` WHERE ``Action``='SetRootDrive'")
    $root.Execute()
    $rootRow = $root.Fetch()
    $root.Close()
    if (-not $rootRow) { throw 'MSI is missing the SetRootDrive action' }
    if ($rootRow.IntegerData(1) -ne 51) { throw "SetRootDrive is type $($rootRow.IntegerData(1)); expected a property set (51)" }
    if ($rootRow.StringData(2) -notmatch 'SystemDrive') { throw "SetRootDrive targets [$($rootRow.StringData(2))]; expected [SystemDrive]" }

    $sequence = $database.OpenView("SELECT ``Sequence`` FROM ``InstallExecuteSequence`` WHERE ``Action``='SetRootDrive'")
    $sequence.Execute()
    $sequenceRow = $sequence.Fetch()
    $sequence.Close()
    if (-not $sequenceRow) { throw 'SetRootDrive is not in the install sequence' }
    if ($sequenceRow.IntegerData(1) -ge 800) {
        throw "SetRootDrive runs at $($sequenceRow.IntegerData(1)); it must run before CostInitialize (800)"
    }

    $upgrade = $database.OpenView("SELECT ``UpgradeCode`` FROM ``Upgrade`` WHERE ``UpgradeCode``='{8F1C5B52-6C3E-4A0D-9A64-0C7B6D2E9F31}'")
    $upgrade.Execute()
    $hasLegacy = [bool]$upgrade.Fetch()
    $upgrade.Close()
    if (-not $hasLegacy) { throw 'MSI does not remove the pre-0.5.9 desktop product on upgrade' }

    Write-Host "structure check: features Core+DesktopShell, $dialogs dialogs, uninstall question, legacy desktop upgrade, ROOTDRIVE pinned"
}
