/**
 * Sites closed by the "close distracting tabs" action. Add an entry to close more sites.
 */
export const distractingSites = [
  { name: "YouTube", pattern: /^https:\/\/(www\.|m\.)?youtube\.com\// },
  {
    name: "Google Search",
    pattern: /^https:\/\/www\.google\.[a-z.]+\/search\b/,
  },
  { name: "Hacker News", pattern: /^https:\/\/news\.ycombinator\.com\// },
];

/**
 * Durations offered by the "close tabs unused for" action.
 */
export const unusedDurations = [
  { key: "1h", label: "1 hour", ms: 3_600_000 },
  { key: "3h", label: "3 hours", ms: 3 * 3_600_000 },
  { key: "6h", label: "6 hours", ms: 6 * 3_600_000 },
  { key: "12h", label: "12 hours", ms: 12 * 3_600_000 },
  { key: "1d", label: "1 day", ms: 86_400_000 },
  { key: "2d", label: "2 days", ms: 2 * 86_400_000 },
  { key: "3d", label: "3 days", ms: 3 * 86_400_000 },
  { key: "7d", label: "7 days", ms: 7 * 86_400_000 },
];

/**
 * Parent of the grouped items in the toolbar button's context menu, which Chrome limits to 6 top-level items.
 */
export const closeTabsGroup = { id: "close-tabs", title: "Close tabs" };

const listFormat = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * Every action of the toolbar popup, in display order. The toolbar button's context menu is built from the
 * same list so both menus always offer the same actions. Items with `view` need the popup's UI (a picker or a
 * confirmation); `group` nests an item under a context menu parent.
 */
export const menuItems = [
  { id: "merge-windows", title: "Merge windows" },
  {
    id: "close-tabs-by-domain",
    title: "Close tabs by domain…",
    view: true,
    group: closeTabsGroup,
  },
  {
    id: "close-distracting-tabs",
    title: `Close ${listFormat.format(distractingSites.map((site) => site.name))} tabs`,
    group: closeTabsGroup,
  },
  {
    id: "close-unused-tabs",
    title: "Close tabs unused for…",
    view: true,
    group: closeTabsGroup,
  },
  {
    id: "keep-only-active-tab",
    title: "Keep only active tab",
    view: true,
    group: closeTabsGroup,
  },
  { id: "move-tab-to-locked-window", title: "Move tab to a new locked window" },
  { id: "toggle-window-lock", title: "Lock this window", type: "checkbox" },
  { id: "restore-closed-tabs", title: "Recently closed tabs…", view: true },
];
