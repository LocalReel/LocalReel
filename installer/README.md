# Windows installer

One artifact ships: `localreel-<version>-x64.msi`, built by
`scripts/build-msi.ps1` from the staged product directory. It is a per-user MSI,
so installing and uninstalling never need an administrator.

The self-made `setup.exe` that 0.5.x shipped is gone. It is not a template to
copy from: it reimplemented what Windows Installer already does (its own window,
its own shortcuts, its own uninstall manifest, its own record of what to
delete), which meant every fix had to be made three times and the uninstall
question had three different answers.

## One package, two shapes

| Feature | Contents | Default |
| --- | --- | --- |
| `Core` | `localreel.exe`, the launcher, Start Menu and desktop shortcuts, docs | always installed |
| `DesktopShell` | the Electron window (~240 MB) | installed |

The wizard is `WixUI_Mondo`: welcome, license, install directory, **feature
tree**, confirm, finish. Unticking "Desktop window" installs the server edition —
the same program, opening in the browser with a tray icon. Apps & Features →
Modify changes the choice later without touching the library:

```powershell
msiexec /i localreel-<version>-x64.msi ADDLOCAL=DesktopShell   # add the window
msiexec /i localreel-<version>-x64.msi REMOVE=DesktopShell     # back to browser-only
```

Both shapes are the same product (one `UpgradeCode`), so an upgrade is an
upgrade. The old `LocalReel Desktop` product is named in the upgrade table, so a
machine coming from a 0.5.x desktop install ends up with one entry, not two.

## Uninstall keeps the library

The program lives in `%LOCALAPPDATA%\Programs\LocalReel`; the library, database
and caches live in `%LOCALAPPDATA%\LocalReel`. Windows Installer only removes the
files it installed, so the library survives by construction rather than by a
conservative heuristic.

Uninstalling asks once, on the maintenance wizard's Remove path:

```
[ ] Also delete the library, database and cached media. This cannot be undone.
```

Unticked by default. Silent uninstalls always keep it; opting in from a script
is explicit:

```powershell
msiexec /x localreel-<version>-x64.msi /qn REMOVE_DATA=1
```

`installer/remove-data.ps1` does the deleting and refuses anything it cannot
prove is LocalReel's own data:

| Guard | Result |
| --- | --- |
| no `localreel.db` in the folder | refuses, exit 2 |
| a reparse point / junction | refuses, exit 3 |
| a drive root or a shallow path | refuses, exit 3 |
| the program folder, or a parent of it | refuses, exit 3 |
| any failure | reported, never blocks the uninstall |

It deletes only the names LocalReel creates (`localreel.db*`, `localreel.toml`,
`thumbnails/`, `transcodes/`, `hls/`, `previews/`, `cache/`) and removes the
folder itself only when nothing else is left in it.
`scripts/test-remove-data.ps1` covers every row above.

## Updating

The in-app updater downloads the release MSI, verifies the signed manifest, and
hands the package to `msiexec /i … /qb /norestart` after the server has exited.
An installation from the old `setup.exe` is migrated by the same step: it is
per-user too, so the MSI replaces it in place. See `docs/updating.md`.

## Prerequisites

```powershell
dotnet tool install --global wix --version 5.0.2
wix extension add -g WixToolset.UI.wixext/5.0.2
```

## Build

```powershell
# from the product repository root, after scripts\compose.ps1 staged dist\
.\scripts\build-msi.ps1
# or explicitly
.\scripts\build-msi.ps1 -Stage .\dist\localreel-0.6.0-x64 -Version 0.6.0
```

The script harvests the desktop payload into WiX components
(`scripts/harvest-desktop.ps1`), builds with `wix build`, and then checks the
package rather than trusting the build:

1. `msiexec /a` must extract `localreel.exe`, `localreel-desktop.exe` and
   `remove-data.ps1`;
2. the `Feature` table must contain `Core` and `DesktopShell`;
3. `DeleteDataDlg` and the `RemoveDataFolder` action must exist (a silent
   regression must not ship an uninstall that deletes without asking);
4. the legacy desktop `UpgradeCode` must be present.

## Notes

- The package is per-user: choose a folder you own, not `C:\Program Files`.
  Installing it under `Program Files` makes the updater treat it as machine-wide
  and stop applying updates itself.
- The license page shows a short Apache-2.0 notice; the full text is installed
  as `LICENSE`.
- Artifacts are unsigned until a CA-issued code-signing certificate is
  available (see `docs/signing.md`).