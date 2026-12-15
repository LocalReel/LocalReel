# Packaging the product

This repository is the only place that produces distributable artifacts. The
components (`localreel-core`, `localreel-web`) never build installers or release
zips; they are consumed here.

## Current Windows artifacts

- **Desktop**: `LocalReel-Setup-<version>-windows-x64.exe`, built by
  `scripts/build-desktop-setup.ps1` from `installer/localreel-desktop.iss`. It is
  a per-user offline Inno Setup containing the stable launcher, maintenance
  component, one verified release payload (Electron desktop, Core, FFmpeg) and
  licences.
- **Independent server**: `localreel-<version>-x64.zip`, built by
  `scripts/compose.ps1`. It contains the portable server binary, the Windows
  tray launcher, docs/tools and optional FFmpeg, but not the Electron desktop.
- **Update metadata**: `desktop-update-v2.json` + `.sig`, generated from the
  final Setup by `scripts/make-desktop-update-v2.py` in the release workflow. The
  signature covers the exact manifest bytes; the manifest records the Setup name,
  URL, length and SHA-256.
- **Checksums**: `SHA256SUMS.txt` via `scripts/checksums.ps1` (zip, Setup and any
  historical artifacts present in the directory).

The MSI/WiX authoring chain was removed from the repository. Old MSIs and 0.5.x
`setup.exe` files are migration inputs only and are not produced by any current
script or workflow.

## Composition contract

`components.json` pins a version and commit for each component. The release
gate (`scripts/check-release-versions.py`) refuses a tag whose pins disagree.
`compose.ps1` resolves the sibling checkouts, builds the UI and Core, stages the
server zip, and runs checksums. `build-desktop-setup.ps1` is the single entry for
the desktop lifecycle: web UI -> Core/lifecycle binaries -> Electron pack ->
release payload -> Inno Setup. Neither script tags, uploads, signs release
binaries or publishes.

## Verification

- `scripts/test-release-gates.py`, `scripts/check-release-versions.py` and
  `scripts/check-error-keys.py` are product gates.
- `scripts/verify-update-signature.py` checks an Ed25519 detached signature
  against the public key compiled into Core.
- `desktop/test/*` covers the trusted preload bridge, updater state machine and
  packaging assumptions; web tests cover UI/cache behavior.
- The release workflow builds the Windows Setup + server zip, then generates and
  verifies the signed `desktop-update-v2.json`; it still requires the
  `UPDATE_SIGNING_KEY` secret and release authorization.
