# What is left: library by folder, and scanning

Written mid-flight on 2026-12-09, then worked off in the next session. Both
items were agreed; the folder list is now shipped, the QR scan is in the 0.1.4
APK, and what remains is the phone in someone's hand and the release itself.

## 1. The library shows folders, not guessed kinds — done

**Agreed:** replace the `videos / series` tabs with `all / <folder>` — folders are
the structure the person made, `series_key` was our guess at it.

**What shipped**

- Core `b1b8896`: `/api/v1/media` takes `folder`. `MediaPageQuery` gained the
  field; `list_media_page` runs the same conditions without `LIMIT`/`OFFSET`,
  judges every row with `folder_key`, then pages the filtered list in memory and
  reports the filtered length as the total. `?folder=` (present and empty) is
  the files sitting directly in a root, which is a different question from
  leaving the parameter out.
- Core `b1b8896` also fixed the grouping that had already shipped: sources store
  a `file:///…` URI while media rows keep the plain path, so the comparison never
  matched and every file fell into a folder named after its own full path.
  `folder_key` parses the source URI and normalises both sides through `slashed`;
  a source that is not local puts its files in the root folder rather than
  leaving them out of the counts.
- Web `88c5e74`: the chips are `All` plus the folders from
  `/api/v1/library/folders`, each with its size; selecting one passes `folder`
  through `fetchMedia`. The empty root folder travels as `?folder=.` in the page
  URL because the query helper reads an empty value as "no parameter", and is
  translated back to `''` before the request. The Series view is gone from the
  library; shows keep their own pages and the Home rail, and plugin collections
  still filter `/series` where the watch rail offers them.

**Tests**

- `localreel-media`: the same leaf name at two depths is two folders, files in
  the root form the root folder, paging a filtered list returns each clip once,
  and the folders endpoint and the filter agree.
- `localreel-api`: `?folder=Show`, `?folder=Season%201%2FShow`, `?folder=` and no
  parameter against a real scanned tree.
- `localreel-web`: `npm run test:library-folders` drives the built UI against the
  mock server — chips, counts, header note, URL and request (including the empty
  root value), and that `All` drops it.
- Against a real server (`localreel.exe`, 0.5.26, temp data dir): three clips in
  `Show`, `Season 1/Show` and the root; `/api/v1/library/folders` reports those
  three folders with 1450 s each, `?folder=Show` and `?folder=Season 1/Show` each
  return one clip with different ids, `?folder=` returns the root clip, no
  parameter returns all three, and the served bundle is the new build.

## 2. The phone can scan the pairing code — built, awaiting a phone

**Agreed:** an entry point that opens the camera and pairs without typing an
address.

The payload already exists and is produced by the console:
`localreel://pair?u=<percent-encoded base>&c=<code>`.

**What shipped (Android `0.1.4`, `versionCode` 5)**

- `expo-camera` ~57.0.6, the first native module added since the app was
  created, so this is a new APK rather than a JavaScript update.
- `app.config.ts`: `CAMERA` is no longer in `blockedPermissions`; the
  `expo-camera` plugin declares the camera permission with the sheet's reason
  and turns off the audio permission. `RECORD_AUDIO`, storage and overlay stay
  blocked.
- `src/pairing.ts` parses the payload (scheme, action, an `http(s)` address, and
  an eight-character code that survives dashes, case and whitespace) and is
  tested in `src/pairing.test.ts` — no camera needed.
- `src/components/CodeScanner.tsx` is the sheet: permission is asked on first
  open, a QR that is not ours says so and keeps looking, and a refusal offers
  the system settings or the manual fields.
- `ConnectScreen`: **扫描二维码配对** under the code field; a valid scan fills the
  address and the code and signs in without a second tap.

**Verified here**

- `tsc --noEmit`, 18 unit tests.
- `assembleRelease -PreactNativeArchitectures=arm64-v8a` succeeds; the APK's
  manifest reports `versionCode 5`, `versionName 0.1.4` and `CAMERA`, with
  `RECORD_AUDIO` and the storage permissions absent; the JavaScript bundle
  inside the APK contains the sheet's strings and the camera module is linked.

**Cannot be verified here:** no device, no camera. The permission prompt, the
framing and the scan happen on real hardware. This build is the one that tests
them.

## Then release

- Core `de2b367` and web `1194d10` are the 0.5.26 commits; the product pins them
  in `components.json` (product 0.5.26). `de2b367` is a fix on top of the version
  bump: the folder commit had re-staged `routes.rs` whole and carried two
  in-progress self-update lines, so the pinned tree did not compile from a clean
  checkout at all. The lines are out of the commit and stay in the working copy.
- Both pinned trees were built and tested from clean worktrees, the way the
  release workflow checks them out: core `cargo test --workspace --locked` (29
  targets) and clippy with `-D warnings`; web `tsc`, ESLint, 68 unit tests, the
  production build, the design check and the folder browser gate.
- A release candidate was then built from the same two checkouts in the release
  layout (sibling `localreel-core` / `localreel-web`, web `dist` embedded):
  `cargo build --release -p localreel-server --locked` succeeds, the binary is
  `localreel.exe` 17,488,896 bytes, SHA256
  `E5DAEC69EE51CB7B1169228630F2411FC7459871CFE6E3CD77A4920763A932E7`, answers
  `localreel 0.5.26`, and serves the same folder result against a fresh temp
  library (root / `Show` / `Season 1/Show`, one clip each with distinct ids).
