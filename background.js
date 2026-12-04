import {getLockedWindowIds, saveLockedWindowIds} from "./window-locks.js";

const browser = globalThis.browser ?? globalThis.chrome;

const closePrefixes = [
  "chrome://newtab/",
  "https://accounts.google.com/info/sessionexpired",
  "https://app.strongdm.com/app/auth/complete/",
]

const closePatterns = [
  /https:\/\/.*.slack.com\/archives\/.*/,
]

const unsavedGroup = {title: "Unsaved", color: "red"};

const mergeWindowsId = "merge-windows";
const closeTabsByDomainId = "close-tabs-by-domain";
const keepOnlyActiveTabId = "keep-only-active-tab";
const moveTabToLockedWindowId = "move-tab-to-locked-window";
const toggleWindowLockId = "toggle-window-lock";
const popupPath = "popup.html";

// Actions that need the popup's UI. From the context menu or a command, the popup is opened on their view.
const popupViewActionIds = new Set([closeTabsByDomainId, keepOnlyActiveTabId]);

const actionMenuItems = [
  {id: mergeWindowsId, title: "Merge windows"},
  {id: closeTabsByDomainId, title: "Close tabs by domain…"},
  {id: keepOnlyActiveTabId, title: "Keep only active tab"},
  {id: moveTabToLockedWindowId, title: "Move tab to a new locked window"},
  {id: toggleWindowLockId, title: "Lock this window", type: "checkbox"}
];
const unlockedTitle = "Merge windows";
const lockedTitle = "Merge windows (this window is locked)";

/**
 * Shows a lock badge on the toolbar button and checks the "Lock this window" menu item when the given
 * window is locked.
 */
const updateBadge = async (windowId) => {
  if (windowId === browser.windows.WINDOW_ID_NONE) {
    return;
  }
  const locked = (await getLockedWindowIds()).has(windowId);
  await Promise.all([
    browser.action.setBadgeText({text: locked ? "L" : ""}),
    browser.action.setTitle({title: locked ? lockedTitle : unlockedTitle}),
    browser.contextMenus.update(toggleWindowLockId, {checked: locked})
  ]);
};

/**
 * Locks or unlocks a window and returns whether it is now locked. Locked windows are never merged into
 * another window or closed by the keep-only-active-tab command.
 */
const toggleWindowLock = async (windowId) => {
  const locked = !(await getLockedWindowIds()).has(windowId);
  await setWindowLock(windowId, locked);
  return locked;
};

/**
 * Locks or unlocks a window.
 */
const setWindowLock = async (windowId, locked) => {
  const lockedWindowIds = await getLockedWindowIds();
  if (locked) {
    lockedWindowIds.add(windowId);
  } else {
    lockedWindowIds.delete(windowId);
  }
  await saveLockedWindowIds(lockedWindowIds);
  await updateBadge(windowId);
};

/**
 * Moves the active tab of the given window into a new window and locks the new window.
 */
const moveTabToLockedWindow = async (windowId) => {
  const [activeTab] = await browser.tabs.query({active: true, windowId});
  if (!activeTab) {
    throw new Error(`Window ${windowId} has no active tab to move`);
  }
  const newWindow = await browser.windows.create({tabId: activeTab.id, focused: true});
  await setWindowLock(newWindow.id, true);
  await showWindowToast(newWindow.id, "Moved to a new locked window");
};

/**
 * Runs inside the page. Fields recorded by content.js are checked first because frameworks such as React
 * sync the value attribute with the typed value, which makes defaultValue useless. Tabs opened before the
 * extension was loaded have no content script, so fall back to comparing against defaultValue.
 */
const detectUserText = () => {
  const ignoredInputTypes = ["checkbox", "radio", "hidden", "submit", "button", "reset", "image", "file", "range", "color"];
  const textOf = (element) => (element.isContentEditable ? element.innerText : element.value ?? "");
  const isTextField = (element) =>
    element.isContentEditable ||
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !ignoredInputTypes.includes(element.type));

  const touched = globalThis.__superMergeWindowsTouched ?? new Set();
  for (const element of touched) {
    if (element.isConnected && isTextField(element) && textOf(element).trim() !== "") {
      return true;
    }
  }

  const collectFields = (root) =>
    [...root.querySelectorAll("*")].flatMap((element) => [
      ...(element.matches("input, textarea, [contenteditable]") ? [element] : []),
      ...(element.shadowRoot ? collectFields(element.shadowRoot) : []),
    ]);

  return collectFields(document).some((element) => {
    if (!isTextField(element)) {
      return false;
    }
    if (element.isContentEditable) {
      return element.innerText.trim() !== "";
    }
    return element.value !== element.defaultValue && element.value.trim() !== "";
  });
};

