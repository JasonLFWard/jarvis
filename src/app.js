import { DriveFoodRepository, applyFoodChange, emptyFood, validateFood, validUrl } from "./food.js";
import { ABOUT, ACCOUNT_KEY, CLIENT_ID, GoogleAuthorizationError, GoogleClient, LETTERS_SCOPE, SCOPES, SESSION_KEY, addDays, calendarWindow, deleteRecurringEvents, eventTimes, groupEvents, localDate, localDateTimeInput, localDateTimeOffset, monday, parseDate, readAccount, readGoogleSession, recurringDeletionTargets, sessionFor, signInOptions } from "./google.js";
import { importRecipe } from "./recipe-import.js";
import { TODAY_CARDS, moveCard, readCards } from "./layout.js";
import { DriveFinancesRepository, addPlanItem, billStatus, debtDue, emptyFinances, fiveYearPlanText, formatPlan, isPaid, nextReminder, oneTimeBills, parsePlan, planYear, recurringBills, syncBillEvent, togglePaid, validateFinances } from "./finances.js";
import { DEBT_TYPES, DriveLetterStore, LocalLetterStore, applyLetter, groupDebts, prepareScan, readLetter } from "./letters.js";
import { putReminder, readTaskEvent, reminderTime, removeReminder, taskEvent, taskEventId } from "./reminders.js";
import { DriveFitnessRepository, applyFitnessChange, emptyFitness, validateFitness } from "./fitness.js";
import { DEFAULT_REST_SECONDS, GuidedWorkout } from "./guided-workout.js";
import { cancelChime, focusLeft, focusSettings, isPaused, isRunning, readFocus, ringIfLate, scheduleChime, settleFocus, startPhase, togglePause } from "./focus.js";
import { LocalSnapshotRepository, LocalTestClient } from "./testing.js";
import { previewRevision } from "./version.js";
import { DrivePlannerRepository, emptyPlanner, routineEvent, validatePlanner } from "./planner.js";
import { BUILT_IN, DriveHabitsRepository, MAX_LEVELS, MAX_NOTE, QUALITY, daysInMonth, emptyHabits, entryText, levelFor, levelName, maxValue, orphanedDays, readLevels, saveTracker, setEntry, setNote, starterLevels, validateHabits } from "./habits.js";
import { installPicker } from "./picker.js";
import { rankUpcoming, upcomingList } from "./upcoming.js";
import { $, ask, check, esc, icon, iconButton, isDirty, renderInto, segmented, toast } from "./ui.js";

const THEME_KEY = "jarvis-theme";
const LOCAL_HOST = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
const VIEWS = { today: "Today", tasks: "Tasks", calendar: "Calendar", routines: "Routines", food: "Food", finances: "Finances", fitness: "Fitness" };
const STORES = {
  planner: { name: "Routines and priorities", prefix: "planner", pending: "pendingPlanner", backup: true },
  habits: { name: "Habits", prefix: "habits", pending: "pendingHabits", backup: true },
  food: { name: "Food", prefix: "food", pending: "pendingFood", backup: true },
  finances: { name: "Finances", prefix: "finance", pending: "pendingFinances", backup: false },
  fitness: { name: "Fitness", prefix: "fitness", pending: "pendingFitness", backup: true },
};
const EVENT_COLORS = [
  ["", "Default", ""], ["1", "Lavender", "#a4bdfc"], ["2", "Sage", "#7ae7bf"], ["3", "Grape", "#dbadff"],
  ["4", "Flamingo", "#ff887c"], ["5", "Banana", "#fbd75b"], ["6", "Tangerine", "#ffb878"], ["7", "Peacock", "#46d6db"],
  ["8", "Graphite", "#e1e1e1"], ["9", "Blueberry", "#5484ed"], ["10", "Basil", "#51b749"], ["11", "Tomato", "#dc2127"],
];
const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const REMINDER_DAYS = [[0, "On the day"], [1, "1 day before"], [2, "2 days before"], [3, "3 days before"], [7, "1 week before"]];
const SLOTS = ["Breakfast", "Lunch", "Dinner"];

const today = () => parseDate(localDate(new Date()));
const freshData = () => ({
  google: null, testing: false, account: null, expired: false, expiryTimer: null, googleReady: false, sync: {}, backgroundErrors: {},
  foodRepo: null, food: null, sha: null, foodBusy: false, foodKey: null, pendingFood: null,
  financeRepo: null, finances: null, financeSha: null, financeBusy: false, financeBase: null, financesKey: null, pendingFinances: null,
  letterStore: null, letterJob: null,
  fitnessRepo: null, fitness: null, fitnessSha: null, fitnessBusy: false, fitnessKey: null, pendingFitness: null,
  plannerRepo: null, planner: null, plannerSha: null, plannerBase: null, plannerBusy: false, plannerKey: null, pendingPlanner: null,
  habitsRepo: null, habits: null, habitsSha: null, habitsBusy: false, habitsKey: null, pendingHabits: null,
  routineTab: "routines", habitId: "mood", habitYear: today().getFullYear(),
  guidedWorkout: null, guidedTimer: null, layoutKey: null, cards: readCards(null),
  lists: [], events: [], todayEvents: [], tomorrowEvents: [], day: localDate(today()), taskBusy: new Set(), taskReminders: new Map(), reminderCleanup: null,
  taskList: "", taskSelecting: false, taskSelection: new Set(),
  calendarSelecting: false, calendarSelection: new Map(), calendarDeleting: false, calendarLoadId: 0,
  view: "week", selected: today(), week: monday(today()), foodTab: "plan", financeTab: "budget",
  editor: null, openerKey: null, afterEditor: null,
  focus: null, focusKey: null, focusArmed: false,
});
const state = freshData();

const shortDate = (date) => date.toLocaleDateString(undefined, {
  weekday: "short", month: "short", day: "numeric", ...(Math.abs(date - today()) < 180 * 86_400_000 ? {} : { year: "numeric" }),
});
const monthDay = (date) => date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
const clock = (date) => date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const clockText = (value) => clock(new Date(2000, 0, 1, ...value.split(":").map(Number)));
const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const eventColor = (id) => EVENT_COLORS.find(([colorId]) => colorId && colorId === id)?.[2];
const colorStyle = (id) => eventColor(id) ? ` style="--event:${eventColor(id)}"` : "";
const taskKey = (listId, taskId) => JSON.stringify([listId, taskId]);

// ---------- Messages, sync status and dialogs ----------

function notice(message, error = false) {
  const element = $("#notice");
  element.textContent = message;
  element.classList.toggle("error", error);
  element.hidden = !message;
}

function setSync(store, kind, message = "") {
  state.sync[store] = { kind, message };
  if (kind === "ok") delete state.backgroundErrors[store];
  renderSync();
}

function syncText(store) {
  const { kind = "busy", message = "" } = state.sync[store] || {};
  if (kind === "ok") return state.testing ? "Saved in this browser" : "Synced";
  return kind === "pending" ? "Saved, syncs soon" : kind === "busy" ? "Syncing…" : message;
}

function renderSync() {
  for (const element of document.querySelectorAll("[data-sync]")) {
    const store = element.dataset.sync, kind = state.sync[store]?.kind;
    element.hidden = !kind || kind === "ok" || (kind !== "error" && "errorsOnly" in element.dataset);
    element.classList.toggle("error", kind === "error");
    element.querySelector("span").textContent = element.hidden ? "" : syncText(store);
    const button = element.querySelector("button");
    button.hidden = kind === "busy";
    button.textContent = kind === "error" ? "Retry" : "Sync now";
    button.dataset.action = `${STORES[store].prefix}-${state[STORES[store].pending] ? "sync" : "refresh"}`;
  }
  $("#settings-button").classList.toggle("alert", Object.values(state.sync).some((item) => item.kind === "error"));
  if ($("#settings-dialog").open) renderSettings();
}

function clearDialogError(dialog) {
  const element = dialog?.querySelector(".sheet-error");
  if (element) { element.textContent = ""; element.hidden = true; }
}

function fail(error) {
  let message = error instanceof Error ? error.message : String(error);
  if (error instanceof GoogleAuthorizationError) {
    if (error.client !== state.google) return;
    const known = state.expired;
    expireGoogle(error.calendarDeletionInterrupted ? "Some events may not be deleted. Reconnect to check." : undefined);
    // The bar already says it, unless a dialog covers the bar or the person just tried something.
    if (!known && !document.querySelector("dialog[open]")) return;
    message = "Reconnect to Google, then try again.";
  }
  const dialog = [...document.querySelectorAll("dialog[open]:not(#confirm-dialog)")].at(-1);
  if (dialog) {
    const element = dialog.querySelector(".sheet-error");
    element.textContent = message;
    if (state.expired) element.insertAdjacentHTML("beforeend", ' <button type="button" data-action="google-reconnect">Reconnect</button>');
    element.hidden = false;
    element.scrollIntoView({ block: "nearest" });
  } else if (!state.google) notice(message, true);
  else toast(message, { error: true });
}

// Background work repeats, so the same failure is only announced once.
function backgroundFail(store, error) {
  if (error instanceof GoogleAuthorizationError) { if (error.client === state.google) expireGoogle(); return; }
  if (state.sync[store]?.kind !== "error") setSync(store, "error", "Could not load");
  const message = error instanceof Error ? error.message : String(error);
  if (state.backgroundErrors[store] === message) return;
  state.backgroundErrors[store] = message;
  toast(message, { error: true });
}

const run = async (work) => { try { await work(); } catch (error) { fail(error); } };
const editorOpen = (domain) => $("#editor-dialog").open && state.editor === domain;
const hasUnsaved = () => $("#editor-dialog").open && isDirty($("#editor-body"));

function openEditor(domain, title, body, after = null) {
  const dialog = $("#editor-dialog");
  state.editor = domain;
  state.afterEditor = after;
  $("#editor-title").textContent = title;
  $("#editor-body").innerHTML = body;
  clearDialogError(dialog);
  if (!dialog.open) {
    state.openerKey = document.activeElement?.closest("[data-key]")?.dataset.key ?? null;
    dialog.showModal();
  }
  dialog.querySelector(".sheet").scrollTop = 0;
  $("#editor-body").querySelector("input:not([type=radio]):not([type=checkbox]), textarea, select, button")?.focus();
}

function finishEditor() {
  const after = state.afterEditor;
  if (after) after();
  else $("#editor-dialog").close();
}

async function requestClose(dialog) {
  if (dialog.inert) return;
  if (dialog.id === "editor-dialog" && isDirty($("#editor-body")) &&
      !await ask("Discard your changes?", { confirm: "Discard", cancel: "Keep editing" })) return;
  if (dialog.id === "session-dialog" && state.guidedWorkout && state.guidedWorkout.phase !== "complete" &&
      !await ask("End this workout?", { detail: "Session progress isn't saved.", confirm: "End workout", cancel: "Keep going" })) return;
  dialog.close();
}

const saveButton = (label = "Save", name = "save") => `<button type="submit" class="primary">${icon(name)}${esc(label)}</button>`;
const deleteButton = (label, data) => `<button type="button" class="danger" ${Object.entries(data).map(([key, value]) => `data-${key}="${esc(value)}"`).join(" ")}>${esc(label)}</button>`;
const actions = (primary, secondary = "") => `<div class="sheet-actions">${secondary}<span class="spacer"></span>${primary}</div>`;

function colorField(current = "") {
  return `<fieldset class="swatches"><legend>Color</legend><div>${EVENT_COLORS.map(([id, name, hex]) =>
    `<label title="${name}"${hex ? ` style="--swatch:${hex}"` : ""}><input type="radio" name="colorId" value="${id}" aria-label="${name}"${(current || "") === id ? " checked" : ""}><span></span></label>`).join("")}</div></fieldset>`;
}

// ---------- Session ----------

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  for (const button of document.querySelectorAll(".login [data-action='theme-toggle']")) {
    button.textContent = theme === "dark" ? "Light mode" : "Dark mode";
  }
}

function disconnectGoogle(clearSession = true) {
  clearTimeout(state.expiryTimer);
  clearInterval(state.guidedTimer);
  if (clearSession && !state.testing) {
    // Other tabs read a session that goes without its account as a sign-out.
    localStorage.removeItem(ACCOUNT_KEY);
    localStorage.removeItem(SESSION_KEY);
  }
  sessionStorage.removeItem(SESSION_KEY);
  if (clearSession && state.focus?.session) localStorage.setItem(state.focusKey, JSON.stringify({ ...state.focus, session: null }));
  cancelChime();
  $("#focus-bar").hidden = true;
  Object.assign(state, freshData());
  for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
  $("#toasts").replaceChildren();
  for (const id of Object.keys(VIEWS)) {
    $(`#${id}-content`).innerHTML = '<p class="empty">Loading…</p>';
    $(`#${id}-actions`).replaceChildren();
  }
  $("#test-mode-notice").hidden = true;
  $("#reconnect").hidden = true;
  $("#dashboard").hidden = true;
  $("#login").hidden = false;
  renderLogin();
  document.title = "Jayvis";
}

function renderLogin() {
  const account = readAccount(localStorage);
  $("#login-account").hidden = !account;
  $("#login-account span").textContent = account?.email ?? "";
}

// Everything stays on screen. Saved changes wait in this browser until Google is reconnected.
function expireGoogle(message = "Google needs a quick reconnect. Your place is kept.") {
  clearTimeout(state.expiryTimer);
  if (!state.expired) {
    state.expired = true;
    const raw = localStorage.getItem(SESSION_KEY);
    // Another tab may already have saved a newer session.
    if (raw?.includes(JSON.stringify(state.google.token))) localStorage.removeItem(SESSION_KEY);
  }
  $("#reconnect span").textContent = message;
  $("#reconnect").hidden = false;
}

function watchExpiry(expiresAt) {
  clearTimeout(state.expiryTimer);
  state.expiryTimer = setTimeout(() => expireGoogle(), expiresAt - Date.now());
}

// The client is renewed in place, so open forms and running work carry on with it.
async function resumeGoogle({ token, expiresAt }) {
  const client = state.google;
  client.renew(token, (expiresAt - Date.now()) / 1000);
  state.expired = false;
  watchExpiry(expiresAt);
  $("#reconnect").hidden = true;
  for (const button of document.querySelectorAll(".sheet-error [data-action='google-reconnect']")) clearDialogError(button.closest("dialog"));
  if (state.layoutKey) syncStores();
  await Promise.all([refreshGoogle(), state.layoutKey ? null : initializeData(client)]);
}

function openDashboard() {
  $("#login").hidden = true;
  $("#dashboard").hidden = false;
  $("#test-mode-notice").hidden = !state.testing;
  notice("");
  showView();
}

async function connectGoogle(token, expiresAt) {
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) throw new Error("Google authorization expired. Connect Google again.");
  state.google = new GoogleClient(token, remaining / 1000);
  state.account = readAccount(localStorage);
  state.foodRepo = new DriveFoodRepository(state.google);
  state.financeRepo = new DriveFinancesRepository(state.google);
  state.fitnessRepo = new DriveFitnessRepository(state.google);
  state.letterStore = new DriveLetterStore(state.google);
  state.plannerRepo = new DrivePlannerRepository(state.google);
  state.habitsRepo = new DriveHabitsRepository(state.google);
  watchExpiry(expiresAt);
  openDashboard();
  const client = state.google;
  await Promise.all([refreshGoogle(), initializeData(client)]);
}

async function connectTesting() {
  if (!LOCAL_HOST) throw new Error("Testing mode is available only on a local preview.");
  state.testing = true;
  state.google = new LocalTestClient(localStorage);
  state.foodRepo = new LocalSnapshotRepository(localStorage, "food", emptyFood, validateFood);
  state.financeRepo = new LocalSnapshotRepository(localStorage, "finances", emptyFinances, validateFinances);
  state.letterStore = new LocalLetterStore();
  state.fitnessRepo = new LocalSnapshotRepository(localStorage, "fitness", emptyFitness, validateFitness);
  state.plannerRepo = new LocalSnapshotRepository(localStorage, "planner", emptyPlanner, validatePlanner);
  state.habitsRepo = new LocalSnapshotRepository(localStorage, "habits", emptyHabits, validateHabits);
  openDashboard();
  const client = state.google;
  await Promise.all([refreshGoogle(), initializeData(client)]);
}

async function initializeData(client) {
  const about = await client.request(ABOUT);
  if (state.google !== client) return;
  const id = about.user?.permissionId;
  if (!id) throw new Error("Google Drive did not identify this account, so sync is unavailable.");
  // Sessions from before accounts were remembered.
  if (!state.testing && !state.account) {
    state.account = { id, email: about.user.emailAddress ?? "", letters: false };
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(state.account));
  }
  state.layoutKey = state.testing ? "jarvis-local-test-today" : `jarvis-today-${id}`;
  localStorage.removeItem(state.testing ? "jarvis-local-test-layout" : `jarvis-layout-${id}`);
  state.cards = readCards(localStorage.getItem(state.layoutKey));
  state.focusKey = state.testing ? "jarvis-local-test-focus" : `jayvis-focus-${id}`;
  state.focus = readFocus(localStorage.getItem(state.focusKey));
  renderToday();
  renderFocus();
  const guarded = async (store, work) => {
    try { await work(); } catch (error) { if (state.google === client) backgroundFail(store, error); }
  };
  await Promise.all([
    guarded("planner", () => initializePlanner(id)),
    guarded("habits", () => initializeHabits(id)),
    guarded("fitness", () => initializeFitness(id)),
    guarded("finances", async () => { initializeFinances(id); await loadFinances(); }),
    guarded("food", () => initializeFood(id)),
  ]);
}

async function initializeFood(permissionId) {
  state.foodKey = state.testing ? "jarvis-local-test-pending-food" : `jarvis-food-pending-${permissionId}`;
  const stored = localStorage.getItem(state.foodKey);
  if (!stored) return loadFood();
  const pending = JSON.parse(stored);
  validateFood(pending.base);
  validateFood(pending.data);
  state.pendingFood = pending;
  state.food = pending.data;
  renderFood();
  setSync("food", "pending");
}

async function loadGoogle() {
  const google = state.google;
  const loadId = ++state.calendarLoadId;
  const window = calendarWindow(state.view, state.selected);
  const current = today(), tomorrow = addDays(current, 1), until = addDays(current, 2);
  const [lists, events, reminders, nearEvents] = await Promise.all([
    google.loadTasks(),
    google.loadEvents(window.start, window.end),
    google.loadTaskReminders(),
    current >= window.start && until <= window.end
      ? Promise.resolve(null)
      : google.loadEvents(current, until),
  ]);
  if (state.google !== google || state.calendarLoadId !== loadId) return;
  // A finished task shouldn't notify, wherever it was completed.
  const reminderIds = new Set(reminders.map((event) => event.id));
  const finished = state.taskBusy.size ? [] : lists.flatMap((list) => list.tasks).filter((task) => task.status === "completed")
    .map((task) => taskEventId(task.id)).filter((id) => reminderIds.has(id));
  const kept = (event) => !finished.includes(event.id);
  state.taskReminders = new Map(reminders.filter(kept).map((event) => [event.id, readTaskEvent(event)]));
  state.lists = lists;
  state.events = events.filter(kept);
  for (const event of events) if (state.calendarSelection.has(event.id)) state.calendarSelection.set(event.id, event);
  const near = groupEvents((nearEvents || events).filter(kept), current, until);
  state.todayEvents = near[localDate(current)];
  state.tomorrowEvents = near[localDate(tomorrow)];
  state.googleReady = true;
  renderTasks();
  renderCalendar();
  renderToday();
  if (finished.length) await (state.reminderCleanup = Promise.all(finished.map((id) => removeReminder(google, id))));
}

async function refreshGoogle() {
  const client = state.google;
  try { await loadGoogle(); } catch (error) {
    if (state.google === client && !state.googleReady && !(error instanceof GoogleAuthorizationError)) {
      for (const id of ["tasks", "calendar"]) {
        $(`#${id}-content`).innerHTML = '<p class="empty">Could not load. <button type="button" class="link" data-action="google-refresh">Try again</button></p>';
      }
    }
    throw error;
  }
}

// ---------- Stored data: load, save and sync ----------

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
  renderFinances();
}

async function loadFinances({ force = false, quiet = false } = {}) {
  if (!state.financeRepo || state.financeBusy) return;
  if (state.pendingFinances) {
    setSync("finances", "pending");
    return;
  }
  const repo = state.financeRepo;
  state.financeBusy = true;
  try {
    const result = await repo.read();
    if (state.financeRepo !== repo) return;
    if (state.pendingFinances) {
      setSync("finances", "pending");
      return;
    }
    if (editorOpen("finances")) {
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
        setSync("finances", "error", "Drive has a different copy");
        return;
      }
    } else if (force || state.finances === null || result.sha !== state.financeSha) {
      state.finances = result.data;
      state.financeBase = structuredClone(result.data);
      state.financeSha = result.sha;
      renderFinances();
    }
    setSync("finances", "ok");
  } catch (error) {
    if (state.financeRepo === repo) setSync("finances", "error", "Could not load");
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
  setSync("finances", "busy");
  try {
    const result = await repo.syncSnapshot(pending.base, pending.data);
    if (localStorage.getItem(key) === serialized && state.financeRepo === repo) {
      localStorage.removeItem(key);
      state.pendingFinances = null;
      state.financeBase = structuredClone(pending.data);
      state.financeSha = result.sha;
      setSync("finances", "ok");
    }
  } catch (error) {
    if (state.financeRepo === repo) setSync("finances", "error", "Sync failed");
    throw error;
  } finally {
    if (state.financeRepo === repo) state.financeBusy = false;
  }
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
    setSync("fitness", "pending");
  } else {
    await loadFitness();
  }
}