- Android `0.1.4` (`versionCode` 5) is committed in its own repository.

## Released (2026-12-10)

Pushed and tagged with the person's go-ahead: core → web → android → product, then
`v0.5.26` (product, `20277a9`) and `v0.1.4` (android, `472b53b`). Remotes were
read back and match the local heads at push time.

- **LocalReel 0.5.26** — GitHub release published 09:52Z with 12 assets: server
  `x64.zip` / `x64.msi` / `x86_64.tar.gz` / `.deb` / `.AppImage` / `.dmg` /
  `spk`, desktop-shell `.dmg` and `.AppImage`, `update.json` and its signature,
  `SHA256SUMS.txt`.
- **LocalReel for Android 0.1.4** — published 09:53Z with
  `localreel-0.1.4-arm64.apk` (44,388,728 bytes, CI sha256 `096b6eba…`) and
  `SHA256SUMS.txt`.

Two follow-up commits landed on core's main *after* the tag, because main CI was
red for reasons unrelated to the release build:

- `e241a69` — `cargo fmt --all`, which had been failing since 12/8 once code
  started arriving through the scratch scripts (15 hunks in six files).
- `4981b9a` — the two new folder tests stored the temporary directory's spelling
  of a file instead of the canonical path; Windows' 8.3 temp names and macOS's
  `/var` → `/private/var` symlink made that prefix miss, so the filter matched
  nothing on those runners only. The helper now stores `canonicalize()`, and a
  junction-backed TMP/TEMP run reproduces the condition locally.

Core CI on `4981b9a` is green on Windows, Ubuntu, macOS and the 1.88 MSRV; web CI
is green on `1194d10`; android `main` and the product `safety` runs are green.
The published artifacts were built from the pinned commits (`de2b367` /
`1194d10`), which predate the formatting and test-only commits — no functional
code changed between them.

Not verified anywhere yet: the scan on a real phone. The product smoke job on the
previous commit (`0f9b433`) fails in its "Compose the product" step; that run is
older than this release and the release job itself succeeded.

## Released (2026-12-12)

Pushed and tagged with the person's go-ahead: core → web → android → product, then
`v0.5.27` (product, `54d3133`) and `v0.1.5` (android, `216011f`). The pins are
core `271f674` and web `7639fa5`; both declare 0.5.27 and
`check-release-versions.py` read the versions out of those commits.

- **LocalReel 0.5.27** — GitHub release published 04:40Z with the same twelve
  asset names as 0.5.26 (server `x64.zip` / `x64.msi` / `x86_64.tar.gz` / `.deb` /
  `.AppImage` / `.dmg` / `spk`, the desktop dmg and AppImage, `update.json` and
  its signature, `SHA256SUMS.txt`).
- **LocalReel for Android 0.1.5** — published 04:40Z with
  `localreel-0.1.5-arm64.apk` (44,401,692 bytes) and `SHA256SUMS.txt`.

Core CI is green on Windows, macOS, Ubuntu and the 1.88 job on `271f674`; web CI
is green on `7639fa5`. The first Ubuntu run failed a plugin runtime test with
`Text file busy` (an exec while another test still had the binary open) and
passed on retry; that race deserves a follow-up, but no code changed for it.

Both release workflows completed: the product built the server binaries, the
desktop shell, the Linux packages, the Synology package and the multi-arch
container from the pinned commits; the Android workflow built the arm64 APK.

Not verified anywhere yet: the Android build on a phone. The 0.1.5 fixes (speed
badge, swipe, settings pages, wide-window actions) have only been built, not run
on hardware.

## Released (2026-12-12, later)

`v0.5.28` (product, `a82bfe1`) and its tag carry the eight player and console
commits made after 0.5.27: fullscreen as a toggle, the player as an inset card
with an edge and a lift, the details moved away from the picture, dark menus in
the player, the desktop account menu freed from the window's drag region, and the
top bar reduced to search (preferences and language live in the account menu).
Core is pinned at `55d0b6a` (a version-only bump) and web at `5ddab03`; both
declare 0.5.28 and the gate read the versions out of those commits.

- **LocalReel 0.5.28** — published 07:05Z with the usual twelve assets (server
  zip/msi/tar/deb/AppImage/dmg/spk, desktop dmg and AppImage, `update.json` and
  its signature, `SHA256SUMS.txt`).
- Core and web CI were green on their `0.5.28` commits before the tag; the
  release workflow and the desktop safety job completed.
- Android stays at `0.1.5`; nothing on the phone side changed in this release.

## Released (2026-12-13)

`v0.5.29` (product `39ad0de`) carries two fixes from the hands-on pass:

- **Installer:** Windows Installer picked the drive with the most free space for
  its rollback script (`ROOTDRIVE`), which on this machine is the 5.4 TB G: whose
  `Config.Msi` an earlier elevated install left unreadable — every install ended
  on "Error 1926 … Could not set file security … Error: 5" even though it
  completed. A Type 51 action now sets `ROOTDRIVE=[SystemDrive]\` before
  `CostInitialize`, and the MSI structure check refuses a package without it. The
  release build log shows `structure check: … ROOTDRIVE pinned`.
- **Reels:** the back control and the mute are anchored to the window's corners
  instead of the card's column; the reels gate checks both at 1440×900.

Core `e3ba627` and web `785bd80` both declare 0.5.29; core is a version-only
bump. The release published at 08:04Z with the twelve usual assets; the Android
build is untouched.



