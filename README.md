# x-shelf

Local-first organizer for X likes and bookmarks. It stores posts, notes, topics, and cached media in SQLite and exposes the same library through a web UI, a CLI (`xshelf`), and a stdio MCP server (`xshelf mcp`) for AI agents.

![x-shelf workspace in light mode](./docs/screenshots/desktop-light.png)

## Capabilities

- **SQLite + FTS5 index.** Stores posts, quoted posts, topics, notes, and sync history in `~/.local/share/x-shelf/xshelf.db` with full-text search across text, handles, quoted content, and notes.
- **Likes and bookmarks merged.** Posts that are both liked and bookmarked stay as one record with both sources tracked.
- **Local media and avatar cache.** Downloads media thumbnails and author profile pictures to `~/.local/share/x-shelf/media/` for offline viewing and agent visual inspection.
- **Nested topics and triage.** Supports parent topics and subtopics with rolled-up counts, drag-and-drop tagging, bulk actions, pinning, archiving, and per-post notes.
- **Two-way removal.** Unliking or unbookmarking a post in the UI, CLI, or MCP calls X through `twitter-cli` and updates the local record.
- **Full agent control.** Every read and write operation is available as `--json` CLI commands and MCP tools, including absolute paths to cached images on `get_tweet`.

## Screenshots

Nested topics and subtopic filters (dark mode):

![Nested topics and subtopic bar in dark mode](./docs/screenshots/desktop-dark-topic.png)

Post inspector with topic picker, notes, and two-way unlike/unbookmark controls:

![Post inspector sheet in dark mode](./docs/screenshots/desktop-dark-inspector.png)

## Requirements

- [Bun](https://bun.sh) 1.2+ (uses `bun:sqlite` and `Bun.serve`)
- Optional: [twitter-cli](https://github.com/jackwener/twitter-cli) (`uv tool install twitter-cli`) for live syncing, unliking, and unbookmarking. JSON import works without it.

## Install

```bash
git clone https://github.com/diegoarff/x-shelf.git
cd x-shelf
bun install
bun run build:web
bun link
```

Start the local web app (binds to `127.0.0.1:24310` by default):

```bash
xshelf serve
```

## Sync with X

If `twitter-cli` can read your browser cookies on the same OS, sync works immediately:

```bash
xshelf status
xshelf sync --source all --max 100
```

When your browser runs in another environment (for example, Windows + WSL2), copy `auth_token` and `ct0` from `x.com` cookies once:

```bash
xshelf auth --user <your_handle> --auth-token "<auth_token>" --ct0 "<ct0>"
```

Credentials are saved to `~/.config/x-shelf/env` with mode `0600`. You can also enter them from the **Sync** drawer in the web UI.

To populate the shelf offline from a JSON export instead:

```bash
xshelf import likes.json --source like --cache-media
```

## CLI

All commands accept `--json` and automatically output JSON when stdout is not a TTY.

```bash
# Server and sync
xshelf serve [--port 24310]
xshelf mcp
xshelf status [--json]
xshelf sync [--source all|likes|bookmarks] [--max 100] [--user handle] [--no-cache-media]
xshelf cache-media [--limit 50]

# Query and organize
xshelf list [--view all|untagged|likes|bookmarks|pinned|archived] [--topic slug] [--q query]
xshelf get <tweet-id> --json
xshelf tag <tweet-id...> --topic <slug>
xshelf untag <tweet-id...> --topic <slug>
xshelf note <tweet-id> "Reference for onboarding layout"
xshelf pin <tweet-id> | unpin <tweet-id> | archive <tweet-id> | unarchive <tweet-id>
xshelf unlike <tweet-id...>
xshelf unbookmark <tweet-id...>

# Topics and nested subtopics
xshelf topics list
xshelf topics create "Design" --color "#E11D48"
xshelf topics create "Material 3 Expressive" --parent design
xshelf topics update <slug> [--name ...] [--parent <slug|none>] [--color #hex]
xshelf topics merge <from-slug> <into-slug>
xshelf topics delete <slug>

# Atomic batch categorization from JSON (file or stdin)
xshelf assign-batch - <<'EOF'
[
  {"tweetId": "1890000000000000000", "topics": ["Design", "Material 3 Expressive"], "note": "Home view"}
]
EOF
```

## MCP server

Register `x-shelf` in any MCP client:

```json
{
  "mcpServers": {
    "x-shelf": {
      "command": "xshelf",
      "args": ["mcp"]
    }
  }
}
```

Exposed tools:

- **Read:** `get_stats`, `list_tweets`, `get_tweet`, `list_topics`
- **Topics:** `create_topic`, `update_topic`, `delete_topic`, `merge_topics`
- **Organize:** `assign_topics`, `untag_tweets`, `update_tweet`
- **Sync and X actions:** `sync_tweets`, `cache_media`, `unlike_tweets`, `unbookmark_tweets`

## Storage and environment variables

| Path or variable | Purpose |
| --- | --- |
| `~/.local/share/x-shelf/xshelf.db` | SQLite database (posts, FTS5 index, topics, sync runs) |
| `~/.local/share/x-shelf/media/` | Cached post media thumbnails and author avatars |
| `~/.local/share/x-shelf/config.json` | Saved X handle |
| `~/.config/x-shelf/env` | Session cookie env vars (`0600`) |
| `XSHELF_DATA_DIR` | Overrides the default data directory |
| `XSHELF_SCREEN_NAME` | Fallback X handle when `config.json` has none |
| `PORT` | Overrides the default HTTP port (`24310`) |

## Development

```bash
bun run dev:server   # API server with watch reload
bun run dev:web      # Vite dev server (proxies /api to 127.0.0.1:24310)
bun run typecheck    # TypeScript check
bun test             # Database, normalization, and HTTP API tests
```

## Credits

- Live X syncing, unliking, and unbookmarking run through [jackwener/twitter-cli](https://github.com/jackwener/twitter-cli). Thanks to its author and contributors for the work behind it.
- Web UI components are built with [coss ui](https://coss.com/ui) and [Base UI](https://base-ui.com).

`x-shelf` is an unofficial, independent project and is not affiliated with or endorsed by X Corp.

## License

[MIT](./LICENSE)
