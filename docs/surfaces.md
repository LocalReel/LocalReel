# Surfaces

LocalReel has one library, one server and **three ways in**. The split is about
who the surface is for, not about three copies of the app:

| Surface | Who it is for | Where it runs | What it owns |
|---|---|---|---|
| **Admin console** | the owner / administrator | Windows, macOS or Linux desktop shell; `<server>/admin` in a browser; the same browser page in a Docker/NAS deployment | sources and scans, the media library, accounts and sessions, paired devices, plugins and capabilities, jobs, cache, backup, audit, server settings — and a way to watch the library |
| **Consumer web** | household viewers | a browser at `<server>/` and `<server>/library` | the Douyin-style **Reels** feed, Library search/filters, the player, resume, likes and favourites, device settings |
| **Mobile** | household viewers | the Android app (`localreel-android`) | native Flow feed, Library, Show/Watch, settings and device-token sign-in |

The admin console is also a consumer: its rail reaches Home, Library and Reels,
so an administrator never needs a second application to check a file. The
consumer surfaces never reach the console: the admin routes are gated on the
server, not merely hidden in the navigation.

## Deployment forms

```text
                 ┌─────────────────────────────────────────────┐
                 │              localreel-core                 │
                 │  one library · one database · /api/v1       │
                 └───────────────┬─────────────────────────────┘
                                 │
        ┌────────────────────────┼────────────────────────────┐
        │                        │                            │
  Admin console            Consumer web                  Android app
  /admin, /plugins         /, /library, /reels           Expo / native
  desktop or browser       any phone or desktop          same Wi-Fi
        │                        │                            │
  owner account            viewer or owner              viewer or owner
```

- **GUI desktop** — `LocalReel/desktop` starts or attaches to the server and
  opens `/admin` by default. This is the administrator's Windows/macOS/Linux
  client; the console rail still opens the consumer pages.
- **Headless server** — `localreel-core` in Docker on a NAS or a home server.
  There is no desktop window; the admin console is used from a browser on
  another machine. The image, data volume and port are documented in
  [docker.md](docker.md).
- **Consumer web** — the same static web build served by the server, used by
  anyone in the household with an account. No installation.
- **Mobile** — the Android app is the consumer surface on a phone; it uses a
  device token instead of a browser session, so its native player can
  authenticate its own media requests.

## Route contract

The web build is one static bundle with two surfaces:

| Route | Surface | Gate |
|---|---|---|
| `/` | consumer home | signed-in viewer or owner |
| `/library`, `/show/:id`, `/watch/:id`, `/reels` | consumer library and player | signed-in viewer or owner |
| `/settings` | consumer device settings | signed-in viewer or owner |
| `/admin`, `/admin/*` | admin console | administrator only |
| `/plugins`, `/plugins/:id` | plugin management | administrator only |

`/admin` is the console's home; the desktop edition opens it directly. The
server enforces the administrator role for every admin endpoint, so a viewer who
types `/admin` gets the console's administrator-only notice and any request
behind it is refused with `403`; the separation is not just a hidden tab.

## Accounts and devices

- The owner account is an administrator. It creates viewer accounts; viewers
  get their own progress, likes and favourites.
- A browser signs in with an HttpOnly session cookie and a CSRF token. A native
  client signs in once with `POST /api/v1/auth/device` and stores the resulting
  bearer token in the platform keystore.
- The console's **Accounts → Paired devices** list ends a phone's token; a
  password change ends every session and device for that account.

## What "Douyin-like" means here

The consumer web's **Reels** page is the reference surface: a full-screen
vertical feed over the local library, tap to pause, double-tap to like,
hold for 2×, drag to seek, and only the active card mounts a player. It is not
a social network: there is no recording, comments, follow graph or cloud
recommendation. The ranking is LocalReel's own server-side feed order
(continue-watching, then unwatched episodes, then movies, then finished items).

The Android **Flow** is the same interaction model on native video. The two
consumer surfaces are allowed to differ in chrome; they should not differ in
what an account can see or do.

## One build, two surfaces

Consumer and admin pages are served from the same embedded web build. The
separation is by route, role and navigation, not by a second binary. This keeps
the server's embedding, CSP, session and deployment story in one place.

If the console ever needs its own bundle (for example a much larger plugin
management surface), that is a build-time split of `localreel-web`, not a
server change. The HTTP contract stays `/api/v1`.

## Component map

| Component | Surface |
|---|---|
| `localreel-core` | the server and the only source of truth |
| `localreel-web` | both web surfaces, embedded into the server |
| `LocalReel/desktop` | the GUI admin window (also reaches the consumer pages) |
| `localreel-android` | the native consumer client |
| `LocalReel` (product) | pins, installers and documentation; no product code |

## Not there yet

The console manages videos through **sources** (add, remap, remove, scan) and
**metadata** (provider status and a match run), not per item. These are the
known gaps between the console and "manage videos" in the widest sense:

- no per-video action (hide from the library, force a re-probe, edit a title)
  — every such change today means remapping a source or deleting the file;
- no per-item metadata review queue, so a wrong match is corrected on the
  provider side or by re-running the matcher.

None of these change the surface split: they add endpoints under `/api/v1` and
pages under `/admin`.

## Plugins are an administrator surface

Plugins extend **the host**, not the viewer's experience: a storage provider, a
metadata source, a library importer, a category shelf.

The category shelf is designed as a plugin capability: a plugin proposes
collections of series it can see, the host validates them and the consumer
Library exposes them as extra chips beside the built-in *All / Watching /
Finished*. The contract — capability, storage, API, limits and the admin review
step — is in [plugins/library-categories.md](plugins/library-categories.md). Consumers therefore have no plugin surface
at all — there is nothing for a viewer to install, configure or approve — and
`/plugins` is administrator-only by design, not as a stopgap.

Nothing in this plan waits on a viewer-facing plugin surface. What the console
does with a plugin is the whole product surface for plugins:

| Question | Where it is answered |
|---|---|
| What is installed, and is it running? | `/plugins` — one card per sidecar, state, transport, sandbox, permissions, schedules, restart, enable/disable |
| What does a package ask for before I install it? | Install dialog — the capabilities and permissions its manifest declares, before anything is granted |
| Can I trust the package? | Trust panel — signed digest, local verification chain, the signed chain head (anchor, copyable for an external log), package activity |
| What may it do? | Per plugin → **Capabilities**: requested, granted, forbidden, the host catalog, and the grant/revoke decision |
| What did we give it? | **Secrets**: handles only, values never read back |
| When does it run? | **Schedules**: every host-owned timer with its interval, next and last run, last error, and revoke |
| How do I remove it? | **Uninstall** on the plugin page: stop it, drop its `[[plugins]]` entry, delete the package this server installed. A package configured outside the install root is left on disk. |
| What did it do? | **Audit** (per plugin and package activity) and **Logs** (stderr tail) |
| How much space does it use? | **Storage** on the plugin's overview (blob bytes and count) |

Enabling or disabling a plugin persists to `localreel.toml` so the switch
survives a restart; when the install has no config file to write (environment
variables only) the console says the change is runtime-only rather than
pretending it stuck.

Future consumer-facing plugins are explicitly out of scope for now. If they
arrive, they get their own route and their own gate; the admin plugin manager
above stays as it is.
