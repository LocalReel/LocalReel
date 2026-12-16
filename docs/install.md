# Install LocalReel

LocalReel is a single binary with the web UI embedded. It binds
`127.0.0.1:3001` by default and is meant for one person on one machine.

Get the artifacts from the
[releases page](https://github.com/LocalReel/LocalReel/releases). The artifacts
are **unsigned**, so Windows SmartScreen may ask for confirmation
("More info" → "Run anyway").

## Requirements

- Windows 10/11 x64 (primary target). Linux tarballs are built from source.
- `ffmpeg` and `ffprobe`, either on `PATH`, in `ffmpeg\bin` next to the
  executable, or via `LOCALREEL_FFMPEG_DIR`. `tools\fetch-ffmpeg.ps1` can
  download a verified build for you.

### If you do not want the full ffmpeg

A full build is around 100 MB. Probing only needs `ffprobe`, so three profiles
are supported:

```powershell
# scan and catalogue only (one binary, no encoding)
.\tools\fetch-ffmpeg.ps1 -Url <url> -Sha256 <hash> -Profile probe

# ffmpeg + ffprobe from a smaller "essentials" build
.\tools\fetch-ffmpeg.ps1 -Url <url> -Sha256 <hash> -Profile mini

# the complete build (default)
.\tools\fetch-ffmpeg.ps1 -Url <url> -Sha256 <hash>
```

`-Profile probe` keeps only `ffprobe.exe`. LocalReel then scans, catalogues and
serves direct-playable files, but thumbnails, transcoding and HLS packaging stay
off. `localreel doctor` reports the level:

```text
  ffmpeg:    C:\...\ffmpeg.exe (missing)
  ffprobe:   C:\...\ffprobe.exe
```

`full` / `probe-only` / `missing`, and the Admin page shows the same status.
Adding `ffmpeg.exe` next to `ffprobe.exe` later needs no reconfiguration.

Upstream ships one archive, so `-Profile probe` does not shrink the download — it shrinks what is installed and removes the encoder dependency.

## Option A - Windows desktop

The desktop application is a single offline, per-user Inno Setup installer. It
needs no administrator, no browser download and no network access to install.

1. Download `LocalReel-Setup-<version>-windows-x64.exe`.
2. Double-click it. The wizard shows the license and the install directory
   (default `%LOCALAPPDATA%\Programs\LocalReel`); choose a folder you own.
3. The wizard installs the stable launcher, maintenance component, verified
   release payload (Electron desktop, Core, embedded UI and FFmpeg), then adds
   a Start Menu shortcut and an optional desktop shortcut. The desktop shortcut
   is not selected by default.
4. Finish the wizard and open LocalReel. The local library opens directly; the
   management console is a secondary entry inside the app.

Unattended install:

```powershell
.\LocalReel-Setup-<version>-windows-x64.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR="D:\Apps\LocalReel"
```

Uninstalling from **Apps & Features** or Start Menu removes the program, its
shortcuts and its registration and **always keeps your personal data**.

### Moving from an older Windows installation

For the 0.5.30 and 0.5.31 desktop previews, close all windows and run the new
Setup in the original installation directory. You can also use Settings → Updates.
Reopen LocalReel from the Start Menu when the silent update finishes.

For a legacy MSI or `*-setup.exe`, follow these steps.

1. Export your library under Admin → Backup and recovery. Record custom media,
   configuration and data paths. Stop the old app and any service using the same
   database. Copy the entire closed data directory (normally
   `%LOCALAPPDATA%\LocalReel`) and any separate `%APPDATA%\LocalReel\localreel.toml`
   to private backup storage. Retain all database sidecar files in that copy.
2. Uninstall the old program in Windows Settings. Leave **Remove data** unchecked.
   Install the new Setup into an empty folder. If old files remain, select another
   folder and keep the old files until you have verified your library.
3. Reuse the original data and configuration paths. Check the folders, watch
   history and playback position before making further changes. A standalone
   server running at the same time must use its own database and port.

### Full local backup and restore

Exit LocalReel before running these commands in PowerShell. Choose new, private
destination paths on a drive with room for the database and a verification copy.
The tool includes the SQLite library, local configuration, verification key,
and the `extensions`, `plugins` and `workspaces` folders under the data root.
It skips generated caches and source media. Back up external paths separately.
Only restore a backup you trust. It may contain credentials and plugin code.

```powershell
$tool = "$env:LOCALAPPDATA\Programs\LocalReel\maintenance\desktop-backup.ps1"
& $tool -Mode Backup -Source "$env:LOCALAPPDATA\LocalReel" -Destination "D:\LR-backup"
& $tool -Mode Restore -Source "D:\LR-backup" -Destination "D:\LR-restored"
```

For a separate configuration file, add `-Config "$env:APPDATA\LocalReel\localreel.toml"`
to the backup command. Restore always creates a new directory. To check it,
set `LOCALREEL_DATA_DIR` to that directory and `LOCALREEL_CONFIG` to its
restored `localreel.toml` if present, then launch LocalReel from that shell.
Keep your current library until you have compared both copies.

## Option B - independent Windows server zip

```powershell
# extract the zip, then from inside it:
.\localreel.exe doctor
.\localreel.exe serve
```

The zip is the independent server deployment for a NAS or spare machine. It has
its own data root and lifecycle, registers nothing, adds no shortcut, and is not
the desktop portable edition.

## First run

1. Start LocalReel from the Start Menu, the desktop shortcut, or tick **Launch
   LocalReel** on the last wizard page. The desktop app opens its own window.
   Closing the last window stops its local Core. A separately started server
   continues to run.
2. There is no sign-in to get past: the app opens into your library. Accounts
   are optional — turn them on under Admin → Settings → Sign-in if more than one
   person uses the machine, or before enabling LAN access.
3. Open **Admin → Add a folder**, paste a path (`D:\Media`, `/volume1/media`, a
   mounted share) and press **Add and scan**. Scanning is a background job:
   metadata and thumbnails arrive progressively and the progress is visible in
   Admin.
4. Playback is direct for MP4 (H.264/AAC). H.264 files in MKV/MOV/TS/FLV/AVI
   are remuxed into MP4 in seconds; other codecs are re-encoded (slow).

**Stopping it.** Right-click the tray icon → **Quit**, or open **Admin → Server → Shut down server** (the path that works without a tray, e.g. on
Linux and macOS). When you start the server from a terminal, `--tray` hides
nothing: the console stays, because the console belongs to your terminal, and
`Ctrl+C` still stops it.

```powershell
.\localreel.exe serve              # console only, Ctrl+C to stop
.\localreel.exe serve --tray       # tray icon; hides the console when it owns one
.\localreel.exe serve --no-open    # do not open the browser
```

Starting LocalReel again while it runs just reopens the UI. If another program
holds the port, the server moves to the next free one and prints the address it
used.

## Letting phones on the same network watch

**Admin → Overview → Allow other devices** (or **Settings → Allow other devices**).
One click writes three settings, because any of them alone leaves the feature
broken or unsafe:

| Key | Why |
|---|---|
| [server] host = "0.0.0.0" | the socket only answers on 127.0.0.1 otherwise |
| [server] allow_remote = true | the request guard refuses a non-loopback Host otherwise |
| [server] require_sign_in = true | without a session, everyone on the Wi-Fi would be an administrator |

It takes effect on the next start, and from then on every device needs an
account: the first start after enabling asks for the owner password.

## Accounts (optional)

LocalReel runs without accounts by default: one person, one machine, no sign-in
to get past. Turn them on under **Admin → Settings → Sign-in** when more than one
person uses the machine, or before enabling LAN access — enabling remote access
requires it.

With sign-in on, the owner creates one viewer account per person under
**Admin → Accounts**. The library is shared; progress, likes and favourites are
per account. Disabling an account ends its sessions immediately, and resetting a
password signs that account out everywhere.

## Where things live

| What | Location |
|---|---|
| Program | the folder chosen during install (default `%LOCALAPPDATA%\Programs\LocalReel`) |
| Data (database, thumbnails, transcodes, HLS cache) | `%LOCALAPPDATA%\LocalReel` |
| Config | `%APPDATA%\LocalReel\localreel.toml` (optional) |
| Logs | `%LOCALAPPDATA%\LocalReel\logs\localreel.log` |

Program and data are deliberately separate: upgrading, uninstalling or moving
the program never touches the library or the accounts.

A relative `[data] dir` is resolved against the **program's directory** (the
install folder), never the working directory the server was started from: the
library follows the installation, so a double-click, a shortcut and a terminal
all use the same one, and moving the installed folder takes the library along.
Uninstalling keeps a library that lives inside the install folder. Use an
absolute path to pin the library elsewhere.

