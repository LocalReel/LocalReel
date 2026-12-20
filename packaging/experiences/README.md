# Client experience packages

The distribution lists a default interface, a library-first alternative and an optional extension center. Each package contains one Android experience document and one web route declaration shared by the browser and Electron.

Run these commands in this directory with Python 3.10+, Node.js 22.13+ and the LocalReel plugin CLI on your path. Use a new output directory outside the source tree.

```sh
python build.py --cli localreel-plugin-cli --out ../../build/experience-candidate
node --experimental-strip-types --test selection.test.mjs
```

The builder packs every source through the public CLI, inspects each archive, verifies its pinned SHA-256 and checks component selection for each target. The output contains the archives and an `experiences` directory. The Web and Android clients consume that directory under `vendor/`. Check both copies against the same output before building the clients. A local digest pin provides reproducibility. These development artifacts have no publisher signature.

The host interprets the packaged navigation and route choices using existing screens. Removing a selection stops that entry from loading on the device. The compiled screen code and the bundled recovery catalog stay available. Opening the recovery screen does not require signing in.

## Page composition

A main Web document may add `pages.home`, `pages.settings.sections`, `pages.show.sections` and `pages.watch.sections`; the extension-center document may add `pages.plugins.sections`. Each entry names a host-rendered section, never code or a URL:

- `home`: browser `sections` are `continue`, `shows`, `newest` and `reels`; desktop `desktopSections` are `spotlight`, `continue` and `recent`. Both lists are required when a package declares `home`.
- `library`: `header` (title/context), `filters` (search, tabs, folder choices, view/zoom/sort tools) and `results` (grid/list, paging and empty/error state).
- `reels`: `feed` (the vertical video feed) and `navigation` (back/mute controls and desktop paging). A reels page must keep `feed`.
- `settings`: `playback`, `appearance`, `shortcuts`, `account`, `about`.
- `show`: `details` (series header, cover, progress and play actions) and `episodes` (the episode grid/list).
- `watch`: `player` (the video surface and its playback flow), `meta` (title, technical details and actions) and `rail` (the episode/category/details rail and its toggle). A watch page must keep `player`.
- `plugins`: `installed`, `trust`, `experiences`, `collections`.

The selected package controls which of those sections the reels, library, show, watch, settings and extension screens render and offer in their finders/navigation. Server administration, permissions, plugin installation and the recovery entry stay in the host; listing a section does not grant a capability. Documents without `pages` keep the host's complete page for compatibility. `build.py` rejects unknown pages, unknown or empty sections, a watch page without `player`, a reels page without `feed`, duplicate entries and extra fields before any artifact is accepted.

- In a browser, open `/?recover-ui=1` at the application origin.
- On desktop, quit the application and relaunch it with `--recover-ui`.
- On Android, open **Interface and recovery** on the connection screen, in Settings or in the profile.

Choose an interface and select **Open LocalReel**. Reinstalling a main interface leaves a removed extension center disabled. Media, account permissions and server packages are unchanged.

## Installed and published layouts

The release ships four installed layouts. The device keeps the exact previous release document while its digest is selected. Removing a selection never enables another layout automatically. Server publication adds optional choices with distinct package IDs. The server catalog alone can be empty, and a withdrawn server package requires an explicit selection in recovery.

For declarative media flow examples, see the [plugin CLI examples](https://github.com/LocalReel-DevKit/localreel-plugin-cli/tree/main/examples/media-flows). These documents use a separate `.flow.json` entry. A read-only flow may omit the playback page.
