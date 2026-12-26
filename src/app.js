import { DriveFoodRepository, validUrl } from "./food.js";
import { CLIENT_ID, GoogleAuthorizationError, GoogleClient, SCOPES, addDays, calendarWindow, eventTimes, groupEvents, localDate, monday, parseDate, suggestTask } from "./google.js";
import { importRecipe } from "./recipe-import.js";

const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const attr = esc;
const today = () => parseDate(localDate(new Date()));
const displayDate = (date) => date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const importedAttribution = new WeakMap();
const SESSION_KEY = "jarvis-google-session";
const state = {
  google: null, foodRepo: null, food: null, sha: null, foodBusy: false, foodDirty: false, expiryTimer: null,
  lists: [], events: [], todayEvents: [], view: "week", selected: today(), week: monday(today()), choice: null, foodFeedback: null,
};

function notice(message, error = false) {
  const element = $("#notice");
  element.textContent = message;
  element.classList.toggle("error", error);
  element.hidden = !message;
}

function fail(error) {
  if (error instanceof GoogleAuthorizationError) {
    if (error.client !== state.google) return;
    disconnectGoogle();
  }
  notice(error instanceof Error ? error.message : String(error), true);
}

function disconnectGoogle() {
  clearTimeout(state.expiryTimer);
  sessionStorage.removeItem(SESSION_KEY);
  state.google = null; state.foodRepo = null; state.food = null; state.sha = null;
  state.foodDirty = false; state.foodBusy = false; state.choice = null;
  state.foodFeedback = null;
  state.lists = []; state.events = []; state.todayEvents = [];
  $("#suggestion").textContent = "Connect Google to see tasks.";
  $("#agenda").textContent = "Connect Google to see events.";
  $("#task-content").textContent = "Connect Google to see tasks.";
  $("#calendar-content").textContent = "Connect Google to see events.";
  $("#food-content").textContent = "Loading food data...";
  $("#food-content").inert = false;
  $("#food-status").textContent = "Loading food data...";
  $("#dashboard").hidden = true;
  $("#login").hidden = false;
}

async function connectGoogle(token, expiresAt) {
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) throw new Error("Google authorization expired. Connect Google again.");
  state.google = new GoogleClient(token, remaining / 1000);
  state.foodRepo = new DriveFoodRepository(state.google);
  state.expiryTimer = setTimeout(() => {
    const dirty = state.foodDirty;
    try {
      disconnectGoogle();
      notice(dirty ? "Google authorization expired. Unsaved food form changes were discarded; connect again." : "Google authorization expired. Connect again.", true);
    } catch (error) { fail(error); }
  }, remaining);
  $("#login").hidden = true;
  $("#dashboard").hidden = false;
  notice("Google connected.");
  await Promise.all([loadGoogle(), loadFood()]);
}

function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function requireText(value, label, max) {
  const result = String(value || "").trim();
  if (!result || result.length > max) throw new Error(`${label} is required and must be at most ${max} characters.`);
  return result;
}

function eventDisplay(event) {
  return event.start.date ? `${event.start.date} (all day)` : new Date(event.start.dateTime).toLocaleString();
}

function renderOverview() {
  const suggestion = suggestTask(state.lists);
  $("#suggestion").innerHTML = suggestion
    ? `<strong>${esc(suggestion.title)}</strong><p>${esc(suggestion.list)} · ${suggestion.reason ? `${esc(suggestion.reason)}: ${esc(suggestion.date)}` : "First open task; no dated tasks available."}</p><p class="small">Based on task dates and list order, not availability or priorities.</p>`
    : "No open tasks to suggest.";
  $("#agenda").innerHTML = state.todayEvents.length
    ? `<ul class="agenda-list">${state.todayEvents.map((event) => `<li><strong>${esc(event.summary || "Untitled event")}</strong><small>${esc(eventDisplay(event))} · ${event.recurringEventId ? "Recurring" : "Not recurring"}</small></li>`).join("")}</ul>`
    : "No events today.";
}

