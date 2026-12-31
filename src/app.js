import { DriveFoodRepository, applyFoodChange, emptyFood, validateFood, validUrl } from "./food.js";
import { CLIENT_ID, GoogleAuthorizationError, GoogleClient, SCOPES, SESSION_KEY, addDays, calendarWindow, deleteRecurringEvents, eventTimes, groupEvents, localDate, localDateTimeInput, localDateTimeOffset, monday, parseDate, readGoogleSession, recurringDeletionTargets, suggestTask } from "./google.js";
import { importRecipe } from "./recipe-import.js";
import { resizeColumns } from "./layout.js";
import { DriveFinancesRepository, emptyFinances, fiveYearPlanText, validateFinances } from "./finances.js";
import { DriveFitnessRepository, applyFitnessChange, emptyFitness, validateFitness } from "./fitness.js";
import { DEFAULT_REST_SECONDS, GuidedWorkout } from "./guided-workout.js";
import { LocalSnapshotRepository, LocalTestClient } from "./testing.js";
import { previewRevision } from "./version.js";
import { DrivePlannerRepository, emptyPlanner, routineEvent, validatePlanner } from "./planner.js";

const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const attr = esc;
const addIcon = '<svg class="add-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg>';
const editIcon = '<svg class="edit-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path transform="translate(.5 -.5)" d="M4 20l4-.8 11-11-3.2-3.2-11 11L4 20zM13.5 7.3l3.2 3.2"/></svg>';
const saveIcon = '<svg class="save-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h12l4 4v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h1z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/></svg>';
const saveButton = (label) => `<button class="icon-action" aria-label="${attr(label)}" title="${attr(label)}">${saveIcon}</button>`;
const today = () => parseDate(localDate(new Date()));
const displayDate = (date) => date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const displayToday = (date) => date.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
const importedAttribution = new WeakMap();
const THEME_KEY = "jarvis-theme";
const EVENT_COLORS = [
  ["", "Calendar default"],
  ["1", "Lavender"],
  ["2", "Sage"],
  ["3", "Grape"],
  ["4", "Flamingo"],
  ["5", "Banana"],
  ["6", "Tangerine"],
  ["7", "Peacock"],
  ["8", "Graphite"],
  ["9", "Blueberry"],
  ["10", "Basil"],
  ["11", "Tomato"],
];
const EVENT_COLOR_HEX = {
  "1": "#a4bdfc", "2": "#7ae7bf", "3": "#dbadff", "4": "#ff887c",
  "5": "#fbd75b", "6": "#ffb878", "7": "#46d6db", "8": "#e1e1e1",
  "9": "#5484ed", "10": "#51b749", "11": "#dc2127",
};
const state = {
  google: null, testing: false, foodRepo: null, food: null, sha: null, foodBusy: false, foodDirty: false, expiryTimer: null,
  financeRepo: null, financeSha: null, financeBusy: false, pendingFinances: null, financeBase: null, financeTab: null, financeDirty: new Set(),
  fitnessRepo: null, fitness: null, fitnessSha: null, fitnessBusy: false, fitnessDirty: false, fitnessKey: null, pendingFitness: null,
  guidedWorkout: null, guidedTimer: null,
  plannerRepo: null, planner: null, plannerSha: null, plannerBase: null, plannerBusy: false, plannerKey: null, pendingPlanner: null, routineDirty: false, plannerDay: null,
  lists: [], events: [], todayEvents: [], view: "week", selected: today(), week: monday(today()), choice: null, foodFeedback: null,
  calendarSelection: new Map(), calendarDeleting: false, calendarLoadId: 0,
  foodKey: null, layoutKey: null, financesKey: null, finances: null, pendingFood: null, editingDays: new Set(), customizing: false,
};

function notice(message, error = false) {
  const element = $("#notice");
  element.textContent = message;
  element.classList.toggle("error", error);
  element.hidden = !message;
}

const syncText = (google, local) => state.testing ? local : google;

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  for (const button of document.querySelectorAll("[data-action='theme-toggle']")) {
    button.textContent = theme === "dark" ? "Light mode" : "Dark mode";
  }
}

function localStatus(target, message) {
  if (target.matches(".homepage-grid > section")) target = target.querySelector(".section-inner");
  let element = target.querySelector(":scope > .local-notice");
  if (!element) {
    element = document.createElement("div");
    element.className = "local-notice";
    element.setAttribute("role", "status");
    target.append(element);
  }
  element.classList.remove("error");
  element.setAttribute("role", "status");
  element.textContent = message;
}

function fail(error, target = null) {
  let calendarInterrupted = false;
  if (error instanceof GoogleAuthorizationError) {
    if (error.client !== state.google) return;
    calendarInterrupted = state.calendarDeleting || error.calendarDeletionInterrupted;
    disconnectGoogle();
    target = null;
  }
  const message = (error instanceof Error ? error.message : String(error)) +
    (calendarInterrupted ? " Calendar deletion may be incomplete; check the calendar before retrying." : "");
  if (target?.closest("[hidden]")) target = state.google ? $("#food") : $("#google-connect");
  if (target?.closest("dialog:not([open])")) target = $("#calendar");
  if (target?.isConnected) {
    let container = target.matches(".sync-status")
      ? target.closest(".section-inner").querySelector(".food-status")
      : target.closest("form, li, .food-status, .toolbar, section") || target;
    if (container.matches(".homepage-grid > section")) container = container.querySelector(".section-inner");
    let element = container.querySelector(":scope > .local-notice");
    if (!element) {
      element = document.createElement("div");
      element.className = "local-notice";
      element.setAttribute("role", "alert");
      container.append(element);
    }
    element.classList.add("error");
    element.setAttribute("role", "alert");
    element.textContent = message;
    return;
  }
  notice(message, true);
}

function disconnectGoogle(clearSession = true) {
  if ($("#event-dialog").open) $("#event-dialog").close();
  if ($("#fitness-dialog").open) $("#fitness-dialog").close();
  if ($("#fitness-session-dialog").open) $("#fitness-session-dialog").close();
  clearGuidedWorkout();
  if ($("#routine-dialog").open) $("#routine-dialog").close();
  clearTimeout(state.expiryTimer);
  if (clearSession && !state.testing) localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
  state.google = null; state.foodRepo = null; state.food = null; state.sha = null;
  state.testing = false;
  $("#test-mode-notice").hidden = true;
  $("[data-action='google-disconnect']").textContent = "Sign out";
  state.financeRepo = null; state.financeSha = null; state.pendingFinances = null; state.financeBusy = false; state.financeBase = null;
  state.fitnessRepo = null; state.fitness = null; state.fitnessSha = null; state.fitnessBusy = false;
  state.fitnessDirty = false; state.fitnessKey = null; state.pendingFitness = null;
  state.plannerRepo = null; state.planner = null; state.plannerSha = null; state.plannerBase = null;
  state.plannerBusy = false; state.plannerKey = null; state.pendingPlanner = null; state.routineDirty = false; state.plannerDay = null;
  state.foodDirty = false; state.foodBusy = false; state.choice = null;
  state.foodKey = null; state.pendingFood = null; state.editingDays.clear();
  state.layoutKey = null;
  state.financesKey = null;
  state.finances = null;
  state.financeTab = null; state.financeDirty.clear();
  state.foodFeedback = null;
  state.lists = []; state.events = []; state.todayEvents = [];
  state.calendarSelection.clear(); state.calendarDeleting = false;
  $("#suggestion").textContent = "Connect Google to see tasks.";
  $("#priorities").textContent = "Connect Google to choose priorities.";
  $("#agenda").textContent = "Connect Google to see events.";
  $("#task-content").textContent = "Connect Google to see tasks.";
  $("#calendar-content").textContent = "Connect Google to see events.";
  $("#food-content").textContent = "Loading food data...";
  $("#food-content").inert = false;
  $("#food-status").textContent = "Loading food data...";
  $("#finances-content").textContent = "Connect Google to manage finances.";
  $("#finance-status").textContent = "Connect Google to manage finances.";
  $("#fitness-content").textContent = "Connect Google to manage workouts.";
  $("#fitness-content").inert = false;
  $("#fitness-status").textContent = "Connect Google to manage workouts.";
  $("#routines-content").textContent = "Connect Google to manage routines.";
  $("#planner-status").textContent = "Connect Google to manage routines.";
  $("#dashboard").hidden = true;
  $("#login").hidden = false;
}

async function connectGoogle(token, expiresAt) {
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) throw new Error("Google authorization expired. Connect Google again.");
  state.google = new GoogleClient(token, remaining / 1000);
  state.foodRepo = new DriveFoodRepository(state.google);
  state.financeRepo = new DriveFinancesRepository(state.google);
  state.fitnessRepo = new DriveFitnessRepository(state.google);
  state.plannerRepo = new DrivePlannerRepository(state.google);
  state.expiryTimer = setTimeout(() => {
    const dirty = state.foodDirty || state.fitnessDirty || state.financeDirty.size || state.routineDirty;
    const calendarInterrupted = state.calendarDeleting;
    try {
      disconnectGoogle();
      const message = dirty ? "Google authorization expired. Unsaved form changes were discarded; connect again." : "Google authorization expired. Connect again.";
      notice(message + (calendarInterrupted ? " Calendar deletion may be incomplete; check the calendar before retrying." : ""), true);
    } catch (error) { fail(error); }
  }, remaining);
  $("#login").hidden = true;
  $("#dashboard").hidden = false;
  notice("");
  const client = state.google;
  await Promise.all([loadGoogle(), initializeFood(client)]);
}

async function connectTesting() {
  if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
    throw new Error("Testing mode is available only on a local preview.");
  }
  state.testing = true;
  state.google = new LocalTestClient(localStorage);
  state.foodRepo = new LocalSnapshotRepository(localStorage, "food", emptyFood, validateFood);
  state.financeRepo = new LocalSnapshotRepository(localStorage, "finances", emptyFinances, validateFinances);
  state.fitnessRepo = new LocalSnapshotRepository(localStorage, "fitness", emptyFitness, validateFitness);
  state.plannerRepo = new LocalSnapshotRepository(localStorage, "planner", emptyPlanner, validatePlanner);
  $("#login").hidden = true;
  $("#dashboard").hidden = false;
  $("#test-mode-notice").hidden = false;
  $("[data-action='google-disconnect']").textContent = "Exit testing mode";
  notice("");
  const client = state.google;
  await Promise.all([loadGoogle(), initializeFood(client)]);
}

async function initializeFood(client) {
  const about = await client.request("https://www.googleapis.com/drive/v3/about?fields=user(permissionId)");
  if (state.google !== client) return;
  if (!about.user?.permissionId) throw new Error("Google Drive did not identify this account; food sync is unavailable.");
  state.foodKey = state.testing ? "jarvis-local-test-pending-food" : `jarvis-food-pending-${about.user.permissionId}`;
  state.layoutKey = state.testing ? "jarvis-local-test-layout" : `jarvis-layout-${about.user.permissionId}`;
  restoreLayout();
  initializePlanner(about.user.permissionId).catch((error) => {
    if (state.google !== client) return;
    $("#planner-status").textContent = "Planner data could not be loaded. Refresh to retry.";
    fail(error, $("#planner-status"));
  });
  initializeFitness(about.user.permissionId).catch((error) => {
    if (state.google !== client) return;
    $("#fitness-status").textContent = "Fitness data could not be loaded. Refresh to retry.";
    fail(error, $("#fitness-status"));
  });
  initializeFinances(about.user.permissionId);
  await loadFinances();
  const stored = localStorage.getItem(state.foodKey);
  if (stored) {
    const pending = JSON.parse(stored);
    validateFood(pending.base);
    validateFood(pending.data);
    state.pendingFood = pending;
    state.food = pending.data;
    renderFood();
    $("#food-status").textContent = syncText("Saved locally · Sync pending.", "Test data saved · Sync pending.");
  }
  if (!state.pendingFood) await loadFood();
}

function initializeFinances(permissionId) {
  state.financesKey = state.testing ? "jarvis-local-test-pending-finances" : `jarvis-finances-pending-${permissionId}`;
  const storedPending = localStorage.getItem(state.financesKey);
  if (storedPending) {
    const pending = JSON.parse(storedPending);
    validateFinances(pending.base);
    validateFinances(pending.data);
    state.pendingFinances = pending;
    state.financeBase = pending.base;
    state.finances = pending.data;
  } else {
    const legacy = state.testing ? null : localStorage.getItem(`jarvis-finances-${permissionId}`);
    if (legacy) {
      const data = JSON.parse(legacy);
      validateFinances(data);
      state.finances = data;
      state.financeBase = structuredClone(data);
    } else {
      state.finances = emptyFinances();
      state.financeBase = structuredClone(state.finances);
    }
  }
  renderFinances();
}

function money(value) {
  const amount = Number.isFinite(Number(value)) ? Number(value) : 0;
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(amount);
}

function nonnegativeNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error(`${label} must be zero or greater.`);
  return Math.round(number * 100) / 100;
}

function saveFinances() {
  if (!state.financesKey || !state.finances) throw new Error("Finances are not ready to save.");
  validateFinances(state.finances);
  const pending = {
    base: state.pendingFinances?.base || state.financeBase || state.finances,
    data: state.finances,
  };
  // Every edit is cloned so later UI changes cannot mutate the pending snapshot accidentally.
  pending.base = structuredClone(pending.base);
  pending.data = structuredClone(pending.data);
  localStorage.setItem(state.financesKey, JSON.stringify(pending));
  state.pendingFinances = pending;
  state.financeDirty.clear();
  renderFinances();
}

async function loadFinances({ force = false, quiet = false } = {}) {
  if (!state.financeRepo || state.financeBusy) return;
  if (state.pendingFinances) {
    $("#finance-status").textContent = syncText("Saved locally · Sync pending.", "Test data saved · Sync pending.");
    return;
  }
  const repo = state.financeRepo;
  state.financeBusy = true;
  try {
    const result = await repo.read();
    if (state.financeRepo !== repo) return;
    if (state.pendingFinances) {
      $("#finance-status").textContent = syncText("Saved locally · Sync pending.", "Test data saved · Sync pending.");
      return;
    }
    if (state.financeDirty.size) {
      $("#finance-status").textContent = "Finish or discard unsaved finance edits before refreshing.";
      return;
    }
    const permissionId = state.testing ? null : state.financesKey?.replace("jarvis-finances-pending-", "");
    const legacyRaw = permissionId ? localStorage.getItem(`jarvis-finances-${permissionId}`) : null;
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      validateFinances(legacy);
      if (!result.id) {
        const migrated = await repo.syncSnapshot(emptyFinances(), legacy);
        localStorage.removeItem(`jarvis-finances-${permissionId}`);
        state.finances = legacy;
        state.financeBase = structuredClone(legacy);
        state.financeSha = migrated.sha;
        renderFinances();
      } else if (JSON.stringify(result.data) === JSON.stringify(legacy)) {
        localStorage.removeItem(`jarvis-finances-${permissionId}`);
        state.finances = result.data;
        state.financeBase = structuredClone(result.data);
        state.financeSha = result.sha;
        renderFinances();
      } else {
        const pending = { base: result.data, data: legacy };
        localStorage.setItem(state.financesKey, JSON.stringify(pending));
        state.pendingFinances = pending;
        state.financeBase = result.data;
        state.finances = legacy;
        renderFinances();
        $("#finance-status").textContent = "A different Google Drive copy was found. Pending changes were retained.";
        return;
      }
    } else if (force || state.finances === null || result.sha !== state.financeSha) {
      state.finances = result.data;
      state.financeBase = structuredClone(result.data);
      state.financeSha = result.sha;
      renderFinances();
    }
    $("#finance-status").textContent = syncText("Synced to Google Drive.", "Test data up to date.");
  } catch (error) {
    if (state.financeRepo === repo) $("#finance-status").textContent = "Finances sync failed. Refresh to retry.";
    throw error;
  } finally {
    if (state.financeRepo === repo) state.financeBusy = false;
  }
}

async function syncFinances() {
  if (!state.financeRepo || !state.financesKey || !state.pendingFinances || state.financeBusy) return;
  const repo = state.financeRepo;
  const key = state.financesKey;
  const pending = state.pendingFinances;
  const serialized = JSON.stringify(pending);
  if (localStorage.getItem(key) !== serialized) {
    throw new Error("Finances changes in another tab differ from this page. Reload this tab before syncing.");
  }
  state.financeBusy = true;
  $("#finance-status").textContent = syncText("Syncing local finances changes to Google Drive...", "Saving test finances in this browser...");
  try {
    const result = await repo.syncSnapshot(pending.base, pending.data);
    if (localStorage.getItem(key) === serialized && state.financeRepo === repo) {
      localStorage.removeItem(key);
      state.pendingFinances = null;
      state.financeBase = structuredClone(pending.data);
      state.financeSha = result.sha;
      $("#finance-status").textContent = syncText("Synced to Google Drive.", "Test data up to date.");
    }
  } catch (error) {
    if (state.financeRepo === repo) $("#finance-status").textContent = "Finance sync failed; local changes are retained.";
    throw error;
  } finally {
    if (state.financeRepo === repo) state.financeBusy = false;
  }
}