async function loadFitness({ force = false } = {}) {
  if (!state.fitnessRepo || state.fitnessBusy) return;
  if (state.pendingFitness) throw new Error("Sync or export and discard pending fitness changes before refreshing.");
  if (editorOpen("fitness")) return;
  const repo = state.fitnessRepo;
  state.fitnessBusy = true;
  try {
    const result = await repo.read();
    if (state.fitnessRepo !== repo) return;
    if (force || state.fitness === null || result.sha !== state.fitnessSha) {
      state.fitness = result.data;
      state.fitnessSha = result.sha;
      renderFitness();
    }
    setSync("fitness", "ok");
  } catch (error) {
    if (state.fitnessRepo === repo) setSync("fitness", "error", "Could not load");
    throw error;
  } finally {
    if (state.fitnessRepo === repo) {
      state.fitnessBusy = false;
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
  renderFitness();
  setSync("fitness", "pending");
}

async function syncFitness() {
  if (!state.fitnessRepo || !state.fitnessKey || !state.pendingFitness || state.fitnessBusy) return;
  const repo = state.fitnessRepo, key = state.fitnessKey, pending = state.pendingFitness;
  const serialized = JSON.stringify(pending);
  if (localStorage.getItem(key) !== serialized) throw new Error("Fitness changes in another tab differ from this page. Reload before syncing.");
  state.fitnessBusy = true;
  setSync("fitness", "busy");
  try {
    const result = await repo.syncSnapshot(pending.base, pending.data);
    if (localStorage.getItem(key) !== serialized) throw new Error("Fitness changes were modified in another tab during sync. Reload to review them.");
    localStorage.removeItem(key);
    if (state.fitnessRepo === repo) {
      state.pendingFitness = null;
      state.fitnessSha = result.sha;
      setSync("fitness", "ok");
    }
  } catch (error) {
    if (state.fitnessRepo === repo) setSync("fitness", "error", "Sync failed");
    throw error;
  } finally {
    if (state.fitnessRepo === repo) state.fitnessBusy = false;
  }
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
    setSync("planner", "pending");
  } else {
    await loadPlanner();
  }
}

async function loadPlanner({ force = false } = {}) {
  if (!state.plannerRepo || state.plannerBusy || editorOpen("planner")) return;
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
    setSync("planner", "ok");
  } catch (error) {
    if (state.plannerRepo === repo) setSync("planner", "error", "Could not load");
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
  setSync("planner", "pending");
}

async function syncPlanner() {
  if (!state.plannerRepo || !state.plannerKey || !state.pendingPlanner || state.plannerBusy) return;
  const repo = state.plannerRepo, key = state.plannerKey, pending = state.pendingPlanner;
  const serialized = JSON.stringify(pending);
  if (localStorage.getItem(key) !== serialized) throw new Error("Planner changes in another tab differ from this page. Reload before syncing.");
  state.plannerBusy = true;
  setSync("planner", "busy");
  try {
    const result = await repo.syncSnapshot(pending.base, pending.data);
    if (localStorage.getItem(key) !== serialized) throw new Error("Planner changes were modified in another tab during sync. Reload to review them.");
    localStorage.removeItem(key);
    if (state.plannerRepo === repo) {
      state.pendingPlanner = null;
      state.plannerBase = structuredClone(pending.data);
      state.plannerSha = result.sha;
      setSync("planner", "ok");
    }
  } catch (error) {
    if (state.plannerRepo === repo) setSync("planner", "error", "Sync failed");
    throw error;
  } finally {
    if (state.plannerRepo === repo) state.plannerBusy = false;
  }
}

async function initializeHabits(permissionId) {
  state.habitsKey = state.testing ? "jarvis-local-test-pending-habits" : `jarvis-habits-pending-${permissionId}`;
  const stored = localStorage.getItem(state.habitsKey);
  if (!stored) return loadHabits();
  const pending = JSON.parse(stored);
  validateHabits(pending.base);
  validateHabits(pending.data);
  state.pendingHabits = pending;
  state.habits = pending.data;
  renderHabits();
  setSync("habits", "pending");
}

async function loadHabits({ force = false } = {}) {
  if (!state.habitsRepo || state.habitsBusy || editorOpen("habits")) return;
  if (state.pendingHabits) throw new Error("Sync or export and discard pending habit changes before refreshing.");
  const repo = state.habitsRepo;
  state.habitsBusy = true;
  try {
    const result = await repo.read();
    if (state.habitsRepo !== repo) return;
    if (force || state.habits === null || result.sha !== state.habitsSha) {
      state.habits = result.data;
      state.habitsSha = result.sha;
      renderHabits();
    }
    setSync("habits", "ok");
  } catch (error) {
    if (state.habitsRepo === repo) setSync("habits", "error", "Could not load");
    throw error;
  } finally {
    if (state.habitsRepo === repo) state.habitsBusy = false;
  }
}

function updateHabits(change) {
  if (!state.habitsRepo || !state.habitsKey || !state.habits) throw new Error("Habits are not ready. Refresh and try again.");
  if (state.habitsBusy) throw new Error("Habit sync is in progress. Try again.");
  if (localStorage.getItem(state.habitsKey) !== (state.pendingHabits ? JSON.stringify(state.pendingHabits) : null)) {
    throw new Error("Habit changes in another tab differ from this page. Reload before saving.");
  }
  const data = structuredClone(state.habits);
  change(data);
  validateHabits(data);
  if (new TextEncoder().encode(JSON.stringify(data)).length > 1_000_000) throw new Error("Habit data exceeds 1 MB; nothing was saved.");
  const pending = { base: state.pendingHabits?.base || state.habits, data };
  localStorage.setItem(state.habitsKey, JSON.stringify(pending));
  state.pendingHabits = pending;
  state.habits = data;
  renderHabits();
  setSync("habits", "pending");
}

async function syncHabits() {
  if (!state.habitsRepo || !state.habitsKey || !state.pendingHabits || state.habitsBusy) return;
  const repo = state.habitsRepo, key = state.habitsKey, pending = state.pendingHabits;
  const serialized = JSON.stringify(pending);
  if (localStorage.getItem(key) !== serialized) throw new Error("Habit changes in another tab differ from this page. Reload before syncing.");
  state.habitsBusy = true;
  setSync("habits", "busy");
  try {
    const result = await repo.syncSnapshot(pending.base, pending.data);
    if (localStorage.getItem(key) !== serialized) throw new Error("Habit changes were modified in another tab during sync. Reload to review them.");
    localStorage.removeItem(key);
    if (state.habitsRepo === repo) {
      state.pendingHabits = null;
      state.habitsSha = result.sha;
      setSync("habits", "ok");
    }
  } catch (error) {
    if (state.habitsRepo === repo) setSync("habits", "error", "Sync failed");
    throw error;
  } finally {
    if (state.habitsRepo === repo) state.habitsBusy = false;
  }
}

async function loadFood({ quiet = false, force = false } = {}) {
  if (!state.foodRepo || state.foodBusy || (quiet && editorOpen("food"))) return;
  if (state.pendingFood) {
    setSync("food", "pending");
    return;
  }
  const repo = state.foodRepo;
  state.foodBusy = true;
  try {
    const result = await repo.read();
    if (state.foodRepo !== repo) return;
    if (quiet && editorOpen("food")) {
      return;
    }
    if (force || result.sha !== state.sha || state.food === null) {
      state.food = result.data;
      state.sha = result.sha;
      renderFood();
    }
    setSync("food", "ok");
  } catch (error) {
    if (state.foodRepo === repo) setSync("food", "error", "Could not load");
    throw error;
  } finally {
    if (state.foodRepo === repo) {
      state.foodBusy = false;
    }
  }
}

async function saveFood(change) {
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
  renderFood();
  setSync("food", "pending");
}

async function syncFood() {
  if (!state.foodRepo || !state.foodKey || !state.pendingFood || state.foodBusy) return;
  const repo = state.foodRepo;
  const key = state.foodKey;
  const pending = state.pendingFood;
  const serialized = JSON.stringify(pending);
  if (localStorage.getItem(key) !== serialized) throw new Error("Food changes in another tab differ from this page. Reload this tab before syncing.");
  state.foodBusy = true;
  setSync("food", "busy");
  try {
    const result = await repo.syncSnapshot(pending.base, pending.data);
    const stored = localStorage.getItem(key);
    if (stored === serialized) {
      localStorage.removeItem(key);
      if (state.foodRepo === repo) {
        state.pendingFood = null;
        state.sha = result.sha;
        setSync("food", "ok");
      }
    } else {
      throw new Error("Food changes were modified in another tab during sync. Reload that tab to review them.");
    }
  } catch (error) {
    if (state.foodRepo === repo) setSync("food", "error", "Sync failed");
    throw error;
  } finally {
    if (state.foodRepo === repo) state.foodBusy = false;
  }
}

function updateFinances(change) {
  if (!state.finances) throw new Error("Finances are not ready. Refresh and try again.");
  const data = structuredClone(state.finances);
  change(data);
  validateFinances(data);
  if (new TextEncoder().encode(JSON.stringify(data)).length > 1_000_000) throw new Error("Finance data exceeds 1 MB; nothing was saved.");
  state.finances = data;
  saveFinances();
  setSync("finances", "pending");
}

function updatePlanner(change) {
  if (!state.planner) throw new Error("Routines are not ready. Refresh and try again.");
  const data = structuredClone(state.planner);
  change(data);
  savePlanner(data);
}

// Waits briefly for a running sync instead of rejecting the user's change.
async function settle(action) {
  const flag = /^(routine|priority|planner)-/.test(action) ? "plannerBusy" : /^habits?-/.test(action) ? "habitsBusy" : /^(food|recipe|shopping|meal)-/.test(action) ? "foodBusy" :
    /^fitness-(?!session)/.test(action) ? "fitnessBusy" : null;
  for (let attempt = 0; flag && state[flag] && attempt < 50; attempt++) await new Promise((resolve) => setTimeout(resolve, 100));
}

function money(value) {
  const amount = Number.isFinite(Number(value)) ? Number(value) : 0;
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(amount);
}

function nonnegativeNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error(`${label} must be zero or greater.`);
  return Math.round(number * 100) / 100;
}

function requireText(value, label, max) {
  const result = String(value || "").trim();
  if (!result || result.length > max) throw new Error(`${label} is required and must be at most ${max} characters.`);
  return result;
}

// ---------- Navigation ----------

