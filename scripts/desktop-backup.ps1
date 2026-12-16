# Close LocalReel first. Both modes write to a NEW directory only.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Backup','Restore')][string]$Mode,
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$Destination,
    [string]$Config,
    [string]$Maintenance = (Join-Path $PSScriptRoot 'localreel-maintenance.exe')
)
$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false, $true)
$Source = (Get-Item -LiteralPath $Source -Force).FullName
$Destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
$Maintenance = (Get-Item -LiteralPath $Maintenance).FullName
if ($Mode -eq 'Restore' -and $Config) { throw '-Config is for backup only' }
if (Test-Path -LiteralPath $Destination) { throw 'Choose a new destination. Existing data cannot be overwritten.' }
function Assert-PlainPath([string]$Path) {
    while ($Path) {
        $item = Get-Item -LiteralPath $Path -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked path refused: $Path" }
        $Path = Split-Path -LiteralPath $item.FullName
    }
}
Assert-PlainPath $Source
$parent = Split-Path -LiteralPath $Destination
Assert-PlainPath $parent
if ($Destination.StartsWith(($Source.TrimEnd('\') + '\'), [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose a destination outside the source'
}
function Invoke-Maintenance {
    & $Maintenance @args | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "SQLite maintenance failed ($LASTEXITCODE)" }
}
function Copy-PlainTree([string]$From, [string]$To) {
    $item = Get-Item -LiteralPath $From -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked item refused: $From" }
    if (!$item.PSIsContainer) {
        [IO.File]::Copy($From, $To, $false)
        return
    }
    [void][IO.Directory]::CreateDirectory($To)
    foreach ($child in Get-ChildItem -LiteralPath $From -Force) {
        Copy-PlainTree $child.FullName (Join-Path $To $child.Name)
    }
}
function Get-FileInventory([string]$Root) {
    Get-ChildItem -LiteralPath $Root -File -Recurse -Force | Sort-Object FullName | ForEach-Object {
        [ordered]@{ path = $_.FullName.Substring($Root.Length + 1); sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }
    }
}
$stage = Join-Path $parent ('.localreel-' + [guid]::NewGuid().ToString('N'))
New-Item -Path $stage -ItemType Directory | Out-Null
try {
    $backup = $Mode -eq 'Backup'
    $from = if ($backup) { $Source } else { Join-Path $Source 'files' }
    $to = if ($backup) { Join-Path $stage 'files' } else { $stage }
    if ($backup) {
        [void][IO.Directory]::CreateDirectory($to)
        $db = Join-Path $Source 'localreel.db'
        Assert-PlainPath $db
        Invoke-Maintenance backup-db --source $db --out (Join-Path $stage 'database')
    } else {
        Assert-PlainPath $from
        foreach ($item in 'database','database\localreel.db','database\backup-manifest.json','files.json') {
            Assert-PlainPath (Join-Path $Source $item)
        }
        Invoke-Maintenance restore-db --backup (Join-Path $Source 'database') --target (Join-Path $stage 'localreel.db')
    }
    foreach ($name in 'localreel.toml','plugin-verification.key','extensions','plugins','workspaces') {
        $file = Join-Path $from $name
        if ($name -eq 'localreel.toml' -and $Config) {
            $file = (Get-Item -LiteralPath $Config).FullName
            Assert-PlainPath $file
            if (![IO.File]::Exists($file)) { throw 'Expected a configuration file' }
        }
        if (Test-Path -LiteralPath $file) { Copy-PlainTree $file (Join-Path $to $name) }
    }
    $inventory = @(Get-FileInventory $to | Where-Object { $_.path -ne 'localreel.db' })
    if ($backup) {
        [IO.File]::WriteAllText((Join-Path $stage 'files.json'), (ConvertTo-Json -InputObject $inventory -Depth 4), $utf8)
        Invoke-Maintenance verify-backup --dir (Join-Path $stage 'database')
    } else {
        $expected = [IO.File]::ReadAllText((Join-Path $Source 'files.json'), $utf8) | ConvertFrom-Json
        if (@($expected | Where-Object { $null -ne $_ }).Count -ne $inventory.Count) { throw 'File count mismatch' }
        for ($i = 0; $i -lt $inventory.Count; $i++) {
            if ($inventory[$i].path -cne @($expected)[$i].path -or $inventory[$i].sha256 -ne @($expected)[$i].sha256) {
                throw 'Configuration or workspace integrity check failed'
            }
        }
    }
    [IO.Directory]::Move($stage, $Destination)
    Write-Output "Verified $Mode complete: $Destination"
} catch {
    Write-Warning "Incomplete staging directory retained for inspection: $stage"
    throw
}
