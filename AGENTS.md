# Copilot instructions

Super Merge Windows is a Manifest V3 Chrome extension (fork of sindresorhus/merge-windows). There's no build step, bundler, dependencies, or test suite. The source files are loaded directly as an unpacked extension.

## Commands

- **Package for the Chrome Web Store:** `./package.sh` zips the repo root into `out/super-merge-windows.zip`. It excludes `.git`, `.github`, `.idea`, `.DS_Store`, and `*.zip`. Other files are included unless you add them to the `-x` list.
- **Manual testing:** Open `chrome://extensions`, turn on Developer mode, click "Load unpacked", and select the repo root. Reload the extension after you edit files.
- **Browser testing through MCP:** `.github/mcp.json` configures the Playwright MCP server. `.github/playwright-mcp.json` makes it launch bundled Chromium with the repo root loaded as an unpacked extension. Use bundled Chromium because branded Chrome ignores `--load-extension`.
- **Formatting:** Prettier (`.prettierrc`) with 2-space indentation and no tabs. `.editorconfig` requires LF line endings and a final newline.

## Architecture

All logic is in `background.js`, which runs as a module service worker (declared in `manifest.json` under `background`). Entry points:

1. **`mergeWindows`** (`browser.action.onClicked` toolbar button and `merge-windows` command): queries tabs across all `normal` and `popup` windows, skipping locked windows other than the current one. It closes duplicate URLs (the first tab with each URL is kept), sorts the remaining tabs by URL and moves them into the current window. It then pins tabs again (moving tabs unpins them) and auto-closes tabs that match `closePrefixes`/`closePatterns` or have titles starting with `"Redirect"`.
2. **`toggleWindowLock`** (`toggle-window-lock` command and the "Lock this window" checkbox in the toolbar button's context menu): locks or unlocks the current window. Locked window IDs live in `browser.storage.session`, and the badge shows `L` and the menu item is checked while a locked window is focused.
3. **`keep-only-active-tab`** command: closes every other unlocked window and every other tab in the current window.

Keyboard shortcuts are defined in `manifest.json` under `commands`, and command names must match the strings checked in `background.js`.

## Conventions

- Use the `browser` alias (`globalThis.browser ?? globalThis.chrome`) instead of `chrome.*` directly.
- To auto-close more URLs during a merge, add a string or RegExp to `closePatterns` at the top of `background.js`.
- If a new feature needs extra Chrome APIs, add them to `permissions` in `manifest.json` (`tabs`, `scripting`, `tabGroups`, `storage` and `contextMenus` are used today). Update `PRIVACY.md` if the feature changes how data is handled.
- Bump `version` in `manifest.json` for each release.
- Commit messages use Conventional Commits style (`feat: ...`).