Override with `LOCALREEL_DATA_DIR`, `LOCALREEL_LOG_DIR`, `LOCALREEL_CONFIG`,
`LOCALREEL_PORT`, `LOCALREEL_HOST` when you need a different layout.

## Upgrade and uninstall

- **Desktop Setup**: installing a newer per-user Setup replaces the desktop,
  Core and bundled playback dependencies while keeping your library, accounts
  and progress. Uninstalling through Apps & Features removes the program,
  shortcuts and registration and always keeps your personal data. Clearing data
  is a separate, explicitly confirmed action inside the app.
- **in-app update**: in **Settings → Desktop updates**, check manually, choose
  **Download update**, then **Install and restart**. The app verifies the signed
  `desktop-update-v2.json` manifest and the Setup size/SHA-256 before running
  anything. **Choose offline package folder…** performs the same verification
  for a local package. Nothing is downloaded in the background.
- **independent server zip**: replace the folder; nothing else is registered.
- **old MSI / 0.5.x setup.exe**: historical migration inputs only; the new
  desktop release path does not build or auto-apply them.
## Start at login (optional)

Off by default. Turn it on in **Admin \u2192 Settings \u2192 Start with Windows**, which
writes the same per-user entry the command below does `--- no administrator rights,
no scheduled task, and switching it off removes the entry again.

From a terminal:

```powershell
.\localreel.exe autostart enable    # HKCU\Software\Microsoft\Windows\CurrentVersion\Run
.\localreel.exe autostart status
.\localreel.exe autostart disable
```

The entry runs `"<install>\localreel-desktop.exe" --no-open`, so at login the
tray icon appears (or the window, if the desktop shell is installed and you start
it yourself) and no browser is taken over.

## Verify a download

Every release ships `SHA256SUMS.txt`:

```powershell
Get-FileHash .\localreel-0.5.0-x64.zip -Algorithm SHA256
```

## Other platforms

- Linux: [linux.md](linux.md)
- Docker: [docker.md](docker.md) (the image recipe lives in the core component)
- Operations and troubleshooting: [operations.md](operations.md)
