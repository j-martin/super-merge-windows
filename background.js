const browser = globalThis.browser ?? globalThis.chrome;

const closePatterns = [
  "chrome://newtab/",
  /https:\/\/.*.slack.com\/archives\/.*/,
  /^https:\/\/accounts\.google\.com\/info\/sessionexpired/,
]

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
  const urlsSeen = new Set();

  for (const tab of tabs) {
    if (!urlsSeen.has(tab.url)) {
      uniqueTabs.push(tab);
      urlsSeen.add(tab.url);
    } else {
      await browser.tabs.remove(tab.id);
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
    for (const pattern of closePatterns) {
      if (tab.url.match(pattern)) {
        await browser.tabs.remove(tab.id);
        break
      }
    }
    if (tab.title?.startsWith("Redirect")) {
      await browser.tabs.remove(tab.id);
    }
  }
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
