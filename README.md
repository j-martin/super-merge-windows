# <img src="icon.png" width="30"> Super Merge Windows

> Chrome extension - Remove duplicates, sort and merge all tabs into the active window.

<img src="screenshot.png" width="400">

Fork of
https://github.com/sindresorhus/merge-windows

## Usage

- **Toolbar menu:** click the toolbar button to pick an action. Use the arrow keys (or `j`/`k`) and
  `Enter`, or press the number shown next to the action. The same actions are in the toolbar button's
  right-click menu.
- **Merge windows:** pick "Merge windows" in the menu or press `Cmd+Shift+L` / `Alt+Shift+M`. Duplicates
  are removed, tabs are sorted and every unlocked window is merged into the current one.
- **Close tabs by domain:** pick "Close tabs by domain…" in the menu, select one or more domains with
  `Space` and press `Enter`. Tabs of the selected domains are closed in the current window and every
  unlocked window. Tabs with unsaved text are kept in an "Unsaved" tab group. `Esc` goes back to the menu.
- **Keep only active tab:** pick it in the menu, then confirm (`Enter` or `y`) to close every other
  unlocked window and every other tab in the current window. The confirmation says how many windows and
  tabs will be closed; `Esc` or `n` cancels.
- **Move tab to a new locked window:** pick it in the menu to move the active tab into its own window,
  which is locked right away so the next merge leaves it alone.
- **Lock a window:** pick "Lock this window" in the menu, press `Ctrl+Cmd+K` / `Alt+Shift+L`, or
  right-click the toolbar button and check "Lock this window", to lock or unlock the current window (e.g. when working on several things side by
  side). The shortcut shows "Window locked" or "Window unlocked" in the page, and the button shows an `L`
  badge while a locked window is focused. Locked windows are never merged and are also kept by "Keep only
  active tab" in the menu. Locks are cleared when the browser restarts.