function taskMarkup(list, task) {
  const complete = task.status === "completed";
  const ids = `data-list="${attr(list.id)}" data-id="${attr(task.id)}"`;
  return `<li><strong>${esc(task.title || "Untitled task")}</strong>
    ${complete ? '<span class="small"> · Completed</span>' : ""}
    <br><span class="muted small">Recurrence unavailable from Google Tasks</span>
    ${task.due ? `<br><span class="muted small">Scheduled · ${esc(task.due.slice(0, 10))}</span>` : ""}
    ${task.assignmentInfo ? '<br><span class="muted small">Assigned task: deleting it can also delete the original in Docs or Chat.</span>' : ""}
    <div class="task-actions"><button data-action="${complete ? "task-reopen" : "task-complete"}" ${ids}>${complete ? "Reopen" : "Complete"}</button>
    <button class="danger" data-action="task-delete" ${ids} aria-label="Delete ${attr(task.title || "task")}">Delete</button></div>
    <details><summary>Edit task</summary><form data-form="task-edit" ${ids}>
      <label>Title <input name="title" maxlength="1024" value="${attr(task.title || "")}" required></label>
      <label>Scheduled date <input name="due" type="date" value="${attr(task.due?.slice(0, 10) || "")}"></label>
      <button>Save task</button></form></details></li>`;
}

function renderTasks() {
  $("#task-content").innerHTML = `<p class="muted small">Delete is immediate. Deleting an assigned task can also delete its original in Docs or Chat.</p>
    <div class="task-scroll" role="region" aria-label="Task lists" tabindex="0">${state.lists.map((list) => {
      const open = list.tasks.filter((task) => task.status !== "completed");
      const done = list.tasks.filter((task) => task.status === "completed");
      return `<div><h3 class="list-heading">${esc(list.title)} (${list.tasks.length})</h3>
        <details><summary>Add task</summary><form data-form="task-create" data-list="${attr(list.id)}">
        <label>Title <input name="title" maxlength="1024" required></label>
        <label>Scheduled date (optional) <input name="due" type="date"></label><button>Add task</button></form></details>
        ${open.length ? `<ul class="task-list">${open.map((task) => taskMarkup(list, task)).join("")}</ul>` : '<p class="muted">No open tasks in this list.</p>'}
        ${done.length ? `<details><summary>Completed tasks (${done.length})</summary><ul class="task-list">${done.map((task) => taskMarkup(list, task)).join("")}</ul></details>` : ""}</div>`;
    }).join("") || '<p class="muted">No task lists found.</p>'}</div>`;
}

function eventForm(action, event = null, allDay = false) {
  const isAllDay = event ? Boolean(event.start.date) : allDay;
  const start = event ? (event.start.date || event.start.dateTime) : "";
  const end = event ? (event.end.date || event.end.dateTime) : "";
  const timeType = isAllDay ? 'type="date"' : 'placeholder="2026-12-25T10:00:00-05:00"';
  return `<form data-form="event-${action}" data-id="${attr(event?.id || "")}" data-all-day="${isAllDay}">
    <label>Title <input name="title" value="${attr(event?.summary || "")}" required></label>
    <label>${isAllDay ? "Start date" : "Start with UTC offset"} <input name="start" ${timeType} value="${attr(start)}" required></label>
    <label>${isAllDay ? "End date (exclusive)" : "End with UTC offset"} <input name="end" ${timeType} value="${attr(end)}" required></label>
    <button>${action === "create" ? "Add event" : "Save event"}</button></form>`;
}

function renderCalendar() {
  const window = calendarWindow(state.view, state.selected);
  const grouped = groupEvents(state.events, window.start, window.end);
  const days = Object.entries(grouped).map(([key, events]) => {
    const date = parseDate(key);
    return `<div class="calendar-day${key === localDate(today()) ? " today" : ""}${state.view === "month" && date.getMonth() !== state.selected.getMonth() ? " outside" : ""}">
      <strong>${esc(displayDate(date))}</strong><ul>${events.map((event) => `<li>${esc(event.summary || "Untitled event")}
        <small>${esc(eventDisplay(event))}</small><small>${event.recurringEventId ? "Recurring event: changes apply to this occurrence only." : "Not recurring"}</small>
        <details><summary>Edit or delete event</summary>${eventForm("edit", event)}
        <button class="danger" data-action="event-delete" data-id="${attr(event.id)}">Delete event</button></details></li>`).join("")}</ul></div>`;
  }).join("");
  $("#calendar-content").innerHTML = `<div class="toolbar"><strong>${esc(state.selected.toLocaleDateString(undefined, { month: "long", year: "numeric" }))}</strong>
    ${["day", "week", "month"].map((view) => `<button data-action="calendar-view" data-view="${view}" ${state.view === view ? 'aria-current="page"' : ""}>${view[0].toUpperCase() + view.slice(1)}</button>`).join("")}</div>
    <div class="toolbar"><button data-action="calendar-previous">Previous</button><button data-action="calendar-today">Today</button><button data-action="calendar-next">Next</button>
    <form data-form="calendar-date"><label>Go to date <input name="date" type="date" value="${localDate(state.selected)}" required></label><button>Go</button></form></div>
    <div class="toolbar"><details><summary>Add timed event</summary>${eventForm("create")}</details>
    <details><summary>Add all-day event</summary>${eventForm("create", null, true)}</details></div>
    <p class="muted small">Primary Google Calendar · Local time. Scroll sideways to see more days.</p>
    <div class="calendar-scroll" role="region" aria-label="Calendar days" tabindex="0"><div class="calendar-grid view-${state.view}">${days}</div></div>`;
}

