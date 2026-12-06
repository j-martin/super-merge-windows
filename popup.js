import { menuItems } from "./actions.js";
import { getClosedTabs } from "./closed-tabs.js";
import { getLockedWindowIds } from "./window-locks.js";

const browser = globalThis.browser ?? globalThis.chrome;

const backKeys = ["Escape", "Backspace", "ArrowLeft"];

const menuView = document.querySelector("#menu-view");
const menuList = document.querySelector("#menu-list");
const confirmView = document.querySelector("#confirm-view");
const confirmMessage = document.querySelector("#confirm-message");
const confirmButton = document.querySelector("#confirm");
const cancelButton = document.querySelector("#cancel");
const domainView = document.querySelector("#domain-view");
const domainList = document.querySelector("#domain-list");
const domainEmpty = document.querySelector("#domain-empty");
const closeSelectedButton = document.querySelector("#close-selected");
const unusedView = document.querySelector("#unused-view");
const unusedList = document.querySelector("#unused-list");
const historyView = document.querySelector("#history-view");
const historySearch = document.querySelector("#history-search");
const historyList = document.querySelector("#history-list");
const historyEmpty = document.querySelector("#history-empty");
const restoreSelectedButton = document.querySelector("#restore-selected");
const views = [menuView, confirmView, domainView, unusedView, historyView];

const windowIdPromise = browser.windows
  .getCurrent()
  .then((currentWindow) => currentWindow.id);

let closedTabs = [];
// Kept apart from the checkboxes so selections survive rows hidden by the search.
const selectedClosedTabIds = new Set();

/**
 * Sends a request for the popup's window to the background service worker and returns its response.
 */
const send = async (type, extra = {}) =>
  browser.runtime.sendMessage({
    type,
    windowId: await windowIdPromise,
    ...extra,
  });

/**
 * Asks the background service worker to run an action, then closes the popup.
 */
const runAndClose = async (type, extra) => {
  await send(type, extra);
  window.close();
};

/**
 * Moves the focus to the previous or next element of the list, wrapping around at both ends.
 */
const moveFocus = (elements, step) => {
  if (elements.length === 0) {
    return;
  }
  const index = elements.indexOf(document.activeElement);
  const nextIndex =
    index === -1 ? 0 : (index + step + elements.length) % elements.length;
  elements[nextIndex].focus();
};

/**
 * Returns the focus step for navigation keys, or 0 for any other key. `j` and `k` are left out where they
 * can be typed.
 */
const focusStep = (key, { vimKeys = true } = {}) => {
  if (key === "ArrowDown" || (vimKeys && key === "j")) {
    return 1;
  }
  if (key === "ArrowUp" || (vimKeys && key === "k")) {
    return -1;
  }
  return 0;
};

/**
 * Shows the given view and hides the others.
 */
const showView = (view) => {
  for (const otherView of views) {
    otherView.hidden = otherView !== view;
  }
};

const menuButtons = () => [...menuList.querySelectorAll("button")];

/**
 * Goes back to the menu, focusing the option the user came from.
 */
const showMenu = (action) => {
  showView(menuView);
  (
    menuButtons().find((button) => button.dataset.action === action) ??
    menuButtons()[0]
  ).focus();
};

/**
 * Builds a menu button with its number shortcut.
 */
const renderMenuButton = (value, text, index) => {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.setAttribute("role", "menuitem");
  button.dataset.action = value;
  const shortcut = document.createElement("kbd");
  shortcut.textContent = String(index + 1);
  const label = document.createElement("span");
  label.className = "label";
  label.textContent = text;
  button.append(shortcut, label);
  item.append(button);
  return item;
};

/**
 * Builds a checkbox row with a label and a detail shown on the right.
 */
const renderCheckboxRow = ({ value, text, detail, tooltip = text }) => {
  const item = document.createElement("li");
  const label = document.createElement("label");
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.value = value;
  const name = document.createElement("span");
  name.className = "label";
  name.textContent = text;
  name.title = tooltip;
  const detailText = document.createElement("span");
  detailText.className = "detail";
  detailText.textContent = detail;
  label.append(checkbox, name, detailText);
  item.append(label);
  return item;
};

const checkboxesOf = (list) => [
  ...list.querySelectorAll("input[type=checkbox]"),
];

const checkedValuesOf = (list) =>
  checkboxesOf(list)
    .filter((checkbox) => checkbox.checked)
    .map((checkbox) => checkbox.value);

const showDomainPicker = async () => {
  const domains = await send("list-domains");
  domainList.replaceChildren(
    ...domains.map(({ domain, count }) =>
      renderCheckboxRow({ value: domain, text: domain, detail: String(count) }),
    ),
  );
  domainEmpty.hidden = domains.length > 0;
  closeSelectedButton.disabled = true;
  showView(domainView);
  checkboxesOf(domainList)[0]?.focus();
};

const closeSelectedDomains = async () => {
  const domains = checkedValuesOf(domainList);
  if (domains.length > 0) {
    await runAndClose("close-tabs-by-domain", { domains });
  }
};

