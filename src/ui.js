export const $ = (selector) => document.querySelector(selector);
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

export const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

const dataset = (data) => Object.entries(data).map(([key, value]) => ` data-${key}="${esc(value)}"`).join("");

export const iconButton = (name, label, data) =>
  `<button type="button" class="icon-button" aria-label="${esc(label)}" title="${esc(label)}"${dataset(data)}>${icon(name)}</button>`;

export const check = (checked, label, data) =>
  `<button type="button" class="check" role="checkbox" aria-checked="${Boolean(checked)}" aria-label="${esc(label)}"${dataset(data)}>${icon("check")}</button>`;

export const segmented = (label, action, items, current) =>
  `<div class="segmented" role="group" aria-label="${esc(label)}">${items.map(([value, name]) =>
    `<button type="button" data-action="${action}" data-value="${esc(value)}" data-key="${action}:${esc(value)}" aria-pressed="${value === current}">${esc(name)}</button>`).join("")}</div>`;

function changed(field) {
  if (field.type === "checkbox" || field.type === "radio") return field.checked !== field.defaultChecked;
  if (field instanceof HTMLSelectElement) {
    const initial = Math.max(0, [...field.options].findIndex((option) => option.defaultSelected));
    return field.options.length > 0 && field.selectedIndex !== initial;
  }
  return "defaultValue" in field && field.value !== field.defaultValue;
}

export const isDirty = (root) => [...root.querySelectorAll("input, textarea, select")].some(changed);

// Replaces markup without losing drafts, open sections, scroll position or keyboard focus.
export function renderInto(container, html) {
  const kept = new Map();
  for (const element of container.querySelectorAll("[data-keep]")) {
    if (element instanceof HTMLDetailsElement) kept.set(element.dataset.keep, element.open);
    else if (changed(element)) kept.set(element.dataset.keep, element.value);
  }
  const scrolls = new Map([...container.querySelectorAll("[data-scroll]")].map((item) => [item.dataset.scroll, item.scrollLeft]));
  const keyOf = (element) => element?.dataset.key ?? element?.dataset.keep;
  const keyed = () => [...container.querySelectorAll("[data-key], [data-keep]")];
  const active = container.contains(document.activeElement) ? document.activeElement : null;
  const activeKey = keyOf(active);
  const position = activeKey === undefined ? -1 : keyed().indexOf(active);
  const caret = active && ["text", "textarea"].includes(active.type) ? [active.selectionStart, active.selectionEnd] : null;
  container.innerHTML = html;
  for (const element of container.querySelectorAll("[data-keep]")) {
    if (!kept.has(element.dataset.keep)) continue;
    if (element instanceof HTMLDetailsElement) element.open = kept.get(element.dataset.keep);
    else element.value = kept.get(element.dataset.keep);
  }
  for (const element of container.querySelectorAll("[data-scroll]")) element.scrollLeft = scrolls.get(element.dataset.scroll) ?? 0;
  if (position < 0) return;
  const candidates = keyed();
  const target = candidates.find((element) => keyOf(element) === activeKey) ??
    candidates[Math.min(position, candidates.length - 1)];
  target?.focus({ preventScroll: true });
  if (caret && keyOf(target) === activeKey) target.setSelectionRange(...caret);
}

export function toast(message, { error = false, undo = null } = {}) {
  const region = $("#toasts");
  // One update at a time; errors stay until dismissed.
  for (const existing of [...region.children]) if (existing.dataset.message === message || !existing.classList.contains("error")) existing.remove();
  while (region.children.length > 2) region.firstElementChild.remove();
  const element = document.createElement("div");
  element.className = `toast${error ? " error" : ""}`;
  element.dataset.message = message;
  element.setAttribute("role", error ? "alert" : "status");
  const text = document.createElement("span");
  text.textContent = message;
  element.append(text);
  if (undo) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "link";
    button.textContent = "Undo";
    button.addEventListener("click", () => { element.remove(); undo(); });
    element.append(button);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.className = "icon-button";
  close.setAttribute("aria-label", "Dismiss");
  close.innerHTML = icon("close");
  close.addEventListener("click", () => element.remove());
  element.append(close);
  region.append(element);
  if (error) return;
  let timer;
  const start = () => { clearTimeout(timer); timer = setTimeout(() => element.remove(), undo ? 8000 : 4000); };
  for (const type of ["pointerenter", "focusin"]) element.addEventListener(type, () => clearTimeout(timer));
  for (const type of ["pointerleave", "focusout"]) element.addEventListener(type, start);
  start();
}

export function ask(title, { detail = "", confirm = "Delete", cancel = "Cancel", danger = true } = {}) {
  const dialog = $("#confirm-dialog");
  $("#confirm-title").textContent = title;
  $("#confirm-detail").textContent = detail;
  $("#confirm-detail").hidden = !detail;
  const yes = dialog.querySelector("[data-confirm='yes']");
  yes.textContent = confirm;
  yes.className = danger ? "danger-solid" : "primary";
  dialog.querySelector("[data-confirm='no']").textContent = cancel;
  dialog.returnValue = "";
  dialog.showModal();
  dialog.querySelector("[data-confirm='no']").focus();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true });
  });
}
