# Library categories as a plugin

The short-drama catalogue (Douyin's **短剧** page) is a shelf with categories: a
row of chips, then a poster grid where each card carries the title, the genre and
the episode count. LocalReel already has the shelf; this document defines how
categories become a **plugin capability** instead of a hard-coded taxonomy.

The split is the same as the rest of the plugin system: a plugin **proposes**
structure, the host **validates and stores** it, and the person browsing sees
only approved collections.

## What a plugin may say

A category plugin extends the existing catalog draft with a `collections` array.
It never writes the browsing tables directly.

```json
{
  "collections": [
    {
      "id": "cdrama-romance",
      "title": "爱情",
      "order": 10,
      "match": {
        "genres": ["Romance"],
        "years": [2024, 2025],
        "series_ids": []
      }
    },
    {
      "id": "weekend-picks",
      "title": "周末精选",
      "order": 20,
      "match": { "series_ids": ["<series-id>", "<series-id>"] }
    }
  ]
}
```

Rules:

- `id` is stable and namespaced by the plugin (`<plugin-id>:<id>` on the host);
  it survives a title change.
- `title` is plain text, at most 40 characters, translated by the plugin only if
  it knows the console language; otherwise the host shows it as written.
- `order` is an integer; the host sorts built-in categories first, then plugin
  collections by `order`, then title.
- `match` is an **allowlist**: `series_ids` (validated against the library),
  `genres` (matched against series metadata, case-insensitive), `years`. No
  regex, no arbitrary SQL, no remote queries at render time.
- A collection that matches nothing is still stored but not shown until it has
  at least one item; the console lists it as empty for the administrator.
- Removing or disabling the plugin hides its collections immediately; the rows
  are kept for re-enabling and for the audit trail.

## Host contract

| Piece | Contract |
|---|---|
| Capability | `catalog.collections` (tier 1, side-effect free, read-only at render time) |
| Ingest | `POST /api/v1/catalog/collections` from the plugin broker, validated as above; an invalid batch is rejected whole |
| Storage | `catalog_collections` + `catalog_collection_items`, keyed by `(plugin_id, collection_id)`; items reference `series.key` |
| Read | `GET /api/v1/collections` → `{ collections: [{ id, title, order, count, plugin_id }] }` |
| Filter | `GET /api/v1/series?collection=<id>`; the server resolves membership, so the UI never receives the full library to filter |
| Admin | Console → Catalog: a review list with counts, a preview of the first rows, enable/disable and delete |
| Limits | 50 collections per plugin, 5,000 items each, 64 KB per batch |

A plugin cannot mark a collection as "recommended", inject HTML, or choose a
colour. Presentation stays in the web UI.

## Consumer UI

The Library page already has the two pieces this needs:

1. **A view switch** — Videos / Series. Series is the poster grid with the
   title and the episode count, which is the shape of the 短剧 page.
2. **A chip row** — today *All / Watching / Finished* are computed client-side
   from the series summary. A category plugin appends its collections to that
   row; the built-ins stay first.

```
[ 视频 ] [ 短剧 ]        ← view
[ 全部 ] [ 在追 ] [ 已看完 ] [ 爱情 ] [ 悬疑 ] [ 周末精选 ]   ← categories
┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐
│poster│ │poster│ │poster│ │poster│
│title │ │title │ │title │ │title │
│genre │ │genre │ │genre │ │genre │
│N 集  │ │N 集  │ │N 集  │ │N 集  │
└──────┘ └──────┘ └──────┘ └──────┘
```

Switching a chip changes `?collection=<id>` in the URL, so a category is
linkable and survives a reload. The grid is the same `SeriesCard` used by Home;
a plugin collection is a filter, not a second rendering path.

## What is built today

- Library has **Videos / Series**, a series poster grid with title, episode
  count and watched progress, and the built-in *All / Watching / Finished*
  chips. This is the layout the plugin contract plugs into.
- The plugin capability above is **not implemented yet**: the host API, storage
  and admin review are the next step. Until then, categories are computed from
  the series summary and no plugin can add a chip.

## Why not a client-side plugin

The browser receives only `/api/v1` JSON; a plugin that shipped JavaScript for
the UI would bypass the host's validation and the account boundary. Keeping the
contract at "collections of series ids the host already knows" means a
misbehaving plugin can only propose a wrong shelf, never reach the player, the
filesystem or another account's state.
