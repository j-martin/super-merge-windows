const browser = globalThis.browser ?? globalThis.chrome;

const lockedWindowIdsKey = "lockedWindowIds";

/**
 * Returns the IDs of windows that are excluded from merging.
 */
export const getLockedWindowIds = async () => {
  const { [lockedWindowIdsKey]: ids = [] } =
    await browser.storage.session.get(lockedWindowIdsKey);
  return new Set(ids);
};

/**
 * Persists the IDs of windows that are excluded from merging.
 */
export const saveLockedWindowIds = (ids) =>
  browser.storage.session.set({ [lockedWindowIdsKey]: [...ids] });
