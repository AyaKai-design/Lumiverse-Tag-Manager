# Lumiverse Tag Manager (`lumiverse_tag_manager`)

A full-stack **Lumiverse Spindle** extension for organizing **Characters** and **Chats** with colored tags, bulk tagging, merge & cleanup tools, tag filtering, and inline quick-tag controls.

## Features

- **Dedicated Drawer Panel (`Tag Manager` / `Tags`)**
  - **Browse & Filter:** Filter by `All`, `Characters`, or `Chats`, match mode (`Any tag`, `All tags`, `Untagged only`), search by name or tag, and toggle tags inline.
  - **Bulk Operations:** Multi-select characters and chats to **Add**, **Remove**, or **Replace** tags in one batch.
  - **Manage Tags:** Create tags with curated palette colors or custom hex codes, add descriptions, rename tags (propagates across characters), recolor, merge multiple tags into one, and delete tags.
  - **Cleanup & Preferences:** Detect and remove unused tags, merge case-duplicate tags, prune orphaned chat tag records for deleted chats, and toggle chat-tag inheritance on `CHAT_FORKED`.
- **Inline Quick-Tag Controls**
  - **Chat Input Extras Option:** `Chat Tags` action registered via `ctx.ui.registerInputBarAction` inside the chat input bar's Extras menu; opens the **Quick Tag** modal for the active chat and character without cluttering the chat header.
  - **Landing Character Tag List:** Category-grouped **Tag List** mounted at `landing_characters` with `Hide`/`Show`, `Manage tags`, divider symbols, and description previews.
  - **Character Editor Tab:** `Tags` tab inside Lumiverse's Character Editor modal synced directly with `CharacterDTO.tags`.
  - **Command Palette:** Registers `Open Tag Manager`, `Manage Tag Categories`, and `Quick-Tag Current Chat & Character`.

## Permissions & Host Capabilities

Declared in `spindle.json`:
- `characters` — Read and update character card `tags` (`spindle.characters`).
- `chats` — Read chat lists and active chats (`spindle.chats`).

Host capability requirements:
- Backend: `uuid-v1` (`spindle.uuid.v7` / `spindle.uuid.v4`)
- Frontend: `frontend-uuid-v1` (`ctx.uuid.v4`)

Chat tag assignments, tag colors/descriptions, and settings are persisted per user via `spindle.userStorage` (`tag-manager-store.json`), so chat metadata is never overwritten.

## Development & Verification

```bash
# Install dev dependencies
npm install

# Typecheck
bun run typecheck

# Run unit + mock Lumiverse host lifecycle tests
bun test

# Build dist/backend.js and dist/frontend.js
bun run build
```

## Installation in Lumiverse

1. Run `bun run build` to produce `dist/backend.js` and `dist/frontend.js` (or let Lumiverse auto-build from `src/` on install).
2. Install the `lumiverse-tag-manager` folder from the Lumiverse **Extensions** panel (or via `POST /api/v1/spindle/install`).
3. Grant the `characters` and `chats` permissions when prompted.

## Rollback

Disable or uninstall **Tag Manager** from the Lumiverse **Extensions** panel. Native character tags remain intact on each character card, and extension-owned chat tag data lives solely in the extension's scoped `userStorage` (`tag-manager-store.json`).