/**
 * Checks whether a tab contains form fields or editable regions with text the user typed.
 * Returns false when the page cannot be scripted (e.g. chrome:// pages or discarded tabs).
 */
const hasUserText = async (tabId) => {
  try {
    const results = await browser.scripting.executeScript({
      target: {tabId, allFrames: true},
      func: detectUserText
    });
    return results.some((result) => result.result === true);
  } catch (error) {
    console.warn(`Could not inspect tab ${tabId} for user text`, error);
    return false;
  }
};

/**
 * Closes a tab unless it has user-typed text, in which case the tab is kept and returned.
 */
const closeUnlessUnsaved = async (tab) => {
  if (await hasUserText(tab.id)) {
    return tab;
  }
  await browser.tabs.remove(tab.id);
  return null;
};

/**
 * Groups the given tabs into a highlighted "Unsaved" tab group in the given window.
 * Pinned tabs are skipped because grouping would unpin them.
 */
const highlightUnsavedTabs = async (tabs, windowId) => {
  const tabIds = tabs.filter((tab) => !tab.pinned).map((tab) => tab.id);
  if (tabIds.length === 0) {
    return;
  }
  const groupId = await browser.tabs.group({tabIds, createProperties: {windowId}});
  await browser.tabGroups.update(groupId, unsavedGroup);
};

/**
 * Runs inside the page. Shows a message in the corner of the page and removes it after a few seconds.
 */
const showToast = (message, durationMs) => {
  const toast = document.createElement("div");
  toast.textContent = message;
  toast.style.cssText = [
    "all: initial",
    "position: fixed",
    "top: 16px",
    "right: 16px",
    "z-index: 2147483647",
    "padding: 10px 16px",
    "border-radius: 8px",
    "background: rgba(32, 33, 36, 0.92)",
    "color: #fff",
    "font: 14px system-ui, sans-serif",
    "box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3)",
    "transition: opacity 300ms",
  ].join(";");
  document.documentElement.append(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 300);
  }, durationMs);
};

/**
 * Shows a temporary message in the active tab of the given window. Pages where scripts cannot run, such as
 * chrome:// pages, show nothing.
 */
const showWindowToast = async (windowId, message) => {
  const [activeTab] = await browser.tabs.query({active: true, windowId});
  if (!activeTab) {
    return;
  }
  try {
    await browser.scripting.executeScript({
      target: {tabId: activeTab.id},
      func: showToast,
      args: [message, 3000]
    });
  } catch (error) {
    console.warn(`Could not show message in tab ${activeTab.id}`, error);
  }
};

/**
 * Shows a temporary message in the active tab of the given window counting the other locked windows
 * that were left untouched. Does nothing when no other window is locked.
 */
const showLockedWindowsToast = async (windowId, lockedWindowIds) => {
  const count = [...lockedWindowIds].filter((id) => id !== windowId).length;
  if (count === 0) {
    return;
  }
  await showWindowToast(windowId, count === 1 ? "1 locked window was skipped" : `${count} locked windows were skipped`);
};

/**
 * Returns the tabs of the given window followed by the tabs of every unlocked window, along with the IDs of
 * the locked windows. The given window is always included, even when it is locked.
 */
const queryMergeableTabs = async (windowId) => {
  const [tabsByType, lockedWindowIds] = await Promise.all([
    Promise.all(["normal", "popup"].map((windowType) => browser.tabs.query({windowType}))),
    getLockedWindowIds()
  ]);
  const tabs = tabsByType.flat();
  return {
    tabs: [
      ...tabs.filter((tab) => tab.windowId === windowId),
      ...tabs.filter((tab) => tab.windowId !== windowId && !lockedWindowIds.has(tab.windowId))
    ],
    lockedWindowIds
  };
};

/**
 * Removes duplicates, sorts and moves the tabs of every unlocked window into the given window.
 */
