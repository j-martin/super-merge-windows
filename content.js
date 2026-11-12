const touchedFields = (globalThis.__superMergeWindowsTouched ??= new Set());

document.addEventListener(
  "input",
  (event) => {
    if (event.isTrusted) {
      touchedFields.add(event.composedPath()[0]);
    }
  },
  true
);