function renderFinances() {
  const finances = state.finances;
  if (!finances) return;
  const budget = finances.budget;
  const planned = budget.categories.reduce((total, item) => total + Number(item.planned || 0), 0);
  const actual = budget.categories.reduce((total, item) => total + Number(item.actual || 0), 0);
  const debtTotal = finances.debts.reduce((total, item) => total + Number(item.balance || 0), 0);
  const remaining = Number(budget.income || 0) - actual;
  const categories = budget.categories.map((item) => `<div class="finance-row">
      <strong>${esc(item.name)}</strong>
      <span class="small muted">Plan ${esc(money(item.planned))}</span>
      <span class="small muted">Actual ${esc(money(item.actual))}</span>
      <div class="toolbar"><details><summary class="icon-action" aria-label="Edit ${attr(item.name)} category" title="Edit ${attr(item.name)} category">${editIcon}</summary><form data-form="finance-category-edit" data-id="${attr(item.id)}">
        <label>Name <input name="name" maxlength="100" value="${attr(item.name)}" required></label>
        <label>Planned <input name="planned" type="number" min="0" step="0.01" value="${attr(item.planned)}" required></label>
        <label>Actual <input name="actual" type="number" min="0" step="0.01" value="${attr(item.actual)}" required></label>
        ${saveButton("Save category")}</form></details>
        <button class="danger" data-action="finance-category-delete" data-id="${attr(item.id)}" aria-label="Delete ${attr(item.name)}">Delete</button></div></div>`).join("");
  const debts = finances.debts.map((item) => `<div class="finance-row">
      <strong>${esc(item.name)}</strong>
      <span class="small">Balance ${esc(money(item.balance))}</span>
      <span class="small muted">${esc(item.rate)}% · ${esc(money(item.minimum))}/mo</span>
      <div class="toolbar"><details><summary class="icon-action" aria-label="Edit ${attr(item.name)} debt" title="Edit ${attr(item.name)} debt">${editIcon}</summary><form data-form="finance-debt-edit" data-id="${attr(item.id)}">
        <label>Name <input name="name" maxlength="100" value="${attr(item.name)}" required></label>
        <label>Balance <input name="balance" type="number" min="0" step="0.01" value="${attr(item.balance)}" required></label>
        <label>Minimum payment <input name="minimum" type="number" min="0" step="0.01" value="${attr(item.minimum)}" required></label>
        <label>Interest rate (%) <input name="rate" type="number" min="0" step="0.01" value="${attr(item.rate)}" required></label>
        ${saveButton("Save debt")}</form></details>
        <button class="danger" data-action="finance-debt-delete" data-id="${attr(item.id)}" aria-label="Delete ${attr(item.name)}">Delete</button></div></div>`).join("");
  $("#finances-content").innerHTML = `<div class="finance-summary">
      <button type="button" class="finance-stat finance-stat-toggle" data-action="finance-tab" data-tab="income" aria-expanded="${state.financeTab === "income"}" aria-controls="finance-income" aria-label="Edit monthly income: ${attr(money(budget.income))}">Monthly income ${editIcon}<strong>${esc(money(budget.income))}</strong></button>
      <div class="finance-stat">Monthly remaining<strong>${esc(money(remaining))}</strong></div>
      <button type="button" class="finance-stat finance-stat-toggle" data-action="finance-tab" data-tab="expenses" aria-expanded="${state.financeTab === "expenses"}" aria-controls="finance-expenses" aria-label="Edit budget vs actual: ${attr(money(planned))} / ${attr(money(actual))}">Budget vs actual ${editIcon}<strong>${esc(money(planned))} / ${esc(money(actual))}</strong></button>
      <button type="button" class="finance-stat finance-stat-toggle" data-action="finance-tab" data-tab="debt" aria-expanded="${state.financeTab === "debt"}" aria-controls="finance-debt" aria-label="Edit total debt: ${attr(money(debtTotal))}">Total debt ${editIcon}<strong>${esc(money(debtTotal))}</strong></button>
    </div>
    <div class="finance-columns">
      <div class="finance-panel finance-wide" id="finance-income" ${state.financeTab === "income" ? "" : "hidden"}><h3>Income</h3>
        <form data-form="finance-budget"><label>Budget month <input name="month" type="month" value="${attr(budget.month)}" required></label>
          <label>Monthly income <input name="income" type="number" min="0" step="0.01" value="${attr(budget.income)}" required></label>${saveButton("Save budget")}</form>
      </div>
      <div class="finance-panel finance-wide" id="finance-expenses" ${state.financeTab === "expenses" ? "" : "hidden"}><h3>Expenses</h3>
        <form data-form="finance-category-add"><label>Category <input name="name" maxlength="100" placeholder="Housing" required></label>
          <div class="toolbar"><label>Planned <input name="planned" type="number" min="0" step="0.01" value="0" required></label>
          <label>Actual <input name="actual" type="number" min="0" step="0.01" value="0" required></label></div><button class="icon-action" aria-label="Add category" title="Add category">${addIcon}</button></form>
        <p class="small muted">Planned: ${esc(money(planned))} · Actual: ${esc(money(actual))}</p>
        ${categories || '<p class="muted small">No budget categories yet.</p>'}</div>
      <div class="finance-panel finance-wide" id="finance-debt" ${state.financeTab === "debt" ? "" : "hidden"}><h3>Debt tracker</h3>
        <form data-form="finance-debt-add"><label>Name <input name="name" maxlength="100" placeholder="Credit card" required></label>
          <label>Balance <input name="balance" type="number" min="0" step="0.01" required></label>
          <label>Minimum payment <input name="minimum" type="number" min="0" step="0.01" value="0" required></label>
          <label>Interest rate (%) <input name="rate" type="number" min="0" step="0.01" value="0" required></label><button class="icon-action" aria-label="Add debt" title="Add debt">${addIcon}</button></form>
        ${debts || '<p class="muted small">No debts tracked.</p>'}</div>
      <div class="finance-panel finance-wide"><h3>Five-year plan</h3>
        <form data-form="finance-plan"><label>Plan <textarea name="planText" rows="8" maxlength="1000000" placeholder="Write your five-year plan">${esc(fiveYearPlanText(finances))}</textarea></label>${saveButton("Save five-year plan")}</form></div>
    </div>`;
}

function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function requireText(value, label, max) {
  const result = String(value || "").trim();
  if (!result || result.length > max) throw new Error(`${label} is required and must be at most ${max} characters.`);
  return result;
}

async function initializeFitness(permissionId) {
  state.fitnessKey = state.testing ? "jarvis-local-test-pending-fitness" : `jarvis-fitness-pending-${permissionId}`;
  const stored = localStorage.getItem(state.fitnessKey);
  if (stored) {
    const pending = JSON.parse(stored);
    validateFitness(pending.base);
    validateFitness(pending.data);
    state.pendingFitness = pending;
    state.fitness = pending.data;
    renderFitness();
    $("#fitness-status").textContent = syncText("Saved locally · Sync pending.", "Test data saved · Sync pending.");
  } else {
    await loadFitness();
  }
}

async function loadFitness({ force = false } = {}) {
  if (!state.fitnessRepo || state.fitnessBusy) return;
  if (state.pendingFitness) throw new Error("Sync or export and discard pending fitness changes before refreshing.");
  if ($("#fitness-dialog").open) return;
  const repo = state.fitnessRepo;
  state.fitnessBusy = true;
  $("#fitness-content").inert = true;
  try {
    const result = await repo.read();
    if (state.fitnessRepo !== repo) return;
    if (force || state.fitness === null || result.sha !== state.fitnessSha) {
      state.fitness = result.data;
      state.fitnessSha = result.sha;
      renderFitness();
    }
    $("#fitness-status").textContent = syncText("Synced to Google Drive.", "Test data up to date.");
  } catch (error) {
    if (state.fitnessRepo === repo) $("#fitness-status").textContent = "Fitness sync failed. Refresh to retry.";
    throw error;
  } finally {
    if (state.fitnessRepo === repo) {
      state.fitnessBusy = false;
      $("#fitness-content").inert = false;
    }
  }
}

function saveFitness(change) {
  if (!state.fitnessRepo || !state.fitnessKey || !state.fitness) throw new Error("Fitness data is not ready. Refresh and try again.");
  if (state.fitnessBusy) throw new Error("Fitness sync is in progress. Try again.");
  if (localStorage.getItem(state.fitnessKey) !== (state.pendingFitness ? JSON.stringify(state.pendingFitness) : null)) {
    throw new Error("Fitness changes in another tab differ from this page. Reload this tab before saving.");
  }
  const data = applyFitnessChange(state.fitness, change);
  if (new TextEncoder().encode(JSON.stringify(data)).length > 1_000_000) throw new Error("Fitness data exceeds 1 MB; nothing was saved.");
  const pending = { base: state.pendingFitness?.base || state.fitness, data };
  localStorage.setItem(state.fitnessKey, JSON.stringify(pending));
  state.pendingFitness = pending;
  state.fitness = data;
  state.fitnessDirty = false;
  renderFitness();
  $("#fitness-status").textContent = syncText("Saved locally · Sync pending.", "Test data saved · Sync pending.");
}

async function syncFitness() {
  if (!state.fitnessRepo || !state.fitnessKey || !state.pendingFitness || state.fitnessBusy) return;
  const repo = state.fitnessRepo, key = state.fitnessKey, pending = state.pendingFitness;
  const serialized = JSON.stringify(pending);
  if (localStorage.getItem(key) !== serialized) throw new Error("Fitness changes in another tab differ from this page. Reload before syncing.");
  state.fitnessBusy = true;
  $("#fitness-status").textContent = syncText("Syncing fitness changes to Google Drive...", "Saving test fitness data in this browser...");
  try {
    const result = await repo.syncSnapshot(pending.base, pending.data);
    if (localStorage.getItem(key) !== serialized) throw new Error("Fitness changes were modified in another tab during sync. Reload to review them.");
    localStorage.removeItem(key);
    if (state.fitnessRepo === repo) {
      state.pendingFitness = null;
      state.fitnessSha = result.sha;
      $("#fitness-status").textContent = syncText("Synced to Google Drive.", "Test data up to date.");
      $("#fitness .food-status > .local-notice")?.remove();
    }
  } catch (error) {
    if (state.fitnessRepo === repo) $("#fitness-status").textContent = "Fitness sync failed; local changes are retained. Use Sync now to retry.";
    throw error;
  } finally {
    if (state.fitnessRepo === repo) state.fitnessBusy = false;
  }
}

function renderFitness() {
  const workouts = state.fitness.workouts.map((workout) => {
    const workoutId = attr(workout.id);
    const exercises = workout.exercises.map((exercise) => {
      const exerciseId = attr(exercise.id);
      const ids = `data-workout="${workoutId}" data-exercise="${exerciseId}"`;
      const repValues = [...new Set(exercise.sets.map((set) => set.reps).filter((value) => value !== null))];
      const weightValues = [...new Set(exercise.sets.map((set) => set.weight).filter((value) => value !== null))];
      const durationValues = [...new Set(exercise.sets.map((set) => set.duration).filter((value) => value !== null))];
      const units = [...new Set(exercise.sets.map((set) => set.unit).filter((_, index) => exercise.sets[index]?.weight !== null))];
      const setSummary = exercise.sets.length
        ? `<div class="fitness-set-summary"><strong>${exercise.sets.length} set${exercise.sets.length === 1 ? "" : "s"}</strong>${repValues.length ? ` · ${esc(repValues.join(" / "))} reps` : ""}${weightValues.length ? ` · ${esc(weightValues.join(" / "))} ${esc(units.join(" / "))}` : ""}${durationValues.length ? ` · ${esc(durationValues.join(" / "))} sec` : ""}</div>
          <details class="fitness-set-controls"><summary>Edit set details</summary><div class="toolbar">
            <label>Set <select aria-label="Select set for ${attr(exercise.name)}">${exercise.sets.map((set, index) => `<option value="${attr(set.id)}">Set ${index + 1}${set.duration !== null ? ` · ${set.duration} sec` : ""}</option>`).join("")}</select></label>
            <button type="button" data-action="fitness-set-edit" ${ids}>Edit set</button>
            <button type="button" class="danger" data-action="fitness-set-delete" ${ids}>Delete set</button>
          </div></details>`
        : '<p class="muted small">No sets yet.</p>';
      return `<div class="fitness-exercise"><h3>${esc(exercise.name)}</h3><p class="small muted">Rest: ${exercise.restSeconds ?? DEFAULT_REST_SECONDS} sec</p><div class="toolbar">
        <button class="icon-action" data-action="fitness-exercise-edit" ${ids} aria-label="Edit ${attr(exercise.name)} exercise" title="Edit ${attr(exercise.name)} exercise">${editIcon}</button>
        <button class="danger" data-action="fitness-exercise-delete" ${ids}>Delete exercise</button>
        ${exercise.sets.length ? `<button class="danger" data-action="fitness-sets-clear" ${ids}>Clear sets</button>` : ""}</div>
        <form class="fitness-set-builder" data-form="fitness-set-add-many" ${ids}>
          <div class="fitness-set-fields">
            <label>Reps <input name="reps" type="number" min="0" max="1000000" step="1" inputmode="numeric" placeholder="e.g. 10"></label>
            <label>Sets <input name="sets" type="number" min="1" max="100" step="1" inputmode="numeric" value="1" required></label>
            <label>Weight <input name="weight" type="number" min="0" max="1000000" step="any" inputmode="decimal" placeholder="e.g. 40"></label>
            <label>Unit <select name="unit"><option value="lb">lb</option><option value="kg">kg</option></select></label>
            <label>Seconds <input name="duration" type="number" min="1" max="1000000" step="1" inputmode="numeric" placeholder="Optional"></label>
          </div>
          ${saveButton("Add sets")}
        </form>
        ${setSummary}</div>`;
    }).join("");
    return `<div class="food-panel"><h3>${esc(workout.name)}</h3><div class="toolbar">
      <button class="primary" data-action="fitness-session-open" data-workout="${workoutId}">Start session</button>
      <button data-action="fitness-workout-schedule" data-workout="${workoutId}">Schedule</button>
      <button class="icon-action" data-action="fitness-exercise-add" data-workout="${workoutId}" aria-label="Add exercise to ${attr(workout.name)}" title="Add exercise to ${attr(workout.name)}">${addIcon}</button>
      <button class="icon-action" data-action="fitness-workout-edit" data-workout="${workoutId}" aria-label="Edit ${attr(workout.name)} workout" title="Edit ${attr(workout.name)} workout">${editIcon}</button>
      <button class="danger" data-action="fitness-workout-delete" data-workout="${workoutId}">Delete workout</button></div>
      ${exercises || '<p class="muted small">No exercises yet.</p>'}</div>`;
  }).join("");
  $("#fitness-content").innerHTML = `<details class="section-help"><summary>About scheduling</summary><p class="small muted">${state.testing ? "Scheduling creates a local test calendar event." : "Scheduling creates a separate Google Calendar event. Edit or delete that event in Calendar; later workout changes do not update it."}</p></details>
    <button class="icon-action" data-action="fitness-workout-add" aria-label="Add workout" title="Add workout">${addIcon}</button>
    <div class="fitness-workouts">${workouts || '<p class="muted">No workouts yet.</p>'}</div>`;
}

function fitnessItems(workoutId, exerciseId, setId) {
  if (!state.fitness) throw new Error("Fitness data is not ready.");
  const workout = state.fitness.workouts.find((item) => item.id === workoutId);
  if (!workout) throw new Error("Workout not found. Refresh fitness data.");
  const exercise = exerciseId ? workout.exercises.find((item) => item.id === exerciseId) : null;
  if (exerciseId && !exercise) throw new Error("Exercise not found. Refresh fitness data.");
  const set = setId ? exercise?.sets.find((item) => item.id === setId) : null;
  if (setId && !set) throw new Error("Set not found. Refresh fitness data.");
  return { workout, exercise, set };
}