function showView() {
  if (!state.google) return;
  const id = Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : "today";
  for (const view of document.querySelectorAll(".view")) view.hidden = view.id !== `view-${id}`;
  for (const link of document.querySelectorAll("[data-nav]")) {
    if (link.dataset.nav === id) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  $(".nav-more").classList.toggle("active", ["routines", "finances", "fitness"].includes(id));
  document.title = `${VIEWS[id]} · Jayvis`;
  focusTick();
  window.scrollTo(0, 0);
}

// ---------- Today ----------

function todaysPriorities() {
  return state.planner?.daily?.date === localDate(today()) ? state.planner.daily.tasks : [];
}

function findTask(ref) {
  const list = state.lists.find((item) => item.id === ref.listId);
  return { list, task: list?.tasks.find((item) => item.id === ref.taskId) };
}

function dueInfo(task) {
  if (!task?.due) return { group: "none", label: "" };
  const day = task.due.slice(0, 10), now = localDate(today());
  if (day === now) return { group: "today", label: "Today", day };
  if (day < now) return { group: "overdue", label: day === localDate(addDays(today(), -1)) ? "Yesterday" : shortDate(parseDate(day)), day };
  return { group: "upcoming", label: day === localDate(addDays(today(), 1)) ? "Tomorrow" : shortDate(parseDate(day)), day };
}

function taskMeta(list, task, group = "") {
  const due = dueInfo(task);
  const late = due.group === "overdue" && task.status !== "completed";
  // The "Today" heading already says when, so its rows don't repeat it.
  const date = due.label && !(group === "today" && due.group === "today")
    ? `<span${late ? ' class="late"' : ""}>${late && group !== "overdue" ? "Overdue, " : ""}${esc(due.label)}</span>` : "";
  return date + (state.lists.length > 1 && list ? `<span>${esc(list.title)}</span>` : "") +
    (state.taskReminders.has(taskEventId(task.id)) && task.status !== "completed" ? `<span class="bell" title="Phone reminder on">${icon("bell")}<span class="sr-only">Phone reminder on</span></span>` : "");
}

function focusCard() {
  if (!state.googleReady || !state.planner) return '<p class="empty">Loading…</p>';
  const chosen = todaysPriorities();
  const firstOpen = chosen.find((ref) => { const { task } = findTask(ref); return task && task.status !== "completed"; });
  const time = new Date();
  // A task's phone reminder is also a calendar event; the task itself is already listed.
  const ranked = rankUpcoming(state.lists, [...state.todayEvents, ...state.tomorrowEvents].filter((event) => !state.taskReminders.has(event.id)), time);
  const focused = state.focus?.session && findTask(state.focus.session).task ? state.focus.session : null;
  const soon = ranked.find((item) => item.soon);
  const suggestion = ranked.find((item) => item.task || item.day === localDate(time));
  const lead = focused || (!soon && firstOpen);
  const top = lead ? findTask(lead) : soon || suggestion || {};
  const { list, task, event } = top;
  const ref = task && { listId: list.id, taskId: task.id };
  const cleared = chosen.length && !firstOpen;
  const now = event
    ? `<p class="eyebrow">${top.started ? "Now" : top.soon ? "Starting soon" : "Next up"}</p>
      <h2 class="focus-title">${esc(event.summary || "Untitled event")}</h2><p class="meta">${esc(`${clock(new Date(event.start.dateTime))} to ${clock(new Date(event.end.dateTime))}`)}</p>
      <div class="focus-actions"><button type="button" class="primary large" data-action="event-edit" data-id="${esc(event.id)}" data-key="focus-event">${icon("calendar")}Open event</button></div>`
    : task
    ? `<p class="eyebrow">${lead ? "Now" : cleared ? "Top three done. Next up" : "Next up"}</p>
      <h2 class="focus-title">${esc(task.title || "Untitled task")}</h2><p class="meta">${taskMeta(list, task)}</p>
      <div class="focus-actions"><button type="button" class="primary large" data-action="task-toggle" data-list="${esc(ref.listId)}" data-id="${esc(ref.taskId)}" data-key="focus-done">${icon("check")}Done</button>
        <button type="button" class="large" data-action="focus-open" data-list="${esc(ref.listId)}" data-id="${esc(ref.taskId)}" data-key="focus-start">${icon("timer")}Focus</button></div>`
    : `<p class="eyebrow">Now</p><h2 class="focus-title">All clear</h2><p class="meta">No open tasks.</p><a class="button" href="#tasks">Add a task</a>`;
  const rows = chosen.map((item, index) => {
    const found = findTask(item), done = found.task?.status === "completed", title = found.task?.title || "Unavailable task";
    return `<li class="row${done ? " done" : ""}">${check(done, `Complete ${title}`, { action: "task-toggle", list: item.listId, id: item.taskId, key: `top:${item.taskId}` })}
      <span class="row-main">${esc(title)}</span>${index ? iconButton("up", `Move ${title} up`, { action: "priority-up", list: item.listId, id: item.taskId, key: `top-up:${item.taskId}` }) : ""}${iconButton("close", `Remove ${title} from top three`, { action: "priority-remove", list: item.listId, id: item.taskId, key: `top-remove:${item.taskId}` })}</li>`;
  }).join("");
  const upcoming = upcomingList(ranked.filter((item) => item.event ? item.event !== event
    : item.task !== task && !chosen.some((entry) => entry.listId === item.list.id && entry.taskId === item.task.id)), time);
  return `<div class="focus-now">${now}</div>
    <div class="focus-list"><h3>Top three</h3><ul class="rows">${rows}${chosen.length < 3
      ? `<li><button type="button" class="row-add" data-action="priority-pick" data-key="priority-pick">${icon("plus")}${chosen.length ? "Add another" : "Choose what matters today"}</button></li>` : ""}</ul></div>
    <div class="focus-next"><h3>Upcoming</h3>${upcoming.length ? `<ul class="rows">${upcoming.map((item) => item.event ? upcomingEvent(item) : taskRow(item.list, item.task, "", false, "next-")).join("")}</ul>`
      : '<p class="empty">Nothing else coming up.</p>'}</div>`;
}

function upcomingEvent({ event, day, started }) {
  const when = started ? `<span class="late">Now</span><span>until ${esc(clock(new Date(event.end.dateTime)))}</span>`
    : `<span>${day === localDate(today()) ? "Today" : "Tomorrow"}, ${esc(clock(new Date(event.start.dateTime)))}</span>`;
  return `<li class="row"${colorStyle(event.colorId)}><span class="event-mark">${icon("calendar")}</span>
    <button type="button" class="row-open" data-action="event-edit" data-id="${esc(event.id)}" data-key="next-event:${esc(event.id)}"><span class="row-main">${esc(event.summary || "Untitled event")}</span><span class="meta">${when}</span></button></li>`;
}

const allDay = (event) => Boolean(event.start.date);
const sortEvents = (events) => [...events].sort((a, b) => Number(allDay(b)) - Number(allDay(a)) ||
  new Date(a.start.dateTime || 0) - new Date(b.start.dateTime || 0));

function eventTime(event, day) {
  if (allDay(event)) return "All day";
  const start = new Date(event.start.dateTime);
  return localDate(start) === day ? clock(start) : "Continues";
}

function eventLabel(event) {
  return allDay(event) ? shortDate(parseDate(event.start.date)) : `${shortDate(new Date(event.start.dateTime))}, ${clock(new Date(event.start.dateTime))}`;
}

function scheduleCard() {
  if (!state.googleReady) return '<p class="empty">Loading…</p>';
  if (!state.todayEvents.length) return '<p class="empty">Nothing scheduled.</p>';
  const now = Date.now(), day = localDate(today());
  return `<ul class="rows">${sortEvents(state.todayEvents).map((event) => {
    const start = allDay(event) ? 0 : new Date(event.start.dateTime).getTime(), end = allDay(event) ? Infinity : new Date(event.end.dateTime).getTime();
    const phase = end <= now ? " past" : !allDay(event) && start <= now ? " current" : "";
    return `<li><button type="button" class="agenda${phase}" data-action="event-edit" data-id="${esc(event.id)}" data-key="agenda:${esc(event.id)}"${colorStyle(event.colorId)}>
      <span class="agenda-time">${esc(eventTime(event, day))}</span><span class="agenda-title">${esc(event.summary || "Untitled event")}</span>${phase === " current" ? '<span class="chip">Now</span>' : ""}</button></li>`;
  }).join("")}</ul>`;
}

const routineProgress = (routine) => routine.progress?.date === localDate(today()) ? routine.progress.checked : [];
const routineSteps = (routine) => `<ul class="rows">${routine.steps.map((step, index) => {
  const done = routineProgress(routine).includes(index);
  return `<li class="row${done ? " done" : ""}">${check(done, step, { action: "routine-step", id: routine.id, step: index, key: `step:${routine.id}:${index}` })}<span class="row-main">${esc(step)}</span></li>`;
}).join("")}</ul>`;

function routinesCard() {
  if (!state.planner) return '<p class="empty">Loading…</p>';
  const routines = state.planner.routines.filter((routine) => routine.days.includes(today().getDay())).sort((a, b) => a.start.localeCompare(b.start));
  if (!routines.length) return '<p class="empty">No routines today.</p>';
  return routines.map((routine) => `<details class="fold" data-keep="today-routine:${esc(routine.id)}">
    <summary data-key="routine-fold:${esc(routine.id)}"><span class="row-main">${esc(routine.name)}</span><span class="meta">${routine.steps.length ? `${routineProgress(routine).length}/${routine.steps.length}` : esc(clockText(routine.start))}</span></summary>
    ${routine.steps.length ? routineSteps(routine) : ""}</details>`).join("");
}

function mealsCard() {
  if (!state.food) return '<p class="empty">Loading…</p>';
  const day = localDate(today());
  return `<ul class="rows">${SLOTS.map((slot) => `<li class="row"><span class="meta slot">${slot}</span><span class="row-main">${esc(mealName(day, slot) || "Not planned")}</span></li>`).join("")}</ul>
    <button type="button" class="row-add" data-action="meal-edit" data-day="${day}" data-key="today-meals">${icon("edit")}Plan today</button>`;
}

function financeTotals() {
  // Adding decimals leaves tiny errors, so totals are kept to the exact cent.
  const cents = (value) => Math.round(value * 100) / 100 || 0;
  const sum = (items, key) => cents(items.reduce((total, item) => total + Number(item[key] || 0), 0));
  const { budget, debts } = state.finances;
  const actual = sum(budget.categories, "actual");
  return { planned: sum(budget.categories, "planned"), actual, debt: sum(debts, "balance"), remaining: cents(Number(budget.income || 0) - actual) };
}

function moneyCard() {
  if (!state.finances) return '<p class="empty">Loading…</p>';
  const { remaining, planned, actual } = financeTotals();
  return `<p class="figure">${esc(money(remaining))}</p><p class="meta">left this month</p>${bar(actual, planned)}<p class="meta">${esc(money(actual))} spent of ${esc(money(planned))}</p>`;
}

function workoutsCard() {
  if (!state.fitness) return '<p class="empty">Loading…</p>';
  const ready = state.fitness.workouts.filter((workout) => workout.exercises.some((exercise) => exercise.sets.length));
  return ready.length ? `<ul class="rows">${ready.map((workout) => `<li class="row"><span class="row-main">${esc(workout.name)}</span>
    <button type="button" data-action="fitness-session-open" data-workout="${esc(workout.id)}" data-key="today-workout:${esc(workout.id)}">Start</button></li>`).join("")}</ul>`
    : '<p class="empty">No workouts ready. <a href="#fitness">Set one up</a></p>';
}

const TODAY_TASKS = 6;

function tasksCard() {
  if (!state.googleReady) return '<p class="empty">Loading…</p>';
  if (!state.lists.length) return '<p class="empty">Create a list in Google Tasks to start adding tasks here.</p>';
  const open = openTasks(), more = open.length - TODAY_TASKS;
  return `<form class="quick-add" data-form="task-create"><input type="text" name="title" maxlength="1024" placeholder="Add a task for today" aria-label="New task for today" autocomplete="off" required data-keep="today-task-title">
      <input type="hidden" name="due" value="${localDate(today())}"><input type="hidden" name="list" value="${esc(state.lists[0].id)}">
      <button type="submit" class="icon-button accent" aria-label="Add task" title="Add task" data-key="today-task-add">${icon("plus")}</button></form>
    ${open.length ? `<ul class="rows">${open.slice(0, TODAY_TASKS).map(({ list, task }) => taskRow(list, task, "", false)).join("")}</ul>` : '<p class="empty">All clear.</p>'}
    ${more > 0 ? `<a class="more-link" href="#tasks">${more} more</a>` : ""}`;
}

function renderToday() {
  $("#title-today").textContent = today().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const cards = {
    focus: () => `<section class="card focus-card">${focusCard()}</section>`,
    calendar: () => `<section class="card wide"><header class="card-header"><h2>Calendar</h2><span class="spacer"></span>
      ${iconButton("plus", "Add event", { action: "event-add", day: localDate(state.selected), key: "today-event-add" })}<a class="quiet-link" href="#calendar" aria-label="Open Calendar">${icon("right")}</a></header>
      ${state.googleReady ? calendarMarkup() : '<p class="empty">Loading…</p>'}</section>`,
    tasks: () => card("Tasks", "tasks", tasksCard()),
    schedule: () => card("Schedule", "calendar", scheduleCard()),
    routines: () => card("Routines", "routines", routinesCard()),
    habits: () => card("Habits", "routines", habitRows("today-habit")),
    meals: () => card("Meals", "food", mealsCard()),
    money: () => card("Money", "finances", moneyCard()),
    workouts: () => card("Workouts", "fitness", workoutsCard()),
  };
  const visible = state.cards.filter((item) => item.visible);
  renderInto($("#today-content"), visible.length ? `<div class="today-grid">${visible.map((item) => cards[item.id]()).join("")}</div>`
    : '<p class="empty">No cards selected. <button type="button" class="link" data-action="settings-open">Choose cards</button></p>');
}

const card = (title, link, body) => `<section class="card"><header class="card-header"><h2>${title}</h2><a class="quiet-link" href="#${link}" aria-label="Open ${VIEWS[link]}">${icon("right")}</a></header>${body}</section>`;

function bar(value, total) {
  const percent = total > 0 ? Math.min(100, value / total * 100) : value > 0 ? 100 : 0;
  return `<div class="bar${value > total ? " over" : ""}" aria-hidden="true"><span style="width:${percent}%"></span></div>`;
}

// Most urgent first: overdue, today, upcoming, then no date.
function openTasks() {
  const rank = { overdue: 0, today: 1, upcoming: 2, none: 3 };
  return state.lists.flatMap((list) => list.tasks.filter((task) => task.status !== "completed").map((task) => ({ list, task, due: dueInfo(task) })))
    .sort((a, b) => rank[a.due.group] - rank[b.due.group] || (a.due.day || "").localeCompare(b.due.day || ""));
}

function openPriorityPicker() {
  const chosen = todaysPriorities();
  const open = openTasks().filter(({ list, task }) => !chosen.some((ref) => ref.listId === list.id && ref.taskId === task.id));
  openEditor("planner", "Add to top three", open.length ? `<ul class="rows">${open.map(({ list, task }) =>
    `<li><button type="button" class="pick" data-action="priority-add" data-list="${esc(list.id)}" data-id="${esc(task.id)}"><span class="row-main">${esc(task.title || "Untitled task")}</span><span class="meta">${taskMeta(list, task)}</span></button></li>`).join("")}</ul>`
    : `<p class="empty">No other open tasks.</p>${actions('<button type="button" class="primary" data-action="go" data-view="tasks">Go to Tasks</button>')}`);
}

// ---------- Tasks ----------

// The same task can be in two Today cards, so the second one prefixes its keys.
function taskRow(list, task, group, selecting = state.taskSelecting, prefix = "") {
  const done = task.status === "completed", title = task.title || "Untitled task";
  const ids = { list: list.id, id: task.id };
  const selected = state.taskSelection.has(taskKey(list.id, task.id));
  if (selecting) {
    return `<li class="row selectable">${check(selected, `Select ${title}`, { action: "task-select", ...ids, key: `task:${task.id}` })}<span class="row-main">${esc(title)}</span><span class="meta">${taskMeta(list, task, group)}</span></li>`;
  }
  return `<li class="row${done ? " done" : ""}">${check(done, `Complete ${title}`, { action: "task-toggle", ...ids, key: `${prefix}task:${task.id}` })}
    <button type="button" class="row-open" data-action="task-edit" data-list="${esc(list.id)}" data-id="${esc(task.id)}" data-key="${prefix}task-open:${esc(task.id)}"><span class="row-main">${esc(title)}</span><span class="meta">${taskMeta(list, task, group)}</span></button>
    ${done ? iconButton("close", `Clear ${title}`, { action: "task-clear", ...ids, key: `task-clear:${task.id}` }) : iconButton("timer", `Focus on ${title}`, { action: "focus-open", ...ids, key: `${prefix}task-focus:${task.id}` })}</li>`;
}

function renderTasks() {
  if (!state.googleReady) return;
  if (state.taskList && !state.lists.some((list) => list.id === state.taskList)) state.taskList = "";
  const lists = state.taskList ? state.lists.filter((list) => list.id === state.taskList) : state.lists;
  const all = lists.flatMap((list) => list.tasks.map((task) => ({ list, task, due: dueInfo(task) })));
  const existing = new Set(state.lists.flatMap((list) => list.tasks.map((task) => taskKey(list.id, task.id))));
  for (const key of state.taskSelection) if (!existing.has(key)) state.taskSelection.delete(key);
  const open = all.filter(({ task }) => task.status !== "completed").sort((a, b) => (a.due.day || "").localeCompare(b.due.day || ""));
  const done = all.filter(({ task }) => task.status === "completed");
  const groups = [["overdue", "Overdue"], ["today", "Today"], ["upcoming", "Upcoming"], ["none", "No date"]].map(([id, name]) => {
    const items = open.filter(({ due }) => due.group === id);
    return items.length ? `<section class="group"><h2 class="group-title">${name}</h2><ul class="rows">${items.map(({ list, task }) => taskRow(list, task, id)).join("")}</ul></section>` : "";
  }).join("");
  const count = state.taskSelection.size;
  renderInto($("#tasks-actions"), all.length ? `<button type="button" data-action="tasks-select" data-key="tasks-select" aria-pressed="${state.taskSelecting}">${state.taskSelecting ? "Cancel" : "Select"}</button>` : "");
  renderInto($("#tasks-content"), !state.lists.length ? '<p class="empty">Create a list in Google Tasks to start adding tasks here.</p>' : `
    ${state.taskSelecting ? `<div class="bulk"><span role="status">${count} selected</span><span class="spacer"></span>
      <button type="button" data-action="tasks-complete-selected" data-key="tasks-complete"${count ? "" : " disabled"}>Complete</button>
      <button type="button" class="danger" data-action="tasks-delete-selected" data-key="tasks-delete"${count ? "" : " disabled"}>Delete</button></div>`
    : `<form class="quick-add" data-form="task-create">
      <input type="text" name="title" maxlength="1024" placeholder="Add a task" aria-label="New task" autocomplete="off" required data-keep="task-title">
      <input type="date" name="due" aria-label="Date (optional)" data-keep="task-due">
      ${state.lists.length > 1 && !state.taskList ? `<select name="list" aria-label="List" data-keep="task-list">${state.lists.map((list) => `<option value="${esc(list.id)}">${esc(list.title)}</option>`).join("")}</select>` : `<input type="hidden" name="list" value="${esc(lists[0].id)}">`}
      <button type="submit" class="icon-button accent" aria-label="Add task" title="Add task" data-key="task-add">${icon("plus")}</button></form>`}
    ${state.lists.length > 1 ? segmented("Task list", "task-list", [["", "All"], ...state.lists.map((list) => [list.id, list.title])], state.taskList) : ""}
    ${groups || '<p class="empty">All clear.</p>'}
    ${done.length ? `<details class="fold" data-keep="tasks-done"><summary data-key="tasks-done"><span class="row-main">Completed</span><span class="meta">${done.length}</span></summary>${state.taskSelecting ? "" : `<button type="button" class="row-add" data-action="tasks-clear" data-key="tasks-clear">${icon("close")}Clear all</button>`}<ul class="rows">${done.map(({ list, task }) => taskRow(list, task, "none")).join("")}</ul></details>` : ""}`);
}

// ---------- Focus timer ----------

const focusTitle = (session) => findTask(session).task?.title || "Your task";
const FOCUS_TEXT = { focus: "Focus", rest: "Break", over: "Time's up", ready: "Break's over" };
const focusClock = (session) => isRunning(session) ? workoutTime(focusLeft(session), true) : FOCUS_TEXT[session.phase];

function openFocus(listId, taskId) {
  if (!state.focus) throw new Error("The timer is not ready. Try again.");
  const { session } = state.focus;
  if (session?.listId === listId && session.taskId === taskId) { openFocusTimer(); return; }
  const { task } = findTask({ listId, taskId });
  if (!task || task.status === "completed") throw new Error("Choose an open task.");
  const { focus, rest, sound } = state.focus;
  openEditor("focus-setup", task.title || "Untitled task", `<form data-form="focus-start" data-list="${esc(listId)}" data-id="${esc(taskId)}">
    <div class="pair"><label>Focus minutes <input name="focus" type="number" inputmode="numeric" min="1" max="180" step="1" value="${focus}" required></label>
      <label>Break minutes <input name="rest" type="number" inputmode="numeric" min="0" max="60" step="1" value="${rest}" required></label></div>
    <label class="inline"><input type="checkbox" name="sound"${sound ? " checked" : ""}> Play a sound when time is up</label>
    ${session ? `<p class="hint">This ends the timer for "${esc(focusTitle(session))}".</p>` : ""}
    ${actions(saveButton("Start", "timer"))}</form>`);
}

function focusMarkup(session) {
  const button = (action, label, main = false, name = "") => `<button type="button"${main ? ' class="primary large"' : ""} data-action="${action}" data-key="${action}">${name ? icon(name) : ""}${label}</button>`;
  const { rest } = state.focus, pause = button("focus-pause", isPaused(session) ? "Resume" : "Pause");
  const choices = {
    focus: [button("focus-done", "Task done", true, "check"), pause],
    over: [button("focus-done", "Task done", true, "check"), rest ? button("focus-rest", `Take a ${rest}-minute break`) : "", button("focus-again", "Keep going")],
    rest: [button("focus-again", "Back to work", true), pause],
    ready: [button("focus-again", "Back to work", true), button("focus-done", "Task done")],
  }[session.phase];
  return `<div class="session ${session.phase}"><p class="meta">${isRunning(session) ? `${FOCUS_TEXT[session.phase]}${isPaused(session) ? ", paused" : ""}` : plural(session.length / 60_000, "minute")}</p>
    ${isRunning(session) ? '<p class="timer" role="timer" aria-label="Time remaining" data-focus-clock></p>' : `<h3>${FOCUS_TEXT[session.phase]}</h3>`}
    ${choices.join("")}${button("focus-stop", "End timer")}</div>`;
}

function openFocusTimer() {
  const { session } = state.focus;
  openEditor("focus", focusTitle(session), focusMarkup(session));
  focusTick();
}

function renderFocus() {
  const session = state.focus?.session, element = $("#focus-bar");
  element.hidden = !session;
  if (!session) {
    if (editorOpen("focus")) $("#editor-dialog").close();
    return;
  }
  element.classList.toggle("over", !isRunning(session));
  renderInto(element, `<button type="button" class="row-open" data-action="focus-view" data-key="focus-view"><span class="row-main">${esc(focusTitle(session))}</span>${session.phase === "rest" ? '<span class="chip">Break</span>' : ""}<span data-focus-clock></span></button>
    ${isRunning(session) ? iconButton(isPaused(session) ? "play" : "pause", isPaused(session) ? "Resume timer" : "Pause timer", { action: "focus-pause", key: "focus-bar-pause" }) : ""}`);
  if (editorOpen("focus")) renderInto($("#editor-body"), focusMarkup(session));
  focusTick();
}

// "silent" is for changes made in another tab, which plays the sound itself.
function setFocus(session, { silent = false } = {}) {
  state.focus = { ...state.focus, session };
  state.focusArmed = silent;
  cancelChime();
  if (!silent) localStorage.setItem(state.focusKey, JSON.stringify(state.focus));
  if (!session) document.title = `${$(".view:not([hidden]) h1").textContent} · Jayvis`;
  renderFocus();
  renderToday();
}

function focusTick() {
  const session = state.focus?.session;
  if (!session) return;
  if (state.googleReady && !state.taskBusy.size) {
    const { task } = findTask(session);
    if (!task || task.status === "completed") { setFocus(null); return; }
  }
  const next = settleFocus(session);
  if (next !== session) {
    ringIfLate();
    state.focus = { ...state.focus, session: next };
    localStorage.setItem(state.focusKey, JSON.stringify(state.focus));
    $("#focus-status").textContent = `${FOCUS_TEXT[next.phase]}: ${focusTitle(next)}`;
    renderFocus();
    return;
  }
  // Browsers allow sound only after the person has used the page, which a reload resets.
  if (!state.focusArmed && state.focus.sound && isRunning(session) && !isPaused(session) && navigator.userActivation?.hasBeenActive !== false) {
    state.focusArmed = true;
    scheduleChime(focusLeft(session));
  }
  const text = focusClock(session);
  for (const element of document.querySelectorAll("[data-focus-clock]")) if (element.textContent !== text) element.textContent = text;
  const name = $("#focus-bar .row-main"), title = focusTitle(session);
  if (name.textContent !== title) name.textContent = title;
  document.title = `${text} · ${title}`;
}

const nextPhase = (phase, minutes) => { if (state.focus?.session) setFocus(startPhase(state.focus.session, phase, minutes)); };

function reminderFields(reminder) {
  const choices = !reminder || REMINDER_DAYS.some(([days]) => days === reminder.days) ? REMINDER_DAYS : [...REMINDER_DAYS, [reminder.days, `${reminder.days} days before`]];
  return `<div class="reminder-fields"><div class="pair"><label>Phone reminder <select name="reminder"><option value="">Off</option>${choices.map(([days, label]) => `<option value="${days}"${reminder?.days === days ? " selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="reminder-on">Time <input name="reminderTime" type="time" value="${esc(reminder?.time || "09:00")}"></label></div>
      <p class="hint reminder-on">Your phone's Google Calendar app sends it, so keep its notifications on.</p></div>`;
}

function openTask(listId, taskId) {
  const { list, task } = findTask({ listId, taskId });
  if (!task) throw new Error("Task not found. Refresh and try again.");
  openEditor("tasks", "Edit task", `<form data-form="task-edit" data-list="${esc(listId)}" data-id="${esc(taskId)}">
    <label>Title <input type="text" name="title" maxlength="1024" value="${esc(task.title || "")}" required></label>
    <label>Date <input name="due" type="date" value="${esc(task.due?.slice(0, 10) || "")}"></label>
    ${task.status === "completed" ? "" : reminderFields(state.taskReminders.get(taskEventId(taskId)))}
    ${state.lists.length > 1 ? `<p class="hint">In ${esc(list.title)}</p>` : ""}
    ${task.assignmentInfo ? '<p class="hint">Assigned from Docs or Chat. Deleting it can also delete the original.</p>' : ""}
    ${actions(saveButton(), deleteButton("Delete", { action: "task-delete", list: listId, id: taskId }))}</form>`);
}

async function saveTask(form, values) {
  const client = state.google, dialog = $("#editor-dialog"), { list, id } = form.dataset;
  const body = taskBody(values), eventId = taskEventId(id), old = state.taskReminders.get(eventId);
  // Completed tasks have no reminder fields.
  const editable = values.reminder !== undefined;
  const reminder = editable && values.reminder !== "" && values.due ? { day: values.due, time: values.reminderTime.slice(0, 5), days: Number(values.reminder) } : null;
  if (editable && values.reminder !== "" && !values.due && !old) throw new Error("Choose a date to get a reminder.");
  if (reminder && !reminder.time) throw new Error("Choose a time for the reminder.");
  const moved = reminder && !(old && ["day", "time", "days"].every((key) => old[key] === reminder[key]));
  if (moved && reminderTime(reminder) <= new Date()) throw new Error("That reminder time has already passed. Choose a later one or turn it off.");
  const event = reminder && (moved || old.title !== body.title) ? taskEvent(body.title, reminder, deviceTimeZone()) : null;
  dialog.inert = true;
  try {
    await client.task("edit", list, id, body);
    if (state.google !== client) return;
    try {
      if (event) await putReminder(client, eventId, event);
      else if (editable && old && !reminder) await removeReminder(client, eventId);
    } catch (error) {
      if (error instanceof GoogleAuthorizationError) throw error;
      throw new Error(`The task was saved, but its phone reminder could not be updated. Try saving again. ${error.message}`);
    }
  } finally { dialog.inert = false; }
  if (state.google !== client) return;
  dialog.close();
  if (moved) { const at = reminderTime(reminder); toast(`Reminder set for ${monthDay(at)}, ${clock(at)}`); }
  await loadGoogle();
}

// "reminder" is passed by Undo to bring back the one removed on completion.
async function setTaskDone(listId, taskId, done, reminder = null) {
  const key = taskKey(listId, taskId), client = state.google;
  const { task } = findTask({ listId, taskId });
  if (!task) throw new Error("Task not found. Refresh and try again.");
  if (state.taskBusy.has(key)) return;
  state.taskBusy.add(key);
  const previous = task.status, title = task.title || "Untitled task";
  const removed = done ? state.taskReminders.get(taskEventId(taskId)) : null;
  let restoreFailed = null;
  const show = (status) => { const found = findTask({ listId, taskId }).task; if (found) found.status = status; renderTasks(); renderToday(); };
  show(done ? "completed" : "needsAction");
  try {
    await client.task(done ? "complete" : "reopen", listId, taskId, done ? { status: "completed" } : { status: "needsAction", completed: null });
    if (reminder && state.google === client) {
      try {
        await state.reminderCleanup?.catch(() => {});
        await putReminder(client, reminder.eventId, taskEvent(reminder.title, reminder, deviceTimeZone()));
      } catch (error) {
        if (error instanceof GoogleAuthorizationError) throw error;
        restoreFailed = error;
      }
    }
  } catch (error) {
    if (state.google === client) show(previous);
    throw error;
  } finally { state.taskBusy.delete(key); }
  if (state.google !== client) return;
  if (done) toast(`Completed "${title}"`, { undo: () => run(() => setTaskDone(listId, taskId, false, removed)) });
  await loadGoogle();
  if (restoreFailed) throw new Error(`The task was reopened, but its phone reminder could not be restored. ${restoreFailed.message}`);
}

// ---------- Calendar ----------

function renderCalendar() {
  if (!state.googleReady) return;
  renderInto($("#calendar-actions"), `<button type="button" data-action="calendar-selecting" data-key="calendar-selecting" aria-pressed="${state.calendarSelecting}">${state.calendarSelecting ? "Cancel" : "Select"}</button>
    ${state.calendarSelecting ? "" : `<button type="button" class="primary" data-action="event-add" data-day="${localDate(state.selected)}" data-key="event-add">${icon("plus")}Event</button>`}`);
  renderInto($("#calendar-content"), calendarMarkup(state.calendarSelecting));
}

// Shared by the Calendar screen and the Today card; only the screen supports selecting.
function calendarMarkup(selecting = false) {
  const window = calendarWindow(state.view, state.selected);
  const grouped = groupEvents(state.events, window.start, window.end);
  const period = state.view === "month" ? state.selected.toLocaleDateString(undefined, { month: "long", year: "numeric" }) :
    state.view === "day" ? window.start.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }) : "";
  const days = Object.entries(grouped).map(([key, events]) => {
    const date = parseDate(key), isToday = key === localDate(today());
    return `<section data-calendar-day="${key}" class="day${isToday ? " today" : ""}${state.view === "month" && date.getMonth() !== state.selected.getMonth() ? " outside" : ""}">
      <h2>${esc(date.toLocaleDateString(undefined, { weekday: "short" }))} <span>${esc(state.view === "month" && date.getDate() !== 1 ? date.getDate() : monthDay(date))}</span>${isToday ? '<span class="sr-only"> (today)</span>' : ""}</h2>
      <ul>${sortEvents(events).map((event) => {
        const selected = selecting && state.calendarSelection.has(event.id), title = event.summary || "Untitled event";
        return `<li><button type="button" class="event${selected ? " selected" : ""}" data-action="${selecting ? "calendar-select-event" : "event-edit"}" data-id="${esc(event.id)}" data-key="event:${key}:${esc(event.id)}"${selecting ? ` aria-pressed="${selected}"` : ""}${colorStyle(event.colorId)}>
          <span class="event-time">${esc(eventTime(event, key))}${event.recurringEventId ? `<span class="repeat" title="Recurring">${icon("routines")}<span class="sr-only">Recurring</span></span>` : ""}</span><span>${esc(title)}</span></button></li>`;
      }).join("")}</ul>
      ${iconButton("plus", `Add event on ${shortDate(date)}`, { action: "event-add", day: key, key: `day-add:${key}` })}</section>`;
  }).join("");
  return `<div class="calendar-view"><div class="toolbar"><button type="button" data-action="calendar-today" data-key="calendar-today">Today</button>
      <button type="button" data-action="calendar-jump" data-key="calendar-jump">Go to date</button>
      ${period ? `<strong class="period">${esc(period)}</strong>` : ""}<span class="spacer"></span>
      ${segmented("Calendar view", "calendar-view", [["day", "Day"], ["week", "Week"], ["month", "Month"]], state.view)}</div>
    ${selecting ? calendarBulk() : ""}
    <div class="calendar-scroll" data-scroll="calendar"><div class="calendar ${state.view}">${days}</div></div>
    <div class="toolbar"><button type="button" data-action="calendar-previous" data-key="calendar-previous">${icon("left")}Previous ${state.view}</button><span class="spacer"></span>
      <button type="button" data-action="calendar-next" data-key="calendar-next">Next ${state.view}${icon("right")}</button></div></div>`;
}

function calendarBulk() {
  const selected = [...state.calendarSelection.values()], recurring = selected.filter((event) => event.recurringEventId).length;
  const disabled = state.calendarDeleting ? " disabled" : "";
  return `<div class="bulk"><span role="status">${selected.length ? `${plural(selected.length, "event")} selected` : "Choose events to delete"}</span><span class="spacer"></span>
      ${selected.length === 1 ? `<button type="button" class="danger" data-action="calendar-delete-event" data-key="bulk-event"${disabled}>Delete event</button>` : ""}
      ${recurring && selected.length > 1 ? `<button type="button" class="danger" data-action="calendar-delete-occurrences" data-key="bulk-occurrences"${disabled}>Delete ${plural(recurring, "occurrence")}</button>` : ""}
      ${recurring ? `<button type="button" class="danger" data-action="calendar-delete-series" data-key="bulk-series"${disabled}>Delete entire series</button>` : ""}
      ${selected.length > 1 && !recurring ? '<span class="hint">One-time events are deleted one at a time.</span>' : ""}</div>
    ${selected.length > 1 ? `<details class="fold" data-keep="calendar-review"><summary data-key="calendar-review"><span class="row-main">Review selection</span></summary><ul class="rows">${selected.map((event) =>
      `<li class="row"><span class="row-main">${esc(event.summary || "Untitled event")}</span><span class="meta">${esc(eventLabel(event))}</span>${iconButton("close", `Remove ${event.summary || "event"} from selection`, { action: "calendar-select-event", id: event.id, key: `review:${event.id}` })}</li>`).join("")}</ul></details>` : ""}`;
}

function openEvent(day, event = null) {
  const isAllDay = Boolean(event?.start.date);
  let start, end;
  if (!event) {
    const now = new Date(), hour = day === localDate(now) && now.getHours() < 23 ? now.getHours() + 1 : 9;
    const begins = parseDate(day);
    begins.setHours(hour);
    start = localDateTimeInput(begins);
    end = localDateTimeInput(new Date(begins.getTime() + 3_600_000));
  } else if (isAllDay) {
    start = event.start.date;
    end = localDate(addDays(parseDate(event.end.date), -1));
  } else {
    start = localDateTimeInput(event.start.dateTime);
    end = localDateTimeInput(event.end.dateTime);
  }
  const type = isAllDay ? 'type="date"' : 'type="datetime-local" step="any"';
  openEditor("calendar", event ? "Edit event" : "New event", `<form data-form="event-${event ? "edit" : "create"}" data-id="${esc(event?.id || "")}" data-start="${start}" data-start-original="${esc(event?.start.dateTime || "")}" data-end-original="${esc(event?.end.dateTime || "")}">
    <label>Title <input type="text" name="title" maxlength="1024" value="${esc(event?.summary || "")}" required></label>
    ${event ? `<input type="checkbox" name="allDay" hidden${isAllDay ? " checked" : ""}>` : '<label class="inline"><input type="checkbox" name="allDay"> All day</label>'}
    <div class="pair"><label>Starts <input name="start" ${type} value="${esc(start)}" required></label>
    <label>Ends <input name="end" ${type} value="${esc(end)}" required></label></div>
    ${colorField(event?.colorId)}
    ${event?.recurringEventId ? '<label class="inline"><input type="checkbox" name="syncRecurring"> Use this color for the whole series</label><p class="hint">Other changes apply to this occurrence only.</p>' : ""}
    ${actions(event ? saveButton() : saveButton("Add event", "plus"), event ? deleteButton("Delete", { action: "event-delete", id: event.id }) : "")}</form>`);
}