const mergeWindows = async (windowId) => {
  const {tabs, lockedWindowIds} = await queryMergeableTabs(windowId);

  const uniqueTabs = [];
  const unsavedTabs = new Set();
  const urlsSeen = new Set();

  for (const tab of tabs) {
    if (!urlsSeen.has(tab.url)) {
      uniqueTabs.push(tab);
      urlsSeen.add(tab.url);
    } else if (await closeUnlessUnsaved(tab)) {
      uniqueTabs.push(tab);
      unsavedTabs.add(tab);
    }
  }

  uniqueTabs.sort((a, b) => a.url.localeCompare(b.url));

  await browser.tabs.move(
    uniqueTabs.map((tab) => tab.id),
    {
      windowId,
      index: -1
    }
  );

  for (const tab of uniqueTabs) {
    if (tab.pinned) {
      await browser.tabs.update(tab.id, {pinned: true});
    }
    const shouldClose =
      closePrefixes.some((prefix) => tab.url.startsWith(prefix)) ||
      closePatterns.some((pattern) => pattern.test(tab.url)) ||
      tab.title?.startsWith("Redirect");
    if (shouldClose && !unsavedTabs.has(tab) && (await closeUnlessUnsaved(tab))) {
      unsavedTabs.add(tab);
    }
  }

  await highlightUnsavedTabs([...unsavedTabs], windowId);
  await showLockedWindowsToast(windowId, lockedWindowIds);
};

/**
 * Returns the domain a tab is grouped under in the domain picker. URLs without a host, such as file:// URLs,
 * are grouped by scheme.
 */
const domainOf = (url) => {
  try {
    const {hostname, protocol} = new URL(url);
    return hostname || protocol;
  } catch {
    return url;
  }
};

/**
 * Lists the domains of the tabs in the given window and every unlocked window, with their tab counts, sorted
 * by tab count, most first, then by domain.
 */
const listDomains = async (windowId) => {
  const {tabs} = await queryMergeableTabs(windowId);
  const counts = new Map();
  for (const tab of tabs) {
    const domain = domainOf(tab.url);
    counts.set(domain, (counts.get(domain) ?? 0) + 1);
  }
  return [...counts]
    .map(([domain, count]) => ({domain, count}))
    .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain));
};

/**
 * Closes the tabs of the given domains in the given window and every unlocked window. Tabs with user-typed
 * text are kept and grouped in an "Unsaved" tab group in their own window.
 */
const closeTabsByDomain = async (windowId, domains) => {
  const selectedDomains = new Set(domains);
  const {tabs} = await queryMergeableTabs(windowId);
  const matchingTabs = tabs.filter((tab) => selectedDomains.has(domainOf(tab.url)));
  const unsavedTabs = (await Promise.all(matchingTabs.map(closeUnlessUnsaved))).filter(Boolean);

  const unsavedTabsByWindow = Map.groupBy(unsavedTabs, (tab) => tab.windowId);
  for (const [tabWindowId, windowTabs] of unsavedTabsByWindow) {
    await highlightUnsavedTabs(windowTabs, tabWindowId);
  }

  const closedCount = matchingTabs.length - unsavedTabs.length;
  const closedMessage = closedCount === 1 ? "Closed 1 tab" : `Closed ${closedCount} tabs`;
  const keptMessage = unsavedTabs.length > 0 ? `, kept ${unsavedTabs.length} with unsaved text` : "";
  await showWindowToast(windowId, closedMessage + keptMessage);
};

/**
 * Returns what keepOnlyActiveTab would close for the given window: every other unlocked window and every
 * other tab of the given window.
 */
const keepOnlyActiveTabTargets = async (windowId) => {
  const [allWindows, windowTabs, lockedWindowIds] = await Promise.all([
    browser.windows.getAll(),
    browser.tabs.query({windowId}),
    getLockedWindowIds()
  ]);
  return {
    windowIds: allWindows
      .filter((window) => window.id !== windowId && !lockedWindowIds.has(window.id))
      .map((window) => window.id),
    tabIds: windowTabs.filter((tab) => !tab.active).map((tab) => tab.id),
    lockedWindowIds
  };
};

/**
 * Counts the windows and tabs keepOnlyActiveTab would close, for the popup's confirmation.
 */
