import { FoodRepository, validUrl } from "./food.js";
import { GoogleClient, SCOPES, addDays, calendarWindow, eventTimes, groupEvents, localDate, monday, parseDate, suggestTask } from "./google.js";

const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const attr = esc;
const today = () => parseDate(localDate(new Date()));
const displayDate = (date) => date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const state = {
  google: null, github: null, food: null, sha: null, foodBusy: false, foodDirty: false,
  lists: [], events: [], todayEvents: [], view: "week", selected: today(), week: monday(today()), choice: null,
};

function notice(message, error = false) {
  const element = $("#notice");
  element.textContent = message;
  element.classList.toggle("error", error);
  element.hidden = !message;
}

function fail(error) {
  notice(error instanceof Error ? error.message : String(error), true);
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
    ? `<ul class="agenda-list">${state.todayEvents.map((event) => `<li><strong>${esc(event.summary || "Untitled event")}</strong><small>${esc(eventDisplay(event))}</small></li>`).join("")}</ul>`
    : "No events today.";
}

function taskMarkup(list, task) {
  const complete = task.status === "completed";
  const ids = `data-list="${attr(list.id)}" data-id="${attr(task.id)}"`;
  return `<li><strong>${esc(task.title || "Untitled task")}</strong>
    ${complete ? '<span class="small"> · Completed</span>' : ""}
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
        <small>${esc(eventDisplay(event))}</small>${event.recurringEventId ? "<small>Recurring event: changes apply to this occurrence only.</small>" : ""}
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
  const window = calendarWindow(state.view, state.selected);
  const current = today();
  const [lists, events, todayEvents] = await Promise.all([
    state.google.loadTasks(),
    state.google.loadEvents(window.start, window.end),
    current >= window.start && current < window.end
      ? Promise.resolve(null)
      : state.google.loadEvents(current, addDays(current, 1)),
  ]);
  state.lists = lists;
  state.events = events;
  state.todayEvents = groupEvents(todayEvents || events, current, addDays(current, 1))[localDate(current)];
  renderOverview();
  renderTasks();
  renderCalendar();
}

function recipeFields(recipe = {}) {
  return `<label>Name <input name="name" maxlength="200" value="${attr(recipe.name || "")}" required></label>
    <label>Ingredients, one per line <textarea name="ingredients" maxlength="20000" rows="4">${esc(recipe.ingredients || "")}</textarea></label>
    <label>Instructions or notes <textarea name="instructions" maxlength="20000" rows="4">${esc(recipe.instructions || "")}</textarea></label>
    <label>Recipe link (optional) <input name="sourceUrl" type="url" maxlength="2048" value="${attr(recipe.sourceUrl || "")}"></label>`;
}

function renderFood() {
  const { recipes, meals, shopping } = state.food;
  const orderedRecipes = [...recipes].sort((a, b) => a.name.localeCompare(b.name));
  const choice = recipes.find((recipe) => recipe.id === state.choice);
  const recipeList = orderedRecipes.map((recipe) => `<details id="recipe-${attr(recipe.id)}">
    <summary>${esc(recipe.name)}</summary>
    ${recipe.sourceUrl ? `<p><a href="${attr(recipe.sourceUrl)}" target="_blank" rel="noopener noreferrer">Open recipe link</a></p>` : ""}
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
    return `<div class="meal-day"><strong>${esc(displayDate(day))}</strong>${["Breakfast", "Lunch", "Dinner"].map((slot) => {
      const current = meals.find((meal) => meal.day === key && meal.slot === slot)?.recipeId;
      return `<form data-form="meal" data-day="${key}" data-slot="${slot}"><label>${slot}
        <select name="recipeId" aria-label="${slot} for ${attr(displayDate(day))}"><option value="">No meal</option>
        ${orderedRecipes.map((recipe) => `<option value="${attr(recipe.id)}"${current === recipe.id ? " selected" : ""}>${esc(recipe.name)}</option>`).join("")}</select></label>
        <button>Save</button></form>`;
    }).join("")}</div>`;
  }).join("");
  $("#food-content").innerHTML = `<p class="muted small">Food data syncs to your private GitHub repository. Ingredients remain on the shopping list until removed; duplicates are not combined.</p>
    <div class="food-columns"><div class="food-panel"><h3>Recipes</h3>
    <details><summary>Add recipe</summary><form data-form="recipe-add">${recipeFields()}<button>Save recipe</button></form></details>
    <button data-action="recipe-random" ${recipes.length ? "" : "disabled"}>Choose a random recipe</button>
    ${choice ? `<p>Random choice: <a href="#recipe-${attr(choice.id)}">${esc(choice.name)}</a></p>` : ""}
    <div class="food-scroll" role="region" aria-label="Saved recipes" tabindex="0">${recipeList || '<p class="muted">No saved recipes.</p>'}</div>
    <h3>Recipe websites</h3><div class="food-links">
    <a href="https://www.allrecipes.com/" target="_blank" rel="noopener noreferrer">Allrecipes</a>
    <a href="https://www.budgetbytes.com/" target="_blank" rel="noopener noreferrer">Budget Bytes</a>
    <a href="https://www.bbcgoodfood.com/" target="_blank" rel="noopener noreferrer">Good Food</a>
    <a href="https://www.simplyrecipes.com/" target="_blank" rel="noopener noreferrer">Simply Recipes</a></div></div>
    <div class="food-panel"><h3>Shopping list</h3><form data-form="shopping-add">
    <label>Add item <input name="name" maxlength="500" required></label><button>Add item</button></form>
    <div class="food-scroll" role="region" aria-label="Shopping items" tabindex="0"><ul class="food-list">${shoppingList || '<li class="muted">Shopping list is empty.</li>'}</ul></div></div></div>
    <div class="food-panel"><h3>Weekly meal plan</h3><div class="toolbar">
    <button data-action="week-previous">Previous week</button><strong>${esc(displayDate(state.week))} – ${esc(displayDate(addDays(state.week, 6)))}</strong>
    <button data-action="week-next">Next week</button><button data-action="week-today">Current week</button></div>
    <p class="muted small">Saving a new or replacement recipe adds its ingredients. Saving an unchanged slot does not.</p>
    <div class="meal-days">${mealDays}</div></div>`;
}