async function moveCalendar(change) {
  const previous = { view: state.view, selected: state.selected };
  Object.assign(state, change);
  const loading = (on) => { for (const element of document.querySelectorAll(".calendar-view")) element.classList.toggle("loading", on); };
  loading(true);
  try { await loadGoogle(); } catch (error) {
    Object.assign(state, previous);
    throw error;
  } finally { loading(false); }
}

// ---------- Routines ----------

function dayText(days) {
  const key = [...days].sort().join("");
  return key === "0123456" ? "Every day" : key === "12345" ? "Weekdays" : key === "06" ? "Weekends" : days.map((index) => DAY_LABELS[index]).join(", ");
}

function renderPlanner() {
  renderToday();
  renderRoutines();
}

function renderRoutines() {
  const habits = state.routineTab === "habits", [action, label] = habits ? ["habit-add", "Habit"] : ["routine-add", "Routine"];
  renderInto($("#routines-actions"), (habits ? state.habits : state.planner)
    ? `<button type="button" class="primary" data-action="${action}" data-key="${action}">${icon("plus")}${label}</button>` : "");
  renderInto($("#routines-content"), segmented("Section", "routine-tab", [["routines", "Routines"], ["habits", "Habits"]], state.routineTab) +
    (habits ? habitsMarkup() : routinesMarkup()));
}

function routinesMarkup() {
  if (!state.planner) return '<p class="empty">Loading…</p>';
  return state.planner.routines.length ? `<div class="card-grid">${state.planner.routines.map((routine) => `<section class="card routine"${colorStyle(routine.colorId)}>
      <header class="card-header"><div><h2>${esc(routine.name)}</h2><p class="meta"><span>${esc(dayText(routine.days))}</span><span>${esc(clockText(routine.start))} – ${esc(clockText(routine.end))}${routine.end < routine.start ? " next day" : ""}</span></p></div>
        ${iconButton("edit", `Edit ${routine.name}`, { action: "routine-edit", id: routine.id, key: `routine-edit:${routine.id}` })}</header>
      ${routine.steps.length ? `${bar(routineProgress(routine).length, routine.steps.length)}${routineSteps(routine)}` : ""}
      <button type="button" class="row-add" data-action="routine-export" data-id="${esc(routine.id)}" data-key="routine-export:${esc(routine.id)}">${icon("calendar")}Export to calendar</button></section>`).join("")}</div>`
    : '<p class="empty">No routines yet. Start with one small one.</p>';
}

// ---------- Habits ----------

function renderHabits() {
  renderToday();
  renderRoutines();
}

const habitEntry = (id, day) => state.habits.entries[id]?.[day];
const dayNote = (day) => state.habits.notes?.[day] ?? "";
const noteField = (day) => `<label>Note for the day (optional) <textarea name="note" rows="3" maxlength="${MAX_NOTE}">${esc(dayNote(day))}</textarea></label>`;
const swatch = (level) => `<span class="swatch"${level ? ` style="--level:${esc(level.color)}"` : ""} aria-hidden="true"></span>`;

function findTracker(id) {
  if (!state.habits) throw new Error("Habits are not ready. Refresh and try again.");
  const tracker = state.habits.trackers.find((item) => item.id === id);
  if (!tracker) throw new Error("Habit not found. Refresh and try again.");
  return tracker;
}

function habitRows(prefix) {
  if (!state.habits) return '<p class="empty">Loading…</p>';
  const day = localDate(today());
  return `<ul class="rows">${state.habits.trackers.map((tracker) => {
    const entry = habitEntry(tracker.id, day);
    return `<li><button type="button" class="pick" data-action="habit-log" data-id="${esc(tracker.id)}" data-day="${day}" data-key="${prefix}:${esc(tracker.id)}">${swatch(levelFor(tracker, entry))}<span class="row-main">${esc(tracker.name)}</span><span class="meta">${entry ? esc(entryText(tracker, entry)) : "Log"}</span></button></li>`;
  }).join("")}<li><button type="button" class="pick" data-action="habit-note" data-day="${day}" data-key="${prefix}-note">${icon("edit")}<span class="row-main">Note</span><span class="meta note-preview">${esc(dayNote(day) || "Add")}</span></button></li></ul>`;
}

function habitYear(tracker) {
  const now = localDate(today()), year = state.habitYear, days = state.habits.entries[tracker.id] ?? {};
  const months = Array.from({ length: 12 }, (_, month) => new Date(year, month, 1));
  const inYear = Object.keys(days).filter((day) => day.startsWith(`${year}-`)).sort();
  // One day is in the tab order; arrow keys reach the rest.
  const entryPoint = year === today().getFullYear() ? now : inYear.at(-1) ?? localDate(months[0]);
  const cells = Array.from({ length: 31 }, (_, index) => `<span class="year-label">${index + 1}</span>${months.map((first, month) => {
    if (index >= daysInMonth(year, month)) return "<span></span>";
    const date = new Date(year, month, index + 1), day = localDate(date), level = levelFor(tracker, days[day]);
    const note = dayNote(day);
    const label = `${date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}: ${days[day] ? entryText(tracker, days[day]) : "Not logged"}${note ? `. Note: ${note}` : ""}`;
    return `<button type="button" class="year-day${level ? " filled" : ""}${day === now ? " now" : ""}${note ? " noted" : ""}"${level ? ` style="--level:${esc(level.color)}"` : ""} data-action="habit-log" data-id="${esc(tracker.id)}" data-day="${day}" data-key="year:${day}" aria-label="${esc(label)}" title="${esc(label)}" tabindex="${day === entryPoint ? 0 : -1}"${day > now ? " disabled" : ""}></button>`;
  }).join("")}`).join("");
  const notes = Object.keys(state.habits.notes ?? {}).filter((day) => day.startsWith(`${year}-`)).length;
  const counts = new Map();
  for (const day of inYear) { const level = levelFor(tracker, days[day]); counts.set(level, (counts.get(level) ?? 0) + 1); }
  return `<div class="year-layout"><div class="year-grid" role="group" aria-label="${esc(tracker.name)}, ${year}"><span></span>${months.map((first) =>
      `<span class="year-label"><span aria-hidden="true">${esc(first.toLocaleDateString(undefined, { month: "narrow" }))}</span><span class="sr-only">${esc(first.toLocaleDateString(undefined, { month: "long" }))}</span></span>`).join("")}${cells}</div>
    <div class="year-legend"><h3>${plural(inYear.length, "day")} logged</h3><ul>${tracker.levels.map((level) =>
      `<li>${swatch(level)}<span class="row-main">${esc(levelName(tracker, level))}${tracker.kind === "number" && tracker.unit ? ` ${esc(tracker.unit)}` : ""}</span><span class="meta">${counts.get(level) ?? 0}</span></li>`).join("")}${notes ? `<li><span class="swatch noted" aria-hidden="true"></span><span class="row-main">Has a note</span><span class="meta">${notes}</span></li>` : ""}</ul></div></div>`;
}

function habitsMarkup() {
  if (!state.habits) return '<p class="empty">Loading…</p>';
  const { trackers } = state.habits, tracker = trackers.find((item) => item.id === state.habitId) ?? trackers[0];
  return `<section class="card"><header class="card-header"><h2>Today</h2></header>${habitRows("habit-today")}</section>
    <section class="card"><div class="habit-tabs" data-scroll="habit-tabs">${segmented("Tracker", "habit-select", trackers.map((item) => [item.id, item.name]), tracker.id)}</div>
      <header class="card-header"><h2>${esc(tracker.name)}</h2><span class="spacer"></span>
        ${iconButton("left", "Previous year", { action: "habit-year", offset: -1, key: "year-previous" })}<strong>${state.habitYear}</strong>
        ${state.habitYear < today().getFullYear() ? iconButton("right", "Next year", { action: "habit-year", offset: 1, key: "year-next" }) : ""}
        ${iconButton("edit", `Edit ${tracker.name}`, { action: "habit-edit", id: tracker.id, key: "habit-edit" })}</header>
      ${habitYear(tracker)}</section>`;
}

const dayName = (day) => day === localDate(today()) ? "Today" : shortDate(parseDate(day));

function openHabitNote(day) {
  if (!state.habits) throw new Error("Habits are not ready. Refresh and try again.");
  openEditor("habits", `Note · ${dayName(day)}`, `<form data-form="habit-note" data-day="${day}">${noteField(day)}${actions(saveButton())}</form>`);
}

// What's typed in the open day dialog is kept whichever button closes it.
const typedNote = (day) => $("#editor-body [name='note']")?.value ?? dayNote(day);

function openHabitLog(id, day) {
  const tracker = findTracker(id), entry = habitEntry(id, day), data = { id, day };
  if (day > localDate(today())) throw new Error("That day hasn't happened yet.");
  const title = `${tracker.name} · ${dayName(day)}`;
  const clear = entry ? deleteButton("Clear rating", { action: "habit-clear", ...data }) : "";
  if (tracker.kind === "choice") {
    openEditor("habits", title, `<ul class="rows">${tracker.levels.map((level) =>
      `<li><button type="button" class="pick" data-action="habit-rate" data-id="${esc(id)}" data-day="${day}" data-value="${esc(level.id)}" aria-pressed="${entry?.value === level.id}">${swatch(level)}<span class="row-main">${esc(level.label)}</span></button></li>`).join("")}</ul>
      <form class="day-note" data-form="habit-note" data-day="${day}">${noteField(day)}${actions(saveButton("Save note"), clear)}</form>`);
    return;
  }
  const label = id === "sleep" ? "Hours slept" : id === "activity" ? "Minutes" : tracker.unit || "Amount";
  openEditor("habits", title, `<form data-form="habit-log" data-id="${esc(id)}" data-day="${day}">
    <label>${esc(label)} <input name="value" type="number" min="0" max="${maxValue(id)}" step="any" inputmode="decimal" value="${entry?.value ?? ""}" required></label>
    ${id === "sleep" ? `<label>Quality (optional) <select name="quality"><option value="">Not rated</option>${QUALITY.map((name, index) => `<option value="${index + 1}"${entry?.quality === index + 1 ? " selected" : ""}>${name}</option>`).join("")}</select></label>` : ""}
    ${id === "activity" ? `<label>What you did (optional) <input type="text" name="type" maxlength="60" placeholder="Walk, gym, swim" value="${esc(entry?.type ?? "")}"></label>` : ""}
    ${noteField(day)}${actions(saveButton(), clear)}</form>`);
}

function levelRow(kind, level) {
  const choice = kind === "choice";
  return `<li class="level-row" data-level="${esc(level.id ?? "")}"><input type="color" name="color" value="${esc(level.color)}" aria-label="Level color">
    <input type="text" name="label" maxlength="60" placeholder="Level name" aria-label="Level name" value="${esc(level.label ?? "")}"${choice ? "" : " hidden disabled"}>
    <input type="number" name="from" min="0" max="1000000" step="any" inputmode="decimal" placeholder="Starts at" aria-label="Level starts at" value="${level.from ?? ""}"${choice ? " hidden disabled" : ""}>
    ${iconButton("close", "Remove level", { action: "habit-level-remove" })}</li>`;
}

const levelHint = (kind) => kind === "choice" ? "Name each level and pick its color."
  : "Enter the number each level starts at. One must start at 0.";

function openHabit(id = "") {
  if (!state.habits) throw new Error("Habits are not ready. Refresh and try again.");
  const tracker = id ? findTracker(id) : null, kind = tracker?.kind ?? "choice", builtIn = BUILT_IN.includes(id);
  openEditor("habits", tracker ? `Edit ${tracker.name}` : "New habit", `<form data-form="habit-save" data-id="${esc(id)}" data-kind="${kind}">
    ${builtIn ? "" : `<label>Name <input type="text" name="name" maxlength="100" value="${esc(tracker?.name ?? "")}" required></label>`}
    ${tracker ? "" : `<fieldset class="modes"><legend>How you'll rate it</legend>
      <label><input type="radio" name="kind" value="choice" checked><span><strong>Pick a level</strong><small class="muted">Such as Not at all to Fully</small></span></label>
      <label><input type="radio" name="kind" value="number"><span><strong>Enter a number</strong><small class="muted">Such as steps, pages or glasses</small></span></label></fieldset>`}
    ${builtIn ? "" : `<label data-unit${kind === "number" ? "" : " hidden"}>Unit (optional) <input type="text" name="unit" maxlength="30" placeholder="steps" value="${esc(tracker?.unit ?? "")}"></label>`}
    <fieldset><legend>Levels</legend><p class="hint" data-level-hint>${levelHint(kind)}</p>
      <ul class="levels">${(tracker?.levels ?? starterLevels(kind)).map((level) => levelRow(kind, level)).join("")}</ul>
      <button type="button" class="row-add" data-action="habit-level-add">${icon("plus")}Level</button></fieldset>
    ${actions(saveButton(), tracker && !builtIn ? deleteButton("Delete", { action: "habit-delete", id }) : "")}</form>`);
}

async function saveHabit(form, values) {
  const { id, kind } = form.dataset, previous = id ? findTracker(id) : null;
  const rows = [...form.querySelectorAll(".level-row")].map((row) => ({
    id: row.dataset.level, color: row.querySelector("[name='color']").value,
    value: row.querySelector(kind === "choice" ? "[name='label']" : "[name='from']").value,
  }));
  const builtIn = BUILT_IN.includes(id);
  const tracker = {
    id: id || crypto.randomUUID(), name: builtIn ? previous.name : requireText(values.name, "Habit name", 100), kind,
    unit: builtIn ? previous.unit : kind === "number" ? String(values.unit ?? "").trim() : "", levels: readLevels(kind, rows),
  };
  const cleared = orphanedDays(state.habits, tracker).length, client = state.google;
  if (cleared) {
    if (!await ask(`Clear ${plural(cleared, "day")}?`, { detail: "They were rated with a level you removed.", confirm: "Remove level" }) || !client || state.google !== client) return;
    await settle("habit-save");
  }
  updateHabits((data) => saveTracker(data, tracker));
  state.habitId = tracker.id;
  renderRoutines();
  finishEditor();
}

function saveHabitLog(form, values) {
  const { id, day } = form.dataset;
  if (values.value === "") throw new Error("Enter a number.");
  const type = String(values.type ?? "").trim();
  updateHabits((data) => {
    setEntry(data, id, day, { value: Number(values.value), ...(values.quality ? { quality: Number(values.quality) } : {}), ...(type ? { type } : {}) });
    setNote(data, day, values.note);
  });
  finishEditor();
}

const daysField = (legend, days = []) => `<fieldset class="days"><legend>${legend}</legend><div>${DAY_LABELS.map((label, index) => `<label><input type="checkbox" name="day" value="${index}"${days.includes(index) ? " checked" : ""}><span>${label}</span></label>`).join("")}</div></fieldset>`;

function checkedDays(form) {
  const days = [...form.querySelectorAll("input[name='day']:checked")].map((input) => Number(input.value));
  if (!days.length) throw new Error("Choose at least one day.");
  return days;
}

function openRoutine(action, id = "") {
  const routine = action === "add" ? null : state.planner?.routines.find((item) => item.id === id);
  if (action !== "add" && !routine) throw new Error("Routine not found. Refresh and try again.");
  if (action === "export") {
    openEditor("planner", `Export ${routine.name}`, `<form data-form="routine-export" data-id="${esc(id)}">
      ${daysField("Repeats every week on", routine.days)}
      <label>Start on or after <input name="startDate" type="date" value="${localDate(today())}" required></label>
      <p class="hint">Keeps repeating until you delete it. Exporting again adds a second copy.</p>
      ${actions(saveButton("Add to calendar", "plus"))}</form>`);
    return;
  }
  openEditor("planner", routine ? "Edit routine" : "New routine", `<form data-form="routine-${action}" data-id="${esc(id)}">
    <label>Name <input type="text" name="name" maxlength="200" value="${esc(routine?.name || "")}" required></label>
    ${daysField("Days", routine?.days)}
    <div class="pair"><label>Starts <input name="start" type="time" value="${esc(routine?.start || "09:00")}" required></label>
    <label>Ends <input name="end" type="time" value="${esc(routine?.end || "10:00")}" required></label></div>
    <label>Steps, one per line <textarea name="steps" rows="5" maxlength="10050">${esc(routine?.steps.join("\n") || "")}</textarea></label>
    ${routine?.steps.length ? '<p class="hint">Changing steps clears today\'s checkmarks.</p>' : ""}
    ${colorField(routine?.colorId)}
    ${actions(saveButton(), routine ? deleteButton("Delete", { action: "routine-delete", id }) : "")}</form>`);
}

// ---------- Food ----------

const recipeName = (id) => state.food.recipes.find((recipe) => recipe.id === id)?.name || "";
const mealAt = (day, slot) => state.food.meals.find((meal) => meal.day === day && meal.slot === slot)?.recipeId || null;
const mealName = (day, slot) => { const id = mealAt(day, slot); return id ? recipeName(id) : ""; };

function renderFood() {
  if (!state.food) return;
  const tab = state.foodTab;
  renderInto($("#food-actions"), tab === "recipes" ? `<button type="button" class="primary" data-action="recipe-add" data-key="recipe-add">${icon("plus")}Recipe</button>`
    : tab === "plan" ? `<button type="button" class="primary" data-action="meal-week" data-key="meal-week">${icon("edit")}Plan week</button>` : "");
  const left = state.food.shopping.filter((item) => !item.checked).length;
  renderInto($("#food-content"), `${segmented("Food section", "food-tab", [["plan", "Meal plan"], ["shopping", left ? `Shopping (${left})` : "Shopping"], ["recipes", "Recipes"]], tab)}
    ${tab === "plan" ? mealPlan() : tab === "shopping" ? shoppingList() : recipeList()}`);
  renderToday();
}

function mealPlan() {
  const thisWeek = localDate(state.week) === localDate(monday(today()));
  return `<div class="toolbar">${iconButton("left", "Previous week", { action: "week-previous", key: "week-previous" })}<strong class="period">${esc(monthDay(state.week))} – ${esc(monthDay(addDays(state.week, 6)))}</strong>
    ${iconButton("right", "Next week", { action: "week-next", key: "week-next" })}${thisWeek ? "" : '<button type="button" data-action="week-today" data-key="week-today">This week</button>'}</div>
    <div class="meal-grid">${Array.from({ length: 7 }, (_, index) => {
      const day = addDays(state.week, index), key = localDate(day);
      return `<button type="button" class="meal-day${key === localDate(today()) ? " today" : ""}" data-action="meal-edit" data-day="${key}" data-key="meal:${key}"><strong>${esc(day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }))}</strong>
        ${SLOTS.map((slot) => { const name = mealName(key, slot); return `<span class="meal${name ? "" : " blank"}"><small>${slot}</small><span>${esc(name) || "–"}</span></span>`; }).join("")}</button>`;
    }).join("")}</div>`;
}

function recipeOptions(current = null) {
  return `<option value="">Not planned</option>${[...state.food.recipes].sort((a, b) => a.name.localeCompare(b.name)).map((recipe) =>
    `<option value="${esc(recipe.id)}"${current === recipe.id ? " selected" : ""}>${esc(recipe.name)}</option>`).join("")}`;
}

// All three meals live in one form, so switching between them keeps every choice until Save all.
function openMealWeek() {
  if (!state.food) throw new Error("Food data is not ready. Refresh and try again.");
  const days = Array.from({ length: 7 }, (_, index) => addDays(state.week, index));
  openEditor("food", `${monthDay(days[0])} – ${monthDay(days[6])}`, state.food.recipes.length ? `<form data-form="meal-week">
    ${segmented("Meal", "meal-slot", SLOTS.map((slot) => [slot, slot]), SLOTS[0])}
    ${SLOTS.map((slot, index) => `<div class="week-meals" data-slot="${slot}"${index ? " hidden" : ""}>
      <label class="every-day">Every day <select data-every-day><option value="" disabled selected>Choose…</option>${recipeOptions().replace('value=""', 'value="none"')}</select></label>
      ${days.map((date) => { const day = localDate(date), current = mealAt(day, slot); return `<label>${esc(shortDate(date))} <select name="${slot}:${day}" data-expected="${esc(current || "")}">${recipeOptions(current)}</select></label>`; }).join("")}</div>`).join("")}
    <p class="hint">Ingredients for new meals go on your shopping list.</p>${actions(saveButton("Save all"))}</form>`
    : noRecipes());
}

const noRecipes = () => `<p class="empty">Save a recipe first, then plan it here.</p>${actions(`<button type="button" class="primary" data-action="recipe-add">${icon("plus")}Recipe</button>`)}`;

function openMeals(day) {
  if (!state.food) throw new Error("Food data is not ready. Refresh and try again.");
  openEditor("food", shortDate(parseDate(day)), state.food.recipes.length ? `<form data-form="meal-day" data-day="${esc(day)}">${SLOTS.map((slot) => `<label>${slot} <select name="${slot}">${recipeOptions(mealAt(day, slot))}</select></label>`).join("")}
    <p class="hint">Ingredients for new meals go on your shopping list.</p>${actions(saveButton())}</form>`
    : noRecipes());
}

function shoppingList() {
  const items = [...state.food.shopping].sort((a, b) => Number(a.checked) - Number(b.checked));
  return `<form class="quick-add" data-form="shopping-add"><input type="text" name="name" maxlength="500" placeholder="Add an item" aria-label="New shopping item" autocomplete="off" required data-keep="shopping-name">
      <button type="submit" class="icon-button accent" aria-label="Add item" title="Add item" data-key="shopping-add">${icon("plus")}</button></form>
    ${items.length ? `<ul class="rows">${items.map((item) => `<li class="row${item.checked ? " done" : ""}">${check(item.checked, item.name, { action: "shopping-check", id: item.id, key: `item:${item.id}` })}
      <button type="button" class="row-open" data-action="shopping-edit" data-id="${esc(item.id)}" data-key="item-open:${esc(item.id)}"><span class="row-main">${esc(item.name)}</span><span class="meta">${esc(item.source)}</span></button>
      ${iconButton("close", `Remove ${item.name}`, { action: "shopping-delete", id: item.id, key: `item-remove:${item.id}` })}</li>`).join("")}</ul>` : '<p class="empty">Nothing to buy.</p>'}`;
}