const previewKeepOnlyActiveTab = async (windowId) => {
  const {windowIds, tabIds} = await keepOnlyActiveTabTargets(windowId);
  return {windowCount: windowIds.length, tabCount: tabIds.length};
};

/**
 * Closes every other window (except locked ones) and every other tab in the given window.
 */
const keepOnlyActiveTab = async (windowId) => {
  const {windowIds, tabIds, lockedWindowIds} = await keepOnlyActiveTabTargets(windowId);
  await Promise.all(windowIds.map((id) => browser.windows.remove(id)));
  if (tabIds.length > 0) {
    await browser.tabs.remove(tabIds);
  }
  await showLockedWindowsToast(windowId, lockedWindowIds);
};

browser.commands.onCommand.addListener(async (command, tab) => {
  if (command === keepOnlyActiveTabId) {
    await openPopupOn(tab?.windowId ?? (await browser.windows.getCurrent()).id, keepOnlyActiveTabId);
  } else if (command === mergeWindowsId) {
    await mergeWindows(tab?.windowId ?? (await browser.windows.getCurrent()).id);
  } else if (command === toggleWindowLockId) {
    const windowId = tab?.windowId ?? (await browser.windows.getCurrent()).id;
    const locked = await toggleWindowLock(windowId);
    await showWindowToast(windowId, locked ? "Window locked" : "Window unlocked");
  }
});

/**
 * Opens the toolbar popup of the given window directly on the view of the given action.
 */
const openPopupOn = async (windowId, actionId) => {
  await browser.action.setPopup({popup: `${popupPath}#${actionId}`});
  try {
    await browser.action.openPopup({windowId});
  } finally {
    await browser.action.setPopup({popup: popupPath});
  }
};

/**
 * Runs an action of the toolbar popup or of the toolbar button's context menu on the given window.
 */
const runAction = async (type, windowId) => {
  if (type === mergeWindowsId) {
    await mergeWindows(windowId);
  } else if (type === keepOnlyActiveTabId) {
    await keepOnlyActiveTab(windowId);
  } else if (type === moveTabToLockedWindowId) {
    await moveTabToLockedWindow(windowId);
  } else if (type === toggleWindowLockId) {
    const locked = await toggleWindowLock(windowId);
    await showWindowToast(windowId, locked ? "Window locked" : "Window unlocked");
  } else {
    throw new Error(`Unknown action: ${type}`);
  }
};

/**
 * Handles the requests of the toolbar popup. Queries are answered with their result. Actions are acknowledged
 * before they run so the popup can close right away without interrupting them.
 */
const handlePopupMessage = async ({type, windowId, domains}, sendResponse) => {
  if (type === "list-domains") {
    sendResponse(await listDomains(windowId));
    return;
  }
  if (type === "preview-keep-only-active-tab") {
    sendResponse(await previewKeepOnlyActiveTab(windowId));
    return;
  }
  sendResponse();
  if (type === closeTabsByDomainId) {
    await closeTabsByDomain(windowId, domains);
  } else {
    await runAction(type, windowId);
  }
};

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handlePopupMessage(message, sendResponse).catch((error) => console.error(`Popup action ${message.type} failed`, error));
  return true;
});

browser.runtime.onInstalled.addListener(async () => {
  // Menus survive extension updates, so remove the items of the previous version before creating them again.
  await browser.contextMenus.removeAll();
  for (const item of actionMenuItems) {
    browser.contextMenus.create({...item, contexts: ["action"]});
  }
  const currentWindow = await browser.windows.getCurrent();
  await updateBadge(currentWindow.id);
});

browser.contextMenus.onClicked.addListener(async ({menuItemId}, tab) => {
  const windowId = tab?.windowId ?? (await browser.windows.getCurrent()).id;
  if (popupViewActionIds.has(menuItemId)) {
    await openPopupOn(windowId, menuItemId);
  } else {
    await runAction(menuItemId, windowId);
  }
});

browser.windows.onRemoved.addListener(async (windowId) => {
  const lockedWindowIds = await getLockedWindowIds();
  if (lockedWindowIds.delete(windowId)) {
    await saveLockedWindowIds(lockedWindowIds);
  }
});

browser.windows.onFocusChanged.addListener(updateBadge);
browser.tabs.onActivated.addListener(({windowId}) => updateBadge(windowId));