function openFitnessDialog(action, button) {
  if (!state.fitness) throw new Error("Fitness data is not ready.");
  const { workout: workoutId = "", exercise: exerciseId = "", id: setId = "" } = button.dataset;
  const { workout, exercise, set } = workoutId ? fitnessItems(workoutId, exerciseId, setId) : {};
  const ids = `data-workout="${attr(workoutId)}" data-exercise="${attr(exerciseId)}" data-id="${attr(setId)}"`;
  let title, fields;
  if (action === "workout-add" || action === "workout-edit") {
    title = action === "workout-add" ? "Add workout" : "Edit workout";
    fields = `<label>Workout name <input name="name" maxlength="200" value="${attr(workout?.name || "")}" required></label>`;
  } else if (action === "exercise-add" || action === "exercise-edit") {
    title = action === "exercise-add" ? "Add exercise" : "Edit exercise";
    fields = `<label>Exercise name <input name="name" maxlength="200" value="${attr(exercise?.name || "")}" required></label>
      <label>Rest after each set (seconds) <input name="restSeconds" type="number" min="0" max="3600" step="1" value="${exercise?.restSeconds ?? DEFAULT_REST_SECONDS}" required></label>`;
  } else if (action === "set-add" || action === "set-edit") {
    title = action === "set-add" ? "Add set" : "Edit set";
    fields = `<p class="small muted">Enter at least one measurement or note.</p>
      <label>Reps <input name="reps" type="number" min="0" max="1000000" step="1" value="${attr(set?.reps ?? "")}"></label>
      <label>Weight <input name="weight" type="number" min="0" max="1000000" step="any" value="${attr(set?.weight ?? "")}"></label>
      <label>Weight unit <select name="unit"><option value="lb"${set?.unit !== "kg" ? " selected" : ""}>lb</option><option value="kg"${set?.unit === "kg" ? " selected" : ""}>kg</option></select></label>
      <label>Duration (seconds) <input name="duration" type="number" min="0" max="1000000" step="1" value="${attr(set?.duration ?? "")}"></label>
      <label>Notes <textarea name="notes" maxlength="2000" rows="3">${esc(set?.notes || "")}</textarea></label>`;
  } else if (action === "workout-schedule") {
    title = `Schedule ${workout.name}`;
    const day = localDate(today());
    fields = `<label>Start <input name="start" type="datetime-local" value="${day}T09:00" required></label>
      <label>End <input name="end" type="datetime-local" value="${day}T10:00" required></label>
      <p class="small muted">${state.testing ? "Creates a local test event in your local time zone." : "Creates a separate event on your primary Google Calendar in your local time zone."}</p>`;
  } else throw new Error("Unknown fitness action.");
  $("#fitness-dialog-title").textContent = title;
  const scheduleLabel = state.testing ? "Add test event" : "Add to Google Calendar";
  $("#fitness-dialog-body").innerHTML = `<form data-form="fitness-${action}" ${ids}>${fields}${action === "workout-schedule" ? `<button class="icon-action" aria-label="${scheduleLabel}" title="${scheduleLabel}">${addIcon}</button>` : saveButton("Save")}</form>`;
  state.fitnessDirty = false;
  $("#fitness-dialog").showModal();
  $("#fitness-dialog-body input, #fitness-dialog-body textarea").focus();
}

function clearGuidedWorkout() {
  clearInterval(state.guidedTimer);
  state.guidedTimer = null;
  state.guidedWorkout = null;
}

function openGuidedWorkout(workoutId) {
  const { workout } = fitnessItems(workoutId);
  if (!workout.exercises.some((exercise) => exercise.sets.length)) throw new Error("Add at least one set before starting a session.");
  $("#fitness-session-title").textContent = workout.name;
  $("#fitness-session-announcement").textContent = "";
  $("#fitness-session-body").innerHTML = `<form data-form="fitness-session-start" data-workout="${attr(workout.id)}">
    <label>Session mode <select name="mode">
      <option value="manual">Manual — complete each set yourself</option>
      <option value="timed">Timed intervals — every set needs a duration</option>
      <option value="mixed">Mixed — timed sets count down, others are manual</option>
    </select></label>
    <p class="small muted">Rest follows each set except the last. Start the next set when ready. Closing or reloading ends the session.</p>
    <button class="primary" type="submit">Begin workout</button>
  </form>`;
  $("#fitness-session-dialog").showModal();
  $("#fitness-session-body select").focus();
}

