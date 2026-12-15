# Updating LocalReel

## Windows desktop

Updates are manual by default. The desktop app never downloads or installs
anything until the person asks. In **Settings → Desktop updates** the check
frequency can optionally be set to **Daily** or **Weekly**; automatic checks only
look for a newer update and never download or install it.

1. Open **Settings → Desktop updates** and choose **Check for updates**.
2. The main process fetches the signed `desktop-update-v2.json` manifest and its
   detached signature over HTTPS, then asks `maintenance\localreel-maintenance.exe`
   to verify the signature, product, channel, platform, current version and
   compatibility range against the public key compiled into the release. A
   malformed, tampered, expired or downgrade manifest is refused.
3. **Download update** writes the single Setup into a private transaction
   directory as `.part`. The main process reports real received/total bytes; the
   button can cancel, and a cancelled transaction never resumes itself from a
   late progress event. The Setup only becomes usable after the maintenance
   binary verifies its size and SHA-256 against the signed manifest.
4. **Install and restart** launches the verified per-user Setup silently, then
   closes this process so it is not holding the files. The Setup updates the
   stable launcher, maintenance component and release payload; personal data,
   accounts and playback progress stay in their separate data root.
5. **Choose offline package folder…** expects a folder containing
   `desktop-update-v2.json`, `desktop-update-v2.json.sig` and the Setup named by
   the manifest. It runs the same verification as the online path.

The update card shows the installed version and the real phase/error from the
main process; a failed check does not report "up to date". The page does not
accept URLs, command lines or arbitrary executables from Web content or remote
pages.

Not yet implemented in this build: snooze/reminders after a verified download and
the full in-use/restart hand-off UI (U01–U14). The Settings card is the working
manual subset.

## Independent server deployments

An independent server is not updated by the desktop updater. Replace the server
zip with the new version, or use the deployment's own package manager/update
mechanism. Non-Windows packaging and its update channels are unchanged.

## Legacy Windows installs

Old MSI and 0.5.x `setup.exe` installations are migration inputs. The new
desktop release path does not generate an MSI and does not place a shell Setup
into an MSI asset field; old clients must not be shown an automatic install they
cannot apply. Migration behaviour is specified separately in W3.
