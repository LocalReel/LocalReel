# Exercises installer/remove-data.ps1 against throwaway folders.
# Run: powershell -NoProfile -File scripts\test-remove-data.ps1
$ErrorActionPreference = 'Stop'
$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$script = Join-Path $PSScriptRoot '..\installer\remove-data.ps1'
$root = Join-Path ([System.IO.Path]::GetTempPath()) ('lr-remove-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null

$failures = 0
function Check([string]$name, [bool]$ok, [string]$detail) {
    if ($ok) { "PASS  $name" } else { $script:failures += 1; "FAIL  $name  $detail" }
}

function New-Library([string]$path) {
    New-Item -ItemType Directory -Path $path -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $path 'localreel.db') -Value 'db'
    Set-Content -LiteralPath (Join-Path $path 'localreel.db-wal') -Value 'wal'
    Set-Content -LiteralPath (Join-Path $path 'localreel.toml') -Value 'cfg'
    foreach ($dir in 'thumbnails','transcodes','hls','previews','cache') {
        New-Item -ItemType Directory -Path (Join-Path $path $dir) -Force | Out-Null
        Set-Content -LiteralPath (Join-Path $path "$dir\one.bin") -Value 'x'
    }
    Set-Content -LiteralPath (Join-Path $path 'notes.txt') -Value 'mine'
}

# 1. opt-in delete removes the database and the caches but keeps personal files
$case = Join-Path $root 'library'
New-Library $case
& $ps -NoProfile -File $script -DataDir $case | Out-Null
$code = $LASTEXITCODE
Check 'deletes db and caches' (-not (Test-Path (Join-Path $case 'localreel.db'))) "exit $code"
Check 'keeps unknown files' (Test-Path (Join-Path $case 'notes.txt')) "exit $code"
Check 'keeps folder with leftovers' (Test-Path $case) "exit $code"
Check 'exit 0 on success' ($code -eq 0) "exit $code"

# 2. a folder without the database is refused and left untouched
$case = Join-Path $root 'not-a-library'
New-Item -ItemType Directory -Path $case | Out-Null
Set-Content -LiteralPath (Join-Path $case 'holiday.jpg') -Value 'photo'
& $ps -NoProfile -File $script -DataDir $case | Out-Null
$code = $LASTEXITCODE
Check 'refuses a folder without localreel.db' ($code -eq 2) "exit $code"
Check 'leaves the refused folder alone' (Test-Path (Join-Path $case 'holiday.jpg')) "exit $code"

# 3. a data folder that is itself a junction is refused
New-Library (Join-Path $root 'real-library')
$case = Join-Path $root 'junction'
New-Item -ItemType Junction -Path $case -Target (Join-Path $root 'real-library') | Out-Null
& $ps -NoProfile -File $script -DataDir $case | Out-Null
$code = $LASTEXITCODE
Check 'refuses a data folder that is a reparse point' ($code -eq 3) "exit $code"
Check 'leaves the junction target intact' (Test-Path (Join-Path $root 'real-library\localreel.db')) "exit $code"

# 4. the program folder and its parents are refused
$case = Join-Path $root 'apps\LocalReel'
New-Library $case
& $ps -NoProfile -File $script -DataDir $case -InstallDir $case | Out-Null
$code = $LASTEXITCODE
Check 'refuses to delete the program folder' ($code -eq 3) "exit $code"
Check 'program folder survives' (Test-Path (Join-Path $case 'localreel.db')) "exit $code"

# 5. no recorded folder is a no-op
& $ps -NoProfile -File $script -DataDir '   ' | Out-Null
$code = $LASTEXITCODE
Check 'no-ops without a recorded folder' ($code -eq 0) "exit $code"

Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
""
if ($failures -gt 0) { "FAILED: $failures"; exit 1 }
"all checks passed"