function recipeList() {
  const recipes = [...state.food.recipes].sort((a, b) => a.name.localeCompare(b.name));
  const external = (url, name) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${name}</a>`;
  return `${recipes.length ? `<div class="toolbar"><button type="button" data-action="recipe-random" data-key="recipe-random">${icon("shuffle")}Pick for me</button></div>
    <ul class="rows">${recipes.map((recipe) => `<li><button type="button" class="pick" data-action="recipe-open" data-id="${esc(recipe.id)}" data-key="recipe:${esc(recipe.id)}"><span class="row-main">${esc(recipe.name)}</span>${icon("right")}</button></li>`).join("")}</ul>`
    : '<p class="empty">No recipes yet.</p>'}
    <details class="fold" data-keep="recipe-sites"><summary data-key="recipe-sites"><span class="row-main">Find recipes online</span></summary>
      <p class="links">${external("https://cookbook.airon.app/", "Open Recipe Corpus")} <span class="meta">can be imported</span></p>
      <p class="links">${[["https://www.allrecipes.com/", "Allrecipes"], ["https://www.budgetbytes.com/", "Budget Bytes"], ["https://www.bbcgoodfood.com/", "Good Food"], ["https://www.simplyrecipes.com/", "Simply Recipes"]].map((site) => external(...site)).join("")} <span class="meta">copy by hand</span></p></details>`;
}

function attributionMarkup(credit) {
  if (!credit) return "";
  const link = (url, name) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`;
  return `<p class="hint">Source: ${link(credit.url, credit.credit)} (${link(credit.revisionUrl, "revision")}, ${link(credit.historyUrl, "history")}). ${link(credit.licenseUrl, credit.license)}.
    ${esc(credit.changes)}${credit.machineTranslated ? " Machine-translated." : ""} The recipe may have been edited in Jayvis.</p>`;
}

function findRecipe(id) {
  const recipe = state.food?.recipes.find((item) => item.id === id);
  if (!recipe) throw new Error("Recipe not found. Refresh food data.");
  return recipe;
}

function openRecipe(id, random = false) {
  const recipe = findRecipe(id);
  openEditor("food", recipe.name, `${recipe.ingredients ? `<h3>Ingredients</h3><p class="recipe-text">${esc(recipe.ingredients)}</p>` : ""}
    ${recipe.instructions ? `<h3>Instructions</h3><p class="recipe-text">${esc(recipe.instructions)}</p>` : ""}
    ${recipe.ingredients || recipe.instructions ? "" : '<p class="empty">No details yet.</p>'}
    ${recipe.sourceUrl ? `<p><a href="${esc(recipe.sourceUrl)}" target="_blank" rel="noopener noreferrer">Open recipe link</a></p>` : ""}
    ${attributionMarkup(recipe.attribution)}
    ${actions(`${random && state.food.recipes.length > 1 ? `<button type="button" data-action="recipe-random">${icon("shuffle")}Another</button>` : ""}<button type="button" data-action="recipe-edit" data-id="${esc(id)}">${icon("edit")}Edit</button>`,
      deleteButton("Delete", { action: "recipe-delete", id }))}`);
}

function openRecipeForm(recipe = null) {
  openEditor("food", recipe ? "Edit recipe" : "New recipe", `<form data-form="recipe-${recipe ? "edit" : "add"}" data-id="${esc(recipe?.id || "")}">
    <label>Link (optional) <input name="sourceUrl" type="url" maxlength="2048" value="${esc(recipe?.sourceUrl || "")}"></label>
    ${recipe ? "" : '<p class="hint"><button type="button" class="link" data-action="recipe-import">Import from link</button> works with Open Recipe Corpus.</p><div class="import-attribution"></div>'}
    <label>Name <input type="text" name="name" maxlength="200" value="${esc(recipe?.name || "")}" required></label>
    <label>Ingredients, one per line <textarea name="ingredients" maxlength="20000" rows="5">${esc(recipe?.ingredients || "")}</textarea></label>
    <label>Instructions <textarea name="instructions" maxlength="20000" rows="5">${esc(recipe?.instructions || "")}</textarea></label>
    ${actions(saveButton())}</form>`, recipe ? () => openRecipe(recipe.id) : null);
}

const importedAttribution = new WeakMap();
function savedRecipe(values, id, attribution) {
  const sourceUrl = (values.sourceUrl || "").trim();
  if (!validUrl(sourceUrl)) throw new Error("Recipe links must be HTTP or HTTPS URLs.");
  return {
    id, name: requireText(values.name, "Recipe name", 200),
    ingredients: (values.ingredients || "").trim(), instructions: (values.instructions || "").trim(), sourceUrl,
    ...(attribution ? { attribution } : {}),
  };
}

// ---------- Finances ----------

function renderFinances() {
  const finances = state.finances;
  if (!finances) return;
  const { planned, actual, debt, remaining } = financeTotals();
  const stat = (action, tab, label, value, pressed) => `<button type="button" class="stat" data-action="${action}" data-value="${tab}" data-key="stat:${tab}"${pressed === undefined ? "" : ` aria-pressed="${pressed}"`}><span class="meta">${label}</span><strong>${esc(value)}</strong></button>`;
  const now = today(), bills = recurringBills(finances), others = finances.budget.categories.filter((item) => !item.dueDay);
  const paidCheck = (kind, item) => check(isPaid(item, now), `Paid ${item.name} this month`, { action: "finance-paid", kind, id: item.id, key: `paid:${item.id}` });
  const paidRow = (item) => `<li class="row${isPaid(item, now) ? " paid" : ""}">`;
  const categoryRows = (items) => items.map((item) => `${paidRow(item)}${paidCheck("category", item)}<button type="button" class="pick" data-action="finance-category-edit" data-id="${esc(item.id)}" data-key="category:${esc(item.id)}">
    <span class="row-main">${esc(item.name)}${dueText(item, now)}${bar(item.actual, item.planned)}</span><span class="amount${item.actual > item.planned ? " late" : ""}">${esc(money(item.actual))} <span class="meta">of ${esc(money(item.planned))}</span></span></button></li>`).join("");
  const debtRows = (items) => items.map((item) => `${paidRow(item)}${paidCheck("debt", item)}<button type="button" class="pick" data-action="finance-debt-edit" data-id="${esc(item.id)}" data-key="debt:${esc(item.id)}">
    <span class="row-main">${esc(item.name)}<span class="meta">${debtText(item, now)}</span></span><span class="amount">${esc(money(item.balance))}</span></button></li>`).join("");
  const groups = groupDebts(finances.debts);
  const debts = groups.every((group) => group.type === "Not sorted") ? debtRows(finances.debts)
    : groups.map(({ type, items, total }) => `<li class="group-row"><span>${type}</span><span>${esc(money(total))}</span></li>${debtRows(items)}`).join("");
  const isBudget = state.financeTab === "budget";
  const unpaid = bills.filter((item) => !isPaid(item, now));
  const billsCard = `<section class="card"><header class="card-header"><h2>Recurring bills</h2>${iconButton("plus", "Add bill", { action: "finance-bill-add", key: "bill-add" })}</header>
      ${bills.length ? `<p class="meta">${unpaid.length ? `${bills.length - unpaid.length} of ${bills.length} paid · ${esc(money(unpaid.reduce((total, item) => total + item.planned, 0)))} to go` : "All paid this month"}</p><ul class="rows">${categoryRows(bills)}</ul>` : '<p class="empty">No bills yet.</p>'}</section>`;
  renderInto($("#finances-content"), `<div class="stats"><div class="stat lead"><span class="meta">Left this month</span><strong${remaining < 0 ? ' class="late"' : ""}>${esc(money(remaining))}</strong></div>
      ${stat("finance-cash", "cash", "Cash on hand", finances.cash === undefined ? "Add" : money(finances.cash))}
      ${stat("finance-income", "income", "Income", money(finances.budget.income))}
      ${stat("finance-tab", "budget", "Budget vs actual", `${money(planned)} / ${money(actual)}`, isBudget)}
      ${stat("finance-tab", "debt", "Total debt", money(debt), !isBudget)}</div>
    ${isBudget ? oneTimeCard() + billsCard : ""}
    <section class="card"><header class="card-header"><h2>${isBudget ? "Budget" : "Debts"}</h2><div class="header-actions">${isBudget ? "" : `<button type="button" data-action="letters-add" data-key="letters-add">${icon("scan")}Add letters</button>`}${iconButton("plus", isBudget ? "Add category" : "Add debt", { action: isBudget ? "finance-category-add" : "finance-debt-add", key: "finance-add" })}</div></header>
      ${isBudget ? others.length ? `<ul class="rows">${categoryRows(others)}</ul>` : `<p class="empty">No ${bills.length ? "other " : ""}categories yet.</p>` : debts ? `<ul class="rows">${debts}</ul>` : '<p class="empty">No debts tracked.</p>'}</section>
    ${planCard()}`);
  renderToday();
}

function oneTimeCard() {
  const { late, upcoming, paid } = oneTimeBills(state.finances, today());
  const total = (items) => esc(money(items.reduce((sum, item) => sum + item.amount, 0)));
  const rows = (items) => items.map((item) => {
    const overdue = late.includes(item), when = item.paidOn ? `Paid ${shortDate(parseDate(item.paidOn))}` : `${overdue ? "Past due," : "Due"} ${item.dueDate === localDate(today()) ? "today" : shortDate(parseDate(item.dueDate))}`;
    return `<li class="row${item.paidOn ? " paid" : ""}">${check(item.paidOn, `Paid ${item.name}`, { action: "finance-once-paid", id: item.id, key: `once-paid:${item.id}` })}<button type="button" class="pick" data-action="finance-once-edit" data-id="${esc(item.id)}" data-key="once:${esc(item.id)}">
      <span class="row-main">${esc(item.name)}<span class="meta${overdue ? " late" : ""}">${esc(when)}</span></span><span class="amount">${esc(money(item.amount))}</span></button></li>`;
  }).join("");
  const open = [...late, ...upcoming];
  const summary = [late.length && `<span class="late">${total(late)} past due</span>`, upcoming.length && `<span>${total(upcoming)} coming up</span>`].filter(Boolean).join("");
  return `<section class="card"><header class="card-header"><h2>Past due and one-time bills</h2>${iconButton("plus", "Add one-time bill", { action: "finance-once-add", key: "once-add" })}</header>
    ${open.length ? `<p class="meta">${summary}</p><ul class="rows">${rows(open)}</ul>` : `<p class="empty">${paid.length ? "All paid." : "Nothing past due."}</p>`}
    ${paid.length ? `<details class="fold" data-keep="once-paid"><summary data-key="once-paid"><span class="row-main">Paid</span><span class="meta">${paid.length}</span></summary><ul class="rows">${rows(paid)}</ul></details>` : ""}</section>`;
}

function openOneTimeBill(id = "") {
  if (!state.finances) throw new Error("Finances are not ready. Refresh and try again.");
  const item = id ? findOneTimeBill(state.finances, id) : null;
  openEditor("finances", item ? "Edit bill" : "New one-time bill", `<form data-form="finance-once" data-id="${esc(id)}"><label>Name <input type="text" name="name" maxlength="100" value="${esc(item?.name ?? "")}" required></label>
    <div class="pair"><label>Amount <input name="amount" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(item?.amount ?? "")}" required></label><label>Due date <input name="dueDate" type="date" value="${esc(item?.dueDate ?? "")}" required></label></div>
    ${actions(saveButton(), item ? deleteButton("Delete", { action: "finance-once-delete", id }) : "")}</form>`);
}

function findOneTimeBill(data, id) {
  const bill = data.bills?.find((item) => item.id === id);
  if (!bill) throw new Error("That bill was not found. Refresh finances.");
  return bill;
}

function saveOneTimeBill(form, values) {
  const fields = { name: requireText(values.name, "Bill name", 100), amount: nonnegativeNumber(values.amount, "Amount"), dueDate: localDate(parseDate(values.dueDate)) };
  updateFinances((data) => {
    if (form.dataset.id) Object.assign(findOneTimeBill(data, form.dataset.id), fields);
    else (data.bills ??= []).push({ id: crypto.randomUUID(), ...fields });
  });
  finishEditor();
}

function planCard() {
  const lines = parsePlan(fiveYearPlanText(state.finances)), year = today().getFullYear();
  const row = (line, index) => line.type === "heading" ? `<li class="plan-year">${esc(line.text)}</li>` : `<li class="row${line.done ? " done" : ""}">${check(line.done, line.text, { action: "plan-toggle", index, key: `plan:${index}` })}
    <button type="button" class="row-open" data-action="plan-edit" data-index="${index}" data-key="plan-open:${index}"><span class="row-main">${esc(line.text)}</span></button></li>`;
  return `<section class="card"><header class="card-header"><h2>Five-year plan</h2></header>
    <form class="quick-add" data-form="plan-add"><input type="text" name="text" maxlength="1000" placeholder="Add a goal" aria-label="New goal" autocomplete="off" required data-keep="plan-text">
      <select name="year" aria-label="Year (optional)" data-keep="plan-year">${yearOptions(year)}</select>
      <button type="submit" class="icon-button accent" aria-label="Add goal" title="Add goal" data-key="plan-add">${icon("plus")}</button></form>
    ${lines.length ? `<ul class="rows">${lines.map(row).join("")}</ul>` : '<p class="empty">Where do you want to be?</p>'}</section>`;
}

function yearOptions(first, current = "") {
  const years = Array.from({ length: 6 }, (_, index) => String(first + index));
  if (current && !years.includes(current)) years.unshift(current);
  return `<option value="">Any year</option>${years.map((year) => `<option value="${year}"${year === current ? " selected" : ""}>${year}</option>`).join("")}`;
}

function planItem(data, index) {
  const lines = parsePlan(fiveYearPlanText(data)), line = lines[Number(index)];
  if (line?.type !== "item") throw new Error("Goal not found. Refresh finances.");
  return { lines, line, year: planYear(lines, Number(index)) };
}

function openPlanItem(index) {
  const { line, year } = planItem(state.finances, index);
  openEditor("finances", "Edit goal", `<form data-form="plan-edit" data-index="${esc(index)}"><label>Goal <textarea name="text" rows="3" maxlength="1000" required>${esc(line.text)}</textarea></label>
    <label>Year <select name="year">${yearOptions(today().getFullYear(), year)}</select></label>${actions(saveButton(), deleteButton("Delete", { action: "plan-delete", index }))}</form>`);
}

function dueText(item, now) {
  if (!item.dueDay) return isPaid(item, now) ? '<span class="meta">Paid this month</span>' : "";
  const { paid, due, late } = billStatus(item, now);
  const label = paid ? "Paid · Next" : late ? "Overdue," : item.autopay ? "Comes out" : "Pay by";
  return `<span class="meta${late ? " late" : ""}">${label} ${localDate(due) === localDate(now) ? "today" : esc(monthDay(due))}${item.reminder ? " · Reminder on" : ""}</span>`;
}

function debtText(item, now) {
  const due = debtDue(item, now), letters = item.letters?.length;
  return [item.account && `Ending ${esc(item.account)}`, `${esc(item.rate)}%`, `${esc(money(item.minimum))}/mo minimum`, letters && plural(letters, "letter"),
    due && `<span${due.late ? ' class="late"' : ""}>${due.late ? "Overdue," : "Due"} ${esc(shortDate(parseDate(due.day)))}</span>`, isPaid(item, now) && "Paid this month"].filter(Boolean).join(" · ");
}

const debtTypeField = (current = "") => `<label>Type <select name="type"><option value="">Not sorted</option>${DEBT_TYPES.map((type) => `<option${type === current ? " selected" : ""}>${type}</option>`).join("")}</select></label>`;
const accountField = (current = "") => `<label>Account, last 4 <input type="text" name="account" maxlength="4" pattern="[A-Za-z0-9]*" autocomplete="off" value="${esc(current)}"></label>`;

function letterList(debt) {
  if (!debt?.letters?.length) return "";
  return `<h3>Letters</h3><ul class="rows">${debt.letters.map((letter) => {
    const day = parseDate(letter.date).toLocaleDateString(undefined, { dateStyle: "medium" }), link = state.letterStore.link(letter.id);
    return `<li class="row"><span class="row-main">${link ? `<a href="${esc(link)}" target="_blank" rel="noopener">${esc(day)}</a>` : esc(day)}</span><span class="amount">${esc(money(letter.balance))}</span>${iconButton("close", `Delete letter from ${day}`, { action: "letter-delete", debt: debt.id, id: letter.id })}</li>`;
  }).join("")}</ul>`;
}

// ---------- Scanned debt letters ----------

async function startLetters(files) {
  if (!files.length || !state.google) return;
  if (!state.finances) throw new Error("Finances are not ready. Refresh and try again.");
  if ($("#editor-dialog").open) return;
  await nextLetter({ files, index: -1 });
}

async function nextLetter(job) {
  revokeScan(job);
  job.savedId = null;
  job.index += 1;
  if (job.index >= job.files.length) {
    state.letterJob = null;
    $("#editor-dialog").close();
    return;
  }
  const original = job.files[job.index], store = state.letterStore;
  const title = job.files.length > 1 ? `Letter ${job.index + 1} of ${job.files.length}` : "New letter";
  const current = () => state.letterJob === job && state.letterStore === store;
  state.letterJob = job;
  openEditor("finances", title, '<p class="empty" role="status">Reading the letter…</p>');
  let text = "", problem = state.testing ? "Testing mode can't read letters or keep scans. Fill in the details." : "";
  job.scan = null;
  try {
    job.scan = await prepareScan(original);
    if (!current()) return;
    text = await store.read(job.scan);
    if (!text.trim() && !problem) problem = "No text was found. Fill in the details.";
  } catch (error) {
    if (!current()) return;
    if (error instanceof GoogleAuthorizationError) {
      openEditor("finances", title, actions('<button type="button" class="primary" data-action="letter-retry">Read letter</button>'));
      throw error;
    }
    // Without a usable file or permission there is nothing to fill in.
    if (!job.scan || error.status === 403) { openEditor("finances", title, letterStuck(job)); throw error; }
    problem = "The letter could not be read. Fill in the details.";
  }
  if (current()) openLetter(job, title, text, problem);
}

const letterStuck = (job) => actions(`<button type="button" class="primary" data-action="letter-skip">${job.index + 1 < job.files.length ? "Next letter" : "Close"}</button>`);

function revokeScan(job) {
  if (job?.url) URL.revokeObjectURL(job.url);
  if (job) job.url = null;
}

function openLetter(job, title, text, problem) {
  const found = readLetter(text, state.finances.debts), match = state.finances.debts.find((debt) => debt.id === found.debtId);
  const number = (name, label, value, required) => `<label>${label} <input name="${name}" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(value)}"${required ? " required" : ""}></label>`;
  if (job.scan.type.startsWith("image/")) job.url = URL.createObjectURL(job.scan);
  openEditor("finances", title, `<form data-form="letter-save"><p class="hint">${problem || "Check these against the letter before saving."}</p>
    ${job.url ? `<img class="letter-scan" src="${job.url}" alt="Scanned letter">` : ""}
    <label>Debt <select name="debt"><option value="">New debt</option>${state.finances.debts.map((debt) => `<option value="${esc(debt.id)}"${debt === match ? " selected" : ""}>${esc(debt.name)}${debt.account ? ` (${esc(debt.account)})` : ""}</option>`).join("")}</select></label>
    <label class="new-debt">Company <input type="text" name="name" maxlength="100" value="${esc(found.name)}"></label>
    <div class="pair">${number("balance", "Total owed", found.balance, true)}${number("minimum", "Minimum payment", found.minimum)}</div>
    <div class="pair"><label>Letter date <input name="date" type="date" value="${esc(found.date)}" required></label><label>Payment due <input name="dueDate" type="date" value="${esc(found.dueDate)}"></label></div>
    <div class="pair">${debtTypeField(match?.type || found.type)}${accountField(found.account || match?.account)}</div>
    ${text.trim() ? `<details class="fold"><summary><span class="row-main">Text from the letter</span></summary><pre class="letter-text">${esc(text.trim())}</pre></details>` : ""}
    ${actions(saveButton(), '<button type="button" data-action="letter-skip">Skip</button>')}</form>`);
}

async function saveLetter(form, values) {
  const job = state.letterJob, store = state.letterStore, dialog = $("#editor-dialog");
  if (!job) return;
  const debt = values.debt ? state.finances.debts.find((item) => item.id === values.debt) : null;
  if (values.debt && !debt) throw new Error("That debt was not found. Refresh finances.");
  const name = debt ? debt.name : requireText(values.name, "Company", 100);
  const balance = nonnegativeNumber(values.balance, "Total owed");
  if (parseDate(values.date) > today()) throw new Error("The letter date can't be in the future.");
  const details = {
    minimum: values.minimum === "" ? undefined : nonnegativeNumber(values.minimum, "Minimum payment"),
    account: values.account.trim() || undefined, type: values.type || undefined, dueDate: values.dueDate,
  };
  let newest;
  dialog.inert = true;
  try {
    // Kept on the job so trying again after a failed save doesn't upload the scan twice.
    job.savedId ??= await store.save(job.scan, `${values.date} ${name}`);
    if (state.letterStore !== store) return;
    updateFinances((data) => {
      let target = data.debts.find((item) => item.id === values.debt);
      if (!target) data.debts.push(target = { id: crypto.randomUUID(), name, balance, minimum: 0, rate: 0 });
      newest = applyLetter(target, { id: job.savedId, date: values.date, balance }, details);
    });
  } finally { dialog.inert = false; }
  toast(newest ? `Letter saved to "${name}"` : `Older letter saved. "${name}" keeps its newer balance.`);
  await nextLetter(job);
}

async function deleteLetter(debtId, id) {
  const store = state.letterStore;
  if (!await ask("Delete this letter?", { detail: "The scan moves to your Google Drive trash. The debt's balance stays the same." }) || state.letterStore !== store) return;
  await store.remove(id);
  if (state.letterStore !== store) return;
  updateFinances((data) => {
    const debt = data.debts.find((item) => item.id === debtId);
    if (debt) debt.letters = (debt.letters ?? []).filter((letter) => letter.id !== id);
  });
  $(`#editor-body [data-action="letter-delete"][data-id="${CSS.escape(id)}"]`)?.closest("li").remove();
}

const ordinal = (day) => `${day}${day > 3 && day < 21 ? "th" : ["th", "st", "nd", "rd"][day % 10] || "th"}`;

function openFinance(kind, id = "", bill = false) {
  if (!state.finances) throw new Error("Finances are not ready. Refresh and try again.");
  const number = (name, label, value) => `<label>${label} <input name="${name}" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(value)}" required></label>`;
  if (kind === "cash") {
    openEditor("finances", "Cash on hand", `<form data-form="finance-cash">${number("cash", "Cash on hand", state.finances.cash ?? "")}${actions(saveButton())}</form>`);
    return;
  }
  if (kind === "income") {
    const { month, income } = state.finances.budget;
    openEditor("finances", "Income", `<form data-form="finance-budget">${number("income", "Monthly income", income)}<label>Budget month <input name="month" type="month" value="${esc(month)}" required></label>${actions(saveButton())}</form>`);
    return;
  }
  const items = kind === "category" ? state.finances.budget.categories : state.finances.debts;
  const item = items.find((entry) => entry.id === id);
  if (id && !item) throw new Error("That item was not found. Refresh finances.");
  const label = bill || item?.dueDay ? "bill" : kind;
  const fields = kind === "category"
    ? `<div class="pair">${number("planned", "Planned", item?.planned ?? 0)}${number("actual", "Actual", item?.actual ?? 0)}</div>
      <div class="pair"><label>Day of the month <select name="dueDay"${bill ? " required" : ""}><option value="">${bill ? "Choose a day" : "No date"}</option>${Array.from({ length: 31 }, (_, index) => index + 1).map((day) => `<option value="${day}"${item?.dueDay === day ? " selected" : ""}>${ordinal(day)}</option>`).join("")}</select></label>
      <label>How it's paid <select name="autopay"><option value="">I pay it</option><option value="yes"${item?.autopay ? " selected" : ""}>Comes out automatically</option></select></label></div>
      ${reminderFields(item?.reminder)}`
    : `${number("balance", "Balance", item?.balance ?? "")}<div class="pair">${number("minimum", "Minimum payment", item?.minimum ?? 0)}${number("rate", "Interest rate (%)", item?.rate ?? 0)}</div>
      <div class="pair">${debtTypeField(item?.type)}${accountField(item?.account)}</div><label>Payment due <input name="dueDate" type="date" value="${esc(item?.dueDate || "")}"></label>`;
  openEditor("finances", item ? `Edit ${label}` : `New ${label}`, `<form data-form="finance-${kind}" data-id="${esc(id)}"><label>Name <input type="text" name="name" maxlength="100" value="${esc(item?.name || "")}" required></label>${fields}
    ${actions(saveButton(), item ? deleteButton("Delete", { action: `finance-${kind}-delete`, id }) : "")}</form>${kind === "debt" ? letterList(item) : ""}`);
}

