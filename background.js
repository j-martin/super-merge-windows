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
const lockWindowId = "lock-window";
const toggleWindowLockId = "toggle-window-lock";
const lockedWindowIdsKey = "lockedWindowIds";
const unlockedTitle = "Merge windows";
const lockedTitle = "Merge windows (this window is locked)";

/**
 * Returns the IDs of windows that are excluded from merging.
 */
const getLockedWindowIds = async () => {
  const {[lockedWindowIdsKey]: ids = []} = await browser.storage.session.get(lockedWindowIdsKey);
  return new Set(ids);
};

/**
 * Persists the IDs of windows that are excluded from merging.
 */
const saveLockedWindowIds = (ids) => browser.storage.session.set({[lockedWindowIdsKey]: [...ids]});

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
    browser.contextMenus.update(lockWindowId, {checked: locked})
  ]);
};

/**
 * Locks or unlocks a window and returns whether it is now locked. Locked windows are never merged into
 * another window or closed by the keep-only-active-tab command.
 */
const toggleWindowLock = async (windowId) => {
  const lockedWindowIds = await getLockedWindowIds();
  if (lockedWindowIds.has(windowId)) {
    lockedWindowIds.delete(windowId);
  } else {
    lockedWindowIds.add(windowId);
  }
  await saveLockedWindowIds(lockedWindowIds);
  await updateBadge(windowId);
  return lockedWindowIds.has(windowId);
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
 * Removes duplicates, sorts and moves the tabs of every unlocked window into the current window.
 */
const mergeWindows = async () => {
  let [currentWindow, ...tabs] = await Promise.all([
    browser.windows.getCurrent(),

    ...[true, false].flatMap((currentWindow) =>
      ["normal", "popup"].map((windowType) =>
        browser.tabs.query({
          currentWindow,
          windowType
        })
      )
    )
  ]);

  const lockedWindowIds = await getLockedWindowIds();
  tabs = tabs.flat().filter((tab) => tab.windowId === currentWindow.id || !lockedWindowIds.has(tab.windowId));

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
      windowId: currentWindow.id,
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

  await highlightUnsavedTabs([...unsavedTabs], currentWindow.id);
  await showLockedWindowsToast(currentWindow.id, lockedWindowIds);
};

/**
 * Closes every other window (except locked ones) and every other tab in the current window.
 */
const keepOnlyActiveTab = async (tab) => {
  const currentWindowId = tab?.windowId ?? (await browser.windows.getCurrent()).id;
  const activeTabId = tab?.id ?? (await browser.tabs.query({active: true, windowId: currentWindowId}))[0]?.id;
  const [allWindows, lockedWindowIds] = await Promise.all([browser.windows.getAll(), getLockedWindowIds()]);

  await Promise.all(
    allWindows
      .filter((window) => window.id !== currentWindowId && !lockedWindowIds.has(window.id))
      .map((window) => browser.windows.remove(window.id))
  );

  const currentWindowTabs = await browser.tabs.query({windowId: currentWindowId});
  await Promise.all(
    currentWindowTabs
      .filter((currentTab) => currentTab.id !== activeTabId)
      .map((currentTab) => browser.tabs.remove(currentTab.id))
  );
  await showLockedWindowsToast(currentWindowId, lockedWindowIds);
};

browser.action.onClicked.addListener(async () => {
  await mergeWindows();
});

browser.commands.onCommand.addListener(async (command, tab) => {
  if (command === "keep-only-active-tab") {
    await keepOnlyActiveTab(tab);
  } else if (command === mergeWindowsId) {
    await mergeWindows();
  } else if (command === toggleWindowLockId) {
    const windowId = tab?.windowId ?? (await browser.windows.getCurrent()).id;
    const locked = await toggleWindowLock(windowId);
    await showWindowToast(windowId, locked ? "Window locked" : "Window unlocked");
  }
});

browser.runtime.onInstalled.addListener(async () => {
  // Menus survive extension updates, so remove the items of the previous version before creating them again.
  await browser.contextMenus.removeAll();
  browser.contextMenus.create({
    id: lockWindowId,
    title: "Lock this window",
    type: "checkbox",
    contexts: ["action"]
  });
  const currentWindow = await browser.windows.getCurrent();
  await updateBadge(currentWindow.id);
});

browser.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === lockWindowId) {
    await toggleWindowLock(tab?.windowId ?? (await browser.windows.getCurrent()).id);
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
