# Windows code signing

`scripts/sign.ps1` wraps `signtool.exe` (Windows SDK) to sign EXE files with
SHA-256 and a timestamp. Signing is separate from update-manifest signing: the
Setup contains binaries that may be code-signed, while `desktop-update-v2.json`
is signed by the release Ed25519 update key.

## Current release order

1. Build the release payload (`scripts/build-desktop-setup.ps1` stages it under
   `build/desktop-v1`). Code-sign the final payload executables before the
   offline Setup is built and before `desktop-update-v2.json` records its
   SHA-256.
2. Build/rebuild the single per-user `LocalReel-Setup-<version>-windows-x64.exe`
   from that signed payload. The Setup itself is the final publish artifact and
   its length/SHA-256 are recorded by `scripts/make-desktop-update-v2.py`.
3. In the release workflow, sign `desktop-update-v2.json` with
   `UPDATE_SIGNING_KEY`, confirm the exported public key hex equals
   `localreel-update/pubkey.txt`, and verify the detached signature with
   `scripts/verify-update-signature.py`.
4. Publish the Setup, independent server zip and signed update manifest with
   `SHA256SUMS.txt`. Do not put an EXE into an old MSI asset field.

The current workflow automates update-manifest signing; integrating a real
Windows code-signing certificate into the desktop payload build still requires
release authorization/certificate material and is not exercised by local tests.

## Local checks

```powershell
.\scripts\sign.ps1 -Path .\build\desktop-v1\release\desktop\LocalReel.exe -SelfSignedTest
```

`sign.ps1` prints the embedded signer and `Get-AuthenticodeSignature` status; a
trusted certificate should show `Valid`. Do not sign the zip itself (Windows
verifies the executable, not the archive). `scripts/sign.ps1` still accepts
`.msi` for historical/manual review, but the current release path never builds
one.
