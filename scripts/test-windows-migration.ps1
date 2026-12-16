param([Parameter(Mandatory)][version]$Version)
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'This test installs and removes real packages. Only disposable GitHub Windows runners are supported.'
}
$root = Join-Path $env:LOCALAPPDATA 'Programs\LocalReel'
$data = Join-Path $env:LOCALAPPDATA 'LocalReel'
$config = Join-Path $env:APPDATA 'LocalReel'
$registry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
$entry = "$registry\{9B4F1E3C-7A2D-4E6B-8C9F-1D2E3F4A5B6C}_is1"
$legacyEntry = "$registry\{6E7B1C2A-9C41-4E3B-8A55-0B0A0F6C1D21}"
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'LocalReel\LocalReel.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'LocalReel.lnk'
foreach ($path in $root,$data,$config,$entry,$legacyEntry,$menu,$desktop,'HKCU:\Software\LocalReel') {
    if (Test-Path -LiteralPath $path) { throw "Refusing a non-clean runner: $path" }
}
if ((Test-Path -LiteralPath $registry) -and (Get-ChildItem $registry | Where-Object { $_.GetValue('DisplayName') -like 'LocalReel*' })) {
    throw 'Existing LocalReel registration'
}
$work = Join-Path $env:RUNNER_TEMP ("lr-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work,$data,$config | Out-Null
$setup = (Resolve-Path "dist\LocalReel-Setup-$Version-windows-x64.exe").Path
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'
function Get-HistoricalInstaller($Tag, $Name, $Digest) {
    $file = Join-Path $work $Name
    Invoke-WebRequest "https://github.com/LocalReel/LocalReel/releases/download/$Tag/$Name" -OutFile $file -MaximumRetryCount 3
    if ((Get-FileHash -LiteralPath $file).Hash -ne $Digest) { throw "Digest mismatch: $Name" }
    return $file
}
function Invoke-Package($File, $Options, $Case, [switch]$Reject) {
    Write-Host "Testing $Case"
    $process = Start-Process -FilePath $File -ArgumentList $Options -WindowStyle Hidden -Wait -PassThru
    if (($process.ExitCode -eq 0) -eq $Reject.IsPresent) {
        if (Test-Path "$work\$Case.log") {
            Select-String -LiteralPath "$work\$Case.log" -Pattern 'Return value 3|Error \d+|^Product:|exception|failure' -Context 5,1 |
                Select-Object -First 8 | ForEach-Object { Write-Host $_.ToString() }
            Get-Content "$work\$Case.log" -Tail 8
        }
        throw "$Case returned $($process.ExitCode)"
    }
}
function Invoke-DesktopSetup($File, $Case, [switch]$Reject, [switch]$Update) {
    $options = @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',"/LOG=`"$work\$Case.log`"")
    if ($File -ne "$root\unins000.exe") { $options += @("/DIR=`"$root`"",'/TASKS=desktopicon,startmenuicon') }
    if ($Update) { $options += '/LRUPDATE=1' }
    Invoke-Package $File $options $Case -Reject:$Reject
}
function Assert-Installed($Expected) {
    $reg = Get-ItemProperty -LiteralPath $entry
    $active = Get-Content "$root\state\active.json" -Raw | ConvertFrom-Json
    if ($reg.DisplayVersion -ne "$Expected" -or $active.current.version -ne "$Expected" -or
        $reg.DisplayIcon -notlike "*$root\LocalReel.exe*" -or !(Test-Path "$root\unins000.exe")) {
        throw "Registration or active version mismatch for $Expected"
    }
    $shell = New-Object -ComObject WScript.Shell
    foreach ($link in $menu,$desktop) {
        if (!(Test-Path $link) -or $shell.CreateShortcut($link).TargetPath -ne "$root\LocalReel.exe") {
            throw "Invalid shortcut: $link"
        }
    }
}
function Assert-Removed {
    foreach ($file in $entry,$menu,$desktop,"$root\LocalReel.exe","$root\state\active.json") {
        if (Test-Path -LiteralPath $file) { throw "Uninstall left $file" }
    }
}
# 0.5.29 fails before installing on hosted Windows (CostInitialize error 1314).
# Use the preceding WiX package for real per-user registration and removal.
$msi = Get-HistoricalInstaller v0.5.28 localreel-0.5.28-x64.msi 0cec44f7f991a95ecbbad861f4f54f9d3c7dac00769bbe693c96218e31fc2fd9
$old = Get-HistoricalInstaller v0.5.9 localreel-0.5.9-x64-desktop-setup.exe 66087341e7e594e65cad0be85e7e3166cc95b2d67efa01fbadb2597e0038d33d
$preview = Get-HistoricalInstaller v0.5.31-preview.1 LocalReel-Setup-0.5.31-windows-x64.exe 2e03243dd7bde5b944a0da09d48dc6c9577801084a9afb3d3419b2464f01dee5
$db = "$data\localreel.db"
python -c "import sqlite3,sys; db=sqlite3.connect(sys.argv[1]); db.executescript('CREATE TABLE progress(media,seconds); INSERT INTO progress VALUES(123,42);'); db.close()" $db
if ($LASTEXITCODE) { throw 'Cannot seed library' }
Set-Content "$config\localreel.toml" "[server]`nport = 39231" -Encoding utf8
Set-Content "$work\original.mp4" 'media sentinel' -Encoding utf8
Expand-Archive -LiteralPath "dist\localreel-$Version-x64.zip" -DestinationPath "$work\standalone"
$server = (Get-ChildItem "$work\standalone" -Recurse -Filter localreel.exe -File | Select-Object -First 1).FullName
if (!$server) { throw 'Independent server missing' }
$keep = @($db,"$config\localreel.toml","$work\original.mp4",$server)
$before = (Get-FileHash -LiteralPath $keep).Hash -join ','
function Assert-Preserved {
    if (((Get-FileHash -LiteralPath $keep).Hash -join ',') -ne $before) { throw 'Protected file changed' }
}
Invoke-Package $old @('/S','/nolaunch',"/D=`"$root`"") 'legacy-exe'
if (!(Test-Path $legacyEntry)) { throw 'Old EXE registration missing' }
Invoke-DesktopSetup $setup 'refuse-legacy-exe' -Reject
Invoke-Package $old @('/S','/uninstall',"/D=`"$root`"") 'remove-legacy-exe'
if (Test-Path $legacyEntry) { throw 'Legacy registration still present' }
Assert-Preserved
Invoke-Package msiexec.exe @('/i',"`"$msi`"",'/qn','/norestart',"INSTALLFOLDER=`"$root`"","/l*v `"$work\legacy-msi.log`"") 'legacy-msi'
if (!(Test-Path "$root\localreel.exe")) { throw 'MSI did not install in the expected directory' }
Invoke-DesktopSetup $setup 'refuse-legacy-msi' -Reject
Invoke-Package msiexec.exe @('/x',"`"$msi`"",'/qn','/norestart',"/l*v `"$work\remove-msi.log`"") 'remove-msi'
Assert-Preserved
if (Test-Path $root) {
    if (Get-ChildItem -LiteralPath $root -Force) {
        # Preserve legacy leftovers and use a fresh installation directory.
        $root = Join-Path $work 'Desktop'
    }
}
Invoke-DesktopSetup $setup 'fresh'
Assert-Installed $Version
$backupTool = "$root\maintenance\desktop-backup.ps1"
if (Test-Path -LiteralPath $backupTool) {
    New-Item -ItemType Directory -Path "$data\extensions\test" -Force | Out-Null
    Set-Content "$data\extensions\test\settings.json" '{"enabled":false}' -Encoding utf8
    & $backupTool -Mode Backup -Source $data -Destination "$work\backup" -Config "$config\localreel.toml"
    & $backupTool -Mode Restore -Source "$work\backup" -Destination "$work\restored"
    python -c "import sqlite3,sys; db=sqlite3.connect(sys.argv[1]); assert db.execute('SELECT * FROM progress').fetchall()==[(123,42)]" "$work\restored\localreel.db"
    if ($LASTEXITCODE) { throw 'Restored progress differs' }
    if ((Get-FileHash "$work\restored\localreel.toml").Hash -ne (Get-FileHash "$config\localreel.toml").Hash -or
        (Get-FileHash "$work\restored\extensions\test\settings.json").Hash -ne (Get-FileHash "$data\extensions\test\settings.json").Hash) {
        throw 'Configuration or workspace differs'
    }
} elseif ($env:GITHUB_REF_TYPE -eq 'tag') { throw 'Missing backup tool in the release installer' }
Invoke-DesktopSetup $setup 'repair'
Assert-Installed $Version
Invoke-DesktopSetup "$root\unins000.exe" 'remove'
Assert-Removed
Assert-Preserved
Invoke-DesktopSetup $preview 'reinstall-preview'
Assert-Installed '0.5.31'
Invoke-DesktopSetup $setup 'upgrade' -Update
Assert-Installed $Version
Invoke-DesktopSetup $preview 'downgrade' -Reject
Assert-Installed $Version
Set-Content "$root\unknown.txt" 'keep'
Invoke-DesktopSetup "$root\unins000.exe" 'final-uninstall'
Assert-Removed
if ((Get-Content "$root\unknown.txt") -ne 'keep') { throw 'User file lost' }
Assert-Preserved
Write-Host 'Registered installation, migration, upgrades and preservation passed.'
