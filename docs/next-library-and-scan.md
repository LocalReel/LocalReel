# What is left: library by folder, and scanning

Written mid-flight so the next session does not have to rediscover it. Both
items were agreed; neither is started.

## 1. The library shows folders, not guessed kinds

**Agreed:** replace the `videos / series` tabs with `all / <folder>` — folders are
the structure the person made, `series_key` was our guess at it.

**Already done, do not redo:**

- `GET /api/v1/library/folders` returns each folder with `count` and `duration`,
  largest first, plus the same totals for the library
  (`crates/localreel-api/src/routes.rs`, `library_folders`).
- `folder_of(root, path)` decides what a folder is, and is tested
  (`crates/localreel-media/src/service.rs`).
- The page header counts clips and hours (`localreel-web/src/features/library/LibraryPage.tsx`).
- `fetchLibraryFolders()` on the web client.

**Missing, and why it is not a five-line change:** selecting a folder has to
filter the list, and `/api/v1/media` cannot express "in this folder". Its
conditions are SQL, its paging is SQL (`LIMIT`/`OFFSET`), and the folder is a
Rust-side idea computed relative to a source root with both separators in play.
`LIKE '%/Name/%'` matches a same-named folder deeper down, so the easy SQL
version is wrong, not merely slow.

**Chosen approach (A):** filter in Rust.

1. `MediaPageQuery` gains `folder: Option<String>`.
2. In `list_media_page`, when `folder` is set: build the same condition list,
   but without `LIMIT`/`OFFSET`; map every row; load `id → uri` for sources;
   keep rows where `folder_of(root, canonical_path) == folder`; then the total
   is that length and the page is `skip(offset).take(limit)`.
3. The other path (no folder) stays exactly as it is.
4. Test: two folders with the same leaf name at different depths must not mix;
   a file in the root belongs to the root; paging over a filtered list returns
   each clip once.

**Then the page:** `all` plus a folder list from `fetchLibraryFolders`, and a
selected folder passes `folder` through `fetchMedia`.

## 2. The phone can scan the pairing code

**Agreed:** an entry point that opens the camera and pairs without typing an
address.

The payload already exists and is produced by the console:
`localreel://pair?u=<percent-encoded base>&c=<code>`.

1. `expo-camera` — a native module, so `prebuild` and a **new APK**; it cannot
   arrive by JS update.
2. `app.config.ts` deliberately blocks several permissions; `CAMERA` has to be
   added explicitly and mentioned in the release notes, because it is a new
   prompt for a local-first app.
3. On a scan: parse the URL, call `signInWithCode(base, code)`, fall back to the
   manual fields with the address prefilled if the camera is denied.

**Cannot be verified here:** no device, no camera. This one ships and is then
tested by the person holding the phone.

## Then release

Product `0.5.26` (pins the new core and web commits) and Android `0.1.4`
(`versionCode` 5). Use `scripts/push.mjs` — the local proxy drops TLS now and
then, and that script probes both routes instead of assuming one.
