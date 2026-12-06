# <img src="icon.png" width="30"> Super Merge Windows

> Chrome extension - Remove duplicates, sort and merge all tabs into the active window.

<img src="screenshot.png" width="400">

Fork of
https://github.com/sindresorhus/merge-windows

## Usage

- **Toolbar menu:** click the toolbar button to pick an action. Use the arrow keys (or `j`/`k`) and
  `Enter`, or press the number shown next to the action. The same actions are in the toolbar button's
  right-click menu, where the "Close" actions are grouped under "Close tabs". To open the menu from the
  keyboard, set a shortcut for "Open the menu, or merge windows when the menu is already open" in
  `chrome://extensions/shortcuts`. Pressing it again while the menu is open merges the windows.
- **Merge windows:** pick "Merge windows" in the menu or press `Cmd+Shift+L` / `Alt+Shift+M`. Duplicates
  are removed, tabs are sorted and every unlocked window is merged into the current one.
- **Close tabs by domain:** pick "Close tabs by domain…" in the menu, select one or more domains with
  `Space` and press `Enter`. Tabs of the selected domains are closed in the current window and every
  unlocked window. Tabs with unsaved text are kept in an "Unsaved" tab group. `Esc` goes back to the menu.
- **Close YouTube, Google Search and Hacker News tabs:** pick it in the menu. Edit `distractingSites` in
  `actions.js` to change the sites.
- **Close tabs unused for…:** pick a duration from 1 hour to 7 days. The menu shows how many tabs each
  one would close. Active and pinned tabs are never closed.
- **Keep only active tab:** pick it in the menu, then confirm (`Enter` or `y`) to close every other
  unlocked window and every other tab in the current window. The confirmation says how many windows and
  tabs will be closed; `Esc` or `n` cancels.
- **Move tab to a new locked window:** pick it in the menu to move the active tab into its own window,
  which is locked right away so the next merge leaves it alone.
- **Recently closed tabs…:** lists the tabs the extension closed, newest first. Type to search by title or
  URL, select tabs with `Space` and press `Enter` to reopen them in the background (`Enter` alone
  reopens the highlighted tab). The newest 500 closed tabs are kept.
- **Lock a window:** pick "Lock this window" in the menu, press `Ctrl+Cmd+K` / `Alt+Shift+L`, or
  right-click the toolbar button and check "Lock this window", to lock or unlock the current window (e.g. when working on several things side by
  side). The shortcut shows "Window locked" or "Window unlocked" in the page, and the button shows an `L`
  badge while a locked window is focused. Locked windows are never merged and are also kept by "Keep only
  active tab" in the menu. Locks are cleared when the browser restarts.
