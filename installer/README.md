# Windows desktop installer

The Windows desktop application has exactly one installer:

- `LocalReel-Setup-<version>-windows-x64.exe` — built by
  `scripts/build-desktop-setup.ps1` from `installer/localreel-desktop.iss`
  (Inno Setup 6.7.4) and the verified release payload in `build/desktop-v1`.

It is per-user (`PrivilegesRequired=lowest`), defaults to
`%LOCALAPPDATA%\Programs\LocalReel`, and installs the stable launcher,
maintenance component and one release payload (`desktop\LocalReel.exe`,
`desktop\resources\server\localreel.exe`, FFmpeg and licences). The installer
itself performs no network access and the desktop shortcut is opt-in.

The independent Windows server deployment is a separate portable zip produced
by `scripts/compose.ps1`; it does not carry the Electron desktop.

## Lifecycle contract

- Install extracts the stable files and the immutable release payload, then
  invokes `maintenance\localreel-maintenance.exe apply`.
- Repair/update always verifies the release manifest/digests and keeps the
  previous active release for recovery.
- The uninstaller invokes the maintenance uninstall entry for owned files and
  empty directories only. It always keeps personal data; clearing data is a
  separate, explicitly confirmed action inside the app.
- Old `localreel-<version>-x64.msi`, the 0.5.x `setup.exe`, WiX authoring and the
  old `fix-config-msi.ps1` helper are historical migration inputs only. Their
  build chain has been removed from this repository; the current release path
  never produces or applies an MSI.
- `installer/remove-data.ps1` and `scripts/test-remove-data.ps1` are retained
  only as historical guard tests for opt-in data removal; the new uninstaller
  does not call them.

## Build

```powershell
# from the product checkout, with localreel-core/localreel-web as siblings
.\scripts\build-desktop-setup.ps1 -Version 0.5.29
```

The script builds the web UI, Core, lifecycle binaries and Electron payload,
stages `desktop-v1/release`, packages the release payload, then compiles the
single Setup with Inno Setup and writes `build-info.json`/`release-manifest.json`
next to the artifact. `scripts/make-desktop-update-v2.py` records that final
Setup's size/digest in the signed update manifest; it never uploads or publishes.
