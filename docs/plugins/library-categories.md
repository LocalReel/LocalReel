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
| Capability | `catalog.write` (draft mode); collections are an optional field of the same draft batch |
| Ingest | `POST /api/v1/catalog/drafts` with `{ items, collections }`, authenticated by the plugin broker token; an invalid batch is rejected whole |
| Storage | `plugin_collections` + `plugin_collection_items`, keyed by `(plugin_id, collection_id)`; items reference `series.key` |
| Read | `GET /api/v1/collections` → `{ collections: [{ id, title, order, count, plugin_id, enabled }] }`; consumer sees enabled rows only |
| Filter | `GET /api/v1/series?collection=<plugin>:<id>`; the server resolves membership, so the UI never receives the full library to filter |
| Admin | Console → Plugins → *Plugin categories*: counts, enable/disable, delete |
| Limits | 50 collections per plugin, 5,000 items each, 64 bytes per collection id |

A plugin cannot mark a collection as "recommended", inject HTML, or choose a
colour. Presentation stays in the web UI.

## Consumer UI

A collection is a shelf of **shows**, so the chips live where shows are browsed,
not in the file list. The library page navigates by the folders the person made
(see `next-library-and-scan.md`), which replaced the old Videos / Series switch;
the shows surface is the watch sheet.

1. **The watch sheet's Categories tab** — the rail beside the player offers
   Episodes / Details / Categories. The categories panel renders the built-in
   chips first and appends every enabled plugin collection after them.
2. **The poster grid** — `SeriesCard`, the same component Home and a show's page
   use. A collection is a filter over `/api/v1/series`, not a second rendering
   path.

Switching a chip changes `?collection=<id>` in the URL, so a category is
linkable and survives a reload.

```
[ 剧集 ] [ 详情 ] [ 分类 ]     ← watch rail
[ 全部 ] [ 在追 ] [ 已看完 ] [ 爱情 ] [ 悬疑 ] [ 周末精选 ]   ← chips
┌──────┐ ┌──────┐ ┌──────┐
│poster│ │poster│ │poster│
│title │ │title │ │title │
│genre │ │genre │ │N 集  │
│N 集  │ │N 集  │ │N 集  │
└──────┘ └──────┘ └──────┘
```

## What is built today

- The watch sheet's **Categories** tab has the built-in *All / Watching /
  Finished* chips plus an extra chip for each enabled plugin collection.
- A plugin may submit `collections` alongside its `catalog.write` draft; the
  host validates the batch, stores it in `plugin_collections` and
  `plugin_collection_items`, and exposes only enabled shelves through
  `GET /api/v1/collections`.
- `GET /api/v1/series?collection=<id>` filters by the shelf's series keys, so
  the consumer never receives the whole library to filter.
- The console's **Plugins** page has a *Plugin categories* panel with the counts
  and enable/disable/delete actions. Removing the plugin package does not delete
  the rows; disabling hides the shelf.
- The mobile watch sheet uses the same three tabs as the desktop rail, so the
  collections are reachable on a phone.

Not yet built: per-collection ordering controls in the console, and an example
plugin package that ships shelves (the transport accepts them; no packaged
plugin submits one yet).

## Why not a client-side plugin

The browser receives only `/api/v1` JSON; a plugin that shipped JavaScript for
the UI would bypass the host's validation and the account boundary. Keeping the
contract at "collections of series ids the host already knows" means a
misbehaving plugin can only propose a wrong shelf, never reach the player, the
filesystem or another account's state.