/**
 * Builds the confirmation message for keep-only-active-tab, e.g. "Close 2 other windows and 3 other tabs?".
 */
const describeKeepOnlyActiveTab = ({ windowCount, tabCount }) => {
  const parts = [
    ...(windowCount > 0
      ? [windowCount === 1 ? "1 other window" : `${windowCount} other windows`]
      : []),
    ...(tabCount > 0
      ? [tabCount === 1 ? "1 other tab" : `${tabCount} other tabs`]
      : []),
  ];
  return parts.length > 0
    ? `Close ${parts.join(" and ")}?`
    : "Nothing to close";
};

const showKeepOnlyActiveTabConfirmation = async () => {
  const preview = await send("preview-keep-only-active-tab");
  confirmMessage.textContent = describeKeepOnlyActiveTab(preview);
  confirmButton.disabled = preview.windowCount + preview.tabCount === 0;
  showView(confirmView);
  (confirmButton.disabled ? cancelButton : confirmButton).focus();
};

const confirmKeepOnlyActiveTab = async () => {
  if (!confirmButton.disabled) {
    await runAndClose("keep-only-active-tab");
  }
};

const unusedButtons = () => [
  ...unusedList.querySelectorAll("button:not(:disabled)"),
];

/**
 * Lists the durations with the number of tabs not used for that long. Durations without tabs are disabled.
 */
const showUnusedTabsPicker = async () => {
  const durations = await send("count-unused-tabs");
  unusedList.replaceChildren(
    ...durations.map(({ key, label, count }, index) => {
      const item = renderMenuButton(key, label, index);
      const button = item.querySelector("button");
      const detail = document.createElement("span");
      detail.className = "detail";
      detail.textContent = count === 1 ? "1 tab" : `${count} tabs`;
      button.append(detail);
      button.disabled = count === 0;
      return item;
    }),
  );
  showView(unusedView);
  unusedButtons()[0]?.focus();
};

/**
 * Formats how long ago a timestamp was, e.g. "now", "5m", "3h" or "2d".
 */
