param(
    [string]$DataDir,
    [string]$InstallDir
)

# Deleting the library during an uninstall.
#
# Only ever called when the user ticked "also delete the library" in the
# uninstall wizard; the MSI passes the folder it recorded at install time. The
# rules are deliberately conservative, because getting this wrong destroys
# something that cannot be downloaded again:
#
#   * only the entries LocalReel itself created are removed (known names), never
#     the folder's arbitrary contents and never its parent;
#   * a missing database marker means "this is not a LocalReel data folder" and
#     nothing is touched (exit 2);
#   * a reparse point, a drive root, a shallow path or the program folder itself
#     is refused (exit 3);
#   * the uninstaller treats any failure as non-fatal, so a refusal never blocks
#     removing the program.
#
# Exit codes: 0 removed or nothing to do, 2 not a data folder, 3 refused path,
# 4 unexpected failure.

$ErrorActionPreference = 'Stop'

function Note([string]$message) {
    Write-Output "localreel uninstall: $message"
}

# Files the server owns in the data folder.
$files = @(
    'localreel.db',
    'localreel.db-shm',
    'localreel.db-wal',
    'localreel.db-journal',
    'localreel.toml',
    'localreel.toml.bak'
)

# Directories the server owns. Everything else in the folder is left alone.
$directories = @('thumbnails', 'transcodes', 'hls', 'previews', 'cache')

function Test-UnderPath {
    param([string]$Child, [string]$Parent)
    if ([string]::IsNullOrWhiteSpace($Parent)) { return $false }
    $parentFull = [System.IO.Path]::GetFullPath($Parent).TrimEnd('\')
    return $Child.StartsWith($parentFull + '\', [System.StringComparison]::OrdinalIgnoreCase)
}

try {
    if ([string]::IsNullOrWhiteSpace($DataDir)) {
        Note 'no data folder was recorded; nothing to delete'
        exit 0
    }

    $path = [System.IO.Path]::GetFullPath($DataDir.TrimEnd('\'))

    if (-not (Test-Path -LiteralPath $path -PathType Container)) {
        Note "data folder $path does not exist; nothing to delete"
        exit 0
    }

    if ($path -notmatch '^[A-Za-z]:\\') {
        Note "refusing a relative or UNC path: $path"
        exit 3
    }
    if (($path.TrimEnd('\') -split '\\').Count -lt 3) {
        Note "refusing a shallow path: $path"
        exit 3
    }

    $folder = Get-Item -LiteralPath $path -Force
    if ($folder.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
        Note "refusing a reparse point: $path"
        exit 3
    }

    $install = if ([string]::IsNullOrWhiteSpace($InstallDir)) { $null } else {
        [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
    }
    if ($install) {
        if ($path -ieq $install) {
            Note 'refusing to delete the program folder'
            exit 3
        }
        if (Test-UnderPath -Child $path -Parent $install) {
            Note "refusing a path inside the program folder: $path"
            exit 3
        }
        if (Test-UnderPath -Child $install -Parent $path) {
            Note "refusing a path that contains the program folder: $path"
            exit 3
        }
    }

    # The database is the proof that this folder really is LocalReel's data and
    # not, say, a folder the user pointed -DataDir at by hand.
    if (-not (Test-Path -LiteralPath (Join-Path $path 'localreel.db') -PathType Leaf)) {
        Note "no localreel.db in $path; leaving it alone"
        exit 2
    }

    $removed = 0
    foreach ($name in $files) {
        $target = Join-Path $path $name
        if (Test-Path -LiteralPath $target) {
            Remove-Item -LiteralPath $target -Force
            $removed += 1
        }
    }
    foreach ($name in $directories) {
        $target = Join-Path $path $name
        if (-not (Test-Path -LiteralPath $target -PathType Container)) { continue }
        $child = Get-Item -LiteralPath $target -Force
        if ($child.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
            Note "skipping reparse point $target"
            continue
        }
        Remove-Item -LiteralPath $target -Recurse -Force
        $removed += 1
    }

    # The folder itself goes last, and only when it is empty: a preserved
    # personal file keeps the folder (and with it anything the user added).
    if ((Get-ChildItem -LiteralPath $path -Force | Measure-Object).Count -eq 0) {
        Remove-Item -LiteralPath $path -Force
        Note "removed the library at $path"
    } else {
        Note "removed $removed entries; other files remain, so the folder was kept"
    }
    exit 0
} catch {
    Note "failed: $($_.Exception.Message)"
    exit 4
}
