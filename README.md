# Lumiverse Tag Manager (`lumiverse_tag_manager`)

A full-stack **Lumiverse Spindle** extension for organizing **Characters** with colored tags, ordered tag categories, descriptions, bulk tagging, merge & cleanup tools, and quick-tag controls.

## Features

- **Dedicated Drawer Panel (`Tag Manager` / `Tags`)**
  - **Browse & Filter:** Category-grouped **Tag List** (`Hide`/`Show`, `Expand`/`Compact`, inline tag filter), match mode (`Any tag`, `All tags`, `Untagged only`), search by character or tag name, and paginated character cards showing tags in category order with custom divider symbols.
  - **Manage Tag Categories:** Create ordered categories (`↑ Category` / `↓ Category`), assign category colors or per-tag color overrides (`Use category`), edit inline tag names & descriptions, configure the group divider symbol, sync tag order directly onto Lumiverse character cards (`Save & apply`), and undo with `Restore previous layout`.
  - **Bulk Operations:** Multi-select characters to **Add**, **Remove**, or **Replace** tags in one batch.
  - **Cleanup & Merge:** Merge multiple tags into one, detect/delete unused tags, and merge case-duplicate tags.
- **Inline Quick-Tag Controls**
  - **Chat Input Extras Option:** `Character Tags` action registered via `ctx.ui.registerInputBarAction` inside the chat input bar's Extras menu; opens the **Quick Tag Character** modal without cluttering the chat header.
  - **Landing Character Tag List:** Category-grouped **Tag List** mounted at `landing_characters` with `Hide`/`Show`, `Expand`/`Compact`, `Manage tags`, divider symbols, and description previews.
  - **Character Editor Tab:** `Tags` tab inside Lumiverse's Character Editor modal synced directly with `CharacterDTO.tags`.
  - **Command Palette:** Registers `Open Tag Manager`, `Manage Tag Categories`, and `Quick-Tag Active Character`.

## Permissions & Host Capabilities

Declared in `spindle.json`:
- `characters` — Read and update character card `tags` (`spindle.characters`).

Host capability requirements:
- Backend: `uuid-v1` (`spindle.uuid.v7` / `spindle.uuid.v4`)
- Frontend: `frontend-uuid-v1` (`ctx.uuid.v4`)

Categories, tag colors/descriptions, and layout backups are persisted per user via `spindle.userStorage` (`tag-manager-store.json`).

## Development & Verification

```bash
npm install
bun run typecheck
bun test
bun run build
```

## Rollback

Disable or uninstall **Tag Manager** from the Lumiverse **Extensions** panel. Native character tags remain intact on each character card, and extension-owned category/description metadata lives solely in the extension's scoped `userStorage` (`tag-manager-store.json`).
