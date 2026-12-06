import {distractingSites, menuItems, unusedDurations} from "./actions.js";
import {forgetClosedTabs, getClosedTabs, recordClosedTabs} from "./closed-tabs.js";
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
const closeDistractingTabsId = "close-distracting-tabs";
const closeUnusedTabsId = "close-unused-tabs";
const keepOnlyActiveTabId = "keep-only-active-tab";
const moveTabToLockedWindowId = "move-tab-to-locked-window";
const toggleWindowLockId = "toggle-window-lock";
const restoreClosedTabsId = "restore-closed-tabs";
const openMenuId = "open-menu";
const closePopupId = "close-popup";
const popupPath = "popup.html";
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
 * Closes the given tabs and remembers them so they can be restored from the popup.
 */
const removeTabs = async (tabs) => {
  if (tabs.length === 0) {
    return;
  }
  await browser.tabs.remove(tabs.map((tab) => tab.id));
  await recordClosedTabs(tabs);
};

/**
 * Closes the given windows and remembers their tabs so they can be restored from the popup.
 */
const removeWindows = async (windowIds) => {
  await Promise.all(
    windowIds.map(async (windowId) => {
      const tabs = await browser.tabs.query({windowId});
      await browser.windows.remove(windowId);
      await recordClosedTabs(tabs);
    })
  );
};

/**
 * Closes a tab unless it has user-typed text, in which case the tab is kept and returned.
 */
