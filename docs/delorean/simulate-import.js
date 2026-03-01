// simulate-import.js — DeLorean Timecard Auto-Entry Script
// Paste this entire script into the DeLorean app's browser DevTools console.
// It will auto-fill the timecard entry form for each record in IMPORT_DATA.

// ─── Configuration ───────────────────────────────────────────────────────────

const ACTION_DELAY = 150; // ms between actions — increase if app is slow

// ─── Test Data ────────────────────────────────────────────────────────────────
// Edit these records to match the entries you want to import.
// Only keys present in each object will be filled; others are skipped.

const IMPORT_DATA = [
  { TLP: "12345", Hours: "2.0", Description: "Development work on authentication feature" },
  { TLP: "12345", DLG: "67890", QAN: "11111", Hours: "1.5", Description: "Code review and testing" },
  { TLP: "99999", PRJ: "ABC01", Hours: "0.5", Description: "Team standup", Product: "Core" },
];

// ─── Field Order ─────────────────────────────────────────────────────────────
// Must match left-to-right, top-to-bottom order of fields in the form.

const FIELD_ORDER = ["TLP", "DLG", "QAN", "PRJ", "Hours", "Description", "Product", "SLG", "Customer", "Code"];

// ─── Utilities ────────────────────────────────────────────────────────────────

const LOG_PREFIX = "[simulate-import]";

function log(...args) {
  console.log(LOG_PREFIX, ...args);
}

function warn(...args) {
  console.warn(LOG_PREFIX, ...args);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ─── Field Detection ─────────────────────────────────────────────────────────

/**
 * Strategy A: find an input by searching for a label whose text matches fieldName.
 * Tries label[for=], then parent/sibling traversal.
 */
function findInputByLabel(fieldName) {
  // Search all label elements
  const labels = Array.from(document.querySelectorAll("label, th, [class*='label'], [class*='field-name']"));
  for (const label of labels) {
    if (label.textContent.trim() === fieldName) {
      // Try label[for=] association
      if (label.htmlFor) {
        const input = document.getElementById(label.htmlFor);
        if (input) return input;
      }
      // Try sibling input
      const sibling = label.nextElementSibling;
      if (sibling && (sibling.tagName === "INPUT" || sibling.tagName === "TEXTAREA")) {
        return sibling;
      }
      // Try sibling container that contains an input
      if (sibling) {
        const nested = sibling.querySelector("input, textarea");
        if (nested) return nested;
      }
      // Try parent container's input (excluding the label itself)
      const parent = label.parentElement;
      if (parent) {
        const inputs = parent.querySelectorAll("input:not([type='hidden']):not([type='button']):not([type='submit']), textarea");
        if (inputs.length === 1) return inputs[0];
      }
    }
  }
  return null;
}

/**
 * Returns all visible, enabled text inputs and textareas in DOM order.
 */
function getVisibleInputs() {
  const all = Array.from(document.querySelectorAll(
    "input:not([type='hidden']):not([type='button']):not([type='submit']):not([type='checkbox']):not([type='radio']), textarea"
  ));
  return all.filter(el => {
    if (el.disabled || el.readOnly) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

/**
 * Build a map of { fieldName -> inputElement } using label search first,
 * then positional fallback.
 */
function buildFieldMap() {
  const fieldMap = {};
  const usedFallback = [];

  for (const fieldName of FIELD_ORDER) {
    const byLabel = findInputByLabel(fieldName);
    if (byLabel) {
      fieldMap[fieldName] = byLabel;
    } else {
      usedFallback.push(fieldName);
    }
  }

  // Positional fallback for fields not found by label
  if (usedFallback.length > 0) {
    warn("Could not find by label, attempting positional fallback for:", usedFallback);
    const visibleInputs = getVisibleInputs();
    // Remove inputs already mapped
    const mappedInputs = new Set(Object.values(fieldMap));
    const unmappedInputs = visibleInputs.filter(el => !mappedInputs.has(el));

    usedFallback.forEach((fieldName, i) => {
      if (unmappedInputs[i]) {
        warn(`  Positional fallback: "${fieldName}" -> input[${i}] (${unmappedInputs[i].outerHTML.slice(0, 80)})`);
        fieldMap[fieldName] = unmappedInputs[i];
      } else {
        warn(`  No input found for field "${fieldName}" (positional index ${i} out of range)`);
      }
    });
  }

  return fieldMap;
}

// ─── Value Entry ─────────────────────────────────────────────────────────────

/**
 * Fill a single input with a value using React-compatible native setter dispatch.
 */
async function fillField(input, fieldName, value) {
  input.focus();
  await sleep(ACTION_DELAY);

  // Use native value setter (React-compatible)
  const nativeInputValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")
    || Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");

  if (nativeInputValueSetter && nativeInputValueSetter.set) {
    nativeInputValueSetter.set.call(input, value);
  } else {
    input.value = value;
  }

  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));

  // Dispatch Tab key events as a "commit field" signal for apps that listen
  pressTab(input);

  await sleep(ACTION_DELAY);
  log(`  Set ${fieldName} = "${value}"`);
}

/**
 * Dispatch Tab keydown + keyup on the given element (commit signal only).
 * Does not move focus — navigation is handled by direct element.focus() calls.
 */
function pressTab(element) {
  const tabKeyProps = { key: "Tab", code: "Tab", keyCode: 9, which: 9, bubbles: true, cancelable: true };
  element.dispatchEvent(new KeyboardEvent("keydown", tabKeyProps));
  element.dispatchEvent(new KeyboardEvent("keyup", tabKeyProps));
}

// ─── Next Button ─────────────────────────────────────────────────────────────

function findNextButton() {
  const candidates = Array.from(document.querySelectorAll(
    "button, input[type='button'], input[type='submit'], [role='button']"
  ));
  return candidates.find(el => el.textContent.trim().toLowerCase() === "next")
    || candidates.find(el => el.value && el.value.trim().toLowerCase() === "next")
    || null;
}

// ─── Record Entry ─────────────────────────────────────────────────────────────

async function enterRecord(record, fieldMap) {
  for (const fieldName of FIELD_ORDER) {
    if (!(fieldName in record)) continue;
    if (!(fieldName in fieldMap)) {
      warn(`  Field "${fieldName}" not found in form — skipping`);
      continue;
    }
    await fillField(fieldMap[fieldName], fieldName, record[fieldName]);
  }

  const nextBtn = findNextButton();
  if (!nextBtn) {
    warn("  Next button not found — skipping click");
    return;
  }
  log("  Clicking Next button");
  nextBtn.click();
  await sleep(500); // Wait for form reset
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function runImport() {
  log(`Starting import of ${IMPORT_DATA.length} records...`);

  // Build field map once (assumes form stays open and fields don't change)
  const fieldMap = buildFieldMap();
  const detectedFields = Object.keys(fieldMap);
  log(`Detected fields: ${detectedFields.join(", ")}`);

  for (let i = 0; i < IMPORT_DATA.length; i++) {
    const record = IMPORT_DATA[i];
    log(`Record ${i + 1} / ${IMPORT_DATA.length}:`, record);
    // Rebuild field map each record in case the form re-renders after Next
    const currentFieldMap = i === 0 ? fieldMap : buildFieldMap();
    await enterRecord(record, currentFieldMap);
  }

  log("Import complete!");
}

runImport();
