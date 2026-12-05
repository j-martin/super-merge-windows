const browser = globalThis.browser ?? globalThis.chrome;

const closedTabsKey = "closedTabs";
const maxClosedTabs = 500;
const ignoredUrls = new Set(["chrome://newtab/", "about:blank"]);

let pendingUpdate = Promise.resolve();

/**
 * Returns the tabs closed by the extension, most recent first. Each entry has an `id`, `url`, `title` and
 * `closedAt` timestamp.
 */
export const getClosedTabs = async () => {
  const { [closedTabsKey]: closedTabs = [] } =
    await browser.storage.local.get(closedTabsKey);
  return closedTabs;
};

/**
 * Applies a change to the stored closed tabs. Changes run one at a time because tabs are often closed in
 * parallel and each change rewrites the whole list.
 */
const updateClosedTabs = (change) => {
  const update = pendingUpdate.then(async () => {
    const closedTabs = await getClosedTabs();
    await browser.storage.local.set({ [closedTabsKey]: change(closedTabs) });
  });
  pendingUpdate = update.catch(() => {});
  return update;
};

/**
 * Remembers the given tabs so they can be restored later, keeping the most recent entries only.
 */
export const recordClosedTabs = (tabs) => {
  const closedAt = Date.now();
  const entries = tabs
    .filter((tab) => tab.url && !ignoredUrls.has(tab.url))
    .map((tab) => ({
      id: crypto.randomUUID(),
      url: tab.url,
      title: tab.title || tab.url,
      closedAt,
    }));
  if (entries.length === 0) {
    return Promise.resolve();
  }
  return updateClosedTabs((closedTabs) =>
    [...entries, ...closedTabs].slice(0, maxClosedTabs),
  );
};

/**
 * Removes the entries with the given IDs.
 */
export const forgetClosedTabs = (ids) => {
  const forgottenIds = new Set(ids);
  return updateClosedTabs((closedTabs) =>
    closedTabs.filter((closedTab) => !forgottenIds.has(closedTab.id)),
  );
};
