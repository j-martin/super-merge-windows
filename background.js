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

browser.action.onClicked.addListener(async () => {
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

  tabs = tabs.flat();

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
});

browser.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "keep-only-active-tab") {
    return;
  }

  const currentWindowId = tab?.windowId ?? (await browser.windows.getCurrent()).id;
  const activeTabId = tab?.id ?? (await browser.tabs.query({active: true, windowId: currentWindowId}))[0]?.id;
  const allWindows = await browser.windows.getAll();

  await Promise.all(
    allWindows
      .filter((window) => window.id !== currentWindowId)
      .map((window) => browser.windows.remove(window.id))
  );

  const currentWindowTabs = await browser.tabs.query({windowId: currentWindowId});
  await Promise.all(
    currentWindowTabs
      .filter((currentTab) => currentTab.id !== activeTabId)
      .map((currentTab) => browser.tabs.remove(currentTab.id))
  );
});