async function loadGoogle() {
  const google = state.google;
  const window = calendarWindow(state.view, state.selected);
  const current = today();
  const [lists, events, todayEvents] = await Promise.all([
    google.loadTasks(),
    google.loadEvents(window.start, window.end),
    current >= window.start && current < window.end
      ? Promise.resolve(null)
      : google.loadEvents(current, addDays(current, 1)),
  ]);
  if (state.google !== google) return;
  state.lists = lists;
  state.events = events;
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
    <details><summary>Edit recipe</summary><form data-form="recipe-edit" data-id="${attr(recipe.id)}">${recipeFields(recipe)}<button>Save changes</button></form></details>
    <button class="danger" data-action="recipe-delete" data-id="${attr(recipe.id)}">Delete recipe</button></details>`).join("");
  const shoppingList = [...shopping].sort((a, b) => Number(a.checked) - Number(b.checked)).map((item) => `<li>
    <span${item.checked ? ' class="checked-item"' : ""}>${esc(item.name)}</span>${item.source ? `<br><small class="muted">From ${esc(item.source)}</small>` : ""}
    <div class="task-actions"><button data-action="shopping-check" data-id="${attr(item.id)}">${item.checked ? "Uncheck" : "Check off"}</button>
    <button class="danger" data-action="shopping-delete" data-id="${attr(item.id)}">Remove</button></div>
    <details><summary>Edit item</summary><form data-form="shopping-edit" data-id="${attr(item.id)}">
    <label>Item <input name="name" maxlength="500" value="${attr(item.name)}" required></label><button>Save item</button></form></details></li>`).join("");
  const mealDays = Array.from({ length: 7 }, (_, index) => {
    const day = addDays(state.week, index);
    const key = localDate(day);
    return `<form class="meal-day" data-form="meal-day" data-day="${key}"><strong>${esc(displayDate(day))}</strong>${["Breakfast", "Lunch", "Dinner"].map((slot) => {
      const current = meals.find((meal) => meal.day === key && meal.slot === slot)?.recipeId;
      return `<label>${slot}
        <select name="${slot}" aria-label="${slot} for ${attr(displayDate(day))}"><option value="">No meal</option>
        ${orderedRecipes.map((recipe) => `<option value="${attr(recipe.id)}"${current === recipe.id ? " selected" : ""}>${esc(recipe.name)}</option>`).join("")}</select></label>
        `;
    }).join("")}<button>Save day</button></form>`;
  }).join("");
  $("#food-content").innerHTML = `<p class="muted small">Food data syncs privately to your Google Drive. Avoid saving on two devices at the same time. Ingredients remain on the shopping list until removed; duplicates are not combined.</p>
    <div class="food-columns"><div class="food-panel"><h3>Recipes</h3>
    <details><summary>Add recipe</summary><form data-form="recipe-add">${recipeFields({}, true)}<button>Save recipe</button></form></details>
    <p class="small" data-food-feedback="recipe-add" role="status">${state.foodFeedback?.type === "recipe-add" ? esc(state.foodFeedback.message) : ""}</p>
    <button data-action="recipe-random" ${recipes.length ? "" : "disabled"}>Choose a random recipe</button>
    ${choice ? `<p>Random choice: <a href="#recipe-${attr(choice.id)}">${esc(choice.name)}</a></p>` : ""}
    <div class="food-scroll" role="region" aria-label="Saved recipes" tabindex="0">${recipeList || '<p class="muted">No saved recipes.</p>'}</div>
    <h3>Recipe websites</h3>
    <p class="muted small">Try importing individual recipe links from <a href="https://cookbook.airon.app/" target="_blank" rel="noopener noreferrer">Open Recipe Corpus cookbook</a>. Some recipes may not be available in its API.</p>
    <p class="muted small">Other sites (manual entry):</p><div class="food-links">
    <a href="https://www.allrecipes.com/" target="_blank" rel="noopener noreferrer">Allrecipes</a>
    <a href="https://www.budgetbytes.com/" target="_blank" rel="noopener noreferrer">Budget Bytes</a>
    <a href="https://www.bbcgoodfood.com/" target="_blank" rel="noopener noreferrer">Good Food</a>
    <a href="https://www.simplyrecipes.com/" target="_blank" rel="noopener noreferrer">Simply Recipes</a></div></div>
    <div class="food-panel"><h3>Shopping list</h3><form data-form="shopping-add">
    <label>Add item <input name="name" maxlength="500" required></label><button>Add item</button></form>
    <p class="small" data-food-feedback="shopping-add" role="status">${state.foodFeedback?.type === "shopping-add" ? esc(state.foodFeedback.message) : ""}</p>
    <div class="food-scroll" role="region" aria-label="Shopping items" tabindex="0"><ul class="food-list">${shoppingList || '<li class="muted">Shopping list is empty.</li>'}</ul></div></div></div>
    <div class="food-panel"><h3>Weekly meal plan</h3><div class="toolbar">
    <button data-action="week-previous">Previous week</button><strong>${esc(displayDate(state.week))} – ${esc(displayDate(addDays(state.week, 6)))}</strong>
    <button data-action="week-next">Next week</button><button data-action="week-today">Current week</button></div>
    <p class="muted small">Saving a new or replacement recipe adds its ingredients. Saving an unchanged slot does not.</p>
    <div class="meal-days">${mealDays}</div></div>`;
}

async function loadFood({ quiet = false, force = false } = {}) {
  if (!state.foodRepo || state.foodBusy || (quiet && state.foodDirty)) return;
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
    $("#food-status").textContent = "Private Google Drive sync is current.";
    if (!quiet) notice("Food data refreshed.");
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

async function saveFood(change, success = "Food data saved and synced.") {
  if (!state.foodRepo) throw new Error("Connect Google first.");
  if (state.foodBusy) throw new Error("Food sync is already in progress. Try again.");
  const repo = state.foodRepo;
  state.foodBusy = true;
  $("#food-content").inert = true;
  const feedback = $(`[data-food-feedback="${change.type}"]`);
  if (feedback) feedback.textContent = "Saving to Google Drive...";
  $("#food-status").textContent = "Saving to Google Drive...";
  notice("Saving to Google Drive...");
  try {
    const result = await repo.change(change);
    if (state.foodRepo !== repo) return;
    state.food = result.data;
    state.sha = result.sha;
    state.foodDirty = false;
    state.foodFeedback = { type: change.type, message: success };
    renderFood();
    $("#food-status").textContent = success;
    notice(success);
  } catch (error) {
    if (state.foodRepo === repo) {
      $("#food-status").textContent = "Save failed. Your form changes are still available.";
      if (feedback) feedback.textContent = `Save failed: ${error.message}`;
    }
    throw error;
  } finally {
    if (state.foodRepo === repo) {
      state.foodBusy = false;
      $("#food-content").inert = false;
    }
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
  if (action === "calendar-date") {
    state.selected = parseDate(values.date);
    await loadGoogle();
  } else if (action === "task-create" || action === "task-edit") {
    const body = { title: requireText(values.title, "Task title", 1024), due: values.due ? `${localDate(parseDate(values.due))}T00:00:00.000Z` : null };
    await state.google.task(action === "task-create" ? "create" : "edit", form.dataset.list, form.dataset.id, body);
    await loadGoogle();
    notice("Task saved.");
  } else if (action === "event-create" || action === "event-edit") {
    const body = { summary: requireText(values.title, "Event title", 1024), ...eventTimes(values.start, values.end, form.dataset.allDay === "true") };
    await state.google.event(action === "event-create" ? "create" : "edit", form.dataset.id, body);
    await loadGoogle();
    notice("Event saved.");
  } else if (action === "recipe-add") {
    await saveFood({ type: action, recipe: savedRecipe(values, crypto.randomUUID(), importedAttribution.get(form)) }, "Recipe saved and synced.");
  } else if (action === "recipe-edit") {
    const expected = state.food.recipes.find((item) => item.id === form.dataset.id);
    if (!expected) throw new Error("Recipe not found. Refresh food data.");
    await saveFood({ type: action, id: expected.id, expected, recipe: savedRecipe(values, expected.id) });
  } else if (action === "meal-day") {
    const meals = ["Breakfast", "Lunch", "Dinner"].map((slot) => ({
      slot, recipeId: values[slot] || null,
      expected: state.food.meals.find((item) => item.day === form.dataset.day && item.slot === slot)?.recipeId || null,
    }));
    await saveFood({ type: action, day: form.dataset.day, meals }, "Day saved and synced.");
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
  if (action === "google-disconnect") {
    if (state.foodDirty && !confirm("Discard unsaved food form changes and sign out?")) return;
    disconnectGoogle();
    notice("Signed out. Revoke access in your Google account if desired.");
  } else if (action === "food-refresh") {
    if (!state.foodRepo) throw new Error("Connect Google first.");
    if (state.foodDirty && !confirm("Discard unsaved food form changes and refresh?")) return;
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
      notice("Recipe imported. Review it before saving.");
    } catch (error) {
      if (state.foodRepo === repo && form.isConnected) throw error;
    } finally {
      form.inert = false;
    }
  } else if (action?.startsWith("task-")) {
    const kind = action.slice(5);
    const body = kind === "complete" ? { status: "completed" } : kind === "reopen" ? { status: "needsAction", completed: null } : null;
    await state.google.task(kind, list, id, body);
    await loadGoogle();
    notice("Task updated.");
  } else if (action === "event-delete") {
    if (!confirm("Delete this calendar event? For a recurring event, this deletes only this occurrence.")) return;
    await state.google.event("delete", id);
    await loadGoogle();
    notice("Event deleted.");
  } else if (action?.startsWith("calendar-")) {
    const window = calendarWindow(state.view, state.selected);
    if (action === "calendar-view") state.view = view;
    if (action === "calendar-previous") state.selected = window.previous;
    if (action === "calendar-next") state.selected = window.next;
    if (action === "calendar-today") state.selected = today();
    await loadGoogle();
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

$("#today").textContent = today().toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
$("#google-connect").addEventListener("submit", (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button");
  button.disabled = true;
  try {
    if (!globalThis.google?.accounts?.oauth2) throw new Error("Google sign-in did not load. Check your connection and reload.");
    const client = globalThis.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID, scope: SCOPES.join(" "),
      callback: async (response) => {
        button.disabled = false;
        try {
          if (response.error || !response.access_token || !Number.isFinite(response.expires_in) || response.expires_in <= 0 || !globalThis.google.accounts.oauth2.hasGrantedAllScopes(response, ...SCOPES)) throw new Error("Google did not grant all required permissions.");
          const expiresAt = Date.now() + response.expires_in * 1000;
          sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: response.access_token, expiresAt }));
          await connectGoogle(response.access_token, expiresAt);
        } catch (error) { fail(error); }
      },
      error_callback: () => {
        button.disabled = false;
        fail(new Error("Google sign-in was interrupted or blocked."));
      },
    });
    client.requestAccessToken({ prompt: "select_account" });
  } catch (error) { button.disabled = false; fail(error); }
});

document.addEventListener("submit", async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.dataset.form) return;
  event.preventDefault();
  const button = form.querySelector('button[type="submit"], button:not([type])');
  if (button) button.disabled = true;
  try { await handleSubmit(form); } catch (error) { fail(error); } finally { if (button) button.disabled = false; }
});
document.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  button.disabled = true;
  try { await handleAction(button); } catch (error) { fail(error); } finally { button.disabled = false; }
});
$("#food-content").addEventListener("input", () => { state.foodDirty = true; });
$("#food-content").addEventListener("change", () => { state.foodDirty = true; });

try {
  sessionStorage.removeItem("jarvis-github");
  const saved = sessionStorage.getItem(SESSION_KEY);
  if (saved) {
    let session;
    try { session = JSON.parse(saved); } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      sessionStorage.removeItem(SESSION_KEY);
      throw new Error("The saved Google session was invalid. Connect Google again.");
    }
    if (typeof session?.token === "string" && session.token && Number.isFinite(session.expiresAt) && session.expiresAt > Date.now()) {
      connectGoogle(session.token, session.expiresAt).catch(fail);
    } else {
      sessionStorage.removeItem(SESSION_KEY);
    }
  }
} catch (error) { fail(error); }

setInterval(() => {
  if (!document.hidden && state.foodRepo && !state.foodDirty) {
    loadFood({ quiet: true }).catch((error) => {
      $("#food-status").textContent = "Food sync failed. Refresh to retry.";
      fail(error);
    });
  }
}, 30000);