// ---------- Fitness ----------

const describeSet = (set) => [set.reps !== null ? `${set.reps} reps` : "", set.weight !== null ? `${set.weight} ${set.unit}` : "", set.duration !== null ? `${set.duration} sec` : ""].filter(Boolean).join(" · ");

function describeSets(sets) {
  const values = (key) => [...new Set(sets.map((set) => set[key]).filter((value) => value !== null))].join(" / ");
  const units = [...new Set(sets.filter((set) => set.weight !== null).map((set) => set.unit))].join(" / ");
  return [plural(sets.length, "set"), values("reps") && `${values("reps")} reps`, values("weight") && `${values("weight")} ${units}`, values("duration") && `${values("duration")} sec`].filter(Boolean).join(" · ");
}

function renderFitness() {
  if (!state.fitness) return;
  renderInto($("#fitness-actions"), `<button type="button" class="primary" data-action="fitness-workout-add" data-key="workout-add">${icon("plus")}Workout</button>`);
  renderInto($("#fitness-content"), state.fitness.workouts.length ? `<div class="workouts">${state.fitness.workouts.map((workout) => {
    const ids = `data-workout="${esc(workout.id)}"`, sets = workout.exercises.reduce((total, exercise) => total + exercise.sets.length, 0);
    return `<section class="card workout"><details class="fold" data-keep="workout:${esc(workout.id)}"><summary data-key="workout:${esc(workout.id)}"><span class="row-main">${esc(workout.name)}<span class="meta">${workout.exercises.length ? `${plural(workout.exercises.length, "exercise")} · ${plural(sets, "set")}` : "Add exercises to get started"}</span></span></summary>
      <ul class="rows">${workout.exercises.map((exercise) => `<li><button type="button" class="pick" data-action="fitness-exercise-edit" ${ids} data-exercise="${esc(exercise.id)}" data-key="exercise:${esc(exercise.id)}"><span class="row-main">${esc(exercise.name)}</span><span class="meta">${esc(exercise.sets.length ? describeSets(exercise.sets) : "Add sets")}</span></button></li>`).join("")}</ul>
      <div class="toolbar"><button type="button" class="row-add" data-action="fitness-exercise-add" ${ids} data-key="exercise-add:${esc(workout.id)}">${icon("plus")}Exercise</button><span class="spacer"></span>
        <button type="button" class="row-add" data-action="fitness-workout-schedule" ${ids} data-key="schedule:${esc(workout.id)}">${icon("calendar")}Schedule</button>
        ${iconButton("edit", `Edit ${workout.name}`, { action: "fitness-workout-edit", workout: workout.id, key: `workout-edit:${workout.id}` })}</div></details>
      ${sets ? `<button type="button" class="accent" data-action="fitness-session-open" ${ids} data-key="start:${esc(workout.id)}">Start</button>` : ""}</section>`;
  }).join("")}</div>` : '<p class="empty">No workouts yet.</p>');
  renderToday();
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

const setFields = (set = null) => `<div class="set-fields"><label>Reps <input name="reps" type="number" min="0" max="1000000" step="1" inputmode="numeric" value="${esc(set?.reps ?? "")}"></label>
  <label>Weight <input name="weight" type="number" min="0" max="1000000" step="any" inputmode="decimal" value="${esc(set?.weight ?? "")}"></label>
  <label>Unit <select name="unit"><option value="lb"${set?.unit !== "kg" ? " selected" : ""}>lb</option><option value="kg"${set?.unit === "kg" ? " selected" : ""}>kg</option></select></label>
  <label>Seconds <input name="duration" type="number" min="${set ? 0 : 1}" max="1000000" step="1" inputmode="numeric" value="${esc(set?.duration ?? "")}"></label></div>`;

function openFitness(action, { workout: workoutId = "", exercise: exerciseId = "", id: setId = "" }) {
  if (!state.fitness) throw new Error("Fitness data is not ready.");
  const { workout, exercise, set } = workoutId ? fitnessItems(workoutId, exerciseId, setId) : {};
  const ids = `data-workout="${esc(workoutId)}" data-exercise="${esc(exerciseId)}" data-id="${esc(setId)}"`;
  const data = { workout: workoutId, exercise: exerciseId, id: setId };
  const form = (body, footer) => `<form data-form="fitness-${action}" ${ids}>${body}${footer}</form>`;
  const name = (value) => `<label>Name <input type="text" name="name" maxlength="200" value="${esc(value || "")}" required></label>`;
  const rest = `<label>Rest after each set (seconds) <input name="restSeconds" type="number" min="0" max="3600" step="1" inputmode="numeric" value="${exercise?.restSeconds ?? DEFAULT_REST_SECONDS}" required></label>`;
  const back = () => openFitness("exercise-edit", { workout: workoutId, exercise: exerciseId });
  if (action === "workout-add") openEditor("fitness", "New workout", form(name(), actions(saveButton())));
  else if (action === "workout-edit") openEditor("fitness", "Edit workout", form(name(workout.name), actions(saveButton(), deleteButton("Delete", { action: "fitness-workout-delete", ...data }))));
  else if (action === "exercise-add") openEditor("fitness", "New exercise", form(name() + rest, actions(saveButton())));
  else if (action === "exercise-edit") {
    openEditor("fitness", exercise.name, `<h3>Sets</h3>${exercise.sets.length ? `<ul class="rows">${exercise.sets.map((item, index) => `<li><button type="button" class="pick" data-action="fitness-set-edit" data-workout="${esc(workoutId)}" data-exercise="${esc(exerciseId)}" data-id="${esc(item.id)}"><span class="row-main">Set ${index + 1}</span><span class="meta">${esc(describeSet(item) || item.notes)}</span></button></li>`).join("")}</ul>` : '<p class="empty">No sets yet.</p>'}
      <form class="set-builder" data-form="fitness-set-add-many" ${ids}>${setFields()}<div class="set-count"><label>Number of sets <input name="sets" type="number" min="1" max="100" step="1" inputmode="numeric" value="1" required></label><button type="submit" class="accent">${icon("plus")}Add sets</button></div></form>
      <h3>Exercise</h3>${form(name(exercise.name) + rest, actions(saveButton(), deleteButton("Delete", { action: "fitness-exercise-delete", ...data }) + (exercise.sets.length ? deleteButton("Clear sets", { action: "fitness-sets-clear", ...data }) : "")))}`);
  } else if (action === "set-edit") {
    openEditor("fitness", `Edit set · ${exercise.name}`, form(`${setFields(set)}<label>Notes <textarea name="notes" maxlength="2000" rows="3">${esc(set.notes || "")}</textarea></label>`,
      actions(saveButton(), deleteButton("Delete", { action: "fitness-set-delete", ...data }))), back);
  } else if (action === "workout-schedule") {
    const day = localDate(today());
    openEditor("fitness", `Schedule ${workout.name}`, `<form data-form="fitness-workout-schedule" ${ids} data-start="${day}T09:00"><div class="pair"><label>Starts <input name="start" type="datetime-local" value="${day}T09:00" required></label>
      <label>Ends <input name="end" type="datetime-local" value="${day}T10:00" required></label></div><p class="hint">Adds a separate calendar event. Later workout changes won't update it.</p>${actions(saveButton("Add to calendar", "plus"))}</form>`);
  } else throw new Error("Unknown fitness action.");
}

function openSession(workoutId) {
  const { workout } = fitnessItems(workoutId);
  const sets = workout.exercises.flatMap((exercise) => exercise.sets);
  if (!sets.length) throw new Error("Add at least one set before starting a session.");
  const timed = sets.filter((set) => set.duration > 0).length;
  const modes = [["manual", "Manual", "Press Complete set when you finish each one"], ["timed", "Automatic", "Sets and rests run on a timer, hands-free"],
    ...(timed && timed < sets.length ? [["mixed", "Mixed", "Only sets with seconds count down"]] : [])];
  $("#session-title").textContent = workout.name;
  $("#session-announcement").textContent = "";
  $("#session-body").innerHTML = `<form data-form="fitness-session-start" data-workout="${esc(workout.id)}">
    <fieldset class="modes"><legend class="sr-only">Session mode</legend>${modes.map(([value, name, hint], index) => `<label><input type="radio" name="mode" value="${value}"${index ? "" : " checked"}><span><strong>${name}</strong><small class="meta">${hint}</small></span></label>`).join("")}</fieldset>
    <label class="set-seconds"${timed === sets.length ? " hidden" : ""}>Seconds per set${timed ? ", where not already set" : ""} <input name="setSeconds" type="number" min="1" max="3600" step="1" inputmode="numeric" value="45" required></label>
    <button class="primary large" type="submit">Begin workout</button></form>`;
  clearDialogError($("#session-dialog"));
  $("#session-dialog").showModal();
  $("#session-body [type='submit']").focus();
}

function workoutTime(milliseconds, countdown = false) {
  const seconds = Math.max(0, (countdown ? Math.ceil : Math.floor)(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60), remainder = String(seconds % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${remainder}` : `${minutes}:${remainder}`;
}

function renderSession(now = Date.now()) {
  const session = state.guidedWorkout;
  if (!session) return;
  const next = session.phase === "rest" || session.phase === "ready", complete = session.phase === "complete";
  const set = session.sets[session.index + (next ? 1 : 0)];
  const heading = { complete: "Workout complete", rest: "Rest", ready: "Ready?", set: set?.exercise }[session.phase];
  const detail = complete ? plural(session.sets.length, "set") + " done" : `${next ? `Next: ${set.exercise}, set` : "Set"} ${set.setNumber} of ${set.setCount}`;
  const [action, label] = { set: ["fitness-session-finish-set", "Complete set"], rest: ["fitness-session-skip-rest", "Skip rest"], ready: ["fitness-session-next", "Start next set"], complete: ["session-close", "Done"] }[session.phase];
  $("#session-announcement").textContent = `${heading}. ${detail}${session.paused ? ", paused" : ""}.`;
  $("#session-body").innerHTML = `<div class="session ${session.phase}">
    <progress max="${session.sets.length}" value="${complete ? session.sets.length : session.index + (next ? 1 : 0)}" aria-label="Sets completed"></progress>
    <h3>${esc(heading)}</h3><p class="meta">${esc(detail)}</p>
    ${complete ? "" : `<p class="session-detail">${esc(describeSet(set))}${set.notes ? `<br><span class="meta">${esc(set.notes)}</span>` : ""}</p>`}
    <p class="timer" role="timer" aria-label="${session.deadline !== null ? "Time remaining" : "Session time"}"></p><p class="meta" data-session-elapsed></p>
    <button type="button" class="primary large" data-action="${action}"${session.paused ? " disabled" : ""}>${label}</button>
    ${complete ? "" : `<button type="button" data-action="fitness-session-pause">${session.paused ? "Resume" : "Pause"}</button>`}</div>`;
  updateSessionClock(now);
}

function stopSessionClock() {
  clearInterval(state.guidedTimer);
  state.guidedTimer = null;
}

function updateSessionClock(now = Date.now()) {
  const session = state.guidedWorkout;
  if (!session) return;
  const { phase, index } = session;
  session.sync(now);
  if (phase !== session.phase || index !== session.index) {
    const restoreFocus = $("#session-body").contains(document.activeElement);
    renderSession(now);
    if (restoreFocus) $("#session-body button")?.focus();
    if (session.phase === "complete") stopSessionClock();
    return;
  }
  const remaining = session.remaining(now);
  $("#session-body [role='timer']").textContent = workoutTime(remaining ?? session.elapsed(now), remaining !== null);
  $("#session-body [data-session-elapsed]").textContent = [session.paused ? "Paused" : "", remaining !== null ? `${workoutTime(session.elapsed(now))} total` : ""].filter(Boolean).join(" · ");
}

// ---------- Settings ----------

function renderSettings() {
  $("#settings-title").textContent = "Settings";
  const theme = document.documentElement.dataset.theme;
  renderInto($("#settings-body"), `<section><h3>Theme</h3>${segmented("Theme", "theme-set", [["dark", "Dark"], ["light", "Light"]], theme)}</section>
    <section><h3>Today screen</h3><ul class="rows">${state.cards.map((item, index) => {
      const { name } = TODAY_CARDS.find((entry) => entry.id === item.id);
      return `<li class="row">${check(item.visible, `Show ${name}`, { action: "card-toggle", id: item.id, key: `card:${item.id}` })}<span class="row-main">${name}</span>
        ${index ? iconButton("up", `Move ${name} up`, { action: "card-up", id: item.id, key: `card-up:${item.id}` }) : ""}${index < state.cards.length - 1 ? iconButton("down", `Move ${name} down`, { action: "card-down", id: item.id, key: `card-down:${item.id}` }) : ""}</li>`;
    }).join("")}</ul></section>
    <section><h3>Data</h3><ul class="rows"><li class="row"><span class="row-main">Tasks and calendar</span><button type="button" class="link" data-action="google-refresh" data-key="google-refresh">Refresh</button></li>
      ${Object.entries(STORES).map(([id, store]) => {
        const pending = Boolean(state[store.pending]), button = (action, label, danger = "") => `<button type="button" class="link${danger}" data-action="${store.prefix}-${action}" data-key="${store.prefix}-${action}">${label}</button>`;
        return `<li class="row wrap"><span class="row-main">${store.name}<span class="meta${state.sync[id]?.kind === "error" ? " late" : ""}">${esc(syncText(id))}</span></span>
          ${pending ? button("sync", "Sync now") : button("refresh", "Refresh")}${pending && store.backup ? button("export", "Export") + button("discard", "Discard", " danger") : ""}</li>`;
      }).join("")}</ul></section>
    <section class="account"><button type="button" data-action="google-disconnect" data-key="sign-out">${state.testing ? "Exit testing mode" : "Sign out"}</button><span class="hint">${esc(versionText())}</span></section>`);
}

const versionText = () => previewRevision ? `Git: ${previewRevision.commit}${previewRevision.dirty ? " (uncommitted changes)" : ""}` : "Git revision unavailable (use the local preview script).";

function saveCards(cards) {
  if (!state.layoutKey) throw new Error("Preferences are not ready to save.");
  localStorage.setItem(state.layoutKey, JSON.stringify(cards));
  state.cards = cards;
  renderToday();
  renderSettings();
}

// ---------- Forms ----------

const optionalNumber = (value) => value === "" ? null : Number(value);

// Creating an event cannot be retried safely, so a failed confirmation says so.
async function createCalendarEvent(body, uncertain, refreshFailed) {
  const client = state.google, dialog = $("#editor-dialog");
  if (!client) throw new Error("Connect Google first.");
  dialog.inert = true;
  try {
    try { await client.event("create", null, body); } catch (error) {
      if (error instanceof GoogleAuthorizationError) throw error;
      throw new Error(uncertain);
    }
    if (state.google !== client) return false;
    dialog.close();
    try { await loadGoogle(); } catch (error) {
      if (error instanceof GoogleAuthorizationError) throw new GoogleAuthorizationError(refreshFailed, client);
      throw new Error(refreshFailed);
    }
    return state.google === client;
  } finally { dialog.inert = false; }
}

async function saveEvent(form, values) {
  const creating = form.dataset.form === "event-create", isAllDay = form.elements.allDay.checked;
  if (isAllDay && values.end < values.start) throw new Error("The last day can't be before the first.");
  const start = isAllDay ? values.start : localDateTimeOffset(values.start, form.dataset.startOriginal);
  const end = isAllDay ? localDate(addDays(parseDate(values.end), 1)) : localDateTimeOffset(values.end, form.dataset.endOriginal);
  const body = { summary: requireText(values.title, "Event title", 1024), ...eventTimes(start, end, isAllDay) };
  if (values.colorId) body.colorId = values.colorId;
  else if (!creating) body.colorId = null;
  const client = state.google;
  if (!creating && values.syncRecurring === "on") {
    const occurrence = findEvent(form.dataset.id);
    if (!occurrence?.recurringEventId) throw new Error("The recurring event could not be found. Refresh the calendar and try again.");
    await client.event("edit", occurrence.recurringEventId, { colorId: body.colorId });
  }
  await client.event(creating ? "create" : "edit", form.dataset.id, body);
  if (state.google !== client) return;
  $("#editor-dialog").close();
  toast(creating ? "Event added" : "Event saved");
  await loadGoogle();
}

const findEvent = (id) => [...state.events, ...state.todayEvents, ...state.tomorrowEvents].find((event) => event.id === id);

function saveRoutine(form, values) {
  const id = form.dataset.id;
  const days = checkedDays(form);
  const steps = String(values.steps || "").split(/\r?\n/).map((step) => step.trim()).filter(Boolean);
  if (steps.length > 50 || steps.some((step) => step.length > 200)) throw new Error("Use at most 50 checklist steps, each at most 200 characters.");
  if (values.start === values.end) throw new Error("Start and end times must be different.");
  updatePlanner((data) => {
    const index = data.routines.findIndex((routine) => routine.id === id);
    if (id && index < 0) throw new Error("Routine not found. Refresh and try again.");
    const previous = data.routines[index];
    const routine = {
      id: previous?.id || crypto.randomUUID(), name: requireText(values.name, "Routine name", 200),
      start: values.start, end: values.end, days, steps,
      ...(values.colorId ? { colorId: values.colorId } : {}),
      progress: previous && JSON.stringify(previous.steps) === JSON.stringify(steps) ? previous.progress : null,
    };
    if (previous) data.routines[index] = routine;
    else data.routines.push(routine);
  });
}

async function saveFinanceItem(form, values, kind) {
  const label = kind === "category" ? "Category" : "Debt";
  const fields = { name: requireText(values.name, `${label} name`, 100) };
  for (const [key, name] of kind === "category" ? [["planned", "Planned amount"], ["actual", "Actual amount"]] : [["balance", "Debt balance"], ["minimum", "Minimum payment"], ["rate", "Interest rate"]]) {
    fields[key] = nonnegativeNumber(values[key], name);
  }
  if (kind === "category") Object.assign(fields, { dueDay: values.dueDay ? Number(values.dueDay) : undefined, autopay: values.autopay === "yes" });
  else Object.assign(fields, { type: values.type || undefined, account: values.account.trim() || undefined, dueDate: values.dueDate || undefined });
  const changed = kind === "category" && await saveReminder(form, values, fields);
  if (changed === undefined) return;
  updateFinances((data) => {
    const items = kind === "category" ? data.budget.categories : data.debts;
    if (!form.dataset.id) { items.push({ id: crypto.randomUUID(), ...fields }); return; }
    const item = items.find((entry) => entry.id === form.dataset.id);
    if (!item) throw new Error(`${label} not found.`);
    Object.assign(item, fields);
  });
  finishEditor();
  if (!changed) return;
  if (fields.reminder) {
    const { at } = nextReminder(fields, new Date());
    toast(`Next reminder ${monthDay(at)}, ${clock(at)}`);
  } else toast("Reminder turned off");
  await loadGoogle();
}

// Updates the calendar before the bill is saved, so the two can't disagree. Returns undefined if signed out meanwhile.
async function saveReminder(form, values, fields) {
  const client = state.google, dialog = $("#editor-dialog");
  const previous = state.finances.budget.categories.find((entry) => entry.id === form.dataset.id);
  const old = previous?.reminder;
  const wanted = fields.dueDay && values.reminder !== "";
  if (wanted && !values.reminderTime) throw new Error("Choose a time for the reminder.");
  // Google event ids allow only 0-9 and a-v, which a UUID without dashes satisfies.
  form.dataset.reminderId ||= crypto.randomUUID().replaceAll("-", "");
  fields.reminder = wanted ? { eventId: old?.eventId || form.dataset.reminderId, days: Number(values.reminder), time: values.reminderTime.slice(0, 5) } : undefined;
  dialog.inert = true;
  try {
    const eventId = await syncBillEvent(client, previous, fields, form.dataset.reminderId, new Date(), deviceTimeZone());
    if (state.google !== client) return undefined;
    if (eventId) fields.reminder.eventId = eventId;
    return Boolean(eventId || (old && !wanted));
  } catch (error) {
    if (error instanceof GoogleAuthorizationError) throw error;
    throw new Error(`The phone reminder could not be updated, so nothing was saved. Try saving again. ${error.message}`);
  } finally { dialog.inert = false; }
}

function addSets(form, values) {
  const [reps, weight, duration, count] = [values.reps, values.weight, values.duration, values.sets].map(optionalNumber);
  if (reps === null && weight === null && duration === null) throw new Error("Enter reps, weight, or a duration for the sets.");
  if (reps !== null && (!Number.isInteger(reps) || reps < 0 || reps > 1_000_000)) throw new Error("Reps must be a whole number from 0 to 1000000.");
  if (weight !== null && (!Number.isFinite(weight) || weight < 0 || weight > 1_000_000)) throw new Error("Weight must be from 0 to 1000000.");
  if (duration !== null && (!Number.isInteger(duration) || duration < 1 || duration > 1_000_000)) throw new Error("Duration must be a whole number from 1 to 1000000 seconds.");
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error("Sets must be a whole number from 1 to 100.");
  if (!["lb", "kg"].includes(values.unit)) throw new Error("Choose a weight unit.");
  const sets = Array.from({ length: count }, () => ({ id: crypto.randomUUID(), reps, weight, unit: values.unit, duration, notes: "" }));
  const { workout, exercise } = form.dataset;
  saveFitness({ type: "set-add-many", workoutId: workout, exerciseId: exercise, count, sets });
  // Keep an unsaved name or rest time while the set list redraws.
  const draft = $("#editor-body [data-form='fitness-exercise-edit']").elements;
  const { value: name } = draft.name, { value: rest } = draft.restSeconds;
  openFitness("exercise-edit", { workout, exercise });
  const redrawn = $("#editor-body [data-form='fitness-exercise-edit']").elements;
  redrawn.name.value = name;
  redrawn.restSeconds.value = rest;
}

function saveFitnessForm(form, values) {
  const type = form.dataset.form.slice("fitness-".length);
  const change = { type, workoutId: form.dataset.workout, exerciseId: form.dataset.exercise, setId: form.dataset.id };
  if (type === "workout-add") change.workout = { id: crypto.randomUUID(), name: requireText(values.name, "Workout name", 200), exercises: [] };
  else if (type === "workout-edit") change.name = requireText(values.name, "Workout name", 200);
  else if (type === "exercise-add" || type === "exercise-edit") {
    const restSeconds = values.restSeconds === "" ? NaN : Number(values.restSeconds);
    if (!Number.isInteger(restSeconds) || restSeconds < 0 || restSeconds > 3600) throw new Error("Rest must be a whole number from 0 to 3600 seconds.");
    const name = requireText(values.name, "Exercise name", 200);
    if (type === "exercise-add") change.exercise = { id: crypto.randomUUID(), name, restSeconds, sets: [] };
    else Object.assign(change, { name, restSeconds });
  } else if (type === "set-edit") {
    change.set = {
      id: form.dataset.id, reps: optionalNumber(values.reps), weight: optionalNumber(values.weight), unit: values.unit,
      duration: optionalNumber(values.duration), notes: String(values.notes || "").trim(),
    };
    if (change.set.reps === null && change.set.weight === null && change.set.duration === null && !change.set.notes) {
      throw new Error("Enter at least one measurement or note for the set.");
    }
  } else throw new Error("Unknown fitness form.");
  saveFitness(change);
  // A new exercise is only useful with sets, so continue straight to them.
  if (type === "exercise-add") openFitness("exercise-edit", { workout: change.workoutId, exercise: change.exercise.id });
  else finishEditor();
}

const forms = {
  "focus-start": (form, values) => {
    const settings = focusSettings({ ...values, sound: values.sound === "on" });
    const { list, id } = form.dataset;
    state.focus = { ...state.focus, ...settings };
    setFocus(startPhase({ listId: list, taskId: id }, "focus", settings.focus));
    openFocusTimer();
  },
  "fitness-session-start": (form, values) => {
    state.guidedWorkout = new GuidedWorkout(fitnessItems(form.dataset.workout).workout, values.mode, Date.now(),
      { setSeconds: values.mode === "timed" ? Number(values.setSeconds) : null });
    renderSession();
    $("#session-body button")?.focus();
    state.guidedTimer = setInterval(updateSessionClock, 250);
  },
  "habit-save": saveHabit,
  "habit-log": saveHabitLog,
  "habit-note": (form, values) => { updateHabits((data) => setNote(data, form.dataset.day, values.note)); finishEditor(); },
  "routine-add": (form, values) => { saveRoutine(form, values); finishEditor(); },
  "routine-edit": (form, values) => { saveRoutine(form, values); finishEditor(); },
  "routine-export": async (form, values) => {
    const routine = state.planner?.routines.find((item) => item.id === form.dataset.id);
    if (!routine) throw new Error("Routine not found. Refresh and try again.");
    const days = checkedDays(form), body = routineEvent({ ...routine, days }, values.startDate, deviceTimeZone());
    const first = parseDate(localDate(new Date(body.start.dateTime)));
    let second = addDays(first, 1);
    while (!days.includes(second.getDay())) second = addDays(second, 1);
    if (await createCalendarEvent(body, "Could not confirm the routine export. Check the calendar before trying again to avoid duplicates.",
      "The routine was exported, but the dashboard could not refresh. Do not export it again; refresh the page.")) toast(`Repeats ${days.length === 7 ? "every day" : `every week: ${dayText(days)}`}. Starts ${shortDate(first)}, then ${shortDate(second)}`);
  },
  "fitness-workout-schedule": async (form, values) => {
    const { workout } = fitnessItems(form.dataset.workout);
    const body = { summary: `Workout: ${workout.name}`, ...eventTimes(localDateTimeOffset(values.start), localDateTimeOffset(values.end), false) };
    if (await createCalendarEvent(body, "Could not confirm the workout was added. Check the calendar before trying again.",
      "The workout was added to the calendar, but the dashboard could not refresh. Do not schedule it again; refresh the page.")) toast("Workout added to calendar");
  },
  "fitness-set-add-many": addSets,
  "finance-budget": (form, values) => {
    updateFinances((data) => {
      data.budget.month = requireText(values.month, "Budget month", 7);
      data.budget.income = nonnegativeNumber(values.income, "Monthly income");
    });
    finishEditor();
  },
  "finance-cash": (form, values) => {
    const cash = nonnegativeNumber(values.cash, "Cash on hand");
    updateFinances((data) => { data.cash = cash; });
    finishEditor();
  },
  "finance-once": saveOneTimeBill,
  "finance-category": (form, values) => saveFinanceItem(form, values, "category"),
  "letter-save": saveLetter,
  "finance-debt": (form, values) => saveFinanceItem(form, values, "debt"),
  "plan-add": (form, values) => {
    const text = planText(values.text);
    updateFinances((data) => { data.planText = formatPlan(addPlanItem(parsePlan(fiveYearPlanText(data)), { text }, values.year)); });
    const live = $("#finances-content [data-form='plan-add']");
    if (live) live.elements.text.value = "";
  },
  "plan-edit": (form, values) => {
    const text = planText(values.text), index = Number(form.dataset.index);
    updateFinances((data) => {
      const { lines, line, year } = planItem(data, index);
      const changed = { ...line, text };
      data.planText = formatPlan(year === values.year ? lines.with(index, changed) : addPlanItem(lines.toSpliced(index, 1), changed, values.year));
    });
    finishEditor();
  },
  "calendar-date": async (form, values) => {
    const selected = parseDate(values.date);
    $("#editor-dialog").close();
    await moveCalendar({ selected });
  },
  "task-create": async (form, values) => {
    const client = state.google;
    await client.task("create", values.list, undefined, taskBody(values));
    if (state.google !== client) return;
    // Clear the live fields, unless something new was typed while saving.
    for (const { elements } of document.querySelectorAll("[data-form='task-create']")) {
      if (elements.title.value === values.title) { elements.title.value = ""; elements.due.value = elements.due.defaultValue; }
    }
    await loadGoogle();
  },
  "task-edit": saveTask,
  "event-create": saveEvent,
  "event-edit": saveEvent,
  "recipe-add": async (form, values) => {
    await saveFood({ type: "recipe-add", recipe: savedRecipe(values, crypto.randomUUID(), importedAttribution.get(form)) });
    finishEditor();
  },
  "recipe-edit": async (form, values) => {
    const expected = findRecipe(form.dataset.id);
    await saveFood({ type: "recipe-edit", id: expected.id, expected, recipe: savedRecipe(values, expected.id) });
    finishEditor();
  },
  "meal-week": async (form) => {
    const before = state.food.shopping;
    const meals = [...form.querySelectorAll("select[name]")].filter((select) => select.value !== select.dataset.expected).map((select) => {
      const [slot, day] = select.name.split(":");
      return { day, slot, recipeId: select.value || null, expected: select.dataset.expected || null };
    });
    if (meals.length) await saveFood({ type: "meal-week", meals });
    finishEditor();
    const note = shoppingNote(before);
    if (meals.length) toast(`Week saved${note && `, ${note}`}`);
  },
  "meal-day": async (form, values) => {
    const { day } = form.dataset, before = state.food.shopping;
    await saveFood({ type: "meal-day", day, meals: SLOTS.map((slot) => ({ slot, recipeId: values[slot] || null, expected: mealAt(day, slot) })) });
    finishEditor();
    const note = shoppingNote(before);
    if (note) toast(note[0].toUpperCase() + note.slice(1));
  },
  "shopping-add": async (form, values) => {
    const name = requireText(values.name, "Shopping item", 500);
    form.reset();
    try { await saveFood({ type: "shopping-add", item: { id: crypto.randomUUID(), name, source: "", checked: false } }); } catch (error) {
      if (form.isConnected) form.elements.name.value = values.name;
      throw error;
    }
  },
  "shopping-edit": async (form, values) => {
    const expected = findShopping(form.dataset.id);
    await saveFood({ type: "shopping-edit", id: expected.id, expected, name: requireText(values.name, "Shopping item", 500) });
    finishEditor();
  },
};

// Ingredients already on the list only have their amounts raised.
function shoppingNote(before) {
  const now = state.food.shopping, added = now.length - before.length;
  return added > 0 ? `${plural(added, "ingredient")} added to shopping` : now.some((item, index) => item.name !== before[index]?.name) ? "shopping amounts updated" : "";
}

const planText = (value) => requireText(String(value || "").replace(/\s+/g, " "), "Goal", 1000);
const taskBody = (values) => ({ title: requireText(values.title, "Task title", 1024), due: values.due ? `${localDate(parseDate(values.due))}T00:00:00.000Z` : null });

function findShopping(id) {
  const item = state.food?.shopping.find((entry) => entry.id === id);
  if (!item) throw new Error("Shopping item not found. Refresh food data.");
  return item;
}

async function handleSubmit(form) {
  const action = form.dataset.form;
  await settle(action);
  if (!state.google) return;
  const values = Object.fromEntries(new FormData(form).entries());
  if (forms[action]) await forms[action](form, values);
  else if (action.startsWith("fitness-")) saveFitnessForm(form, values);
  else throw new Error("Unknown form.");
}

// ---------- Buttons ----------

function exportPending(store) {
  const { name, pending, prefix } = STORES[store];
  if (!state[pending]) throw new Error(`There are no pending ${name.toLowerCase()} changes to export.`);
  const url = URL.createObjectURL(new Blob([JSON.stringify(state[pending].data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `jayvis-pending-${prefix}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function discardPending(store, key, data, load) {
  const { name, pending } = STORES[store];
  if (!state[pending]) throw new Error("There are no pending changes to discard.");
  if (!await ask(`Discard unsynced ${name.toLowerCase()} changes?`, { detail: "Export them first if you need a copy.", confirm: "Discard" })) return;
  await settle(`${STORES[store].prefix}-discard`);
  if (!state[pending]) return;
  if (localStorage.getItem(state[key]) !== JSON.stringify(state[pending])) throw new Error("Changes in another tab differ from this page. Reload before discarding.");
  localStorage.removeItem(state[key]);
  state[pending] = null;
  state[data] = null;
  await load({ force: true });
}

async function deleteEvent(id) {
  const event = findEvent(id) || state.calendarSelection.get(id);
  if (!event) throw new Error("The event is no longer available. Refresh the calendar and try again.");
  if (!await ask(`Delete "${event.summary || "Untitled event"}"?`, { detail: event.recurringEventId ? "Only this occurrence will be deleted." : "" })) return;
  const client = state.google;
  if (!client) return;
  await client.event("delete", id);
  if (state.google !== client) return;
  state.calendarSelection.delete(id);
  $("#editor-dialog").close();
  toast("Event deleted");
  await loadGoogle();
}

async function deleteRecurring(scope) {
  if (state.calendarDeleting) return;
  const selected = [...state.calendarSelection.values()].filter((event) => event.recurringEventId);
  const targets = recurringDeletionTargets(selected, scope);
  const confirmed = scope === "series"
    ? await ask(`Delete ${targets.length === 1 ? "this entire series" : `${targets.length} entire series`}?`, { detail: "Removes all past and future occurrences, including edited ones. One-time events and routines are kept.", confirm: "Delete series" })
    : await ask(`Delete ${plural(targets.length, "selected occurrence")}?`, { detail: "One-time events, other occurrences and routines are kept." });
  const client = state.google;
  if (!confirmed || !client) return;
  state.calendarDeleting = true;
  renderCalendar();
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
      if (error instanceof GoogleAuthorizationError) { error.calendarDeletionInterrupted = true; throw error; }
      deletionError = error;
    }
    if (state.google !== client) return;
    try { await loadGoogle(); } catch (error) {
      if (error instanceof GoogleAuthorizationError) { error.calendarDeletionInterrupted = true; throw error; }
      throw new Error(`${deletionError ? `${deletionError.message} ` : `${completed} ${scope} deleted. `}Calendar refresh failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (deletionError) throw deletionError;
    if (state.google === client) toast(scope === "series" ? "Series deleted" : `${plural(completed, "occurrence")} deleted`);
  } finally {
    if (state.google === client) {
      state.calendarDeleting = false;
      if (!state.calendarSelection.size) state.calendarSelecting = false;
      renderCalendar();
    }
  }
}

// The reminder goes first: if that fails the task is still there to try again.
async function deleteTask(client, listId, taskId) {
  const eventId = taskEventId(taskId);
  if (state.taskReminders.has(eventId)) await removeReminder(client, eventId);
  if (state.google === client) await client.task("delete", listId, taskId, null);
}

async function clearTasks(tasks) {
  const client = state.google, cleared = [];
  if (!client) return;
  let failure = null;
  for (const { list, task } of tasks) {
    try { await deleteTask(client, list.id, task.id); } catch (error) {
      if (error instanceof GoogleAuthorizationError) throw error;
      failure = error;
      break;
    }
    if (state.google !== client) return;
    cleared.push(taskKey(list.id, task.id));
  }
  // Cleared tasks shouldn't linger in the top three as unavailable.
  const gone = (ref) => cleared.includes(taskKey(ref.listId, ref.taskId));
  if (todaysPriorities().some(gone)) {
    await settle("priority-remove");
    updatePlanner((data) => { data.daily.tasks = data.daily.tasks.filter((ref) => !gone(ref)); });
  }
  await loadGoogle();
  if (failure) throw new Error(`${cleared.length} of ${tasks.length} completed tasks cleared. ${failure.message}`);
  if (state.google === client) toast(`${plural(cleared.length, "completed task")} cleared`);
}

async function updateSelectedTasks(deleting) {
  const selected = [...state.taskSelection].map((key) => JSON.parse(key));
  if (!selected.length) throw new Error("Select at least one task.");
  if (deleting && !await ask(`Delete ${plural(selected.length, "task")}?`, { detail: "Tasks assigned from Docs or Chat may also be deleted there." })) return;
  const client = state.google;
  if (!client) return;
  let updated = 0;
  try {
    for (const [listId, id] of selected) {
      if (deleting) await deleteTask(client, listId, id);
      else await client.task("complete", listId, id, { status: "completed" });
      if (state.google !== client) return;
      state.taskSelection.delete(taskKey(listId, id));
      updated++;
    }
  } catch (error) {
    if (error instanceof GoogleAuthorizationError) throw error;
    await loadGoogle();
    throw new Error(`${updated} of ${selected.length} tasks updated. ${error.message}`);
  }
  state.taskSelecting = false;
  toast(`${plural(updated, "task")} ${deleting ? "deleted" : "completed"}`);
  await loadGoogle();
}

async function importIntoForm(button) {
  const form = button.closest("form"), repo = state.foodRepo, fields = form.elements;
  if ([fields.name, fields.ingredients, fields.instructions].some((field) => field.value.trim()) &&
      !await ask("Replace what you've entered?", { detail: "The imported recipe will overwrite the name, ingredients and instructions.", confirm: "Replace", danger: false })) return;
  form.inert = true;
  try {
    const recipe = await importRecipe(fields.sourceUrl.value.trim());
    if (state.foodRepo !== repo || !form.isConnected) return;
    fields.name.value = recipe.name;
    fields.ingredients.value = recipe.ingredients;
    fields.instructions.value = recipe.instructions;
    importedAttribution.set(form, recipe.attribution);
    form.querySelector(".import-attribution").innerHTML = attributionMarkup(recipe.attribution);
  } catch (error) {
    if (state.foodRepo === repo && form.isConnected) throw error;
  } finally { form.inert = false; }
}

async function sessionStep(action) {
  const session = state.guidedWorkout;
  if (!session) throw new Error("The workout session is no longer active.");
  const now = Date.now(), { phase, index } = session;
  session.sync(now);
  if (session.phase === phase && session.index === index) {
    if (action === "fitness-session-finish-set") session.finishSet(now);
    else if (action === "fitness-session-skip-rest") session.skipRest(now);
    else if (action === "fitness-session-next") session.startNext(now);
    else if (session.paused) session.resume(now);
    else session.pause(now);
  }
  renderSession(now);
  $(action === "fitness-session-pause" && session.phase !== "complete" ? "#session-body [data-action='fitness-session-pause']" : "#session-body button")?.focus();
  if (session.phase === "complete") stopSessionClock();
}

async function deleteFitness(type, { workout: workoutId, exercise: exerciseId, id: setId }) {
  const { workout, exercise } = fitnessItems(workoutId, exerciseId, setId);
  const [title, detail] = {
    "workout-delete": [`Delete "${workout.name}"?`, "Its exercises and sets go too. Calendar events are kept."],
    "exercise-delete": [`Delete "${exercise?.name}"?`, "Its sets go too."],
    "sets-clear": [`Clear all sets for "${exercise?.name}"?`, ""],
    "set-delete": ["Delete this set?", ""],
  }[type];
  if (!await ask(title, { detail, confirm: type === "sets-clear" ? "Clear" : "Delete" }) || !state.google) return;
  await settle("fitness-delete");
  saveFitness({ type, workoutId, exerciseId, setId });
  if (type === "sets-clear") openFitness("exercise-edit", { workout: workoutId, exercise: exerciseId });
  else finishEditor();
}

async function deleteFinance(kind, id) {
  const items = (data) => kind === "category" ? data.budget.categories : data.debts;
  const item = items(state.finances).find((entry) => entry.id === id);
  if (!item) throw new Error("That item was not found. Refresh finances.");
  const client = state.google;
  if (!await ask(`Delete "${item.name}"?`, { detail: item.reminder ? "Its phone reminder goes too." : item.letters?.length ? "Its scanned letters stay in Google Drive." : "" }) || !client || state.google !== client) return;
  if (item.reminder) {
    await removeReminder(client, item.reminder.eventId);
    if (state.google !== client) return;
  }
  updateFinances((data) => { const list = items(data), index = list.findIndex((entry) => entry.id === id); if (index >= 0) list.splice(index, 1); });
  finishEditor();
  if (item.reminder) await loadGoogle();
}

function setTheme(theme) {
  localStorage.setItem(THEME_KEY, theme);
  applyTheme(theme);
  if ($("#settings-dialog").open) renderSettings();
}

function changeWeek(week) { state.week = week; renderFood(); }

const handlers = {
  "test-mode": connectTesting,
  "theme-toggle": () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"),
  "theme-set": ({ value }) => setTheme(value),
  "google-refresh": refreshGoogle,
  "google-reconnect": () => signIn(state.account),
  "google-switch": () => signIn(null),
  "google-disconnect": async () => {
    if (state.calendarDeleting) throw new Error("Wait for calendar deletion to finish before signing out.");
    if (hasUnsaved() && !await ask("Discard unsaved changes and sign out?", { confirm: "Sign out" })) return;
    const { testing } = state;
    disconnectGoogle();
    notice(testing ? "Exited testing mode. Test data remains in this browser." : "Signed out. Revoke access in your Google account if desired.");
  },
  "go": ({ view }) => { $("#editor-dialog").close(); location.hash = view; },
  "more-open": () => {
    $("#more-title").textContent = "More";
    $("#more-body").innerHTML = `<ul class="rows">${["routines", "finances", "fitness"].map((id) => `<li><a class="pick" href="#${id}">${icon(id)}<span class="row-main">${VIEWS[id]}</span></a></li>`).join("")}</ul>`;
    $("#more-dialog").showModal();
    $("#more-body a").focus();
  },
  "settings-open": () => { clearDialogError($("#settings-dialog")); renderSettings(); $("#settings-dialog").showModal(); },
  "card-toggle": ({ id }) => saveCards(state.cards.map((item) => item.id === id ? { ...item, visible: !item.visible } : item)),
  "card-up": ({ id }) => saveCards(moveCard(state.cards, id, -1)),
  "card-down": ({ id }) => saveCards(moveCard(state.cards, id, 1)),
  "session-close": () => $("#session-dialog").close(),

  "priority-pick": openPriorityPicker,
  "priority-add": ({ list, id }) => {
    const { task } = findTask({ listId: list, taskId: id });
    if (!task || task.status === "completed") throw new Error("Choose an open task.");
    const chosen = todaysPriorities();
    if (chosen.length >= 3) throw new Error("You can choose up to three priorities per day.");
    updatePlanner((data) => { data.daily = { date: localDate(today()), tasks: [...chosen, { listId: list, taskId: id }] }; });
    finishEditor();
  },
  "priority-up": ({ list, id }) => updatePlanner((data) => {
    const tasks = todaysPriorities(), index = tasks.findIndex((ref) => ref.listId === list && ref.taskId === id);
    if (index > 0) data.daily = { date: localDate(today()), tasks: tasks.toSpliced(index - 1, 2, tasks[index], tasks[index - 1]) };
  }),
  "priority-remove": ({ list, id }) => updatePlanner((data) => {
    data.daily = { date: localDate(today()), tasks: todaysPriorities().filter((ref) => ref.listId !== list || ref.taskId !== id) };
  }),

  "task-toggle": ({ list, id }) => {
    const { task } = findTask({ listId: list, taskId: id });
    if (!task) throw new Error("This task is no longer available. Remove it from your top three.");
    return setTaskDone(list, id, task.status !== "completed");
  },
  "focus-open": ({ list, id }) => openFocus(list, id),
  "focus-view": () => state.focus?.session && openFocusTimer(),
  "focus-pause": () => state.focus?.session && setFocus(togglePause(state.focus.session)),
  "focus-rest": () => nextPhase("rest", state.focus.rest),
  "focus-again": () => nextPhase("focus", state.focus.focus),
  "focus-stop": () => {
    const session = state.focus?.session;
    if (!session) return;
    setFocus(null);
    toast("Timer ended", { undo: () => { if (state.focus && !state.focus.session) setFocus(session); } });
  },
  "focus-done": () => {
    const { listId, taskId } = state.focus?.session ?? {};
    return taskId && setTaskDone(listId, taskId, true);
  },
  "task-edit": ({ list, id }) => openTask(list, id),
  "task-delete": async ({ list, id }) => {
    const { task } = findTask({ listId: list, taskId: id });
    if (!task) throw new Error("Task not found. Refresh and try again.");
    if (!await ask(`Delete "${task.title || "Untitled task"}"?`, { detail: task.assignmentInfo ? "This can also delete the original in Docs or Chat." : "" })) return;
    const client = state.google;
    if (!client) return;
    await deleteTask(client, list, id);
    if (state.google !== client) return;
    $("#editor-dialog").close();
    toast("Task deleted");
    await loadGoogle();
  },
  "task-list": ({ value }) => { state.taskList = value; renderTasks(); },
  "tasks-select": () => { state.taskSelecting = !state.taskSelecting; state.taskSelection.clear(); renderTasks(); },
  "task-select": ({ list, id }) => {
    const key = taskKey(list, id);
    if (!state.taskSelection.delete(key)) state.taskSelection.add(key);
    renderTasks();
  },
  "task-clear": async ({ list: listId, id }) => {
    const { list, task } = findTask({ listId, taskId: id });
    if (task?.status !== "completed") throw new Error("Task not found. Refresh and try again.");
    if (task.assignmentInfo && !await ask(`Clear "${task.title || "Untitled task"}"?`, { detail: "This can also delete the original in Docs or Chat.", confirm: "Clear" })) return;
    await clearTasks([{ list, task }]);
  },
  "tasks-clear": async () => {
    const tasks = state.lists.filter((list) => !state.taskList || list.id === state.taskList)
      .flatMap((list) => list.tasks.filter((task) => task.status === "completed").map((task) => ({ list, task })));
    if (!tasks.length) return;
    const assigned = tasks.some(({ task }) => task.assignmentInfo) ? " Tasks assigned from Docs or Chat may also be deleted there." : "";
    if (await ask(`Clear ${plural(tasks.length, "completed task")}?`, { detail: `They'll be permanently deleted from Google Tasks.${assigned}`, confirm: "Clear all" })) await clearTasks(tasks);
  },
  "tasks-complete-selected": () => updateSelectedTasks(false),
  "tasks-delete-selected": () => updateSelectedTasks(true),

  "event-add": ({ day }) => openEvent(day),
  "event-edit": ({ id }) => {
    const event = findEvent(id);
    if (!event) throw new Error("Event not found. Refresh the calendar and try again.");
    openEvent(null, event);
  },
  "event-delete": ({ id }) => deleteEvent(id),
  "calendar-delete-event": () => deleteEvent(state.calendarSelection.keys().next().value),
  "calendar-delete-occurrences": () => deleteRecurring("occurrences"),
  "calendar-delete-series": () => deleteRecurring("series"),
  "calendar-selecting": () => {
    if (state.calendarDeleting) return;
    state.calendarSelecting = !state.calendarSelecting;
    state.calendarSelection.clear();
    renderCalendar();
  },
  "calendar-select-event": ({ id }) => {
    if (state.calendarDeleting) return;
    if (!state.calendarSelection.delete(id)) {
      const event = findEvent(id);
      if (!event) throw new Error("Event not found. Refresh the calendar and try again.");
      state.calendarSelection.set(id, event);
    }
    renderCalendar();
  },
  "calendar-view": ({ value }) => moveCalendar({ view: value }),
  "calendar-today": () => moveCalendar({ selected: today() }),
  "calendar-previous": () => moveCalendar({ selected: calendarWindow(state.view, state.selected).previous }),
  "calendar-next": () => moveCalendar({ selected: calendarWindow(state.view, state.selected).next }),
  "calendar-jump": () => openEditor("calendar", "Go to date", `<form data-form="calendar-date"><label>Date <input name="date" type="date" value="${localDate(state.selected)}" required></label>${actions('<button type="submit" class="primary">Go</button>')}</form>`),

  "routine-add": () => { if (!state.planner) throw new Error("Routines are not ready. Refresh and try again."); openRoutine("add"); },
  "routine-edit": ({ id }) => openRoutine("edit", id),
  "routine-export": ({ id }) => openRoutine("export", id),
  "routine-step": ({ id, step }) => updatePlanner((data) => {
    const routine = data.routines.find((item) => item.id === id), index = Number(step);
    if (!routine || !Number.isInteger(index) || index < 0 || index >= routine.steps.length) throw new Error("Routine step not found.");
    const checked = routineProgress(routine);
    routine.progress = { date: localDate(today()), checked: checked.includes(index) ? checked.filter((item) => item !== index) : [...checked, index] };
  }),
  "routine-delete": async ({ id }) => {
    const routine = state.planner?.routines.find((item) => item.id === id);
    if (!routine) throw new Error("Routine not found.");
    if (!await ask(`Delete "${routine.name}"?`, { detail: "Calendar events you exported are kept." }) || !state.google) return;
    await settle("routine-delete");
    updatePlanner((data) => { data.routines = data.routines.filter((item) => item.id !== id); });
    finishEditor();
  },
  "routine-tab": ({ value }) => { state.routineTab = value; renderRoutines(); },

  "habit-select": ({ value }) => { state.habitId = value; renderRoutines(); },
  "habit-year": ({ offset }) => { state.habitYear = Math.min(today().getFullYear(), state.habitYear + Number(offset)); renderRoutines(); },
  "habit-log": ({ id, day }) => openHabitLog(id, day),
  "habit-note": ({ day }) => openHabitNote(day),
  "habit-rate": ({ id, day, value }) => {
    updateHabits((data) => { setEntry(data, id, day, { value }); setNote(data, day, typedNote(day)); });
    finishEditor();
  },
  "habit-clear": ({ id, day }) => {
    const entry = habitEntry(id, day);
    updateHabits((data) => { setEntry(data, id, day, null); setNote(data, day, typedNote(day)); });
    $("#editor-dialog").close();
    toast("Rating cleared", { undo: () => run(async () => { await settle("habit-log"); updateHabits((data) => setEntry(data, id, day, entry)); }) });
  },
  "habit-add": () => openHabit(),
  "habit-edit": ({ id }) => openHabit(id),
  "habit-level-add": () => {
    const list = $("#editor-body .levels"), { kind } = list.closest("form").dataset;
    if (list.children.length >= MAX_LEVELS) throw new Error(`Use at most ${MAX_LEVELS} levels.`);
    list.insertAdjacentHTML("beforeend", levelRow(kind, { color: list.lastElementChild?.querySelector("[name='color']").value ?? "#659fdc" }));
    list.lastElementChild.querySelector("input:not([type=color]):not([hidden])").focus();
  },
  "habit-level-remove": (data, button) => { button.closest("li").remove(); $("#editor-body [data-action='habit-level-add']").focus(); },
  "habit-delete": async ({ id }) => {
    const tracker = findTracker(id), logged = Object.keys(state.habits.entries[id] ?? {}).length;
    if (!await ask(`Delete "${tracker.name}"?`, { detail: logged ? `Its ${plural(logged, "logged day")} will be deleted too.` : "" }) || !state.google) return;
    await settle("habit-delete");
    updateHabits((data) => { data.trackers = data.trackers.filter((item) => item.id !== id); delete data.entries[id]; });
    finishEditor();
  },
  "habits-sync": syncHabits,
  "habits-refresh": () => loadHabits({ force: true }),
  "habits-export": () => exportPending("habits"),
  "habits-discard": () => discardPending("habits", "habitsKey", "habits", loadHabits),

  "planner-sync": syncPlanner,
  "planner-refresh": () => loadPlanner({ force: true }),
  "planner-export": () => exportPending("planner"),
  "planner-discard": () => discardPending("planner", "plannerKey", "planner", loadPlanner),

  "food-tab": ({ value }) => { state.foodTab = value; renderFood(); },
  "week-previous": () => changeWeek(addDays(state.week, -7)),
  "week-next": () => changeWeek(addDays(state.week, 7)),
  "week-today": () => changeWeek(monday(today())),
  "meal-edit": ({ day }) => openMeals(day),
  "meal-week": openMealWeek,
  "meal-slot": ({ value }, button) => {
    for (const tab of button.parentElement.children) tab.setAttribute("aria-pressed", tab === button);
    for (const panel of button.closest("form").querySelectorAll("[data-slot]")) panel.hidden = panel.dataset.slot !== value;
  },
  "recipe-add": () => { if (!state.food) throw new Error("Food data is not ready. Refresh and try again."); openRecipeForm(); },
  "recipe-open": ({ id }) => openRecipe(id),
  "recipe-edit": ({ id }) => openRecipeForm(findRecipe(id)),
  "recipe-import": (data, button) => importIntoForm(button),
  "recipe-random": () => {
    const { recipes } = state.food;
    const options = recipes.length > 1 ? recipes.filter((recipe) => recipe.id !== state.lastPick) : recipes;
    if (!options.length) return;
    state.lastPick = options[crypto.getRandomValues(new Uint32Array(1))[0] % options.length].id;
    openRecipe(state.lastPick, true);
  },
  "recipe-delete": async ({ id }) => {
    if (!await ask(`Delete "${findRecipe(id).name}"?`, { detail: "It will be removed from planned meals. Shopping items are kept." }) || !state.google) return;
    await settle("recipe-delete");
    await saveFood({ type: "recipe-delete", id, expected: findRecipe(id), expectedMeals: state.food.meals.filter((meal) => meal.recipeId === id) });
    finishEditor();
  },
  "shopping-check": ({ id }) => saveFood({ type: "shopping-check", id, expected: findShopping(id) }),
  "shopping-edit": ({ id }) => {
    const item = findShopping(id);
    openEditor("food", "Edit item", `<form data-form="shopping-edit" data-id="${esc(id)}"><label>Item <input type="text" name="name" maxlength="500" value="${esc(item.name)}" required></label>${actions(saveButton())}</form>`);
  },
  "shopping-delete": async ({ id }) => {
    const item = findShopping(id);
    await saveFood({ type: "shopping-delete", id, expected: item });
    toast(`Removed "${item.name}"`, { undo: () => run(async () => { await settle("shopping-add"); await saveFood({ type: "shopping-add", item }); }) });
  },
  "food-sync": syncFood,
  "food-refresh": () => loadFood({ force: true }),
  "food-export": () => exportPending("food"),
  "food-discard": () => discardPending("food", "foodKey", "food", loadFood),

  "finance-tab": ({ value }) => { state.financeTab = value; renderFinances(); },
  "finance-cash": () => openFinance("cash"),
  "finance-income": () => openFinance("income"),
  "finance-paid": ({ kind, id }) => updateFinances((data) => {
    const item = (kind === "category" ? data.budget.categories : data.debts).find((entry) => entry.id === id);
    if (!item) throw new Error("That item was not found. Refresh finances.");
    togglePaid(item, today());
  }),
  "finance-once-add": () => openOneTimeBill(),
  "finance-once-edit": ({ id }) => openOneTimeBill(id),
  "finance-once-paid": ({ id }) => updateFinances((data) => {
    const bill = findOneTimeBill(data, id);
    if (bill.paidOn) delete bill.paidOn;
    else bill.paidOn = localDate(today());
  }),
  "finance-once-delete": async ({ id }) => {
    const { name } = findOneTimeBill(state.finances, id);
    if (!await ask(`Delete "${name}"?`) || !state.google) return;
    updateFinances((data) => { data.bills = data.bills.filter((item) => item.id !== id); });
    finishEditor();
  },
  "finance-bill-add": () => openFinance("category", "", true),
  "finance-category-add": () => openFinance("category"),
  "finance-category-edit": ({ id }) => openFinance("category", id),
  "finance-category-delete": ({ id }) => deleteFinance("category", id),
  "letters-add": () => $("#letter-files").click(),
  "letter-retry": () => {
    const job = state.letterJob;
    if (!job) return undefined;
    job.index -= 1;
    return nextLetter(job);
  },
  "letter-skip": () => state.letterJob && nextLetter(state.letterJob),
  "letter-delete": ({ debt, id }) => deleteLetter(debt, id),
  "finance-debt-add": () => openFinance("debt"),
  "finance-debt-edit": ({ id }) => openFinance("debt", id),
  "finance-debt-delete": ({ id }) => deleteFinance("debt", id),
  "plan-toggle": ({ index }) => updateFinances((data) => {
    const { lines, line } = planItem(data, index);
    data.planText = formatPlan(lines.with(Number(index), { ...line, done: !line.done }));
  }),
  "plan-edit": ({ index }) => openPlanItem(index),
  "plan-delete": async ({ index }) => {
    if (!await ask("Delete this goal?") || !state.google) return;
    updateFinances((data) => { data.planText = formatPlan(planItem(data, index).lines.toSpliced(Number(index), 1)); });
    finishEditor();
  },
  "finance-sync": syncFinances,
  "finance-refresh": () => loadFinances({ force: true }),

  "fitness-sync": syncFitness,
  "fitness-refresh": () => loadFitness({ force: true }),
  "fitness-export": () => exportPending("fitness"),
  "fitness-discard": () => discardPending("fitness", "fitnessKey", "fitness", loadFitness),
  "fitness-session-open": ({ workout }) => openSession(workout),
};
for (const action of ["fitness-session-finish-set", "fitness-session-skip-rest", "fitness-session-next", "fitness-session-pause"]) handlers[action] = () => sessionStep(action);
for (const type of ["workout-add", "workout-edit", "workout-schedule", "exercise-add", "exercise-edit", "set-edit"]) handlers[`fitness-${type}`] = (data) => openFitness(type, data);
for (const type of ["workout-delete", "exercise-delete", "set-delete", "sets-clear"]) handlers[`fitness-${type}`] = (data) => deleteFitness(type, data);

// ---------- Listeners ----------

async function guard(element, work) {
  if (element.getAttribute("aria-busy") === "true") return;
  element.setAttribute("aria-busy", "true");
  clearDialogError(element.closest("dialog"));
  try { await work(); } catch (error) { fail(error); } finally { element.removeAttribute("aria-busy"); }
}

document.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.dataset.form) return;
  event.preventDefault();
  guard(form, () => handleSubmit(form));
});
document.addEventListener("click", (event) => {
  const answer = event.target.closest("[data-confirm]");
  if (answer) { $("#confirm-dialog").close(answer.dataset.confirm); return; }
  const close = event.target.closest("[data-close]");
  if (close) { requestClose(close.closest("dialog")); return; }
  if (event.target.closest("#more-dialog a")) $("#more-dialog").close();
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const { action } = button.dataset;
  guard(button, async () => {
    if (!handlers[action]) throw new Error("Unknown action.");
    await settle(action);
    await handlers[action](button.dataset, button);
  });
});
for (const dialog of document.querySelectorAll("dialog")) {
  if (dialog.id !== "confirm-dialog") {
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); requestClose(dialog); });
    dialog.addEventListener("pointerdown", (event) => { if (event.target === dialog) requestClose(dialog); });
  }
}
installPicker();
$("#letter-files").addEventListener("change", (event) => {
  const files = [...event.target.files];
  event.target.value = "";
  run(() => startLetters(files));
});
$("#editor-dialog").addEventListener("close", () => {
  const key = state.openerKey, job = state.letterJob;
  if (job) {
    state.letterJob = null;
    revokeScan(job);
    if (state.google) toast(`${plural(job.files.length - job.index, "letter")} not added`);
  }
  Object.assign(state, { editor: null, afterEditor: null, openerKey: null });
  $("#editor-body").replaceChildren();
  // The button that opened the editor may have been redrawn while it was open.
  if (key !== null && (document.activeElement === document.body || !document.activeElement)) {
    ([...document.querySelectorAll("[data-key]")].find((element) => element.dataset.key === key && element.checkVisibility()) || $("#main")).focus({ preventScroll: true });
  }
});
$("#session-dialog").addEventListener("close", () => { stopSessionClock(); state.guidedWorkout = null; $("#session-body").replaceChildren(); });

