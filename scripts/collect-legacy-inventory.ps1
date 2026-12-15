# Read-only legacy inventory collector for an isolated Windows VM.
# It never runs an installer, an uninstaller, a service command or a cleanup.
# Feed the JSON to: localreel-maintenance classify-legacy --inventory <file>
param(
    [Parameter(Mandatory = $true)][string]$OutputPath,
    [string]$NewRoot = (Join-Path $env:LOCALAPPDATA 'Programs\LocalReel'),
    [string]$DataRoot = (Join-Path $env:LOCALAPPDATA 'LocalReel')
)

$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Get-Reparse([string]$Path) {
    try {
        $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
        return [bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint)
    } catch {
        return $false
    }
}

$entries = @()
$uninstallRoots = @(
    @{ Hive = 'HKCU'; Path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' },
    @{ Hive = 'HKLM'; Path = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall' },
    @{ Hive = 'HKLM'; Path = 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' }
)
$installPaths = New-Object System.Collections.Generic.HashSet[string] ([StringComparer]::OrdinalIgnoreCase)
foreach ($root in $uninstallRoots) {
    if (-not (Test-Path -LiteralPath $root.Path)) { continue }
    foreach ($key in Get-ChildItem -LiteralPath $root.Path -ErrorAction SilentlyContinue) {
        $props = Get-ItemProperty -LiteralPath $key.PSPath -ErrorAction SilentlyContinue
        if (-not $props) { continue }
        $name = [string]$props.DisplayName
        $publisher = [string]$props.Publisher
        if ($name -notmatch 'LocalReel' -and $publisher -notmatch 'LocalReel') { continue }
        $location = [string]$props.InstallLocation
        if (-not $location -and $props.UninstallString -match 'MsiExec\.exe.*?(\{[0-9A-Fa-f-]+\})') {
            $location = ''
        }
        $scope = if ($root.Hive -eq 'HKCU') { 'user' } else { 'machine' }
        if ($location) { [void]$installPaths.Add($location) }
        $entries += [ordered]@{
            product_name = $name
            product_version = [string]$props.DisplayVersion
            product_code = $key.PSChildName
            upgrade_code = ''
            scope = $scope
            uninstall_string = [string]$props.UninstallString
            install_location = $location
            display_icon = [string]$props.DisplayIcon
        }
    }
}

$installDirs = @()
foreach ($location in $installPaths) {
    $exists = Test-Path -LiteralPath $location -PathType Container
    $files = @()
    $owner = $false
    if ($exists) {
        $probes = @(
            'localreel.exe',
            'localreel-desktop.exe',
            'localreel-setup.exe',
            'desktop\LocalReel.exe'
        )
        foreach ($relative in $probes) {
            $full = Join-Path $location $relative
            if (Test-Path -LiteralPath $full -PathType Leaf) {
                $files += ($relative -replace '\\', '/')
            }
        }
        $server = Join-Path $location 'localreel.exe'
        if (Test-Path -LiteralPath $server -PathType Leaf) {
            $version = (Get-Item -LiteralPath $server).VersionInfo
            if ($version.ProductName -match 'LocalReel' -or $version.CompanyName -match 'LocalReel') {
                $owner = $true
            }
        }
    }
    $installDirs += [ordered]@{
        path = $location
        exists = [bool]$exists
        is_reparse = [bool](Get-Reparse $location)
        files = @($files)
        owner_verified = [bool]$owner
        self_setup_verified = $false
    }
}

$dataRoots = @()
if (Test-Path -LiteralPath $DataRoot) {
    $db = Join-Path $DataRoot 'localreel.db'
    $profiles = @()
    $profileDir = Join-Path $DataRoot 'profiles'
    if (Test-Path -LiteralPath $profileDir) {
        $profiles = @(Get-ChildItem -LiteralPath $profileDir -Directory -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
    }
    $dataRoots += [ordered]@{
        path = $DataRoot
        exists = $true
        is_reparse = [bool](Get-Reparse $DataRoot)
        database_present = [bool](Test-Path -LiteralPath $db -PathType Leaf)
        database_bytes = if (Test-Path -LiteralPath $db -PathType Leaf) { (Get-Item -LiteralPath $db).Length } else { 0 }
        profiles = @($profiles)
    }
}

$services = @()
foreach ($service in @(Get-CimInstance Win32_Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'LocalReel' -or $_.DisplayName -match 'LocalReel' -or $_.PathName -match 'LocalReel' })) {
    $services += [ordered]@{
        name = [string]$service.Name
        display_name = [string]$service.DisplayName
        binary_path = [string]$service.PathName
        running = ([string]$service.State -eq 'Running')
    }
}

$running = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^(LocalReel|localreel)$' } | Select-Object -ExpandProperty ProcessName -Unique)

$newIdentity = $null
$identityPath = Join-Path $NewRoot 'state\identity.json'
if (Test-Path -LiteralPath $identityPath -PathType Leaf) {
    try { $newIdentity = Get-Content -LiteralPath $identityPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $newIdentity = $null }
}

$inventory = [ordered]@{
    new_identity = $newIdentity
    uninstall_entries = @($entries)
    install_dirs = @($installDirs)
    data_roots = @($dataRoots)
    services = @($services)
    running_processes = @($running)
    markers = @()
}
$inventory | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $OutputPath -Encoding UTF8
Write-Host "read-only inventory written to $OutputPath"