const closeUnlessUnsaved = async (tab) => {
  if (await hasUserText(tab.id)) {
    return tab;
  }
  await removeTabs([tab]);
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
 * Closes the tabs of the given window and every unlocked window that match the predicate, then shows how many
 * were closed. Tabs with user-typed text are kept and grouped in an "Unsaved" tab group in their own window.
 */
const closeMatchingTabs = async (windowId, predicate) => {
  const {tabs} = await queryMergeableTabs(windowId);
  const matchingTabs = tabs.filter(predicate);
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
 * Closes the tabs of the given domains in the given window and every unlocked window.
 */
const closeTabsByDomain = async (windowId, domains) => {
  const selectedDomains = new Set(domains);
  await closeMatchingTabs(windowId, (tab) => selectedDomains.has(domainOf(tab.url)));
};

/**
 * Closes the tabs of the distracting sites in the given window and every unlocked window.
 */
const closeDistractingTabs = async (windowId) => {
  await closeMatchingTabs(windowId, (tab) => distractingSites.some((site) => site.pattern.test(tab.url)));
};

/**
 * Returns a predicate matching tabs not used for the given duration. Active and pinned tabs are never matched,
 * nor are tabs Chrome has no access time for.
 */
const isUnusedFor = (durationMs, now = Date.now()) => (tab) =>
  !tab.active && !tab.pinned && tab.lastAccessed !== undefined && now - tab.lastAccessed >= durationMs;

/**
 * Returns the duration with the given key, failing on unknown keys.
 */
const unusedDuration = (key) => {
  const duration = unusedDurations.find((candidate) => candidate.key === key);
  if (!duration) {
    throw new Error(`Unknown unused duration: ${key}`);
  }
  return duration;
};

/**
 * Counts, for each duration, the tabs of the given window and every unlocked window not used for that long.
 */
const countUnusedTabs = async (windowId) => {
  const {tabs} = await queryMergeableTabs(windowId);
  const now = Date.now();
  return unusedDurations.map(({key, label, ms}) => ({key, label, count: tabs.filter(isUnusedFor(ms, now)).length}));
};

/**
 * Closes the tabs of the given window and every unlocked window not used for the duration with the given key.
 */
const closeUnusedTabs = async (windowId, durationKey) => {
  await closeMatchingTabs(windowId, isUnusedFor(unusedDuration(durationKey).ms));
};

/**
 * Reopens the closed tabs with the given IDs in the given window, in the background, and forgets them.
 */
const restoreClosedTabs = async (windowId, ids) => {
  const selectedIds = new Set(ids);
  const closedTabs = (await getClosedTabs()).filter((closedTab) => selectedIds.has(closedTab.id));
  for (const {url} of closedTabs.reverse()) {
    await browser.tabs.create({url, windowId, active: false});
  }
  await forgetClosedTabs(closedTabs.map((closedTab) => closedTab.id));
  await showWindowToast(windowId, closedTabs.length === 1 ? "Restored 1 tab" : `Restored ${closedTabs.length} tabs`);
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
    tabs: windowTabs.filter((tab) => !tab.active),
    lockedWindowIds
  };
};

/**
 * Counts the windows and tabs keepOnlyActiveTab would close, for the popup's confirmation.
 */
const previewKeepOnlyActiveTab = async (windowId) => {
  const {windowIds, tabs} = await keepOnlyActiveTabTargets(windowId);
  return {windowCount: windowIds.length, tabCount: tabs.length};
};

/**
 * Closes every other window (except locked ones) and every other tab in the given window.
 */
const keepOnlyActiveTab = async (windowId) => {
  const {windowIds, tabs, lockedWindowIds} = await keepOnlyActiveTabTargets(windowId);
  await removeWindows(windowIds);
  await removeTabs(tabs);
  await showLockedWindowsToast(windowId, lockedWindowIds);
};

/**
 * Opens the toolbar menu of the given window. When the menu is already open, merges the windows and closes
 * the menu instead, so pressing the menu's shortcut twice merges.
 */
const openMenuOrMerge = async (windowId) => {
  const popups = await browser.runtime.getContexts({contextTypes: ["POPUP"]});
  if (popups.length === 0) {
    await browser.action.openPopup({windowId});
    return;
  }
  await mergeWindows(windowId);
  await browser.runtime.sendMessage({type: closePopupId});
};

browser.commands.onCommand.addListener(async (command, tab) => {
  if (command === openMenuId) {
    await openMenuOrMerge(tab?.windowId ?? (await browser.windows.getCurrent()).id);
  } else if (command === keepOnlyActiveTabId) {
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
 * Runs an action of the toolbar popup or of the toolbar button's context menu on the given window. Actions
 * that need the popup's UI receive the user's choice through the options.
 */
const runAction = async (type, windowId, {domains, duration, ids} = {}) => {
  if (type === mergeWindowsId) {
    await mergeWindows(windowId);
  } else if (type === closeTabsByDomainId) {
    await closeTabsByDomain(windowId, domains);
  } else if (type === closeDistractingTabsId) {
    await closeDistractingTabs(windowId);
  } else if (type === closeUnusedTabsId) {
    await closeUnusedTabs(windowId, duration);
  } else if (type === restoreClosedTabsId) {
    await restoreClosedTabs(windowId, ids);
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
const handlePopupMessage = async ({type, windowId, ...options}, sendResponse) => {
  if (type === "list-domains") {
    sendResponse(await listDomains(windowId));
  } else if (type === "preview-keep-only-active-tab") {
    sendResponse(await previewKeepOnlyActiveTab(windowId));
  } else if (type === "count-unused-tabs") {
    sendResponse(await countUnusedTabs(windowId));
  } else {
    sendResponse();
    await runAction(type, windowId, options);
  }
};

/**
 * Builds the toolbar button's context menu from the popup's menu items. Grouped items are nested under their
 * parent, and the unused tabs item lists its durations directly instead of opening the popup.
 */
const createContextMenu = () => {
  const createdGroups = new Set();
  for (const {id, title, type, group} of menuItems) {
    if (group && !createdGroups.has(group.id)) {
      browser.contextMenus.create({id: group.id, title: group.title, contexts: ["action"]});
      createdGroups.add(group.id);
    }
    browser.contextMenus.create({id, title, type, parentId: group?.id, contexts: ["action"]});
  }
  for (const {key, label} of unusedDurations) {
    browser.contextMenus.create({id: `${closeUnusedTabsId}:${key}`, title: label, parentId: closeUnusedTabsId, contexts: ["action"]});
  }
};

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handlePopupMessage(message, sendResponse).catch((error) => console.error(`Popup action ${message.type} failed`, error));
  return true;
});

browser.runtime.onInstalled.addListener(async () => {
  // Menus survive extension updates, so remove the items of the previous version before creating them again.
  await browser.contextMenus.removeAll();
  createContextMenu();
  const currentWindow = await browser.windows.getCurrent();
  await updateBadge(currentWindow.id);
});

browser.contextMenus.onClicked.addListener(async ({menuItemId}, tab) => {
  const windowId = tab?.windowId ?? (await browser.windows.getCurrent()).id;
  const [actionId, duration] = String(menuItemId).split(":");
  if (actionId === closeUnusedTabsId) {
    await runAction(actionId, windowId, {duration});
  } else if (menuItems.find((item) => item.id === actionId)?.view) {
    await openPopupOn(windowId, actionId);
  } else {
    await runAction(actionId, windowId);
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