$("#editor-body").addEventListener("change", (event) => {
  const { target } = event, form = target.closest("form"), week = target.closest(".week-meals");
  if (form?.dataset.form === "letter-save" && target.name === "debt") {
    const { type, account } = state.finances.debts.find((debt) => debt.id === target.value) ?? {};
    if (type) form.elements.type.value = type;
    if (account) form.elements.account.value = account;
    return;
  }
  if (week) {
    const everyDay = week.querySelector("[data-every-day]");
    if (target === everyDay) for (const select of week.querySelectorAll("select[name]")) select.value = target.value === "none" ? "" : target.value;
    else everyDay.value = "";
    return;
  }
  if (form?.dataset.form === "habit-save" && target.name === "kind") {
    form.dataset.kind = target.value;
    form.querySelector("[data-unit]").hidden = target.value !== "number";
    form.querySelector("[data-level-hint]").textContent = levelHint(target.value);
    form.querySelector(".levels").innerHTML = starterLevels(target.value).map((level) => levelRow(target.value, level)).join("");
    return;
  }
  if (!form?.elements.start || !form.elements.end) return;
  const { start, end } = form.elements;
  if (target.name === "allDay") {
    const [first, last] = [start.value, end.value], begins = first.slice(0, 10), ends = last.slice(0, 10) || begins;
    for (const input of [start, end]) { input.type = target.checked ? "date" : "datetime-local"; if (!target.checked) input.step = "any"; else input.removeAttribute("step"); }
    start.value = target.checked ? begins : `${begins}T09:00`;
    end.value = target.checked ? ends : `${ends}T10:00`;
    form.dataset.start = start.value;
  } else if (target === start && form.dataset.start && start.value && end.value && start.type !== "time") {
    // Moving the start keeps the event's length.
    const parse = (value) => new Date(value.length === 10 ? `${value}T00:00` : value);
    const moved = new Date(parse(end.value).getTime() + (parse(start.value) - parse(form.dataset.start)));
    if (!Number.isNaN(moved.valueOf())) end.value = start.type === "date" ? localDate(moved) : localDateTimeInput(moved);
    form.dataset.start = start.value;
  }
});
// Arrow keys move around the year, skipping gaps at the end of short months.
$("#main").addEventListener("keydown", (event) => {
  const cell = event.target.closest(".year-day"), step = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
  if (!cell || !step) return;
  event.preventDefault();
  const [year, month, day] = cell.dataset.day.split("-").map(Number), to = month - 1 + step[0];
  if (to < 0 || to > 11) return;
  const date = step[0] ? new Date(year, to, Math.min(day, daysInMonth(year, to))) : new Date(year, to, day + step[1]);
  const next = cell.parentElement.querySelector(`[data-day="${localDate(date)}"]:not(:disabled)`);
  if (!next) return;
  cell.tabIndex = -1;
  next.tabIndex = 0;
  next.focus();
});
$("#main").addEventListener("contextmenu", (event) => {
  const day = event.target.closest("[data-calendar-day]");
  if (!day || event.target.closest("li")) return;
  event.preventDefault();
  openEvent(day.dataset.calendarDay);
});
window.addEventListener("beforeunload", (event) => { if (state.google && hasUnsaved()) event.preventDefault(); });
window.addEventListener("hashchange", () => { if (Object.hasOwn(VIEWS, location.hash.slice(1)) || !location.hash) showView(); });
$(".skip-link").addEventListener("click", (event) => { event.preventDefault(); $("#main").focus(); });