async function loadFood({ quiet = false, force = false } = {}) {
  if (!state.github || state.foodBusy || (quiet && state.foodDirty)) return;
  state.foodBusy = true;
  if (!quiet) $("#food-content").inert = true;
  try {
    const result = await state.github.read();
    if (quiet && state.foodDirty) {
      $("#github-status").textContent = "Food sync paused while you have unsaved form changes.";
      return;
    }
    if (force || result.sha !== state.sha || state.food === null) {
      state.food = result.data;
      state.sha = result.sha;
      state.foodDirty = false;
      renderFood();
    }
    $("#github-status").textContent = `Connected to ${state.github.repo}. Food sync is current.`;
    if (!quiet) notice("Food data refreshed.");
  } finally {
    state.foodBusy = false;
    if (!quiet) $("#food-content").inert = false;
  }
}

async function saveFood(change) {
  if (!state.github) throw new Error("Connect a private food repository first.");
  if (state.foodBusy) throw new Error("Food sync is already in progress. Try again.");
  state.foodBusy = true;
  $("#food-content").inert = true;
  try {
    const result = await state.github.change(change);
    state.food = result.data;
    state.sha = result.sha;
    state.foodDirty = false;
    renderFood();
    $("#github-status").textContent = `Connected to ${state.github.repo}. Food sync is current.`;
    notice("Food data saved and synced.");
  } finally {
    state.foodBusy = false;
    $("#food-content").inert = false;
  }
}

function savedRecipe(values, id) {
  const sourceUrl = (values.sourceUrl || "").trim();
  if (!validUrl(sourceUrl)) throw new Error("Recipe links must be HTTP or HTTPS URLs.");
  return {
    id, name: requireText(values.name, "Recipe name", 200),
    ingredients: (values.ingredients || "").trim(), instructions: (values.instructions || "").trim(), sourceUrl,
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
    await saveFood({ type: action, recipe: savedRecipe(values, crypto.randomUUID()) });
  } else if (action === "recipe-edit") {
    const expected = state.food.recipes.find((item) => item.id === form.dataset.id);
    if (!expected) throw new Error("Recipe not found. Refresh food data.");
    await saveFood({ type: action, id: expected.id, expected, recipe: savedRecipe(values, expected.id) });
  } else if (action === "meal") {
    const expected = state.food.meals.find((item) => item.day === form.dataset.day && item.slot === form.dataset.slot)?.recipeId || null;
    await saveFood({ type: action, day: form.dataset.day, slot: form.dataset.slot, recipeId: values.recipeId || null, expected });
  } else if (action === "shopping-add") {
    await saveFood({ type: action, item: { id: crypto.randomUUID(), name: requireText(values.name, "Shopping item", 500), source: "", checked: false } });
  } else if (action === "shopping-edit") {
    const expected = state.food.shopping.find((item) => item.id === form.dataset.id);
    if (!expected) throw new Error("Shopping item not found. Refresh food data.");
    await saveFood({ type: action, id: expected.id, expected, name: requireText(values.name, "Shopping item", 500) });
  }
}