function workoutTime(milliseconds, countdown = false) {
  const seconds = Math.max(0, (countdown ? Math.ceil : Math.floor)(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const remainder = String(seconds % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${remainder}` : `${minutes}:${remainder}`;
}

function renderGuidedWorkout(now = Date.now()) {
  const session = state.guidedWorkout;
  if (!session) return;
  const next = session.phase === "rest" || session.phase === "ready";
  const set = session.sets[session.index + (next ? 1 : 0)];
  const heading = session.phase === "complete" ? "Workout complete" :
    session.phase === "rest" ? "Rest" : session.phase === "ready" ? "Ready for the next set" : "Current set";
  const detail = session.phase === "complete" ? "" : [
    set.reps !== null ? `${set.reps} reps` : "",
    set.weight !== null ? `${set.weight} ${set.unit}` : "",
    set.duration !== null ? `${set.duration} sec` : "",
  ].filter(Boolean).join(" · ");
  const action = session.phase === "set" ? ["fitness-session-finish-set", "Complete set"] :
    session.phase === "rest" ? ["fitness-session-skip-rest", "Skip rest"] :
      session.phase === "ready" ? ["fitness-session-next", "Start next set"] : null;
  $("#fitness-session-announcement").textContent = `${heading}${session.phase !== "complete" ? `: ${set.exercise}, set ${set.setNumber} of ${set.setCount}` : ""}${session.paused ? ", paused" : ""}.`;
  $("#fitness-session-body").innerHTML = `
    <p class="fitness-session-progress small muted">${session.phase === "complete" ? `${session.sets.length} sets completed` : `Set ${session.index + (next ? 2 : 1)} of ${session.sets.length}`}</p>
    <h3>${heading}</h3>
    ${session.phase === "complete" ? "" : `<p class="fitness-session-detail"><strong>${esc(set.exercise)}</strong> · set ${set.setNumber} of ${set.setCount}${detail ? `<br>${esc(detail)}` : ""}${set.notes ? `<br>${esc(set.notes)}` : ""}</p>`}
    <p class="small muted">${session.deadline !== null ? "Time remaining" : "Session time"}</p>
    <p class="fitness-session-timer" role="timer" aria-label="${session.deadline !== null ? "Time remaining" : "Session time"}"></p>
    <p class="small muted" data-session-elapsed></p>
    <div class="toolbar">
      ${action ? `<button class="primary" type="button" data-action="${action[0]}"${session.paused ? " disabled" : ""}>${action[1]}</button>
      <button type="button" data-action="fitness-session-pause">${session.paused ? "Resume" : "Pause"}</button>` : '<button type="button" class="primary" data-action="fitness-session-close">Done</button>'}
    </div>`;
  updateGuidedClock(now);
}

function updateGuidedClock(now = Date.now()) {
  const session = state.guidedWorkout;
  if (!session) return;
  const before = session.phase;
  session.sync(now);
  if (before !== session.phase) {
    const restoreFocus = $("#fitness-session-body").contains(document.activeElement);
    renderGuidedWorkout(now);
    if (restoreFocus) $("#fitness-session-body button")?.focus();
    if (session.phase === "complete") {
      clearInterval(state.guidedTimer);
      state.guidedTimer = null;
    }
    return;
  }
  const remaining = session.remaining(now);
  $("#fitness-session-body [role='timer']").textContent = workoutTime(remaining ?? session.elapsed(now), remaining !== null);
  $("#fitness-session-body [data-session-elapsed]").textContent =
    `${session.paused ? "Paused · " : ""}${remaining !== null ? `Elapsed ${workoutTime(session.elapsed(now))}` : ""}`;
}

function eventDisplay(event) {
  return event.start.date ? `${event.start.date} (all day)` : new Date(event.start.dateTime).toLocaleString(undefined, {
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

async function initializePlanner(permissionId) {
  state.plannerKey = state.testing ? "jarvis-local-test-pending-planner" : `jarvis-planner-pending-${permissionId}`;
  const stored = localStorage.getItem(state.plannerKey);
  if (stored) {
    const pending = JSON.parse(stored);
    validatePlanner(pending.base);
    validatePlanner(pending.data);
    state.pendingPlanner = pending;
    state.plannerBase = pending.base;
    state.planner = pending.data;
    renderPlanner();
    $("#planner-status").textContent = syncText("Saved locally · Sync pending.", "Test data saved · Sync pending.");
  } else {
    await loadPlanner();
  }
}

async function loadPlanner({ force = false } = {}) {
  if (!state.plannerRepo || state.plannerBusy || $("#routine-dialog").open) return;
  if (state.pendingPlanner) throw new Error("Sync or export and discard pending planner changes before refreshing.");
  const repo = state.plannerRepo;
  state.plannerBusy = true;
  try {
    const result = await repo.read();
    if (state.plannerRepo !== repo) return;
    if (force || state.planner === null || result.sha !== state.plannerSha) {
      state.planner = result.data;
      state.plannerBase = structuredClone(result.data);
      state.plannerSha = result.sha;
      renderPlanner();
    }
    $("#planner-status").textContent = syncText("Synced to Google Drive.", "Test data up to date.");
  } catch (error) {
    if (state.plannerRepo === repo) $("#planner-status").textContent = "Planner sync failed. Refresh to retry.";
    throw error;
  } finally {
    if (state.plannerRepo === repo) state.plannerBusy = false;
  }
}

function savePlanner(data) {
  if (!state.plannerRepo || !state.plannerKey || !state.planner) throw new Error("Planner data is not ready. Refresh and try again.");
  if (state.plannerBusy) throw new Error("Planner sync is in progress. Try again.");
  if (localStorage.getItem(state.plannerKey) !== (state.pendingPlanner ? JSON.stringify(state.pendingPlanner) : null)) {
    throw new Error("Planner changes in another tab differ from this page. Reload before saving.");
  }
  validatePlanner(data);
  if (new TextEncoder().encode(JSON.stringify(data)).length > 1_000_000) throw new Error("Planner data exceeds 1 MB; nothing was saved.");
  const pending = { base: structuredClone(state.pendingPlanner?.base || state.plannerBase), data: structuredClone(data) };
  localStorage.setItem(state.plannerKey, JSON.stringify(pending));
  state.pendingPlanner = pending;
  state.planner = pending.data;
  renderPlanner();
  $("#planner-status").textContent = syncText("Saved locally · Sync pending.", "Test data saved · Sync pending.");
}

async function syncPlanner() {
  if (!state.plannerRepo || !state.plannerKey || !state.pendingPlanner || state.plannerBusy) return;
  const repo = state.plannerRepo, key = state.plannerKey, pending = state.pendingPlanner;
  const serialized = JSON.stringify(pending);
  if (localStorage.getItem(key) !== serialized) throw new Error("Planner changes in another tab differ from this page. Reload before syncing.");
  state.plannerBusy = true;
  $("#planner-status").textContent = syncText("Syncing planner changes to Google Drive...", "Saving test planner data in this browser...");
  try {
    const result = await repo.syncSnapshot(pending.base, pending.data);
    if (localStorage.getItem(key) !== serialized) throw new Error("Planner changes were modified in another tab during sync. Reload to review them.");
    localStorage.removeItem(key);
    if (state.plannerRepo === repo) {
      state.pendingPlanner = null;
      state.plannerBase = structuredClone(pending.data);
      state.plannerSha = result.sha;
      $("#planner-status").textContent = syncText("Synced to Google Drive.", "Test data up to date.");
    }
  } catch (error) {
    if (state.plannerRepo === repo) $("#planner-status").textContent = "Planner sync failed; local changes are retained.";
    throw error;
  } finally {
    if (state.plannerRepo === repo) state.plannerBusy = false;
  }
}

function todaysPriorities() {
  return state.planner?.daily?.date === localDate(today()) ? state.planner.daily.tasks : [];
}

function priorityTask(ref) {
  const list = state.lists.find((item) => item.id === ref.listId);
  const task = list?.tasks.find((item) => item.id === ref.taskId);
  return { list, task };
}

function renderPriorities() {
  if (!state.planner) {
    $("#priorities").textContent = "Loading daily priorities...";
    return;
  }
  const previous = $("#priorities select[name='task']")?.value;
  const selected = todaysPriorities();
  const entries = selected.map((ref) => {
    const { list, task } = priorityTask(ref);
    const ids = `data-list="${attr(ref.listId)}" data-id="${attr(ref.taskId)}"`;
    const title = task?.title || "Unavailable task";
    return `<li><strong${task?.status === "completed" ? ' class="checked-item"' : ""}>${esc(title)}</strong>
      <small> · ${esc(list?.title || "Task list unavailable")}${task?.status === "completed" ? " · Completed" : ""}</small>
      <div class="task-actions">${task && task.status !== "completed" ? `<button type="button" data-action="priority-complete" ${ids} aria-label="Complete ${attr(title)}">Complete</button>` : ""}
      <button type="button" data-action="priority-remove" ${ids} aria-label="Remove ${attr(title)} from today's priorities">Remove</button></div></li>`;
  }).join("");
  const options = state.lists.flatMap((list) => list.tasks
    .filter((task) => task.status !== "completed" && !selected.some((ref) => ref.listId === list.id && ref.taskId === task.id))
    .map((task) => `<option value="${attr(JSON.stringify([list.id, task.id]))}">${esc(task.title || "Untitled task")} · ${esc(list.title)}</option>`)).join("");
  $("#priorities").innerHTML = `<h3>Today's top three <span class="priority-count">${selected.length}/3</span></h3>
    ${entries ? `<ol class="priority-list">${entries}</ol>` : ""}
    ${options && selected.length < 3 ? `<form data-form="priority-add" class="priority-add"><label>Choose an open task <select name="task">
      <option value="">Select a task</option>${options}</select></label>
      <button class="icon-action" aria-label="Add priority" title="Add priority" hidden>${addIcon}</button></form>` : !selected.length ? '<p class="small muted"><a href="#tasks">Add a task</a> to choose a priority.</p>' : ""}`;
  const select = $("#priorities select[name='task']");
  if (select && previous && [...select.options].some((option) => option.value === previous)) select.value = previous;
  updatePrioritySelection();
}

function updatePrioritySelection() {
  const form = $("#priorities form[data-form='priority-add']");
  if (!form) return;
  form.querySelector("button").hidden = form.elements.task.disabled || !form.elements.task.value;
}

const dayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function renderRoutines() {
  if (!state.planner) return;
  const day = localDate(today());
  const cards = state.planner.routines.map((routine) => {
    const checked = routine.progress?.date === day ? routine.progress.checked : [];
    const colorStyle = routine.colorId && EVENT_COLOR_HEX[routine.colorId]
      ? ` style="border-left:4px solid ${EVENT_COLOR_HEX[routine.colorId]};background:${EVENT_COLOR_HEX[routine.colorId]}26"`
      : "";
    return `<div class="food-panel"${colorStyle}><h3>${esc(routine.name)}</h3>
      <p class="small">${esc(routine.days.map((index) => dayLabels[index]).join(", "))} · ${esc(routine.start)}–${esc(routine.end)}${routine.end < routine.start ? " (next day)" : ""}</p>
      ${routine.steps.length ? `<strong class="small">Today's checklist</strong>${routine.steps.map((step, index) => `<label class="routine-step"><input type="checkbox" data-routine-step="${index}" data-id="${attr(routine.id)}" ${checked.includes(index) ? "checked" : ""}> ${esc(step)}</label>`).join("")}` : ""}
      <div class="task-actions"><button data-action="routine-export" data-id="${attr(routine.id)}">Export to calendar</button>
      <button class="icon-action" data-action="routine-edit" data-id="${attr(routine.id)}" aria-label="Edit ${attr(routine.name)} routine" title="Edit ${attr(routine.name)} routine">${editIcon}</button>
      <button class="danger" data-action="routine-delete" data-id="${attr(routine.id)}">Delete</button></div></div>`;
  }).join("");
  $("#routines-content").innerHTML = `<button type="button" class="icon-action" data-action="routine-add" aria-label="Add routine" title="Add routine">${addIcon}</button>
    ${cards ? `<div class="routine-list">${cards}</div>` : '<p class="muted small">No routines yet.</p>'}`;
}

function renderPlanner() {
  state.plannerDay = localDate(today());
  renderOverview();
  renderRoutines();
}

function openRoutineDialog(action, id = "") {
  const routine = action === "add" ? null : state.planner?.routines.find((item) => item.id === id);
  if (action !== "add" && !routine) throw new Error("Routine not found. Refresh and try again.");
  const routineColorOptions = EVENT_COLORS.map(([colorId, label]) =>
    `<option value="${colorId}"${routine?.colorId === colorId || (!routine?.colorId && colorId === "") ? " selected" : ""}>${esc(label)}</option>`).join("");
  const dialog = $("#routine-dialog");
  $("#routine-dialog-title").textContent = action === "add" ? "Add routine" : action === "edit" ? "Edit routine" : `Export ${routine.name}`;
  if (action === "export") {
    $("#routine-dialog-body").innerHTML = `<p class="small muted">Creates a new weekly recurring series on the selected days. Exporting again creates another series. Later routine edits do not change calendar events.</p>
      <form data-form="routine-export" data-id="${attr(id)}"><label>Start on or after <input name="startDate" type="date" value="${localDate(today())}" required></label>
      <button class="icon-action" aria-label="Create recurring events" title="Create recurring events">${addIcon}</button></form>`;
  } else {
    $("#routine-dialog-body").innerHTML = `<form data-form="routine-${action}" data-id="${attr(id)}">
      <label>Name <input name="name" maxlength="200" value="${attr(routine?.name || "")}" required></label>
      <div class="toolbar"><label>Start time <input name="start" type="time" value="${attr(routine?.start || "09:00")}" required></label>
      <label>End time <input name="end" type="time" value="${attr(routine?.end || "10:00")}" required></label></div>
      <label>Routine color <select name="colorId">${routineColorOptions}</select></label>
      <p class="small muted">An end time earlier than the start means the next day.</p>
      <fieldset class="routine-days"><legend>Days</legend>${dayLabels.map((label, index) => `<label><input type="checkbox" name="day" value="${index}" ${routine?.days.includes(index) ? "checked" : ""}> ${label}</label>`).join("")}</fieldset>
      <label>Checklist steps, one per line <textarea name="steps" rows="5" maxlength="10050">${esc(routine?.steps.join("\n") || "")}</textarea></label>
      <p class="small muted">Changing steps resets today's checklist. Checkmarks reset each day.</p>
      ${saveButton("Save routine")}</form>`;
  }
  state.routineDirty = false;
  dialog.showModal();
  dialog.querySelector("input").focus();
}

function renderOverview() {
  const chosen = todaysPriorities().map(priorityTask).find(({ task }) => task && task.status !== "completed");
  const suggestion = chosen ? { title: chosen.task.title || "Untitled task", list: chosen.list.title, reason: "", date: "" } : suggestTask(state.lists);
  $("#suggestion").innerHTML = suggestion
    ? `<strong>${esc(suggestion.title)}</strong><p class="small">${esc(suggestion.list)}${chosen ? " · Today's priority" : suggestion.reason ? ` · ${esc(suggestion.reason)}: ${esc(suggestion.date)}` : " · First open task"}</p>`
    : "No open tasks yet.";
  renderPriorities();
  $("#agenda").innerHTML = state.todayEvents.length
    ? `<ul class="agenda-list">${state.todayEvents.map((event) => `<li${EVENT_COLOR_HEX[event.colorId] ? ` style="border-left-color:${EVENT_COLOR_HEX[event.colorId]};background:${EVENT_COLOR_HEX[event.colorId]}26"` : ""}><strong>${esc(event.summary || "Untitled event")}</strong><small>${esc(eventDisplay(event))} · ${event.recurringEventId ? "Recurring" : "Not recurring"}</small></li>`).join("")}</ul>`
    : "No events today.";
}

function taskMarkup(list, task) {
  const complete = task.status === "completed";
  const ids = `data-list="${attr(list.id)}" data-id="${attr(task.id)}"`;
  return `<li><label class="task-select"><input type="checkbox" data-task-select ${ids} aria-label="Select ${attr(task.title || "Untitled task")}"><strong>${esc(task.title || "Untitled task")}</strong></label>
    ${complete ? '<span class="small"> · Completed</span>' : ""}
    ${task.due ? `<br><span class="muted small">Scheduled · ${esc(task.due.slice(0, 10))}</span>` : ""}
    ${task.assignmentInfo ? '<br><span class="muted small">Assigned task: deleting it can also delete the original in Docs or Chat.</span>' : ""}
    <div class="task-actions"><button data-action="${complete ? "task-reopen" : "task-complete"}" ${ids}>${complete ? "Reopen" : "Complete"}</button>
    <button class="danger" data-action="task-delete" ${ids} aria-label="Delete ${attr(task.title || "task")}">Delete</button></div>
    <details><summary class="icon-action" aria-label="Edit ${attr(task.title || "task")}" title="Edit ${attr(task.title || "task")}">${editIcon}</summary><form data-form="task-edit" ${ids}>
      <label>Title <input name="title" maxlength="1024" value="${attr(task.title || "")}" required></label>
      <label>Scheduled date <input name="due" type="date" value="${attr(task.due?.slice(0, 10) || "")}"></label>
      ${saveButton("Save task")}</form></details></li>`;
}

function renderTasks() {
  $("#task-content").innerHTML = `<div class="toolbar bulk-actions" hidden><span class="selection-count small" aria-live="polite">0 selected</span><button data-action="tasks-complete-selected" disabled hidden>Complete selected</button><button class="danger" data-action="tasks-delete-selected" disabled hidden>Delete selected</button></div>
    <div class="task-scroll" role="region" aria-label="Task lists" tabindex="0">${state.lists.map((list) => {
      const open = list.tasks.filter((task) => task.status !== "completed");
      const done = list.tasks.filter((task) => task.status === "completed");
      return `<div>${state.lists.length > 1 ? `<h3 class="list-heading">${esc(list.title)} (${list.tasks.length})</h3>` : ""}
        <details><summary class="icon-action" aria-label="Add task to ${attr(list.title)}" title="Add task to ${attr(list.title)}">${addIcon}</summary><form data-form="task-create" data-list="${attr(list.id)}">
        <label>Title <input name="title" maxlength="1024" required></label>
        <label>Scheduled date (optional) <input name="due" type="date"></label><button class="icon-action" aria-label="Add task" title="Add task">${addIcon}</button></form></details>
        ${open.length ? `<ul class="task-list">${open.map((task) => taskMarkup(list, task)).join("")}</ul>` : '<p class="muted">No open tasks in this list.</p>'}
        ${done.length ? `<details><summary>Completed tasks (${done.length})</summary><ul class="task-list">${done.map((task) => taskMarkup(list, task)).join("")}</ul></details>` : ""}</div>`;
    }).join("") || '<p class="muted">No task lists yet. Create a list in Google Tasks to add tasks here.</p>'}</div>`;
}

function updateTaskSelection() {
  const count = $("#task-content").querySelectorAll("[data-task-select]:checked").length;
  $("#task-content .selection-count").textContent = `${count} selected`;
  $("#task-content .bulk-actions").hidden = count === 0;
  for (const button of $("#task-content").querySelectorAll('[data-action="tasks-complete-selected"], [data-action="tasks-delete-selected"]')) {
    button.disabled = count === 0;
    button.hidden = count === 0;
  }
}

function eventForm(action, event = null, allDay = false, day) {
  const isAllDay = event ? Boolean(event.start.date) : allDay;
  const start = event ? (isAllDay ? event.start.date : localDateTimeInput(event.start.dateTime)) : isAllDay ? day : `${day}T09:00`;
  const end = event ? (isAllDay ? event.end.date : localDateTimeInput(event.end.dateTime)) : isAllDay ? localDate(addDays(parseDate(day), 1)) : `${day}T10:00`;
  const timeType = isAllDay ? 'type="date"' : 'type="datetime-local" step="any"';
  const colorOptions = EVENT_COLORS.map(([id, label]) =>
    `<option value="${id}"${event?.colorId === id || (!event?.colorId && id === "") ? " selected" : ""}>${esc(label)}</option>`).join("");
  return `<form data-form="event-${action}" data-id="${attr(event?.id || "")}" data-all-day="${isAllDay}" data-start-original="${attr(event?.start.dateTime || "")}" data-end-original="${attr(event?.end.dateTime || "")}">
    <label>Title <input name="title" value="${attr(event?.summary || "")}" required></label>
    <label>${isAllDay ? "Start date" : "Start"} <input name="start" ${timeType} value="${attr(start)}" required></label>
    <label>${isAllDay ? "End date (exclusive)" : "End"} <input name="end" ${timeType} value="${attr(end)}" required></label>
    <label>Event color <select name="colorId">${colorOptions}</select></label>
    ${event?.recurringEventId ? '<label><input type="checkbox" name="syncRecurring"> Apply this color to all events in the recurring series</label>' : ""}
    <p class="muted small">${isAllDay ? "The end date is the day after the last day of the event." : "Times use your device's local time zone."}</p>
    <div class="toolbar">${action === "create" ? `<button class="icon-action" aria-label="Add event" title="Add event">${addIcon}</button>` : saveButton("Save event")}
    ${event ? `<button type="button" class="danger" data-action="event-delete" data-id="${attr(event.id)}">Delete event</button>` : ""}</div></form>`;
}

function openEventDialog(day, event = null) {
  const dialog = $("#event-dialog");
  $("#event-dialog-title").textContent = event ? "Edit event" : `Add event · ${displayDate(parseDate(day))}`;
  $("#event-dialog-body").innerHTML = event
    ? `${event.recurringEventId ? '<p class="muted small">Title and time changes apply only to this occurrence unless the recurring color option is selected.</p>' : ""}${eventForm("edit", event, false, day)}`
    : `<label>Event type <select data-event-kind><option value="timed">Timed</option><option value="all-day">All-day</option></select></label>
      ${eventForm("create", null, false, day)}${eventForm("create", null, true, day)}`;
  if (!event) $("#event-dialog-body form[data-all-day='true']").hidden = true;
  dialog.showModal();
  dialog.querySelector("form:not([hidden]) input[name=title]").focus();
}

function renderCalendar() {
  const window = calendarWindow(state.view, state.selected);
  const grouped = groupEvents(state.events, window.start, window.end);
  const period = state.view === "month" ? state.selected.toLocaleDateString(undefined, { month: "long", year: "numeric" }) :
    state.view === "day" ? window.start.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
  const days = Object.entries(grouped).map(([key, events]) => {
    const date = parseDate(key);
    const isToday = key === localDate(today());
    return `<div data-calendar-day="${key}" class="calendar-day${isToday ? " today" : ""}${state.view === "month" && date.getMonth() !== state.selected.getMonth() ? " outside" : ""}">
      <strong>${esc(displayDate(date))}${isToday ? '<span class="today-tag"> Today</span>' : ""}</strong><ul>${events.map((event) => `<li${EVENT_COLOR_HEX[event.colorId] ? ` style="border-left-color:${EVENT_COLOR_HEX[event.colorId]};background:${EVENT_COLOR_HEX[event.colorId]}26"` : ""}><label class="task-select"><input type="checkbox" data-calendar-select data-id="${attr(event.id)}" aria-label="Select ${attr(event.summary || "Untitled event")} on ${attr(eventDisplay(event))}" ${state.calendarSelection.has(event.id) ? "checked" : ""} ${state.calendarDeleting ? "disabled" : ""}>${esc(event.summary || "Untitled event")}</label>
        <small>${esc(eventDisplay(event))}${event.recurringEventId ? " · Recurring" : ""}</small>
        <button class="icon-action" data-action="event-edit" data-id="${attr(event.id)}" aria-label="Edit or delete ${attr(event.summary || "event")}" title="Edit or delete ${attr(event.summary || "event")}" hidden>${editIcon}</button></li>`).join("")}</ul>
      <button class="icon-action day-add" data-action="event-add" data-day="${key}" aria-label="Add event on ${attr(displayDate(date))}" title="Add event on ${attr(displayDate(date))}">${addIcon}</button></div>`;
  }).join("");
  $("#calendar-content").innerHTML = `<div class="calendar-tools"><button data-action="calendar-today">Today</button>
    <details class="calendar-jump"><summary>Go to date</summary><form class="calendar-date" data-form="calendar-date"><label>Date <input name="date" type="date" value="${localDate(state.selected)}" required></label><button>Go</button></form></details>
    <button class="icon-action" data-action="event-add" data-day="${localDate(state.selected)}" aria-label="Add an event" title="Add an event">${addIcon}</button></div>
    <div class="toolbar bulk-actions" id="calendar-selection" hidden>
      <span class="selection-count small" aria-live="polite"></span>
      <button class="danger" data-action="calendar-delete-event" hidden>Delete selected event</button>
      <button class="danger" data-action="calendar-delete-occurrences" hidden>Delete selected recurring occurrences</button>
      <button class="danger" data-action="calendar-delete-series" hidden>Delete entire selected series</button>
      <button data-action="calendar-selection-clear" hidden>Clear selection</button>
    </div>
    <details id="calendar-selection-details"><summary>Review selected events</summary><ul></ul></details>
    <div class="calendar-header">${period ? `<strong class="calendar-period">${esc(period)}</strong>` : ""}
      <div class="toolbar view-switch" aria-label="Calendar views">${["day", "week", "month"].map((view) => `<button data-action="calendar-view" data-view="${view}" ${state.view === view ? 'aria-current="page"' : ""}>${view[0].toUpperCase() + view.slice(1)}</button>`).join("")}</div></div>
    <div class="calendar-scroll" role="region" aria-label="Calendar days" tabindex="0"><div class="calendar-grid view-${state.view}">${days}</div></div>
    <div class="calendar-navigation"><button class="calendar-arrow" data-action="calendar-previous">← Previous ${state.view}</button>
    <button class="calendar-arrow" data-action="calendar-next">Next ${state.view} →</button></div>`;
  updateCalendarSelection();
}

function updateCalendarSelection() {
  const count = state.calendarSelection.size;
  const recurringCount = [...state.calendarSelection.values()].filter((event) => event.recurringEventId).length;
  const controls = $("#calendar-selection");
  if (!controls) return;
  controls.hidden = count === 0;
  controls.querySelector(".selection-count").textContent = `${count} ${count === 1 ? "event" : "events"} selected`;
  for (const button of controls.querySelectorAll("button")) {
    const available = button.dataset.action === "calendar-selection-clear" ? count > 0
      : button.dataset.action === "calendar-delete-event" ? count === 1
      : button.dataset.action === "calendar-delete-occurrences" ? recurringCount > 0 && count > 1
      : button.dataset.action === "calendar-delete-series" ? recurringCount > 0
      : false;
    button.hidden = !available;
    button.disabled = !available || state.calendarDeleting;
  }
  for (const checkbox of $("#calendar-content").querySelectorAll("[data-calendar-select]")) {
    checkbox.checked = state.calendarSelection.has(checkbox.dataset.id);
    checkbox.disabled = state.calendarDeleting;
  }
  for (const button of $("#calendar-content").querySelectorAll('[data-action="event-edit"]')) {
    button.hidden = !state.calendarSelection.has(button.dataset.id);
    button.disabled = state.calendarDeleting;
  }
  const details = $("#calendar-selection-details");
  details.hidden = count < 2;
  details.querySelector("ul").innerHTML = [...state.calendarSelection.values()].map((event) => `<li>
    ${esc(event.summary || "Untitled event")} · ${esc(eventDisplay(event))}
    <button data-action="calendar-selection-remove" data-id="${attr(event.id)}" aria-label="Remove ${attr(event.summary || "Untitled event")} on ${attr(eventDisplay(event))} from selection" ${state.calendarDeleting ? "disabled" : ""}>Remove</button></li>`).join("");
}

async function loadGoogle() {
  const google = state.google;
  const loadId = ++state.calendarLoadId;
  const window = calendarWindow(state.view, state.selected);
  const current = today();
  const [lists, events, todayEvents] = await Promise.all([
    google.loadTasks(),
    google.loadEvents(window.start, window.end),
    current >= window.start && current < window.end
      ? Promise.resolve(null)
      : google.loadEvents(current, addDays(current, 1)),
  ]);
  if (state.google !== google || state.calendarLoadId !== loadId) return;
  state.lists = lists;
  state.events = events;
  for (const event of events) if (state.calendarSelection.has(event.id)) state.calendarSelection.set(event.id, event);
  state.todayEvents = groupEvents(todayEvents || events, current, addDays(current, 1))[localDate(current)];
  renderOverview();
  renderTasks();
  renderCalendar();
}

function recipeFields(recipe = {}, canImport = false) {
  return `<label>Name <input name="name" maxlength="200" value="${attr(recipe.name || "")}" required></label>
    <label>Ingredients, one per line <textarea name="ingredients" maxlength="20000" rows="4">${esc(recipe.ingredients || "")}</textarea></label>
    <label>Instructions or notes <textarea name="instructions" maxlength="20000" rows="4">${esc(recipe.instructions || "")}</textarea></label>
    <label>Recipe link (optional) <input name="sourceUrl" type="url" maxlength="2048" value="${attr(recipe.sourceUrl || "")}"></label>
    ${canImport ? `<button type="button" data-action="recipe-import">Try importing link</button>
      <p class="muted small">Imports supported Open Recipe Corpus links. Other sites require manual entry.</p>
      <div class="import-attribution"></div>` : ""}`;
}

function attributionMarkup(credit) {
  if (!credit) return "";
  return `<p class="small">Source: <a href="${attr(credit.url)}" target="_blank" rel="noopener noreferrer">${esc(credit.credit)}</a>
    (<a href="${attr(credit.revisionUrl)}" target="_blank" rel="noopener noreferrer">revision</a>,
    <a href="${attr(credit.historyUrl)}" target="_blank" rel="noopener noreferrer">history</a>).
    <a href="${attr(credit.licenseUrl)}" target="_blank" rel="noopener noreferrer">${esc(credit.license)}</a>.
    ${esc(credit.changes)}${credit.machineTranslated ? " Machine-translated." : ""}
    The recipe may have been edited in Jarvis.</p>`;
}

function renderFood() {
  const { recipes, meals, shopping } = state.food;
  const orderedRecipes = [...recipes].sort((a, b) => a.name.localeCompare(b.name));
  const choice = recipes.find((recipe) => recipe.id === state.choice);
  const recipeList = orderedRecipes.map((recipe) => `<details id="recipe-${attr(recipe.id)}">
    <summary>${esc(recipe.name)}</summary>
    ${recipe.sourceUrl ? `<p><a href="${attr(recipe.sourceUrl)}" target="_blank" rel="noopener noreferrer">Open recipe link</a></p>` : ""}
    ${attributionMarkup(recipe.attribution)}
    ${recipe.ingredients ? `<strong>Ingredients</strong><p class="recipe-text">${esc(recipe.ingredients)}</p>` : ""}
    ${recipe.instructions ? `<strong>Instructions / notes</strong><p class="recipe-text">${esc(recipe.instructions)}</p>` : ""}
    <details><summary class="icon-action" aria-label="Edit ${attr(recipe.name)} recipe" title="Edit ${attr(recipe.name)} recipe">${editIcon}</summary><form data-form="recipe-edit" data-id="${attr(recipe.id)}">${recipeFields(recipe)}${saveButton("Save changes")}</form></details>
    <button class="danger" data-action="recipe-delete" data-id="${attr(recipe.id)}">Delete recipe</button></details>`).join("");
  const shoppingList = [...shopping].sort((a, b) => Number(a.checked) - Number(b.checked)).map((item) => `<li>
    <span${item.checked ? ' class="checked-item"' : ""}>${esc(item.name)}</span>${item.source ? `<br><small class="muted">From ${esc(item.source)}</small>` : ""}
    <div class="task-actions"><button data-action="shopping-check" data-id="${attr(item.id)}">${item.checked ? "Uncheck" : "Check off"}</button>
    <button class="danger" data-action="shopping-delete" data-id="${attr(item.id)}">Remove</button></div>
    <details><summary class="icon-action" aria-label="Edit ${attr(item.name)} item" title="Edit ${attr(item.name)} item">${editIcon}</summary><form data-form="shopping-edit" data-id="${attr(item.id)}">
    <label>Item <input name="name" maxlength="500" value="${attr(item.name)}" required></label>${saveButton("Save item")}</form></details></li>`).join("");
  const mealDays = Array.from({ length: 7 }, (_, index) => {
    const day = addDays(state.week, index);
    const key = localDate(day);
    const saved = meals.some((meal) => meal.day === key);
    const locked = saved && !state.editingDays.has(key);
    return `<form class="meal-day" data-form="meal-day" data-day="${key}"><strong>${esc(displayDate(day))}</strong>${["Breakfast", "Lunch", "Dinner"].map((slot) => {
      const current = meals.find((meal) => meal.day === key && meal.slot === slot)?.recipeId;
      return `<label>${slot}
        <select name="${slot}" aria-label="${slot} for ${attr(displayDate(day))}" ${locked ? "disabled" : ""}><option value="">No meal</option>
        ${orderedRecipes.map((recipe) => `<option value="${attr(recipe.id)}"${current === recipe.id ? " selected" : ""}>${esc(recipe.name)}</option>`).join("")}</select></label>
        `;
    }).join("")}${locked ? `<button type="button" class="icon-action" data-action="meal-reset" aria-label="Edit meals for ${attr(displayDate(day))}" title="Edit meals for ${attr(displayDate(day))}">${editIcon}</button>` : saveButton("Save day")}</form>`;
  }).join("");
  $("#food-content").innerHTML = `<details class="food-help"><summary>Food planning help</summary><p class="muted small">${state.testing ? "Test food data stays in this browser." : "Food data syncs privately to your Google Drive. Avoid saving on two devices at the same time."} Ingredients remain on the shopping list until removed; duplicates are not combined.</p></details>
    <div class="food-columns"><div class="food-panel"><h3>Recipes</h3>
    <details><summary class="icon-action" aria-label="Add recipe" title="Add recipe">${addIcon}</summary><form data-form="recipe-add">${recipeFields({}, true)}${saveButton("Save recipe")}</form></details>
    <p class="small" data-food-feedback="recipe-add" role="status">${state.foodFeedback?.type === "recipe-add" ? esc(state.foodFeedback.message) : ""}</p>
    <button data-action="recipe-random" ${recipes.length ? "" : "disabled"}>Choose a random recipe</button>
    ${choice ? `<p>Random choice: <a href="#recipe-${attr(choice.id)}">${esc(choice.name)}</a></p>` : ""}
    <div class="food-scroll" role="region" aria-label="Saved recipes" tabindex="0">${recipeList || '<p class="muted">No saved recipes.</p>'}</div>
    <details class="recipe-sites"><summary>Find recipes online</summary>
    <p class="muted small">Try importing individual recipe links from <a href="https://cookbook.airon.app/" target="_blank" rel="noopener noreferrer">Open Recipe Corpus cookbook</a>. Some recipes may not be available in its API.</p>
    <p class="muted small">Other sites (manual entry):</p><div class="food-links">
    <a href="https://www.allrecipes.com/" target="_blank" rel="noopener noreferrer">Allrecipes</a>
    <a href="https://www.budgetbytes.com/" target="_blank" rel="noopener noreferrer">Budget Bytes</a>
    <a href="https://www.bbcgoodfood.com/" target="_blank" rel="noopener noreferrer">Good Food</a>
    <a href="https://www.simplyrecipes.com/" target="_blank" rel="noopener noreferrer">Simply Recipes</a></div></details></div>
    <div class="food-panel"><h3>Shopping list</h3><form data-form="shopping-add">
    <label>Add item <input name="name" maxlength="500" required></label><button class="icon-action" aria-label="Add item" title="Add item">${addIcon}</button></form>
    <p class="small" data-food-feedback="shopping-add" role="status">${state.foodFeedback?.type === "shopping-add" ? esc(state.foodFeedback.message) : ""}</p>
    <div class="food-scroll" role="region" aria-label="Shopping items" tabindex="0"><ul class="food-list">${shoppingList || '<li class="muted">Shopping list is empty.</li>'}</ul></div></div></div>
    <div class="food-panel"><h3>Weekly meal plan</h3><div class="toolbar">
    <button data-action="week-previous">Previous week</button><strong>${esc(displayDate(state.week))} – ${esc(displayDate(addDays(state.week, 6)))}</strong>
    <button data-action="week-next">Next week</button><button data-action="week-today">Current week</button></div>
    <p class="muted small">New meals add ingredients to your shopping list.</p>
    <div class="meal-days">${mealDays}</div></div>`;
}

async function loadFood({ quiet = false, force = false } = {}) {
  if (!state.foodRepo || state.foodBusy || (quiet && state.foodDirty)) return;
  if (state.pendingFood) {
    $("#food-status").textContent = syncText("Local changes await Google Drive sync. Sync them before refreshing.", "Test changes are saved in this browser. Sync them before refreshing.");
    return;
  }
  const repo = state.foodRepo;
  state.foodBusy = true;
  if (!quiet) $("#food-content").inert = true;
  try {
    const result = await repo.read();
    if (state.foodRepo !== repo) return;
    if (quiet && state.foodDirty) {
      $("#food-status").textContent = "Food sync paused while you have unsaved form changes.";
      return;
    }
    if (force || result.sha !== state.sha || state.food === null) {
      state.food = result.data;
      state.sha = result.sha;
      state.foodDirty = false;
      renderFood();
    }
    $("#food-status").textContent = syncText("Synced to Google Drive.", "Test data up to date.");
  } catch (error) {
    if (state.foodRepo === repo) $("#food-status").textContent = "Food sync failed. Refresh to retry.";
    throw error;
  } finally {
    if (state.foodRepo === repo) {
      state.foodBusy = false;
      if (!quiet) $("#food-content").inert = false;
    }
  }
}

async function saveFood(change, success = "Saved locally; waiting to sync.") {
  if (!state.foodRepo || !state.foodKey || !state.food) throw new Error("Food data is not ready. Refresh and try again.");
  if (state.foodBusy) throw new Error("Food sync is already in progress. Try again.");
  const stored = localStorage.getItem(state.foodKey);
  if (stored !== (state.pendingFood ? JSON.stringify(state.pendingFood) : null)) {
    throw new Error("Food changes in another tab differ from this page. Reload this tab before saving.");
  }
  const data = applyFoodChange(state.food, change);
  if (new TextEncoder().encode(JSON.stringify(data)).length > 1_000_000) throw new Error("Food data exceeds 1 MB; nothing was saved.");
  const pending = { base: state.pendingFood?.base || state.food, data };
  localStorage.setItem(state.foodKey, JSON.stringify(pending));
  state.pendingFood = pending;
  state.food = data;
  state.foodDirty = false;
  if (change.type === "meal-day") state.editingDays.delete(change.day);
  state.foodFeedback = { type: change.type, message: success };
  renderFood();
  $("#food-status").textContent = syncText("Saved locally · Sync pending.", "Test data saved · Sync pending.");
}

async function syncFood() {
  if (!state.foodRepo || !state.foodKey || !state.pendingFood || state.foodBusy) return;
  const repo = state.foodRepo;
  const key = state.foodKey;
  const pending = state.pendingFood;
  const serialized = JSON.stringify(pending);
  if (localStorage.getItem(key) !== serialized) throw new Error("Food changes in another tab differ from this page. Reload this tab before syncing.");
  state.foodBusy = true;
  $("#food-status").textContent = syncText("Syncing local food changes to Google Drive...", "Saving test food data in this browser...");
  try {
    const result = await repo.syncSnapshot(pending.base, pending.data);
    const stored = localStorage.getItem(key);
    if (stored === serialized) {
      localStorage.removeItem(key);
      if (state.foodRepo === repo) {
        state.pendingFood = null;
        state.sha = result.sha;
        $("#food-status").textContent = syncText("Synced to Google Drive.", "Test data up to date.");
        $(".food-status > .local-notice")?.remove();
      }
    } else {
      throw new Error("Food changes were modified in another tab during sync. Reload that tab to review them.");
    }
  } catch (error) {
    if (state.foodRepo === repo) $("#food-status").textContent = "Food sync failed; local changes are retained. Use Sync now to retry.";
    throw error;
  } finally {
    if (state.foodRepo === repo) state.foodBusy = false;
  }
}

function savedRecipe(values, id, attribution) {
  const sourceUrl = (values.sourceUrl || "").trim();
  if (!validUrl(sourceUrl)) throw new Error("Recipe links must be HTTP or HTTPS URLs.");
  return {
    id, name: requireText(values.name, "Recipe name", 200),
    ingredients: (values.ingredients || "").trim(), instructions: (values.instructions || "").trim(), sourceUrl,
    ...(attribution ? { attribution } : {}),
  };
}

async function handleSubmit(form) {
  const values = formValues(form);
  const action = form.dataset.form;
  if (action === "fitness-session-start") {
    const { workout } = fitnessItems(form.dataset.workout);
    state.guidedWorkout = new GuidedWorkout(workout, values.mode);
    renderGuidedWorkout();
    $("#fitness-session-body button")?.focus();
    state.guidedTimer = setInterval(updateGuidedClock, 250);
  } else if (action === "priority-add") {
    let ref;
    try { ref = JSON.parse(values.task); } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new Error("Choose an open task.");
    }
    if (!Array.isArray(ref) || ref.length !== 2 || !ref.every((item) => typeof item === "string")) throw new Error("Choose an open task.");
    const item = { listId: ref[0], taskId: ref[1] };
    const { task } = priorityTask(item);
    if (!task || task.status === "completed") throw new Error("Choose an open task.");
    const selected = todaysPriorities();
    if (selected.length >= 3) throw new Error("You can choose up to three priorities per day.");
    if (selected.some((current) => current.listId === item.listId && current.taskId === item.taskId)) throw new Error("That task is already a priority.");
    const data = structuredClone(state.planner);
    data.daily = { date: localDate(today()), tasks: [...selected, item] };
    savePlanner(data);
  } else if (action === "routine-add" || action === "routine-edit") {
    const data = structuredClone(state.planner);
    const index = data.routines.findIndex((routine) => routine.id === form.dataset.id);
    if (action === "routine-edit" && index < 0) throw new Error("Routine not found. Refresh and try again.");
    const previous = index < 0 ? null : data.routines[index];
    const days = [...form.querySelectorAll("input[name='day']:checked")].map((input) => Number(input.value));
    if (!days.length) throw new Error("Choose at least one day.");
    const steps = String(values.steps || "").split(/\r?\n/).map((step) => step.trim()).filter(Boolean);
    if (steps.length > 50 || steps.some((step) => step.length > 200)) throw new Error("Use at most 50 checklist steps, each at most 200 characters.");
    const routine = {
      id: previous?.id || crypto.randomUUID(), name: requireText(values.name, "Routine name", 200),
      start: values.start, end: values.end, days, steps,
      ...(values.colorId ? { colorId: values.colorId } : {}),
      progress: previous && JSON.stringify(previous.steps) === JSON.stringify(steps) ? previous.progress : null,
    };
    if (routine.start === routine.end) throw new Error("Start and end times must be different.");
    if (previous) data.routines[index] = routine;
    else data.routines.push(routine);
    savePlanner(data);
    state.routineDirty = false;
    $("#routine-dialog").close();
    $("#routines-content [data-action='routine-add']").focus();
    localStatus($("#routines"), "Routine saved.");
  } else if (action === "routine-export") {
    const routine = state.planner?.routines.find((item) => item.id === form.dataset.id);
    if (!routine) throw new Error("Routine not found. Refresh and try again.");
    const body = routineEvent(routine, values.startDate, Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (!confirm("Create a new weekly recurring calendar series? Exporting again creates a duplicate. Later routine changes will not update it.")) return;
    const client = state.google;
    if (!client) throw new Error("Connect Google first.");
    $("#routine-dialog").inert = true;
    try {
      try {
        await client.event("create", null, body);
      } catch (error) {
        if (error instanceof GoogleAuthorizationError) throw error;
        throw new Error("Could not confirm the routine export. Check the calendar before trying again to avoid duplicates.");
      }
      if (state.google !== client) return;
      state.routineDirty = false;
      $("#routine-dialog").close();
      try {
        await loadGoogle();
      } catch (error) {
        const message = "The routine was exported, but the dashboard could not refresh. Do not export it again; refresh the page.";
        if (error instanceof GoogleAuthorizationError) throw new GoogleAuthorizationError(message, client);
        throw new Error(message);
      }
      localStatus($("#routines"), "Recurring routine added to the calendar.");
    } finally { $("#routine-dialog").inert = false; }
  } else if (action === "fitness-workout-schedule") {
    const { workout } = fitnessItems(form.dataset.workout);
    const start = localDateTimeOffset(values.start);
    const end = localDateTimeOffset(values.end);
    const body = { summary: `Workout: ${workout.name}`, ...eventTimes(start, end, false) };
    const client = state.google;
    if (!client) throw new Error("Connect Google first.");
    $("#fitness-dialog").inert = true;
    try {
      try {
        await client.event("create", null, body);
      } catch (error) {
        if (error instanceof GoogleAuthorizationError) throw error;
        if (state.testing) throw new Error("Could not save the test workout event. Check the test calendar before trying again.");
        throw new Error("Could not confirm the workout was added. Check Google Calendar before trying again.");
      }
      if (state.google !== client) return;
      state.fitnessDirty = false;
      $("#fitness-dialog").close();
      try {
        await loadGoogle();
      } catch (error) {
        if (error instanceof GoogleAuthorizationError) {
          throw new GoogleAuthorizationError("Workout was added to Google Calendar, but Google authorization expired. Reconnect; do not schedule it again.", client);
        }
        if (state.testing) throw new Error("Workout was added to the test calendar, but the dashboard could not refresh. Do not schedule it again; refresh the page.");
        throw new Error("Workout was added to Google Calendar, but the dashboard could not refresh. Do not schedule it again; refresh the page.");
      }
      localStatus($("#fitness"), syncText("Workout added to Google Calendar.", "Workout added to the test calendar."));
    } finally { $("#fitness-dialog").inert = false; }
  } else if (action === "fitness-set-add-many" && form.closest("#fitness-content")) {
    const numeric = (value) => value === "" ? null : Number(value);
    const reps = numeric(values.reps);
    const weight = numeric(values.weight);
    const duration = numeric(values.duration);
    const count = numeric(values.sets);
    if (reps === null && weight === null && duration === null) throw new Error("Enter reps, weight, or a duration for the sets.");
    if (reps !== null && (!Number.isInteger(reps) || reps < 0 || reps > 1_000_000)) throw new Error("Reps must be a whole number from 0 to 1000000.");
    if (weight !== null && (!Number.isFinite(weight) || weight < 0 || weight > 1_000_000)) throw new Error("Weight must be from 0 to 1000000.");
    if (duration !== null && (!Number.isInteger(duration) || duration < 1 || duration > 1_000_000)) throw new Error("Duration must be a whole number from 1 to 1000000 seconds.");
    if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error("Sets must be a whole number from 1 to 100.");
    if (!["lb", "kg"].includes(values.unit)) throw new Error("Choose a weight unit.");
    const sets = Array.from({ length: count }, () => ({
      id: crypto.randomUUID(), reps, weight, unit: values.unit, duration, notes: "",
    }));
    saveFitness({
      type: "set-add-many",
      workoutId: form.dataset.workout,
      exerciseId: form.dataset.exercise,
      count,
      sets,
    });
    localStatus($("#fitness"), `${count} set${count === 1 ? "" : "s"} added.`);
  } else if (action.startsWith("fitness-") && form.closest("#fitness-dialog")) {
    const type = action.slice("fitness-".length);
    const change = { type, workoutId: form.dataset.workout, exerciseId: form.dataset.exercise, setId: form.dataset.id };
    if (type === "workout-add") change.workout = { id: crypto.randomUUID(), name: requireText(values.name, "Workout name", 200), exercises: [] };
    else if (type === "workout-edit") change.name = requireText(values.name, "Workout name", 200);
    else if (type === "exercise-add" || type === "exercise-edit") {
      const restSeconds = values.restSeconds === "" ? NaN : Number(values.restSeconds);
      if (!Number.isInteger(restSeconds) || restSeconds < 0 || restSeconds > 3600) throw new Error("Rest must be a whole number from 0 to 3600 seconds.");
      const name = requireText(values.name, "Exercise name", 200);
      if (type === "exercise-add") change.exercise = { id: crypto.randomUUID(), name, restSeconds, sets: [] };
      else { change.name = name; change.restSeconds = restSeconds; }
    }
    else if (type === "set-add" || type === "set-edit") {
      const numeric = (value) => value === "" ? null : Number(value);
      change.set = {
        id: type === "set-add" ? crypto.randomUUID() : form.dataset.id,
        reps: numeric(values.reps), weight: numeric(values.weight), unit: values.unit,
        duration: numeric(values.duration), notes: String(values.notes || "").trim(),
      };
      if (change.set.reps === null && change.set.weight === null && change.set.duration === null && !change.set.notes) {
        throw new Error("Enter at least one measurement or note for the set.");
      }
    } else throw new Error("Unknown fitness form.");
    saveFitness(change);
    $("#fitness-dialog").close();
    $("#fitness-content [data-action='fitness-workout-add']").focus();
  } else if (action === "finance-budget") {
    state.finances.budget.month = requireText(values.month, "Budget month", 7);
    state.finances.budget.income = nonnegativeNumber(values.income, "Monthly income");
    saveFinances();
    localStatus($("#finances"), "Budget saved.");
  } else if (action === "finance-category-add") {
    state.finances.budget.categories.push({
      id: crypto.randomUUID(), name: requireText(values.name, "Category name", 100),
      planned: nonnegativeNumber(values.planned, "Planned amount"),
      actual: nonnegativeNumber(values.actual, "Actual amount"),
    });
    saveFinances();
  } else if (action === "finance-category-edit") {
    const item = state.finances.budget.categories.find((category) => category.id === form.dataset.id);
    if (!item) throw new Error("Budget category not found.");
    item.name = requireText(values.name, "Category name", 100);
    item.planned = nonnegativeNumber(values.planned, "Planned amount");
    item.actual = nonnegativeNumber(values.actual, "Actual amount");
    saveFinances();
  } else if (action === "finance-debt-add") {
    state.finances.debts.push({
      id: crypto.randomUUID(), name: requireText(values.name, "Debt name", 100),
      balance: nonnegativeNumber(values.balance, "Debt balance"),
      minimum: nonnegativeNumber(values.minimum, "Minimum payment"),
      rate: nonnegativeNumber(values.rate, "Interest rate"),
    });
    saveFinances();
  } else if (action === "finance-debt-edit") {
    const item = state.finances.debts.find((debt) => debt.id === form.dataset.id);
    if (!item) throw new Error("Debt not found.");
    item.name = requireText(values.name, "Debt name", 100);
    item.balance = nonnegativeNumber(values.balance, "Debt balance");
    item.minimum = nonnegativeNumber(values.minimum, "Minimum payment");
    item.rate = nonnegativeNumber(values.rate, "Interest rate");
    saveFinances();
  } else if (action === "finance-plan") {
    if (typeof values.planText !== "string") throw new Error("Enter a valid five-year plan.");
    if (values.planText.length > 1_000_000 ||
        new TextEncoder().encode(JSON.stringify({ ...state.finances, planText: values.planText })).length > 1_000_000) {
      throw new Error("The five-year plan is too large to save. Shorten it and try again.");
    }
    state.finances.planText = values.planText;
    saveFinances();
    localStatus($("#finances"), "Five-year plan saved.");
  } else if (action === "calendar-date") {
    state.selected = parseDate(values.date);
    await loadGoogle();
  } else if (action === "task-create" || action === "task-edit") {
    const body = { title: requireText(values.title, "Task title", 1024), due: values.due ? `${localDate(parseDate(values.due))}T00:00:00.000Z` : null };
    await state.google.task(action === "task-create" ? "create" : "edit", form.dataset.list, form.dataset.id, body);
    await loadGoogle();
    localStatus($("#tasks"), "Task saved.");
  } else if (action === "event-create" || action === "event-edit") {
    const allDay = form.dataset.allDay === "true";
    const start = allDay ? values.start : localDateTimeOffset(values.start, form.dataset.startOriginal);
    const end = allDay ? values.end : localDateTimeOffset(values.end, form.dataset.endOriginal);
    const body = { summary: requireText(values.title, "Event title", 1024), ...eventTimes(start, end, allDay) };
    if (values.colorId) body.colorId = values.colorId;
    else if (action === "event-edit") body.colorId = null;
    if (action === "event-edit" && values.syncRecurring === "on") {
      const occurrence = state.events.find((event) => event.id === form.dataset.id);
      if (!occurrence?.recurringEventId) throw new Error("The recurring event could not be found. Refresh the calendar and try again.");
      await state.google.event("edit", occurrence.recurringEventId, { colorId: body.colorId });
    }
    await state.google.event(action === "event-create" ? "create" : "edit", form.dataset.id, body);
    $("#event-dialog").close();
    await loadGoogle();
    localStatus($("#calendar"), "Event saved.");
  } else if (action === "recipe-add") {
    await saveFood({ type: action, recipe: savedRecipe(values, crypto.randomUUID(), importedAttribution.get(form)) }, "Recipe saved locally; waiting to sync.");
  } else if (action === "recipe-edit") {
    const expected = state.food.recipes.find((item) => item.id === form.dataset.id);
    if (!expected) throw new Error("Recipe not found. Refresh food data.");
    await saveFood({ type: action, id: expected.id, expected, recipe: savedRecipe(values, expected.id) });
  } else if (action === "meal-day") {
    const meals = ["Breakfast", "Lunch", "Dinner"].map((slot) => ({
      slot, recipeId: values[slot] || null,
      expected: state.food.meals.find((item) => item.day === form.dataset.day && item.slot === slot)?.recipeId || null,
    }));
    await saveFood({ type: action, day: form.dataset.day, meals }, "Day saved locally; waiting to sync.");
  } else if (action === "shopping-add") {
    await saveFood({ type: action, item: { id: crypto.randomUUID(), name: requireText(values.name, "Shopping item", 500), source: "", checked: false } }, "Item added to shopping list.");
  } else if (action === "shopping-edit") {
    const expected = state.food.shopping.find((item) => item.id === form.dataset.id);
    if (!expected) throw new Error("Shopping item not found. Refresh food data.");
    await saveFood({ type: action, id: expected.id, expected, name: requireText(values.name, "Shopping item", 500) });
  }
}

async function handleAction(button) {
  const { action, id, list, view } = button.dataset;
  if (action === "theme-toggle") {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem(THEME_KEY, theme);
    applyTheme(theme);
  } else if (action === "fitness-sync") {
    await syncFitness();
  } else if (action === "fitness-refresh") {
    if (!state.fitnessRepo) throw new Error("Connect Google first.");
    if ($("#fitness-dialog").open) throw new Error("Close the fitness editor before refreshing.");
    await loadFitness({ force: true });
  } else if (action === "fitness-export") {
    if (!state.pendingFitness) throw new Error("There are no pending fitness changes to export.");
    const url = URL.createObjectURL(new Blob([JSON.stringify(state.pendingFitness.data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = "jarvis-pending-fitness.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else if (action === "fitness-discard") {
    if (!state.pendingFitness) throw new Error("There are no pending fitness changes to discard.");
    if (state.fitnessBusy) throw new Error("Fitness sync is in progress. Try again.");
    if ($("#fitness-dialog").open) throw new Error("Close the fitness editor before discarding changes.");
    if (!confirm("Discard all pending local fitness changes? Export them first if you need a copy.")) return;
    if (localStorage.getItem(state.fitnessKey) !== JSON.stringify(state.pendingFitness)) throw new Error("Fitness changes in another tab differ from this page. Reload before discarding.");
    localStorage.removeItem(state.fitnessKey);
    state.pendingFitness = null;
    state.fitness = null;
    $("#fitness-content").textContent = "Loading fitness data...";
    await loadFitness({ force: true });
  } else if (action === "fitness-dialog-close") {
    if (state.fitnessDirty && !confirm("Discard unsaved fitness form changes?")) return;
    state.fitnessDirty = false;
    $("#fitness-dialog").close();
  } else if (action === "fitness-session-open") {
    openGuidedWorkout(button.dataset.workout);
  } else if (action === "fitness-session-close") {
    if (state.guidedWorkout && state.guidedWorkout.phase !== "complete" && !confirm("End this workout session? Progress will not be saved.")) return;
    $("#fitness-session-dialog").close();
  } else if (["fitness-session-finish-set", "fitness-session-skip-rest", "fitness-session-next", "fitness-session-pause"].includes(action)) {
    const session = state.guidedWorkout;
    if (!session) throw new Error("The workout session is no longer active.");
    const now = Date.now(), previous = session.phase;
    session.sync(now);
    if (session.phase === previous) {
      if (action === "fitness-session-finish-set") session.finishSet(now);
      else if (action === "fitness-session-skip-rest") session.skipRest();
      else if (action === "fitness-session-next") session.startNext(now);
      else if (session.paused) session.resume(now);
      else session.pause(now);
    }
    renderGuidedWorkout(now);
    $(`#fitness-session-body [data-action="${action === "fitness-session-pause" ? action : session.phase === "complete" ? "fitness-session-close" : session.phase === "set" ? "fitness-session-finish-set" : session.phase === "rest" ? "fitness-session-skip-rest" : "fitness-session-next"}"]`)?.focus();
    if (session.phase === "complete") {
      clearInterval(state.guidedTimer);
      state.guidedTimer = null;
    }
  } else if (action === "fitness-set-edit" || action === "fitness-set-delete") {
    const setId = button.closest(".fitness-set-controls").querySelector("select").value;
    const { workout, exercise, set } = fitnessItems(button.dataset.workout, button.dataset.exercise, setId);
    if (action === "fitness-set-edit") {
      button.dataset.id = set.id;
      openFitnessDialog("set-edit", button);
    } else {
      if (!confirm(`Delete the selected set from "${exercise.name}"?`)) return;
      saveFitness({ type: "set-delete", workoutId: workout.id, exerciseId: exercise.id, setId: set.id });
    }
  } else if (["fitness-workout-add", "fitness-workout-edit", "fitness-workout-schedule",
    "fitness-exercise-add", "fitness-exercise-edit"].includes(action)) {
    openFitnessDialog(action.slice("fitness-".length), button);
  } else if (action === "fitness-sets-clear") {
    const { workout, exercise } = fitnessItems(button.dataset.workout, button.dataset.exercise);
    if (!confirm(`Clear all sets for "${exercise.name}"?`)) return;
    saveFitness({ type: "sets-clear", workoutId: workout.id, exerciseId: exercise.id });
  } else if (["fitness-workout-delete", "fitness-exercise-delete"].includes(action)) {
    const { workout, exercise } = fitnessItems(button.dataset.workout, button.dataset.exercise);
    const label = action === "fitness-workout-delete" ? `workout "${workout.name}" and all its exercises` :
      `exercise "${exercise.name}" and all its sets`;
    if (!confirm(`Delete ${label}? Calendar events will not be changed.`)) return;
    saveFitness({ type: action.slice("fitness-".length), workoutId: workout.id, exerciseId: exercise?.id });
  } else if (action === "test-mode") {
    await connectTesting();
  } else if (action === "priority-remove") {
    const selected = todaysPriorities();
    if (!selected.some((ref) => ref.listId === list && ref.taskId === id)) throw new Error("Priority not found for today.");
    const data = structuredClone(state.planner);
    data.daily = { date: localDate(today()), tasks: selected.filter((ref) => ref.listId !== list || ref.taskId !== id) };
    savePlanner(data);
  } else if (action === "priority-complete") {
    const selected = todaysPriorities();
    if (!selected.some((ref) => ref.listId === list && ref.taskId === id)) throw new Error("Priority not found for today.");
    await state.google.task("complete", list, id, { status: "completed" });
    await loadGoogle();
    localStatus($("#focus"), "Priority completed.");
  } else if (["routine-add", "routine-edit", "routine-export"].includes(action)) {
    if (!state.planner) throw new Error("Planner data is not ready. Refresh and try again.");
    openRoutineDialog(action.slice("routine-".length), id);
  } else if (action === "routine-dialog-close") {
    if (state.routineDirty && !confirm("Discard unsaved routine form changes?")) return;
    state.routineDirty = false;
    $("#routine-dialog").close();
  } else if (action === "routine-delete") {
    const routine = state.planner?.routines.find((item) => item.id === id);
    if (!routine) throw new Error("Routine not found.");
    if (!confirm(`Delete "${routine.name}"? Previously exported calendar events will not be changed.`)) return;
    const data = structuredClone(state.planner);
    data.routines = data.routines.filter((item) => item.id !== id);
    savePlanner(data);
  } else if (action === "planner-sync") {
    await syncPlanner();
  } else if (action === "planner-refresh") {
    if (!state.plannerRepo) throw new Error("Connect Google first.");
    if (state.pendingPlanner) throw new Error("Sync or export and discard pending planner changes before refreshing.");
    if ($("#routine-dialog").open) throw new Error("Close the routine editor before refreshing.");
    await loadPlanner({ force: true });
  } else if (action === "planner-export") {
    if (!state.pendingPlanner) throw new Error("There are no pending planner changes to export.");
    const url = URL.createObjectURL(new Blob([JSON.stringify(state.pendingPlanner.data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = "jarvis-pending-planner.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else if (action === "planner-discard") {
    if (!state.pendingPlanner) throw new Error("There are no pending planner changes to discard.");
    if (state.plannerBusy) throw new Error("Planner sync is in progress. Try again.");
    if ($("#routine-dialog").open) throw new Error("Close the routine editor before discarding changes.");
    if (!confirm("Discard all pending planner changes? Export them first if you need a copy.")) return;
    if (localStorage.getItem(state.plannerKey) !== JSON.stringify(state.pendingPlanner)) throw new Error("Planner changes in another tab differ from this page. Reload before discarding.");
    localStorage.removeItem(state.plannerKey);
    state.pendingPlanner = null;
    state.planner = null;
    await loadPlanner({ force: true });
  } else if (action === "finance-tab") {
    state.financeTab = state.financeTab === button.dataset.tab ? null : button.dataset.tab;
    for (const tab of $("#finances-content").querySelectorAll("[data-action='finance-tab']")) {
      const selected = tab.dataset.tab === state.financeTab;
      tab.setAttribute("aria-expanded", String(selected));
      document.getElementById(`finance-${tab.dataset.tab}`).hidden = !selected;
    }
  } else if (action === "finance-sync") {
    await syncFinances();
  } else if (action === "finance-refresh") {
    if (!state.financeRepo) throw new Error("Connect Google first.");
    if (state.pendingFinances) throw new Error("Sync or discard pending finances changes before refreshing.");
    if (state.financeDirty.size && !confirm("Discard unsaved finance form changes and refresh?")) return;
    state.financeDirty.clear();
    await loadFinances({ force: true });
  } else if (action === "finance-category-delete") {
    const item = state.finances.budget.categories.find((category) => category.id === id);
    if (!item) throw new Error("Budget category not found.");
    if (!confirm(`Delete the ${item.name} budget category?`)) return;
    state.finances.budget.categories = state.finances.budget.categories.filter((category) => category.id !== id);
    saveFinances();
  } else if (action === "finance-debt-delete") {
    const item = state.finances.debts.find((debt) => debt.id === id);
    if (!item) throw new Error("Debt not found.");
    if (!confirm(`Delete ${item.name} from debt tracking?`)) return;
    state.finances.debts = state.finances.debts.filter((debt) => debt.id !== id);
    saveFinances();
  } else if (action === "google-disconnect") {
    if (state.calendarDeleting) throw new Error("Wait for calendar deletion to finish before signing out.");
    if ((state.foodDirty || state.fitnessDirty || state.financeDirty.size || state.routineDirty) && !confirm("Discard unsaved form changes and sign out?")) return;
    const testing = state.testing;
    disconnectGoogle();
    notice(testing ? "Exited testing mode. Test data remains in this browser." : "Signed out. Revoke access in your Google account if desired.");
  } else if (action === "food-sync") {
    await syncFood();
  } else if (action === "food-refresh") {
    if (!state.foodRepo) throw new Error("Connect Google first.");
    if (state.pendingFood) throw new Error("Sync or export and discard pending changes before refreshing.");
    if (state.foodDirty && !confirm("Discard unsaved food form changes and refresh?")) return;
    state.foodDirty = false;
    await loadFood({ force: true });
  } else if (action === "food-export") {
    if (!state.pendingFood) throw new Error("There are no pending food changes to export.");
    const url = URL.createObjectURL(new Blob([JSON.stringify(state.pendingFood.data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "jarvis-pending-food.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else if (action === "food-discard") {
    if (!state.pendingFood) throw new Error("There are no pending food changes to discard.");
    if (state.foodDirty && !confirm("Discard unsaved food form changes too?")) return;
    if (!confirm("Discard all pending local food changes? Export them first if you need a copy.")) return;
    if (localStorage.getItem(state.foodKey) !== JSON.stringify(state.pendingFood)) throw new Error("Food changes in another tab differ from this page. Reload before discarding.");
    localStorage.removeItem(state.foodKey);
    state.pendingFood = null;
    state.foodDirty = false;
    await loadFood({ force: true });
  } else if (action === "recipe-import") {
    const form = button.closest("form");
    const repo = state.foodRepo;
    const link = form.elements.sourceUrl.value.trim();
    if ([form.elements.name.value, form.elements.ingredients.value, form.elements.instructions.value].some((value) => value.trim()) &&
        !confirm("Replace the recipe name, ingredients, and instructions with the imported data?")) return;
    state.foodDirty = true;
    form.inert = true;
    try {
      const recipe = await importRecipe(link);
      if (state.foodRepo !== repo || !form.isConnected) return;
      form.elements.name.value = recipe.name;
      form.elements.ingredients.value = recipe.ingredients;
      form.elements.instructions.value = recipe.instructions;
      importedAttribution.set(form, recipe.attribution);
      form.querySelector(".import-attribution").innerHTML = attributionMarkup(recipe.attribution);
      localStatus(form, "Recipe imported. Review it before saving.");
    } catch (error) {
      if (state.foodRepo === repo && form.isConnected) throw error;
    } finally {
      form.inert = false;
    }
  } else if (action === "tasks-complete-selected" || action === "tasks-delete-selected") {
    const selected = [...$("#task-content").querySelectorAll("[data-task-select]:checked")];
    if (!selected.length) throw new Error("Select at least one task.");
    const deleting = action === "tasks-delete-selected";
    if (deleting && !confirm(`Delete ${selected.length} selected task(s)? Assigned tasks may also be deleted from Docs or Chat.`)) return;
    let updated = 0;
    try {
      for (const checkbox of selected) {
        await state.google.task(deleting ? "delete" : "complete", checkbox.dataset.list, checkbox.dataset.id, deleting ? null : { status: "completed" });
        updated++;
      }
    } catch (error) {
      if (error instanceof GoogleAuthorizationError) throw error;
      await loadGoogle();
      throw new Error(`${updated} of ${selected.length} tasks updated. ${error.message}`);
    }
    await loadGoogle();
    localStatus($("#tasks"), `${updated} task(s) ${deleting ? "deleted" : "completed"}.`);
  } else if (action?.startsWith("task-")) {
    const kind = action.slice(5);
    const body = kind === "complete" ? { status: "completed" } : kind === "reopen" ? { status: "needsAction", completed: null } : null;
    await state.google.task(kind, list, id, body);
    await loadGoogle();
    localStatus($("#tasks"), "Task updated.");
  } else if (action === "event-add") {
    openEventDialog(button.dataset.day);
  } else if (action === "event-edit") {
    const event = state.events.find((item) => item.id === id);
    if (!event) throw new Error("Event not found. Refresh the calendar and try again.");
    openEventDialog(localDate(state.selected), event);
  } else if (action === "event-dialog-close") {
    $("#event-dialog").close();
  } else if (action === "event-delete" || action === "calendar-delete-event") {
    if (state.calendarDeleting) return;
    if (!confirm("Delete this calendar event? For a recurring event, this deletes only this occurrence.")) return;
    const eventId = action === "calendar-delete-event" ? state.calendarSelection.values().next().value?.id : id;
    if (!eventId) throw new Error("The selected calendar event is no longer available. Refresh the calendar and try again.");
    const client = state.google;
    await client.event("delete", eventId);
    if (state.google !== client) return;
    state.calendarSelection.delete(eventId);
    if (action === "event-delete") $("#event-dialog").close();
    await loadGoogle();
    localStatus($("#calendar"), "Event deleted.");
  } else if (action === "calendar-selection-clear" || action === "calendar-selection-remove") {
    if (state.calendarDeleting) return;
    if (action === "calendar-selection-clear") state.calendarSelection.clear();
    else state.calendarSelection.delete(id);
    updateCalendarSelection();
  } else if (action === "calendar-delete-occurrences" || action === "calendar-delete-series") {
    if (state.calendarDeleting) return;
    const scope = action === "calendar-delete-series" ? "series" : "occurrences";
    const selected = [...state.calendarSelection.values()].filter((event) => event.recurringEventId);
    const targets = recurringDeletionTargets(selected, scope);
    const warning = scope === "series"
      ? `Delete ${targets.length} entire recurring series? This removes ALL past and future occurrences, including edited occurrences. Non-recurring events and routine templates will not be deleted.`
      : `Delete ${targets.length} selected recurring occurrences? Non-recurring events, other occurrences and routine templates will not be deleted.`;
    if (!confirm(warning)) return;
    const client = state.google;
    state.calendarDeleting = true;
    updateCalendarSelection();
    let completed = 0, deletionError = null;
    try {
      try {
        completed = await deleteRecurringEvents(client, selected, scope, (deletedId) => {
          if (state.google !== client) return false;
          for (const [eventId, event] of state.calendarSelection) {
            if ((scope === "series" ? event.recurringEventId : eventId) === deletedId) state.calendarSelection.delete(eventId);
          }
        });
      } catch (error) {
        if (error instanceof GoogleAuthorizationError) {
          error.calendarDeletionInterrupted = true;
          throw error;
        }
        deletionError = error;
      }
      if (state.google !== client) return;
      try {
        await loadGoogle();
      } catch (error) {
        if (error instanceof GoogleAuthorizationError) {
          error.calendarDeletionInterrupted = true;
          throw error;
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${deletionError ? `${deletionError.message} ` : `${completed} ${scope} deleted. `}Calendar refresh failed: ${message}`);
      }
      if (deletionError) throw deletionError;
      if (state.google === client) localStatus($("#calendar"), `${completed} ${scope} deleted.`);
    } finally {
      if (state.google === client) {
        state.calendarDeleting = false;
        updateCalendarSelection();
      }
    }
  } else if (action?.startsWith("calendar-")) {
    const window = calendarWindow(state.view, state.selected);
    if (action === "calendar-view") state.view = view;
    if (action === "calendar-previous") state.selected = window.previous;
    if (action === "calendar-next") state.selected = window.next;
    if (action === "calendar-today") state.selected = today();
    await loadGoogle();
  } else if (action === "meal-reset") {
    if (state.foodDirty && !confirm("Discard unsaved food form changes and edit this day?")) return;
    state.foodDirty = false;
    state.editingDays.add(button.closest("form").dataset.day);
    renderFood();
  } else if (action === "layout-toggle") {
    state.customizing = !state.customizing;
    button.setAttribute("aria-pressed", String(state.customizing));
    button.textContent = state.customizing ? "Done customizing" : "Customize homepage";
    $("#layout-help").hidden = !state.customizing;
    updateLayoutControls();
  } else if (action === "layout-up" || action === "layout-down") {
    const section = button.closest("section");
    const sibling = action === "layout-up" ? section.previousElementSibling : section.nextElementSibling;
    if (sibling) {
      clearLayoutPlacements();
      if (action === "layout-up") sibling.before(section);
      else sibling.after(section);
      saveLayout();
      section.querySelector(`[data-action="${action}"]`).focus();
    }
  } else if (action === "recipe-random") {
    if (state.foodDirty && !confirm("Discard unsaved food form changes and choose a recipe?")) return;
    state.foodDirty = false;
    const recipes = state.food.recipes;
    if (recipes.length) {
      const random = new Uint32Array(1);
      crypto.getRandomValues(random);
      state.choice = recipes[random[0] % recipes.length].id;
      renderFood();
    }
  } else if (action === "recipe-delete") {
    const expected = state.food.recipes.find((item) => item.id === id);
    if (!expected) throw new Error("Recipe not found. Refresh food data.");
    if (!confirm("Delete this recipe and remove it from scheduled meals? Shopping items will remain.")) return;
    await saveFood({ type: action, id, expected, expectedMeals: state.food.meals.filter((meal) => meal.recipeId === id) });
    if (state.choice === id) state.choice = null;
  } else if (action === "shopping-check" || action === "shopping-delete") {
    const expected = state.food.shopping.find((item) => item.id === id);
    if (!expected) throw new Error("Shopping item not found. Refresh food data.");
    await saveFood({ type: action, id, expected });
  } else if (action?.startsWith("week-")) {
    if (state.foodDirty && !confirm("Discard unsaved food form changes and change weeks?")) return;
    if (action === "week-previous") state.week = addDays(state.week, -7);
    if (action === "week-next") state.week = addDays(state.week, 7);
    if (action === "week-today") state.week = monday(today());
    state.foodDirty = false;
    renderFood();
  }
}

const defaultWidths = { focus: 6, schedule: 6, tasks: 12, calendar: 12, routines: 12, food: 12, finances: 12, fitness: 12 };

function clearSectionPlacement(section) {
  delete section.dataset.column;
  delete section.dataset.row;
  section.style.removeProperty("--section-column");
  section.style.removeProperty("--section-row");
}

function clearLayoutPlacements() {
  for (const section of $("#homepage-grid").children) clearSectionPlacement(section);
}

function placeSection(section, column, row, width) {
  for (const other of $("#homepage-grid").children) {
    if (other === section || Number(other.dataset.row) !== row) continue;
    const otherColumn = Number(other.dataset.column);
    const otherWidth = Number(other.dataset.width || defaultWidths[other.id]);
    if (column < otherColumn + otherWidth && otherColumn < column + width) clearSectionPlacement(other);
  }
  section.dataset.column = column;
  section.dataset.row = row;
  section.style.setProperty("--section-column", column);
  section.style.setProperty("--section-row", row);
}

function saveLayout() {
  if (!state.layoutKey) throw new Error("Homepage preferences are not ready to save.");
  const sections = [...$("#homepage-grid").children];
  const layout = sections.map((section) => ({
    id: section.id,
    width: Number(section.dataset.width || defaultWidths[section.id]),
    height: Number(section.dataset.height || 0),
    ...(section.dataset.heightMode === "fixed" ? { heightMode: "fixed" } : {}),
    ...(section.dataset.column ? { column: Number(section.dataset.column), row: Number(section.dataset.row) } : {}),
  }));
  localStorage.setItem(state.layoutKey, JSON.stringify(layout));
}

function restoreLayout() {
  const grid = $("#homepage-grid");
  const raw = localStorage.getItem(state.layoutKey);
  if (!raw) {
    for (const id of Object.keys(defaultWidths)) {
      const section = document.getElementById(id);
      delete section.dataset.width;
      delete section.dataset.height;
      delete section.dataset.heightMode;
      clearSectionPlacement(section);
      section.style.removeProperty("--section-width");
      section.style.removeProperty("--section-height");
      grid.append(section);
    }
    updateLayoutControls();
    return;
  }
  const layout = JSON.parse(raw);
  if (Array.isArray(layout) && ["focus", "schedule", "tasks", "calendar", "food"].every((id) => layout.some((item) => item?.id === id)) &&
      layout.every((item) => Object.hasOwn(defaultWidths, item?.id))) {
    for (const id of ["finances", "fitness", "routines"]) {
      if (!layout.some((item) => item?.id === id)) layout.push({ id, width: defaultWidths[id], height: 0 });
    }
  }
  if (!Array.isArray(layout) || layout.length !== Object.keys(defaultWidths).length ||
      new Set(layout.map((item) => item?.id)).size !== layout.length ||
      layout.some((item) => !Object.hasOwn(defaultWidths, item?.id) ||
        !Number.isInteger(item.width) || item.width < 2 || item.width > 12 ||
        !Number.isInteger(item.height) || item.height < 0 || item.height > 10000 ||
        ((item.column !== undefined || item.row !== undefined) &&
          (!Number.isInteger(item.column) || item.column < 1 || item.column + item.width > 13 ||
           !Number.isInteger(item.row) || item.row < 1 || item.row > Object.keys(defaultWidths).length)) ||
        (item.heightMode !== undefined && (item.heightMode !== "fixed" || item.height < 160))) ||
      layout.some((item, index) => item.column !== undefined && layout.slice(index + 1).some((other) =>
        other.column !== undefined && other.row === item.row &&
        item.column < other.column + other.width && other.column < item.column + item.width))) {
    throw new Error("Saved homepage layout is invalid. Clear this browser's site data to reset it.");
  }
  for (const item of layout) {
    const section = document.getElementById(item.id);
    section.dataset.width = item.width;
    section.dataset.height = item.height;
    if (item.heightMode === "fixed") section.dataset.heightMode = "fixed";
    else delete section.dataset.heightMode;
    section.style.setProperty("--section-width", item.width);
    section.style.setProperty("--section-height", `${item.height}px`);
    if (item.column !== undefined) {
      section.dataset.column = item.column;
      section.dataset.row = item.row;
      section.style.setProperty("--section-column", item.column);
      section.style.setProperty("--section-row", item.row);
    } else clearSectionPlacement(section);
    grid.append(section);
  }
  updateLayoutControls();
}

function updateLayoutControls() {
  $("#homepage-grid").classList.toggle("customizing", state.customizing);
  for (const section of $("#homepage-grid").children) {
    section.querySelector(".section-title").draggable = state.customizing;
    section.querySelector(".layout-controls")?.remove();
    section.querySelectorAll(":scope > .resize-handle").forEach((handle) => handle.remove());
    if (!state.customizing) continue;
    const controls = document.createElement("div");
    controls.className = "layout-controls";
    const width = Number(section.dataset.width || defaultWidths[section.id]);
    const height = Number(section.dataset.height || 0);
    const customHeight = section.dataset.heightMode === "fixed" || ![0, 300, 500, 700].includes(height);
    controls.innerHTML = `<button type="button" data-action="layout-up" aria-label="Move ${attr(section.querySelector("h2").textContent)} earlier">↑</button>
      <button type="button" data-action="layout-down" aria-label="Move ${attr(section.querySelector("h2").textContent)} later">↓</button>
      <label>Width <select data-layout="width">${Array.from({ length: 11 }, (_, index) => index + 2).map((value) => `<option value="${value}"${width === value ? " selected" : ""}>${value === 12 ? "Full" : `${value} / 12`}</option>`).join("")}</select></label>
      <label>Height <select data-layout="height">${customHeight ? `<option value="custom" selected>Custom (${height}px)</option>` : ""}${[[0, "Automatic"], [300, "Minimum 300px"], [500, "Minimum 500px"], [700, "Minimum 700px"]].map(([value, name]) => `<option value="${value}"${!customHeight && height === value ? " selected" : ""}>${name}</option>`).join("")}</select></label>`;
    const title = section.querySelector(".section-title");
    (title.closest(".section-header") || title).after(controls);
    for (const direction of ["n", "s", "e", "w", "ne", "nw", "se", "sw"]) {
      const handle = document.createElement("button");
      handle.type = "button";
      handle.className = `resize-handle resize-${direction}`;
      handle.dataset.resize = direction;
      handle.setAttribute("aria-label", `Resize ${section.querySelector("h2").textContent} with arrow keys`);
      if (direction !== "se") {
        handle.tabIndex = -1;
        handle.setAttribute("aria-hidden", "true");
      }
      section.append(handle);
    }
  }
}

$("#today").textContent = displayToday(today());
if (["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
  $("#test-mode-button").hidden = false;
  $("#test-mode-help").hidden = false;
}
for (const element of document.querySelectorAll("[data-preview-version]")) {
  element.textContent = previewRevision
    ? `Git: ${previewRevision.commit}${previewRevision.dirty ? " (uncommitted changes)" : ""}`
    : "Git revision unavailable (use the local preview script).";
}
$("#google-connect").addEventListener("submit", (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button");
  const testButton = $("#test-mode-button");
  button.disabled = true;
  testButton.disabled = true;
  try {
    if (!globalThis.google?.accounts?.oauth2) throw new Error("Google sign-in did not load. Check your connection and reload.");
    const client = globalThis.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID, scope: SCOPES.join(" "),
      callback: async (response) => {
        button.disabled = false;
        testButton.disabled = false;
        try {
          if (response.error || !response.access_token || !Number.isFinite(response.expires_in) || response.expires_in <= 0 || !globalThis.google.accounts.oauth2.hasGrantedAllScopes(response, ...SCOPES)) throw new Error("Google did not grant all required permissions.");
          const expiresAt = Date.now() + response.expires_in * 1000;
          localStorage.setItem(SESSION_KEY, JSON.stringify({ token: response.access_token, expiresAt }));
          sessionStorage.removeItem(SESSION_KEY);
          await connectGoogle(response.access_token, expiresAt);
        } catch (error) { fail(error, $("#google-connect")); }
      },
      error_callback: () => {
        button.disabled = false;
        testButton.disabled = false;
        fail(new Error("Google sign-in was interrupted or blocked."), $("#google-connect"));
      },
    });
    client.requestAccessToken({ prompt: "select_account" });
  } catch (error) { button.disabled = false; testButton.disabled = false; fail(error, $("#google-connect")); }
});

document.addEventListener("submit", async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.dataset.form) return;
  event.preventDefault();
  if (form.closest("#finances-content") && [...state.financeDirty].some((dirty) => dirty !== form) &&
      !confirm("Saving will discard unsaved changes in other finance forms. Continue?")) return;
  const button = form.querySelector('button[type="submit"], button:not([type])');
  const section = form.closest("section");
  if (button) button.disabled = true;
  try { await handleSubmit(form); } catch (error) { fail(error, form.isConnected ? form : section); } finally { if (button) button.disabled = false; }
});
document.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  if (["finance-category-delete", "finance-debt-delete"].includes(button.dataset.action) &&
      state.financeDirty.size && !confirm("Deleting will discard unsaved finance form changes. Continue?")) return;
  const section = button.closest("section");
  button.disabled = true;
  try { await handleAction(button); } catch (error) { fail(error, button.isConnected ? button : section); } finally {
    button.disabled = false;
    if (button.isConnected && button.dataset.action.startsWith("tasks-")) updateTaskSelection();
    if (button.isConnected && button.dataset.action.startsWith("calendar-")) updateCalendarSelection();
  }
});
$("#calendar-content").addEventListener("contextmenu", (event) => {
  const day = event.target.closest("[data-calendar-day]");
  if (!day || event.target.closest("li, form")) return;
  event.preventDefault();
  openEventDialog(day.dataset.calendarDay);
});
$("#calendar-content").addEventListener("change", (event) => {
  if (!event.target.matches("[data-calendar-select]") || state.calendarDeleting) return;
  const id = event.target.dataset.id;
  const selected = state.events.find((item) => item.id === id);
  if (!selected) {
    event.target.checked = false;
    fail(new Error("Event not found. Refresh the calendar and try again."), $("#calendar"));
    return;
  }
  if (event.target.checked) state.calendarSelection.set(id, selected);
  else state.calendarSelection.delete(id);
  updateCalendarSelection();
});
$("#event-dialog").addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.defaultPrevented) {
    event.preventDefault();
    event.currentTarget.close();
  }
});
$("#event-dialog-body").addEventListener("change", (event) => {
  if (!event.target.matches("[data-event-kind]")) return;
  const allDay = event.target.value === "all-day";
  const forms = [...$("#event-dialog-body").querySelectorAll("form")];
  const active = forms.find((form) => !form.hidden);
  const next = forms.find((form) => (form.dataset.allDay === "true") === allDay);
  if (!next.elements.title.value) next.elements.title.value = active.elements.title.value;
  for (const form of forms) form.hidden = form !== next;
});
$("#task-content").addEventListener("change", (event) => {
  if (event.target.matches("[data-task-select]")) updateTaskSelection();
});
$("#priorities").addEventListener("change", (event) => {
  if (event.target.matches("form[data-form='priority-add'] select[name='task']")) updatePrioritySelection();
});
$("#homepage-grid").addEventListener("change", (event) => {
  const select = event.target.closest("select[data-layout]");
  if (!select) return;
  const section = select.closest("section");
  const property = select.dataset.layout;
  section.dataset[property] = select.value;
  if (property === "width" && section.dataset.column) {
    const width = Number(select.value);
    placeSection(section, Math.min(Number(section.dataset.column), 13 - width), Number(section.dataset.row), width);
  }
  if (property === "height") delete section.dataset.heightMode;
  section.style.setProperty(`--section-${property}`, property === "height" ? `${select.value}px` : select.value);
  try { saveLayout(); } catch (error) { fail(error, select); }
  updateLayoutControls();
  section.querySelector(`[data-layout="${property}"]`).focus();
});
let resizing = null;
$("#homepage-grid").addEventListener("pointerdown", (event) => {
  const handle = event.target.closest("[data-resize]");
  if (!handle || !state.customizing || event.button !== 0) return;
  const section = handle.closest("section");
  const rect = section.getBoundingClientRect();
  const grid = $("#homepage-grid");
  const gridRect = grid.getBoundingClientRect();
  const gridStyle = getComputedStyle(grid);
  const gap = parseFloat(gridStyle.columnGap);
  const columnSize = (gridRect.width + gap) / 12;
  const column = Math.round((rect.left - gridRect.left) / columnSize) + 1;
  const width = Math.round((rect.width + gap) / columnSize);
  let row = 1;
  let rowTop = gridRect.top;
  let distance = Math.abs(rect.top - rowTop);
  gridStyle.gridTemplateRows.split(" ").forEach((size, index) => {
    const nextTop = rowTop + parseFloat(size) + parseFloat(gridStyle.rowGap);
    if (Math.abs(rect.top - nextTop) < distance) {
      row = index + 2;
      distance = Math.abs(rect.top - nextTop);
    }
    rowTop = nextTop;
  });
  resizing = {
    handle, section, direction: handle.dataset.resize, x: event.clientX, y: event.clientY,
    column, width, row, columnSize, height: rect.height,
    placements: [...grid.children].map((item) => ({ item, column: item.dataset.column, row: item.dataset.row })),
    previous: {
      width: section.dataset.width, height: section.dataset.height, heightMode: section.dataset.heightMode,
      widthStyle: section.style.getPropertyValue("--section-width"), heightStyle: section.style.getPropertyValue("--section-height"),
    },
    changed: false,
  };
  handle.setPointerCapture(event.pointerId);
  event.preventDefault();
});
$("#homepage-grid").addEventListener("pointermove", (event) => {
  if (!resizing || !resizing.handle.hasPointerCapture(event.pointerId)) return;
  const { section, direction } = resizing;
  const dx = event.clientX - resizing.x;
  const dy = event.clientY - resizing.y;
  if (Math.abs(dx) < 2 && Math.abs(dy) < 2 && !resizing.changed) return;
  if ((direction.includes("e") || direction.includes("w")) && !matchMedia("(max-width: 650px)").matches) {
    const delta = Math.round(dx / resizing.columnSize);
    if (delta !== 0 || section.dataset.column) {
      const result = resizeColumns(resizing.column, resizing.width, delta, direction.includes("w") ? "w" : "e");
      section.dataset.width = result.width;
      section.style.setProperty("--section-width", result.width);
      placeSection(section, result.start, resizing.row, result.width);
    }
  }
  if (direction.includes("s") || direction.includes("n")) {
    const pixels = resizing.height + (direction.includes("s") ? dy : -dy);
    const height = Math.max(160, Math.min(10000, Math.round(pixels / 10) * 10));
    section.dataset.height = height;
    section.dataset.heightMode = "fixed";
    section.style.setProperty("--section-height", `${height}px`);
  }
  resizing.changed = true;
});
function finishResize(event, cancelled) {
  if (!resizing || !resizing.handle.hasPointerCapture(event.pointerId)) return;
  const { section, previous, placements, changed } = resizing;
  resizing = null;
  if (cancelled) {
    for (const placement of placements) {
      if (placement.column === undefined) clearSectionPlacement(placement.item);
      else {
        placement.item.dataset.column = placement.column;
        placement.item.dataset.row = placement.row;
        placement.item.style.setProperty("--section-column", placement.column);
        placement.item.style.setProperty("--section-row", placement.row);
      }
    }
    for (const key of ["width", "height", "heightMode"]) {
      if (previous[key] === undefined) delete section.dataset[key];
      else section.dataset[key] = previous[key];
    }
    for (const [property, value] of [["--section-width", previous.widthStyle], ["--section-height", previous.heightStyle]]) {
      if (value) section.style.setProperty(property, value);
      else section.style.removeProperty(property);
    }
  } else if (changed) {
    try { saveLayout(); } catch (error) { fail(error, section); }
  }
  updateLayoutControls();
}
$("#homepage-grid").addEventListener("pointerup", (event) => finishResize(event, false));
$("#homepage-grid").addEventListener("pointercancel", (event) => finishResize(event, true));
$("#homepage-grid").addEventListener("keydown", (event) => {
  const handle = event.target.closest(".resize-se");
  if (!handle || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  const section = handle.closest("section");
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    const width = Math.max(2, Math.min(12, Number(section.dataset.width || defaultWidths[section.id]) + (event.key === "ArrowRight" ? 1 : -1)));
    if (section.dataset.column) {
      placeSection(section, Math.min(Number(section.dataset.column), 13 - width), Number(section.dataset.row), width);
    }
    section.dataset.width = width;
    section.style.setProperty("--section-width", width);
  } else {
    const height = Math.max(160, Math.min(10000, Math.round(section.getBoundingClientRect().height / 10) * 10 + (event.key === "ArrowDown" ? 20 : -20)));
    section.dataset.height = height;
    section.dataset.heightMode = "fixed";
    section.style.setProperty("--section-height", `${height}px`);
  }
  try { saveLayout(); } catch (error) { fail(error, section); }
  updateLayoutControls();
  section.querySelector(".resize-se").focus();
});
let draggedSection = null;
$("#homepage-grid").addEventListener("dragstart", (event) => {
  if (!state.customizing || !event.target.matches(".section-title")) return;
  draggedSection = event.target.closest("section");
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", draggedSection.id);
});
$("#homepage-grid").addEventListener("dragover", (event) => {
  if (draggedSection && event.target.closest("#homepage-grid > section")) event.preventDefault();
});
$("#homepage-grid").addEventListener("drop", (event) => {
  const target = event.target.closest("#homepage-grid > section");
  if (!draggedSection || !target || target === draggedSection) return;
  event.preventDefault();
  clearLayoutPlacements();
  target.before(draggedSection);
  try { saveLayout(); } catch (error) { fail(error, draggedSection); }
});
$("#homepage-grid").addEventListener("dragend", () => { draggedSection = null; });
$("#food-content").addEventListener("input", () => { state.foodDirty = true; });
$("#food-content").addEventListener("change", () => { state.foodDirty = true; });
for (const type of ["input", "change"]) {
  $("#finances-content").addEventListener(type, (event) => {
    const form = event.target.closest("form");
    if (form) state.financeDirty.add(form);
  });
}
$("#fitness-dialog").addEventListener("input", () => { state.fitnessDirty = true; });
$("#fitness-dialog").addEventListener("change", () => { state.fitnessDirty = true; });
$("#fitness-dialog").addEventListener("cancel", (event) => {
  if (event.currentTarget.inert || (state.fitnessDirty && !confirm("Discard unsaved fitness form changes?"))) event.preventDefault();
});
$("#fitness-dialog").addEventListener("close", () => { state.fitnessDirty = false; });
$("#fitness-session-dialog").addEventListener("cancel", (event) => {
  if (state.guidedWorkout && state.guidedWorkout.phase !== "complete" && !confirm("End this workout session? Progress will not be saved.")) event.preventDefault();
});
$("#fitness-session-dialog").addEventListener("close", clearGuidedWorkout);
$("#routine-dialog").addEventListener("input", () => { state.routineDirty = true; });
$("#routine-dialog").addEventListener("change", () => { state.routineDirty = true; });
$("#routine-dialog").addEventListener("cancel", (event) => {
  if (event.currentTarget.inert || (state.routineDirty && !confirm("Discard unsaved routine form changes?"))) event.preventDefault();
});
$("#routine-dialog").addEventListener("close", () => { state.routineDirty = false; });
$("#routines-content").addEventListener("change", (event) => {
  const checkbox = event.target.closest("[data-routine-step]");
  if (!checkbox) return;
  try {
    const data = structuredClone(state.planner);
    const routine = data.routines.find((item) => item.id === checkbox.dataset.id);
    const index = Number(checkbox.dataset.routineStep);
    if (!routine || !Number.isInteger(index) || index < 0 || index >= routine.steps.length) throw new Error("Routine step not found.");
    const day = localDate(today());
    const checked = routine.progress?.date === day ? routine.progress.checked : [];
    routine.progress = { date: day, checked: checkbox.checked ? [...checked, index] : checked.filter((item) => item !== index) };
    savePlanner(data);
    [...$("#routines-content").querySelectorAll("[data-routine-step]")].find((item) =>
      item.dataset.id === checkbox.dataset.id && item.dataset.routineStep === checkbox.dataset.routineStep)?.focus();
  } catch (error) {
    checkbox.checked = !checkbox.checked;
    fail(error, checkbox);
  }
});

function refreshPlannerDay() {
  const date = today(), day = localDate(date);
  $("#today").textContent = displayToday(date);
  for (const element of $("#calendar-content").querySelectorAll("[data-calendar-day]")) {
    const isToday = element.dataset.calendarDay === day;
    element.classList.toggle("today", isToday);
    const heading = element.querySelector(":scope > strong"), tag = heading.querySelector(".today-tag");
    if (isToday && !tag) {
      const badge = document.createElement("span");
      badge.className = "today-tag";
      badge.textContent = " Today";
      heading.append(badge);
    } else if (!isToday && tag) tag.remove();
  }
  if (state.planner && state.plannerDay !== day) renderPlanner();
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshPlannerDay(); });

window.addEventListener("storage", (event) => {
  if (event.storageArea !== localStorage || (event.key !== SESSION_KEY && event.key !== null) || !state.google || state.testing) return;
  const dirty = state.foodDirty || state.fitnessDirty || state.financeDirty.size || state.routineDirty;
  const calendarInterrupted = state.calendarDeleting;
  try {
    disconnectGoogle(false);
    notice("Google session changed in another tab. Reload to reconnect." +
      (dirty ? " Unsaved form changes were discarded." : "") +
      (calendarInterrupted ? " Calendar deletion may be incomplete; check the calendar before retrying." : ""), true);
  } catch (error) { fail(error); }
});

try {
  const theme = localStorage.getItem(THEME_KEY);
  if (theme && theme !== "light" && theme !== "dark") throw new Error("The saved theme is invalid. Clear this site's saved theme and try again.");
  applyTheme(theme || "dark");
  sessionStorage.removeItem("jarvis-github");
  const session = readGoogleSession(localStorage, sessionStorage);
  if (session) connectGoogle(session.token, session.expiresAt).catch((error) => fail(error, $("#dashboard").hidden ? $("#google-connect") : $("#food")));
} catch (error) { fail(error); }

setInterval(() => {
  refreshPlannerDay();
  if (state.pendingFood) {
    syncFood().catch((error) => fail(error, $(".food-status")));
  } else if (!document.hidden && state.foodRepo && !state.foodDirty) {
    loadFood({ quiet: true }).catch((error) => {
      $("#food-status").textContent = "Food sync failed. Refresh to retry.";
      fail(error, $(".food-status"));
    });
  }
  if (state.pendingFinances) {
    syncFinances().catch((error) => fail(error, $("#finance-status")));
  } else if (!document.hidden && state.financeRepo && !state.financeDirty.size) {
    loadFinances({ quiet: true }).catch((error) => fail(error, $("#finance-status")));
  }
  if (state.pendingFitness) {
    syncFitness().catch((error) => fail(error, $("#fitness-status")));
  } else if (!document.hidden && state.fitnessRepo && state.fitnessKey) {
    loadFitness().catch((error) => fail(error, $("#fitness-status")));
  }
  if (state.pendingPlanner) {
    syncPlanner().catch((error) => fail(error, $("#planner-status")));
  } else if (!document.hidden && state.plannerRepo && state.plannerKey && !$("#routine-dialog").open) {
    loadPlanner().catch((error) => fail(error, $("#planner-status")));
  }
}, 120000);