function signIn(account) {
  const reconnecting = state.google, buttons = () => document.querySelectorAll("#google-connect button, #test-mode-button, [data-action='google-switch'], [data-action='google-reconnect']");
  const setDisabled = (disabled) => { for (const button of buttons()) button.disabled = disabled; };
  setDisabled(true);
  try {
    const oauth = globalThis.google?.accounts?.oauth2;
    if (!oauth) throw new Error("Google sign-in did not load. Check your connection and reload.");
    oauth.initTokenClient({
      client_id: CLIENT_ID, ...signInOptions(account),
      callback: (response) => run(async () => {
        try { await finishSignIn(response, reconnecting, () => setDisabled(false)); } finally { setDisabled(false); }
      }),
      error_callback: () => { setDisabled(false); fail(new Error("Google sign-in was interrupted or blocked.")); },
    }).requestAccessToken();
  } catch (error) { setDisabled(false); fail(error); }
}

async function finishSignIn(response, reconnecting, done) {
  const { hasGrantedAllScopes } = globalThis.google.accounts.oauth2;
  if (response.error || !response.access_token || !Number.isFinite(Number(response.expires_in)) || Number(response.expires_in) <= 0 || !hasGrantedAllScopes(response, ...SCOPES)) throw new Error("Google did not grant all required permissions.");
  const expiresAt = Date.now() + Number(response.expires_in) * 1000;
  let user;
  try { ({ user } = await new GoogleClient(response.access_token, Number(response.expires_in)).request(ABOUT)); } catch {
    throw new Error("Google sign-in could not be checked. Try again.");
  }
  // Signed out, or signed in another way, while Google's window was open.
  if (state.google !== reconnecting) return;
  if (!user?.permissionId) throw new Error("Google Drive did not identify this account, so sync is unavailable.");
  if (state.account && user.permissionId !== state.account.id) {
    throw new Error(`That's a different Google account. Reconnect with ${state.account.email || "the same one"}, or sign out to switch.`);
  }
  const account = { id: user.permissionId, email: user.emailAddress ?? "", letters: hasGrantedAllScopes(response, LETTERS_SCOPE) };
  const session = { token: response.access_token, expiresAt, account: account.id };
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  sessionStorage.removeItem(SESSION_KEY);
  done();
  if (!reconnecting) { await connectGoogle(session.token, expiresAt); return; }
  state.account = account;
  await resumeGoogle(session);
}

$("#google-connect").addEventListener("submit", (event) => {
  event.preventDefault();
  signIn(readAccount(localStorage));
});

window.addEventListener("storage", (event) => {
  if (event.storageArea !== localStorage || (event.key !== SESSION_KEY && event.key !== null) || !state.google || state.testing) return;
  const session = event.key === null ? null : sessionFor(event.newValue, state.account);
  if (session) { run(() => resumeGoogle(session)); return; }
  // The session only ran out; signing out removes the account too.
  if (event.newValue === null && readAccount(localStorage)) return;
  const dirty = hasUnsaved(), calendarInterrupted = state.calendarDeleting;
  disconnectGoogle(false);
  notice("Google session changed in another tab. Reload to reconnect." +
    (dirty ? " Unsaved form changes were discarded." : "") +
    (calendarInterrupted ? " Calendar deletion may be incomplete; check the calendar before retrying." : ""), true);
});

window.addEventListener("storage", (event) => {
  if (event.storageArea !== localStorage || !state.focusKey || event.key !== state.focusKey) return;
  state.focus = readFocus(event.newValue);
  setFocus(state.focus.session, { silent: true });
});
setInterval(focusTick, 250);

// ---------- Background refresh ----------

function refreshDay() {
  if (!state.google) return;
  const day = localDate(today());
  if (state.day === day) { if (state.googleReady) renderToday(); return; }
  state.day = day;
  state.todayEvents = [];
  state.tomorrowEvents = [];
  renderTasks();
  renderCalendar();
  renderPlanner();
  renderFinances();
  if (!state.expired) run(loadGoogle);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshDay(); });

function syncStores() {
  for (const [store, repo, key, sync, load] of [
    ["planner", "plannerRepo", "plannerKey", syncPlanner, loadPlanner], ["habits", "habitsRepo", "habitsKey", syncHabits, loadHabits], ["food", "foodRepo", "foodKey", syncFood, () => loadFood({ quiet: true })],
    ["finances", "financeRepo", "financesKey", syncFinances, () => loadFinances({ quiet: true })], ["fitness", "fitnessRepo", "fitnessKey", syncFitness, loadFitness],
  ]) {
    if (!state[repo] || !state[key]) continue;
    const client = state.google;
    if (state[STORES[store].pending]) sync().catch((error) => { if (state.google === client) backgroundFail(store, error); });
    else if (!document.hidden && !editorOpen(store)) load().catch((error) => { if (state.google === client) backgroundFail(store, error); });
  }
}

setInterval(() => {
  if (!state.google) return;
  if (!document.hidden) refreshDay();
  if (!state.expired) syncStores();
}, 120000);

// ---------- Start ----------

for (const element of document.querySelectorAll("[data-preview-version]")) element.textContent = LOCAL_HOST ? versionText() : "";
$("#test-mode-button").hidden = !LOCAL_HOST;
try {
  renderLogin();
  const theme = localStorage.getItem(THEME_KEY);
  applyTheme(theme === "light" ? "light" : "dark");
  sessionStorage.removeItem("jarvis-github");
  const session = readGoogleSession(localStorage, sessionStorage);
  if (session) run(() => connectGoogle(session.token, session.expiresAt));
} catch (error) { fail(error); }
