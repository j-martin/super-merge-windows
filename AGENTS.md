# Copilot instructions

Super Merge Windows is a Manifest V3 Chrome extension (fork of sindresorhus/merge-windows). There's no build step, bundler, dependencies, or test suite. The source files are loaded directly as an unpacked extension.

## Commands

- **Package for the Chrome Web Store:** `./package.sh` zips the repo root into `out/super-merge-windows.zip`. It excludes `.git`, `.github`, `.idea`, `.DS_Store`, and `*.zip`. Other files are included unless you add them to the `-x` list.
- **Manual testing:** Open `chrome://extensions`, turn on Developer mode, click "Load unpacked", and select the repo root. Reload the extension after you edit files.
- **Browser testing through MCP:** `.github/mcp.json` configures the Playwright MCP server. `.github/playwright-mcp.json` makes it launch bundled Chromium with the repo root loaded as an unpacked extension. Use bundled Chromium because branded Chrome ignores `--load-extension`.
- **Formatting:** Prettier (`.prettierrc`) with 2-space indentation and no tabs. `.editorconfig` requires LF line endings and a final newline.

## Architecture

All tab logic is in `background.js`, which runs as a module service worker (declared in `manifest.json` under `background`). The toolbar button opens `popup.html`/`popup.js`, a keyboard-driven menu that sends `{type, windowId}` messages to `handlePopupMessage` in `background.js`. The popup's message types must match the strings checked there. The popup reads lock state from `window-locks.js` and closed tabs from `closed-tabs.js` (both shared with `background.js`) instead of messaging, so opening the menu never waits for the service worker to wake up. Both menus are built from `menuItems` in `actions.js`, which also holds `distractingSites` and `unusedDurations`. Entry points:

1. **`mergeWindows`** ("Merge windows" in the popup and `merge-windows` command): queries tabs across all `normal` and `popup` windows, skipping locked windows other than the current one. It closes duplicate URLs (the first tab with each URL is kept), sorts the remaining tabs by URL and moves them into the current window. It then pins tabs again (moving tabs unpins them) and auto-closes tabs that match `closePrefixes`/`closePatterns` or have titles starting with `"Redirect"`.
2. **`toggleWindowLock`** (`toggle-window-lock` command and the popup menu and the "Lock this window" checkbox in the toolbar button's right-click menu): locks or unlocks the current window. Locked window IDs live in `browser.storage.session` (see `window-locks.js`), and the badge shows `L` and the menu item is checked while a locked window is focused.
3. **`keepOnlyActiveTab`** ("Keep only active tab" in both menus and the `keep-only-active-tab` command): after a confirmation in the popup that counts what will be closed (`previewKeepOnlyActiveTab`), closes every other unlocked window and every other tab in the current window. Every entry point must go through the confirmation.
4. **`closeTabsByDomain`** ("Close tabs by domain…" in both menus): the popup lists domains from `listDomains`, the user selects some with `Space`, and the matching tabs of the current and unlocked windows are closed.
5. **`moveTabToLockedWindow`** ("Move tab to a new locked window" in both menus): moves the active tab into a new window and locks it.
6. **`closeDistractingTabs`** (both menus): closes the tabs matching `distractingSites` in `actions.js`.
7. **`closeUnusedTabs`** ("Close tabs unused for…" in both menus): closes tabs whose `lastAccessed` is older than the chosen entry of `unusedDurations`. Active and pinned tabs are never closed. The popup shows the count per duration (`countUnusedTabs`); the right-click menu lists the durations as a submenu.
8. **`restoreClosedTabs`** ("Recently closed tabs…" in both menus): the popup searches the history in `closed-tabs.js`, the user selects tabs with `Space`, and they are reopened in the background and removed from the history.

Tabs closed by 4, 6 and 7 (and duplicates closed by a merge) go through `closeMatchingTabs`/`closeUnlessUnsaved`: tabs with unsaved text are kept and grouped. Every closure must go through `removeTabs` or `removeWindows` so the closed tabs are recorded in the history (`browser.storage.local`, newest 500 kept).

Keyboard shortcuts are defined in `manifest.json` under `commands`, and command names must match the strings checked in `background.js`. The `open-menu` command opens the popup, or, when `runtime.getContexts` finds it already open (filtering by window misses it), merges and sends `close-popup` to it. Chrome closes the popup itself on `_execute_action`, so that shortcut cannot be used to merge.

## Conventions

- Use the `browser` alias (`globalThis.browser ?? globalThis.chrome`) instead of `chrome.*` directly.
- To auto-close more URLs during a merge, add a string or RegExp to `closePatterns` at the top of `background.js`.
- If a new feature needs extra Chrome APIs, add them to `permissions` in `manifest.json` (`tabs`, `scripting`, `tabGroups`, `storage` and `contextMenus` are used today). Update `PRIVACY.md` if the feature changes how data is handled.
- Every option of the toolbar popup menu must also be in the toolbar button's right-click menu, in the same order. Add, remove or rename options only in `menuItems` in `actions.js`: the popup renders it and `createContextMenu` builds the right-click menu from it. Route the action through `runAction` so both menus behave the same. Chrome allows 6 top-level items in the right-click menu, so related items share a `group` that becomes a submenu. Options that need the popup's UI (a picker or a confirmation) set `view: true`: the right-click menu opens the popup on their view with `openPopupOn`, and the popup reads the action from `location.hash`.
- Bump `version` in `manifest.json` for each release.
- Commit messages use Conventional Commits style (`feat: ...`).
