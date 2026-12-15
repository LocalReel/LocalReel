# LocalReel desktop shell

The Windows desktop opens the local home page at `http://127.0.0.1:<port>/`.
It starts a bundled Core for the library and playback. Administration remains
available as a separate destination. See the [desktop roadmap](../docs/desktop-roadmap.md).

## Running it

```powershell
npm ci
# Electron 44.9.1 has no postinstall hook: explicitly fetch its runtime.
node node_modules/electron/install.js
npm start
```

A successful `npm ci` or `npm rebuild electron` does not prove that the runtime
exists: Electron 44.9.1 downloads it on explicit installation or first import.
The explicit command above uses the Electron cache and verifies its checksums;
the Windows x64 download is approximately 151 MiB before extraction. To verify
without opening a window or starting the LocalReel server:

```powershell
Get-Content node_modules/electron/dist/version # expected: 44.9.1
$previous = $env:ELECTRON_RUN_AS_NODE
try {
    $env:ELECTRON_RUN_AS_NODE = '1'
    & ./node_modules/electron/dist/electron.exe -p 'process.versions.electron'
} finally {
    $env:ELECTRON_RUN_AS_NODE = $previous
}
```

Do not use `require('electron')` as a read-only availability check: it can start
a download when the runtime is absent. Installing the npm package with
`--ignore-scripts` alone is not evidence that an existing packaged application
contains the patched runtime; rebuild and verify the packaged executable too.

The shell looks for a server in this order:

1. `LOCALREEL_SERVER` — an explicit binary.
2. `<resources>/server/localreel[.exe]` — a packaged app.
3. `<next to the app>/server/localreel[.exe]`, then `<next to the app>/localreel[.exe]`.
4. `../localreel[.exe]` — the installer layout, where the shell lives in
   `desktop\` and the server sits one level up.
5. `localreel` on `PATH`.

The desktop verifies its Core with a per-launch identity handshake. If another
service occupies the preferred port, the desktop can start on another port.
Only the child process owned by this session is eligible for shutdown.

| Variable | Default | Meaning |
| --- | --- | --- |
| `LOCALREEL_SERVER` | — | Server binary to start when none is running |
| `LOCALREEL_PORT` | `3101` | Port to probe and pass to a started server |

## Tests

```powershell
npm test
```

`node --test` covers the parts that break desktop apps without a display: which
server the window points at, when the shell may stop it, and the ordering that
lets an installer replace files.

It also covers the boot window, which is the one screen the shell owns rather
than the server: that its page loads nothing remote and runs no inline script,
that every `href`/`src` it names resolves **relative to the page** (a path one
directory too shallow renders an unstyled window and fails nothing else), and
that the colour the frame is painted with is the colour `tokens.css` declares.

## The boot window

`src/boot/` is a `file://` page shown between the click and the first answer
from the server: it reports whether the shell is looking for a running server,
starting one, or connecting, and turns into a failure screen — reason, details,
"try again", "open the log folder", "quit" — instead of a native error box.

`src/preload.js` is its only channel: `onStatus`, `onFailure`, `onTheme`,
`retry`, `openLogs`, `quit`, `setTheme`, `platform`, exposed as `localreel`.

## Design tokens

The shell draws before any stylesheet can load, so it cannot read a CSS
variable. `src/design/` is the design package's output, vendored:

```
src/design/css/tokens.css   the palette the boot page draws with
src/design/css/fonts.css    the faces, so the wordmark is the app's wordmark
src/design/css/*.woff2
src/design/tokens.cjs       the colours a window frame needs, as data
```

Update it the same way the web app does:

```powershell
cd ..\..\localreel-design; node build.mjs
cd ..\..\LocalReel\desktop
Copy-Item ..\..\localreel-design\dist\css\* src\design\css\ -Force
Copy-Item ..\..\localreel-design\dist\desktop\tokens.cjs src\design\tokens.cjs -Force
npm test
```

## Packaging

```powershell
# from the product checkout, with sibling localreel-core/localreel-web
npm ci
..\scripts\build-desktop-setup.ps1
```

The product script builds the web UI, Core/lifecycle binaries and Electron shell,
stages the verified release payload under `build/desktop-v1`, then compiles the
single per-user Inno Setup `LocalReel-Setup-<version>-windows-x64.exe`. The
independent server zip is built separately by `scripts/compose.ps1`. `npm run
dist` still produces `.dmg`/`.AppImage` on macOS/Linux for the non-Windows
desktop packaging path; Windows uses the Inno Setup only.

## Updates

There is no `electron-updater` here on purpose. The main process `src/update.js`
implements the W4 transaction: it fetches the signed `desktop-update-v2.json`
manifest, delegates verification to the stable maintenance binary, downloads the
Setup into a private transaction directory, verifies its size/SHA-256 and only
then offers install. Offline packages go through the same verification. The
renderer reaches it only through the trusted preload bridge and whitelisted IPC;
it never supplies URLs, commands or executable paths. After a verified Setup is
launched silently, the shell quits so it is not holding files; the lifecycle
maintenance component updates the stable launcher/payload and keeps personal
data. The full in-use/restart/snooze UX and VM-verified hand-off remain pending.
## Known environment trap

If `ELECTRON_RUN_AS_NODE=1` is set in the environment (some tools set it
globally), `electron .` runs the file with plain Node and fails with
`Cannot read properties of undefined (reading 'requestSingleInstanceLock')`.
Clear the variable before launching.
