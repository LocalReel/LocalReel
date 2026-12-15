# Building LocalReel from source

This repository composes `localreel-core` and `localreel-web`, which are
expected as sibling checkouts:

```
<workspace>/
  LocalReel/       this repository
  localreel-core/
  localreel-web/
```

## Requirements

- Windows 10/11 x64 for the desktop Setup and the independent server zip.
- Node.js 22+ and npm for the web UI and the Electron shell.
- Rust stable; `cargo` can be passed through `$env:CARGO`.
- Inno Setup 6.7.4 (`ISCC.exe`), passed with `-Iscc` or found under
  `.tools/InnoSetup6`, `%LOCALAPPDATA%\Programs\Inno Setup 6` or Program Files.
- FFmpeg + ffprobe for the desktop payload, passed with `-FfmpegDir` or found
  under the common Chocolatey/tool locations. The release job installs FFmpeg
  with Chocolatey on its ephemeral runner.

The Windows MSI/WiX build chain is retired. `scripts/build-msi.ps1`,
`scripts/harvest-desktop.ps1`, `scripts/fix-config-msi.ps1` and
`installer/localreel.wxs` were removed; old MSI files are migration inputs only.

## Build the Windows desktop Setup

```powershell
# once per checkout for the Electron shell and node tooling
npm ci --prefix .\desktop

.\scripts\build-desktop-setup.ps1 -Version 0.5.29
```

Options: `-OutputDir` (default `output/desktop-v1-review/builds/w2`), `-BuildRoot`,
`-FfmpegDir`, `-Iscc`, `-SkipBuild`. The script:

1. builds the web UI (`localreel-web`), Core release binary with embedded UI and
   the lifecycle binaries (`localreel-maintenance`, `localreel-launcher`);
2. runs `npm run pack` for the Electron shell;
3. writes the verified release payload and `release.json` under
   `build/desktop-v1`, then stages the Inno Setup files;
4. compiles the single per-user
   `LocalReel-Setup-<version>-windows-x64.exe` and writes
   `build-info.json`/`release-manifest.json` next to it.

It never signs, tags, uploads or publishes. Use `scripts/make-desktop-update-v2.py`
after the final binary is code-signed to record its length/SHA-256 in a signed
`desktop-update-v2.json`; see `docs/updating.md` and `docs/signing.md`.

## Build the independent server zip

```powershell
.\scripts\compose.ps1
# reuse already-built web/core/electron artifacts:
.\scripts\compose.ps1 -ComponentsDir ..\checkouts -SkipWeb -SkipBuild
```

`compose.ps1` builds/embeds web + Core into `localreel.exe`, stages the portable
Windows server layout (including the `localreel-desktop.exe` tray launcher), and
writes `localreel-<version>-x64.zip` plus `SHA256SUMS.txt`. It does not stage the
Electron desktop and cannot build an MSI. The zip and Setup are separate
lifecycles.

## Tests and release gates

```powershell
# component tests
npm test --prefix ..\localreel-web
npm test --prefix .\desktop
cargo test --manifest-path ..\localreel-core\Cargo.toml -p localreel-lifecycle -p localreel-update

# product-only gates
python scripts\check-release-versions.py --help
python scripts\test-release-gates.py
```

`.github/workflows/release.yml` is the formal Windows release path: it installs
Inno Setup/FFmpeg on the runner, runs `build-desktop-setup.ps1`, builds the
independent server zip, and signs the `desktop-update-v2.json` manifest with the
`UPDATE_SIGNING_KEY` secret. A real tag/publish still requires separate
authorization and signing material. `.github/workflows/smoke.yml` checks the
portable server package; `desktop/README.md` documents the desktop shell.

`installer/remove-data.ps1` and `scripts/test-remove-data.ps1` remain as
historical guard tests for an old opt-in data removal helper; the new desktop
uninstaller never calls them and always keeps personal data.

## Troubleshooting

- **`ISCC.exe not found`** — pass `-Iscc` or install Inno Setup 6.7.4 under
  `.tools/InnoSetup6`.
- **`web dist is missing`** — run without `-SkipWeb`, or build `localreel-web`.
- **binary version mismatch** — rebuild with `-SkipBuild` removed; a stale
  binary is never packaged under a new version.
- **desktop pack missing** — run `npm ci` and `npm run pack` in `desktop/`.
