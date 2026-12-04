import { getLockedWindowIds } from "./window-locks.js";

const browser = globalThis.browser ?? globalThis.chrome;

const menuView = document.querySelector("#menu-view");
const domainView = document.querySelector("#domain-view");
const domainList = document.querySelector("#domain-list");
const domainEmpty = document.querySelector("#domain-empty");
const closeSelectedButton = document.querySelector("#close-selected");
const confirmView = document.querySelector("#confirm-view");
const confirmMessage = document.querySelector("#confirm-message");
const confirmButton = document.querySelector("#confirm");
const cancelButton = document.querySelector("#cancel");
const lockLabel = document.querySelector("#lock-label");
const menuButtons = [...menuView.querySelectorAll("button[data-action]")];

const windowIdPromise = browser.windows
  .getCurrent()
  .then((currentWindow) => currentWindow.id);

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
 * Returns the focus step for navigation keys, or 0 for any other key.
 */
const focusStep = (key) => {
  if (key === "ArrowDown" || key === "j") {
    return 1;
  }
  if (key === "ArrowUp" || key === "k") {
    return -1;
  }
  return 0;
};

const domainCheckboxes = () => [
  ...domainList.querySelectorAll("input[type=checkbox]"),
];

const selectedDomains = () =>
  domainCheckboxes()
    .filter((checkbox) => checkbox.checked)
    .map((checkbox) => checkbox.value);

/**
 * Builds a checkbox row showing a domain and its tab count.
 */
const renderDomain = ({ domain, count }) => {
  const item = document.createElement("li");
  const label = document.createElement("label");
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.value = domain;
  const name = document.createElement("span");
  name.className = "domain";
  name.textContent = domain;
  name.title = domain;
  const tabCount = document.createElement("span");
  tabCount.className = "count";
  tabCount.textContent = String(count);
  label.append(checkbox, name, tabCount);
  item.append(label);
  return item;
};

/**
 * Shows the given view and hides the others.
 */
const showView = (view) => {
  for (const otherView of [menuView, domainView, confirmView]) {
    otherView.hidden = otherView !== view;
  }
};

/**
 * Goes back to the menu, focusing the option the user came from.
 */
const showMenu = (action) => {
  showView(menuView);
  (
    menuButtons.find((button) => button.dataset.action === action) ??
    menuButtons[0]
  ).focus();
};

const showDomainPicker = async () => {
  const domains = await send("list-domains");
  domainList.replaceChildren(...domains.map(renderDomain));
  domainEmpty.hidden = domains.length > 0;
  closeSelectedButton.disabled = true;
  showView(domainView);
  domainCheckboxes()[0]?.focus();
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

const closeSelectedDomains = async () => {
  const domains = selectedDomains();
  if (domains.length === 0) {
    return;
  }
  await runAndClose("close-tabs-by-domain", { domains });
};

const runMenuAction = async (action) => {
  if (action === "close-tabs-by-domain") {
    await showDomainPicker();
  } else if (action === "keep-only-active-tab") {
    await showKeepOnlyActiveTabConfirmation();
  } else {
    await runAndClose(action);
  }
};

menuView.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (button) {
    await runMenuAction(button.dataset.action);
  }
});

menuView.addEventListener("keydown", async (event) => {
  const step = focusStep(event.key);
  if (step !== 0) {
    event.preventDefault();
    moveFocus(menuButtons, step);
    return;
  }
  const shortcutButton = menuButtons[Number(event.key) - 1];
  if (shortcutButton) {
    event.preventDefault();
    await runMenuAction(shortcutButton.dataset.action);
  }
});

domainList.addEventListener("change", () => {
  closeSelectedButton.disabled = selectedDomains().length === 0;
});

closeSelectedButton.addEventListener("click", closeSelectedDomains);

domainView.addEventListener("keydown", async (event) => {
  const step = focusStep(event.key);
  if (step !== 0) {
    event.preventDefault();
    moveFocus(domainCheckboxes(), step);
  } else if (event.key === "Enter") {
    event.preventDefault();
    await closeSelectedDomains();
  } else if (
    event.key === "Escape" ||
    event.key === "Backspace" ||
    event.key === "ArrowLeft"
  ) {
    event.preventDefault();
    showMenu("close-tabs-by-domain");
  }
});

confirmButton.addEventListener("click", confirmKeepOnlyActiveTab);
cancelButton.addEventListener("click", () => showMenu("keep-only-active-tab"));

confirmView.addEventListener("keydown", async (event) => {
  if (event.key === "y") {
    event.preventDefault();
    await confirmKeepOnlyActiveTab();
  } else if (["Escape", "Backspace", "ArrowLeft", "n"].includes(event.key)) {
    event.preventDefault();
    showMenu("keep-only-active-tab");
  } else if (focusStep(event.key) !== 0) {
    event.preventDefault();
    moveFocus([confirmButton, cancelButton], focusStep(event.key));
  }
});

const initialAction = location.hash.slice(1);
if (initialAction) {
  menuView.hidden = true;
  runMenuAction(initialAction).catch((error) =>
    console.error(`Could not open ${initialAction}`, error),
  );
} else {
  menuButtons[0].focus();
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
  lockLabel.textContent = lockedWindowIds.has(windowId)
    ? "Unlock this window"
    : "Lock this window";
};

updateLockLabel().catch((error) =>
  console.error("Could not read the window lock", error),
);