async function handleAction(button) {
  const { action, id, list, view } = button.dataset;
  if (action === "google-disconnect") {
    state.google = null;
    state.lists = []; state.events = []; state.todayEvents = [];
    $("#google-status").textContent = "Not connected.";
    $("#suggestion").textContent = "Connect Google to see tasks.";
    $("#agenda").textContent = "Connect Google to see events.";
    $("#task-content").textContent = "Connect Google to see tasks.";
    $("#calendar-content").textContent = "Connect Google to see events.";
    notice("Google disconnected. Revoke access in your Google account if desired.");
  } else if (action === "github-disconnect") {
    if (state.foodBusy) throw new Error("Wait for food sync to finish before disconnecting.");
    sessionStorage.removeItem("jarvis-github");
    state.github = null; state.food = null; state.sha = null; state.foodDirty = false;
    $("#github-connect").elements.token.value = "";
    $("#github-status").textContent = "Not connected. Token stays in this browser session.";
    $("#food-content").textContent = "Connect a private GitHub repository to use food planning.";
    notice("Food repository disconnected.");
  } else if (action === "food-refresh") {
    if (!state.github) throw new Error("Connect a private food repository first.");
    if (state.foodDirty && !confirm("Discard unsaved food form changes and refresh?")) return;
    state.foodDirty = false;
    await loadFood({ force: true });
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
  try {
    const clientId = requireText(formValues(event.currentTarget).clientId, "Google client ID", 500);
    if (!globalThis.google?.accounts?.oauth2) throw new Error("Google sign-in did not load. Check your connection and reload.");
    localStorage.setItem("jarvis-google-client-id", clientId);
    const client = globalThis.google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: SCOPES.join(" "),
      callback: async (response) => {
        try {
          if (response.error || !response.access_token || !globalThis.google.accounts.oauth2.hasGrantedAllScopes(response, ...SCOPES)) throw new Error("Google did not grant both required permissions.");
          state.google = new GoogleClient(response.access_token, response.expires_in);
          await loadGoogle();
          $("#google-status").textContent = "Google connected.";
          notice("Google connected.");
        } catch (error) { fail(error); }
      },
      error_callback: () => fail(new Error("Google sign-in was interrupted or blocked.")),
    });
    client.requestAccessToken();
  } catch (error) { fail(error); }
});

$("#github-connect").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    if (state.foodBusy) throw new Error("Wait for food sync to finish before connecting.");
    if (state.foodDirty && !confirm("Discard unsaved food form changes and connect another repository?")) return;
    const { repo, token } = formValues(form);
    const github = new FoodRepository(repo.trim(), token);
    const result = await github.read();
    sessionStorage.setItem("jarvis-github", JSON.stringify({ repo: github.repo, token: github.token }));
    state.github = github; state.food = result.data; state.sha = result.sha; state.foodDirty = false;
    form.elements.token.value = "";
    $("#github-status").textContent = `Connected to ${github.repo}. Food sync is current.`;
    renderFood();
    notice("Private food repository connected.");
  } catch (error) { fail(error); }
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
  $("#google-connect").elements.clientId.value = localStorage.getItem("jarvis-google-client-id") || "";
  const stored = sessionStorage.getItem("jarvis-github");
  if (stored) {
    const { repo, token } = JSON.parse(stored);
    state.github = new FoodRepository(repo, token);
    $("#github-connect").elements.repo.value = repo;
    loadFood({ quiet: true }).catch(fail);
  }
} catch (error) { fail(error); }

setInterval(() => {
  if (!document.hidden && state.github && !state.foodDirty) {
    loadFood({ quiet: true }).catch((error) => {
      $("#github-status").textContent = "Food sync failed. Your saved data has not been overwritten.";
      fail(error);
    });
  }
}, 30000);