const formatAge = (timestamp) => {
  const minutes = Math.floor((Date.now() - timestamp) / 60_000);
  if (minutes < 1) {
    return "now";
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  if (minutes < 24 * 60) {
    return `${Math.floor(minutes / 60)}h`;
  }
  return `${Math.floor(minutes / (24 * 60))}d`;
};

/**
 * Lists the closed tabs whose title or URL contains every word of the search, keeping the selection.
 */
const renderClosedTabs = () => {
  const words = historySearch.value.toLowerCase().split(/\s+/).filter(Boolean);
  const matchingTabs = closedTabs.filter((closedTab) => {
    const haystack = `${closedTab.title} ${closedTab.url}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
  historyList.replaceChildren(
    ...matchingTabs.map((closedTab) => {
      const row = renderCheckboxRow({
        value: closedTab.id,
        text: closedTab.title,
        detail: formatAge(closedTab.closedAt),
        tooltip: closedTab.url,
      });
      row.querySelector("input").checked = selectedClosedTabIds.has(
        closedTab.id,
      );
      return row;
    }),
  );
  historyEmpty.hidden = matchingTabs.length > 0;
  historyEmpty.textContent =
    closedTabs.length === 0 ? "No closed tabs" : "No matching tabs";
  updateRestoreButton();
};

const updateRestoreButton = () => {
  const count = selectedClosedTabIds.size;
  restoreSelectedButton.disabled = count === 0;
  restoreSelectedButton.textContent =
    count <= 1 ? "Restore" : `Restore ${count} tabs`;
};

const showClosedTabs = async () => {
  closedTabs = await getClosedTabs();
  selectedClosedTabIds.clear();
  historySearch.value = "";
  renderClosedTabs();
  showView(historyView);
  historySearch.focus();
};

/**
 * Restores the selected closed tabs, or the focused one when none is selected.
 */
const restoreClosedTabs = async () => {
  const focusedId =
    document.activeElement?.closest("#history-list") &&
    document.activeElement.value;
  const ids =
    selectedClosedTabIds.size > 0
      ? [...selectedClosedTabIds]
      : [focusedId].filter(Boolean);
  if (ids.length > 0) {
    await runAndClose("restore-closed-tabs", { ids });
  }
};

const closeUnusedTabs = async (key) => {
  await runAndClose("close-unused-tabs", { duration: key });
};

const runMenuAction = async (action) => {
  if (action === "close-tabs-by-domain") {
    await showDomainPicker();
  } else if (action === "close-unused-tabs") {
    await showUnusedTabsPicker();
  } else if (action === "keep-only-active-tab") {
    await showKeepOnlyActiveTabConfirmation();
  } else if (action === "restore-closed-tabs") {
    await showClosedTabs();
  } else {
    await runAndClose(action);
  }
};

menuList.replaceChildren(
  ...menuItems.map(({ id, title }, index) =>
    renderMenuButton(id, title, index),
  ),
);

menuList.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (button) {
    await runMenuAction(button.dataset.action);
  }
});

const onMenuKeydown = async (event) => {
  const step = focusStep(event.key);
  if (step !== 0) {
    event.preventDefault();
    moveFocus(menuButtons(), step);
    return;
  }
  const shortcutButton = menuButtons()[Number(event.key) - 1];
  if (shortcutButton) {
    event.preventDefault();
    await runMenuAction(shortcutButton.dataset.action);
  }
};

domainList.addEventListener("change", () => {
  closeSelectedButton.disabled = checkedValuesOf(domainList).length === 0;
});

closeSelectedButton.addEventListener("click", closeSelectedDomains);

const onDomainKeydown = async (event) => {
  const step = focusStep(event.key);
  if (step !== 0) {
    event.preventDefault();
    moveFocus(checkboxesOf(domainList), step);
  } else if (event.key === "Enter") {
    event.preventDefault();
    await closeSelectedDomains();
  } else if (backKeys.includes(event.key)) {
    event.preventDefault();
    showMenu("close-tabs-by-domain");
  }
};

confirmButton.addEventListener("click", confirmKeepOnlyActiveTab);
cancelButton.addEventListener("click", () => showMenu("keep-only-active-tab"));

const onConfirmKeydown = async (event) => {
  if (event.key === "y") {
    event.preventDefault();
    await confirmKeepOnlyActiveTab();
  } else if ([...backKeys, "n"].includes(event.key)) {
    event.preventDefault();
    showMenu("keep-only-active-tab");
  } else if (focusStep(event.key) !== 0) {
    event.preventDefault();
    moveFocus([confirmButton, cancelButton], focusStep(event.key));
  }
};

unusedList.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (button) {
    await closeUnusedTabs(button.dataset.action);
  }
});

const onUnusedKeydown = async (event) => {
  const step = focusStep(event.key);
  const shortcutButton = [...unusedList.querySelectorAll("button")][
    Number(event.key) - 1
  ];
  if (step !== 0) {
    event.preventDefault();
    moveFocus(unusedButtons(), step);
  } else if (shortcutButton && !shortcutButton.disabled) {
    event.preventDefault();
    await closeUnusedTabs(shortcutButton.dataset.action);
  } else if (backKeys.includes(event.key)) {
    event.preventDefault();
    showMenu("close-unused-tabs");
  }
};

historySearch.addEventListener("input", renderClosedTabs);
historyList.addEventListener("change", ({ target }) => {
  if (target.checked) {
    selectedClosedTabIds.add(target.value);
  } else {
    selectedClosedTabIds.delete(target.value);
  }
  updateRestoreButton();
});
restoreSelectedButton.addEventListener("click", restoreClosedTabs);

const onHistoryKeydown = async (event) => {
  const inSearch = event.target === historySearch;
  const checkboxes = checkboxesOf(historyList);
  const step = focusStep(event.key, { vimKeys: false });
  if (event.key === "Escape") {
    event.preventDefault();
    showMenu("restore-closed-tabs");
  } else if (event.key === "Enter") {
    event.preventDefault();
    await restoreClosedTabs();
  } else if (inSearch) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      checkboxes[0]?.focus();
    }
  } else if (step === -1 && document.activeElement === checkboxes[0]) {
    event.preventDefault();
    historySearch.focus();
  } else if (step !== 0) {
    event.preventDefault();
    moveFocus(checkboxes, step);
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    showMenu("restore-closed-tabs");
  } else if (
    event.key === "Backspace" ||
    (event.key.length === 1 && event.key !== " ")
  ) {
    // Typing from the list goes to the search box, which receives the key once it has the focus.
    historySearch.focus();
  }
};

const keydownHandlers = new Map([
  [menuView, onMenuKeydown],
  [domainView, onDomainKeydown],
  [confirmView, onConfirmKeydown],
  [unusedView, onUnusedKeydown],
  [historyView, onHistoryKeydown],
]);

// Sent by the background service worker when the menu's shortcut is pressed while the menu is open.
browser.runtime.onMessage.addListener(({ type }) => {
  if (type === "close-popup") {
    window.close();
  }
});

// Keys are handled at the document level so they still work when nothing in the visible view has the focus.
document.addEventListener("keydown", async (event) => {
  const visibleView = views.find((view) => !view.hidden);
  await keydownHandlers.get(visibleView)?.(event);
});

const initialAction = location.hash.slice(1);
if (menuItems.some((item) => item.id === initialAction && item.view)) {
  menuView.hidden = true;
  runMenuAction(initialAction).catch((error) =>
    console.error(`Could not open ${initialAction}`, error),
  );
} else {
  menuButtons()[0].focus();
}

/**
 * Shows "Unlock this window" when the popup's window is locked. Storage is read directly because waking the
 * background service worker would delay the menu.
 */
const updateLockLabel = async () => {
  const [windowId, lockedWindowIds] = await Promise.all([
    windowIdPromise,
    getLockedWindowIds(),
  ]);
  const lockButton = menuButtons().find(
    (button) => button.dataset.action === "toggle-window-lock",
  );
  lockButton.querySelector(".label").textContent = lockedWindowIds.has(windowId)
    ? "Unlock this window"
    : "Lock this window";
};

updateLockLabel().catch((error) =>
  console.error("Could not read the window lock", error),
);
