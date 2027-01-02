import test from "node:test";
import assert from "node:assert/strict";
import { DriveFoodRepository, FoodRepository, applyFoodChange, validateFood } from "../src/food.js";
import { ACCOUNT_KEY, GoogleAuthorizationError, GoogleClient, LETTERS_SCOPE, SESSION_KEY, addDays, calendarWindow, deleteRecurringEvents, eventTimes, groupEvents, localDate, localDateTimeInput, localDateTimeOffset, parseDate, readAccount, readGoogleSession, recurringDeletionTargets, sessionFor, signInOptions } from "../src/google.js";
import { importRecipe } from "../src/recipe-import.js";
import { FOCUS_DEFAULTS, focusLeft, focusSettings, isPaused, readFocus, settleFocus, startPhase, togglePause } from "../src/focus.js";
import { TODAY_CARDS, moveCard, readCards } from "../src/layout.js";
import { DriveFinancesRepository, addPlanItem, emptyFinances, fiveYearPlanText, formatPlan, billStatus, isPaid, recurringBills, togglePaid, nextDueDate, parsePlan, planYear, validateFinances, billEvent, nextReminder, syncBillEvent } from "../src/finances.js";
import { debtDue, oneTimeBills } from "../src/finances.js";
import { DriveLetterStore, applyLetter, groupDebts, readLetter } from "../src/letters.js";
import { DriveFitnessRepository, applyFitnessChange, emptyFitness, validateFitness } from "../src/fitness.js";
import { DEFAULT_REST_SECONDS, GuidedWorkout } from "../src/guided-workout.js";
import { putReminder, readTaskEvent, reminderTime, removeReminder, taskEvent, taskEventId } from "../src/reminders.js";
import { clockValue, monthCells } from "../src/picker.js";
import { rankUpcoming, upcomingList } from "../src/upcoming.js";
import { addToShopping } from "../src/shopping.js";
import { LocalSnapshotRepository, LocalTestClient } from "../src/testing.js";
import { DriveHabitsRepository, emptyHabits, entryText, levelFor, levelName, orphanedDays, readLevels, saveTracker, setEntry, setNote, validateHabits } from "../src/habits.js";
import { DrivePlannerRepository, emptyPlanner, routineEvent, validatePlanner } from "../src/planner.js";

const empty = () => ({ version: 1, recipes: [], meals: [], shopping: [] });
const recipe = { id: "recipe-1", name: "Soup", ingredients: "Carrots\nOnion", instructions: "Cook", sourceUrl: "https://example.com" };

function memoryStorage() {
  const entries = new Map();
  return {
    getItem: (key) => entries.has(key) ? entries.get(key) : null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: (key) => entries.delete(key),
  };
}

test("routine export creates a weekly series on selected days with local times and checklist", () => {
  const previous = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const routine = { id: "routine", name: "Evening", start: "23:00", end: "01:00", days: [1, 3], steps: ["Prepare", "Rest"], progress: null, colorId: "10" };
    const body = routineEvent(routine, "2027-01-05", "America/New_York");
    assert.equal(body.start.dateTime, "2027-01-06T23:00:00-05:00");
    assert.equal(body.end.dateTime, "2027-01-07T01:00:00-05:00");
    assert.equal(body.start.timeZone, "America/New_York");
    assert.deepEqual(body.recurrence, ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE"]);
    assert.equal(body.description, "- Prepare\n- Rest");
    assert.equal(body.colorId, "10");
    assert.throws(() => routineEvent({ ...routine, colorId: "99" }, "2027-01-05", "UTC"), /invalid/);
    assert.throws(() => routineEvent({ ...routine, days: [] }, "2027-01-05", "UTC"), /invalid/);
    assert.throws(() => routineEvent(routine, "2027-02-31", "UTC"), /valid start date/);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("planner validates daily limits, unique choices, and checklist progress", () => {
  const data = emptyPlanner();
  data.routines.push({ id: "r", name: "Morning", start: "08:00", end: "09:00", days: [1, 2], steps: ["Eat"], progress: { date: "2027-01-05", checked: [0] } });
  data.daily = { date: "2027-01-05", tasks: [{ listId: "a", taskId: "1" }] };
  assert.equal(validatePlanner(data), data);
  const invalid = structuredClone(data);
  invalid.daily.tasks.push({ listId: "a", taskId: "1" });
  assert.throws(() => validatePlanner(invalid), /priorities/);
  invalid.daily.tasks = Array.from({ length: 4 }, (_, i) => ({ listId: "a", taskId: String(i) }));
  assert.throws(() => validatePlanner(invalid), /priorities/);
  invalid.daily = null;
  invalid.routines[0].progress.checked = [1];
  assert.throws(() => validatePlanner(invalid), /invalid format/);
});

test("local test calendar expands recurring routines and edits or deletes individual occurrences", async () => {
  const previous = process.env.TZ;
  process.env.TZ = "UTC";
  try {
    const client = new LocalTestClient(memoryStorage());
    const routine = { id: "r", name: "Routine", start: "09:00", end: "10:00", days: [1, 3], steps: [], progress: null };
    await client.event("create", null, routineEvent(routine, "2027-01-04", "UTC"));
    const start = new Date(2027, 0, 4), end = new Date(2027, 0, 11);
    const events = await client.loadEvents(start, end);
    assert.equal(events.length, 2);
    assert.ok(events.every((event) => event.recurringEventId));
    await client.event("edit", events[0].id, { summary: "Moved", start: { dateTime: "2027-01-12T09:00:00Z" }, end: { dateTime: "2027-01-12T10:00:00Z" } });
    await client.event("delete", events[1].id);
    assert.equal((await client.loadEvents(start, end)).length, 0);
    const moved = await client.loadEvents(new Date(2027, 0, 11), new Date(2027, 0, 18));
    assert.equal(moved.filter((event) => event.summary === "Moved").length, 1);
    assert.equal(moved.length, 3);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("bulk recurring deletion handles selected occurrences and complete series across dates", async () => {
  const previous = process.env.TZ;
  process.env.TZ = "UTC";
  try {
    const client = new LocalTestClient(memoryStorage());
    const routine = { id: "r", name: "Routine", start: "09:00", end: "10:00", days: [1, 3], steps: [], progress: null };
    await client.event("create", null, routineEvent(routine, "2027-01-04", "UTC"));
    await client.event("create", null, routineEvent({ ...routine, name: "Other" }, "2027-01-04", "UTC"));
    const start = new Date(2027, 0, 4), end = new Date(2027, 0, 11);
    const events = await client.loadEvents(start, end);
    const selected = events.filter((event) => event.summary === "Routine");
    const deleted = [];
    assert.equal(await deleteRecurringEvents(client, selected, "occurrences", (id) => deleted.push(id)), 2);
    assert.deepEqual(deleted, selected.map((event) => event.id));
    assert.equal((await client.loadEvents(start, end)).length, 2);
    const future = await client.loadEvents(new Date(2027, 0, 11), new Date(2027, 0, 18));
    assert.equal(future.filter((event) => event.summary === "Routine").length, 2);
    const series = future.filter((event) => event.summary === "Other");
    await client.event("edit", series[0].id, { summary: "Moved", start: { dateTime: "2027-01-12T09:00:00Z" }, end: { dateTime: "2027-01-12T10:00:00Z" } });
    assert.deepEqual(recurringDeletionTargets(series, "series"), [series[0].recurringEventId]);
    assert.equal(await deleteRecurringEvents(client, series, "series", () => {}), 1);
    assert.equal((await client.loadEvents(start, end)).length, 0);
    assert.equal((await client.loadEvents(new Date(2027, 0, 11), new Date(2027, 0, 18))).filter((event) => event.summary === "Other" || event.summary === "Moved").length, 0);
    assert.throws(() => recurringDeletionTargets([{ id: "not-recurring" }], "series"), /recurring occurrence/);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("bulk recurring deletion stops on failure and reports confirmed progress", async () => {
  const selected = [{ id: "one", recurringEventId: "a" }, { id: "two", recurringEventId: "b" }, { id: "three", recurringEventId: "c" }];
  const calls = [], deleted = [];
  const client = { async event(action, id) { calls.push(id); if (id === "two") throw new Error("offline"); } };
  await assert.rejects(deleteRecurringEvents(client, selected, "occurrences", (id) => deleted.push(id)), /1 of 3 occurrences deleted.*may have succeeded.*offline/);
  assert.deepEqual(calls, ["one", "two"]);
  assert.deepEqual(deleted, ["one"]);
  const auth = new GoogleAuthorizationError("expired", client);
  await assert.rejects(deleteRecurringEvents({ async event() { throw auth; } }, selected, "series", () => {}), (error) => error === auth);
});

test("calendar event color updates send the Google event colorId and can update a recurring master", async () => {
  const calls = [];
  const client = new GoogleClient("token", 3600, async (url, options) => {
    calls.push({ url, method: options.method, body: options.body });
    return new Response(JSON.stringify({ id: "series/a", colorId: "10" }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  await client.event("edit", "series/a", { colorId: "10" });
  assert.equal(calls[0].method, "PATCH");
  assert.match(calls[0].url, /\/events\/series%2Fa$/);
  assert.equal(JSON.parse(calls[0].body).colorId, "10");

  const storage = memoryStorage();
  const local = new LocalTestClient(storage);
  await local.event("create", null, { ...routineEvent({ id: "r", name: "Color test", start: "09:00", end: "10:00", days: [1], steps: [], progress: null }, "2027-01-04", "UTC"), colorId: "1" });
  const [master] = await local.loadEvents();
  await local.event("edit", master.id, { colorId: "10" });
  const start = new Date(2027, 0, 4), end = new Date(2027, 0, 11);
  assert.ok((await local.loadEvents(start, end)).every((event) => event.colorId === "10"));
});

test("bulk recurring deletion sends one DELETE per series to Google Calendar", async () => {
  const calls = [];
  const client = new GoogleClient("token", 3600, async (url, options) => {
    calls.push({ url, method: options.method });
    return new Response(null, { status: 204 });
  });
  const selected = [{ id: "one", recurringEventId: "series/a" }, { id: "two", recurringEventId: "series/a" }, { id: "three", recurringEventId: "series-b" }];
  assert.equal(await deleteRecurringEvents(client, selected, "series", () => {}), 2);
  assert.deepEqual(calls.map(({ method }) => method), ["DELETE", "DELETE"]);
  assert.match(calls[0].url, /\/events\/series%2Fa$/);
  assert.match(calls[1].url, /\/events\/series-b$/);
});

test("local test client persists task and event changes separately without Google requests", async () => {
  const storage = memoryStorage();
  storage.setItem("jarvis-food-pending-real-account", "untouched");
  const client = new LocalTestClient(storage);
  const [list] = await client.loadTasks();
  await client.task("create", list.id, null, { title: "Test task" });
  const task = (await client.loadTasks())[0].tasks[0];
  await client.task("complete", list.id, task.id, { status: "completed" });
  assert.equal((await new LocalTestClient(storage).loadTasks())[0].tasks[0].status, "completed");
  await client.event("create", null, { summary: "Test event", start: { date: "2027-01-01" }, end: { date: "2027-01-02" } });
  const [event] = await client.loadEvents();
  await client.event("edit", event.id, { summary: "Edited" });
  assert.equal((await new LocalTestClient(storage).loadEvents())[0].summary, "Edited");
  await client.event("delete", event.id);
  assert.deepEqual(await client.loadEvents(), []);
  await assert.rejects(client.request("https://www.googleapis.com/unexpected"), /not available/);
  assert.equal(storage.getItem("jarvis-food-pending-real-account"), "untouched");
});

test("local test snapshots persist and reject conflicting or invalid data", async () => {
  const storage = memoryStorage();
  const repo = new LocalSnapshotRepository(storage, "finances", () => emptyFinances(2027), validateFinances);
  const base = (await repo.read()).data;
  const updated = structuredClone(base);
  updated.budget.income = 1234;
  await repo.syncSnapshot(base, updated);
  assert.deepEqual((await new LocalSnapshotRepository(storage, "finances", () => emptyFinances(2027), validateFinances).read()).data, updated);
  const stale = structuredClone(base);
  stale.budget.income = 99;
  await assert.rejects(repo.syncSnapshot(base, stale), /changed in another tab/);
  await assert.rejects(repo.syncSnapshot(updated, { version: 2 }), /invalid format/);
  assert.deepEqual((await repo.read()).data, updated);
});

test("Today card preferences keep valid choices and fall back to defaults", () => {
  const ids = TODAY_CARDS.map((card) => card.id);
  for (const raw of [null, "", "not json", "{}"]) assert.deepEqual(readCards(raw).map((card) => card.id), ids);
  const saved = readCards(JSON.stringify([{ id: "money", visible: true }, { id: "focus", visible: false }, { id: "money", visible: false }, { id: "unknown", visible: true }, null]));
  assert.deepEqual(saved.filter((card) => ["money", "focus"].includes(card.id)), [{ id: "money", visible: true }, { id: "focus", visible: false }]);
  assert.deepEqual(saved.map((card) => card.id).sort(), [...ids].sort());
  assert.equal(saved[saved.findIndex((card) => card.id === "focus") + 1].id, "calendar", "a newly added card follows its usual neighbor");
});

test("Today cards move one place and stop at the ends", () => {
  const cards = readCards(null);
  assert.deepEqual(moveCard(cards, cards[0].id, 1).map((card) => card.id).slice(0, 2), [cards[1].id, cards[0].id]);
  assert.equal(moveCard(cards, cards[0].id, -1), cards);
  assert.equal(moveCard(cards, cards.at(-1).id, 1), cards);
});

test("every icon used by the app exists in the page", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const [html, app, ui] = await Promise.all(["../index.html", "../src/app.js", "../src/ui.js"].map(read));
  const symbols = new Set([...html.matchAll(/<symbol id="i-([a-z]+)"/g)].map((match) => match[1]));
  const used = [...(app + ui).matchAll(/\bicon(?:Button)?\("([a-z]+)"/g), ...html.matchAll(/href="#i-([a-z]+)"/g)].map((match) => match[1]);
  assert.ok(used.length > 10);
  for (const name of used) assert.ok(symbols.has(name), `missing icon ${name}`);
});

test("native event date-time inputs preserve unchanged instants and validate local edits", () => {
  const original = "2026-12-25T13:45:12.123456+05:30";
  const input = localDateTimeInput(original);
  assert.equal(localDateTimeOffset(input, original), original);
  const edited = localDateTimeOffset("2026-12-25T10:30");
  assert.equal(new Date(edited).getTime(), new Date(2026, 11, 25, 10, 30).getTime());
  assert.throws(() => localDateTimeOffset("2026-02-31T10:30"), /valid date/);
  assert.throws(() => localDateTimeOffset("2026-12-25T25:30"), /valid date and time/);
});

test("native event date-time conversion rejects daylight-saving gaps and preserves repeated times", () => {
  const previous = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    assert.throws(() => localDateTimeOffset("2026-03-08T02:30"), /does not exist/);
    const laterOccurrence = "2026-11-01T01:30:00-05:00";
    assert.equal(localDateTimeOffset("2026-11-01T01:30", laterOccurrence), laterOccurrence);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

function importFixture() {
  return {
    recipe: {
      name: "Example soup",
      ingredients: [{ qty: 2, unit: "g", name: "carrot", note: null }, { qty: null, unit: "to_taste", name: "salt" }],
      steps: ["Mix.", "Cook."],
      attribution: {
        credit: "Example authors", url: "https://example.com/source", revision_url: "https://example.com/revision",
        history_url: "https://example.com/history", license: "CC-BY-SA-4.0", license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
        changes: "Edited and translated.", machine_translated: true,
      },
    },
  };
}

test("recipe import uses the official API and preserves source attribution on save and edit", async () => {
  let request;
  const url = "https://cookbook.airon.app/#/en/r/plwb-7497";
  const imported = await importRecipe(url, async (endpoint, options) => {
    request = { endpoint, options };
    return Response.json(importFixture());
  });
  assert.equal(request.endpoint, "https://recipes.airon.app/v1/recipes/plwb:7497?lang=en");
  assert.equal(request.options.credentials, "omit");
  assert.equal(imported.ingredients, "2 g carrot\nto taste salt");
  assert.equal(imported.instructions, "Mix.\n\nCook.");
  assert.equal(imported.attribution.machineTranslated, true);
  const saved = { id: "imported", ...imported };
  const data = applyFoodChange(empty(), { type: "recipe-add", recipe: saved });
  const edited = applyFoodChange(data, {
    type: "recipe-edit", id: saved.id, expected: saved,
    recipe: { id: saved.id, name: "My soup", ingredients: saved.ingredients, instructions: saved.instructions, sourceUrl: url },
  });
  assert.deepEqual(edited.recipes[0].attribution, saved.attribution);
});

test("recipe import rejects unsupported links and incomplete source metadata without changing a recipe", async () => {
  let calls = 0;
  const fetcher = async () => { calls++; return Response.json(importFixture()); };
  await assert.rejects(importRecipe("https://example.com/recipe", fetcher), /not supported/);
  await assert.rejects(importRecipe("https://cookbook.airon.app.evil.example/#/en/r/plwb-1", fetcher), /not supported/);
  assert.equal(calls, 0);
  const invalid = importFixture();
  delete invalid.recipe.attribution.history_url;
  await assert.rejects(importRecipe("https://cookbook.airon.app/#/en/r/plwb-1", async () => Response.json(invalid)), /source information is incomplete/);
  await assert.rejects(importRecipe("https://cookbook.airon.app/#/en/r/plwb-1", async () => new Response(null, { status: 404 })), /404/);
});

test("meal scheduling copies ingredients once and removing a meal preserves them", () => {
  const data = applyFoodChange(empty(), { type: "recipe-add", recipe });
  const action = { type: "meal", day: "2027-01-05", slot: "Dinner", recipeId: recipe.id, expected: null };
  const scheduled = applyFoodChange(data, action);
  assert.deepEqual(scheduled.shopping.map((item) => item.name), ["Carrots", "Onion"]);
  const unchanged = applyFoodChange(scheduled, { ...action, expected: recipe.id });
  assert.equal(unchanged.shopping.length, 2);
  const removed = applyFoodChange(unchanged, { ...action, recipeId: null, expected: recipe.id });
  assert.equal(removed.meals.length, 0);
  assert.equal(removed.shopping.length, 2);
  assert.deepEqual(data.meals, []);
});

test("saving a day updates all slots atomically and copies only new ingredients", () => {
  const data = applyFoodChange(empty(), { type: "recipe-add", recipe });
  const change = { type: "meal-day", day: "2027-01-05", meals: [
    { slot: "Breakfast", recipeId: recipe.id, expected: null },
    { slot: "Lunch", recipeId: recipe.id, expected: null },
    { slot: "Dinner", recipeId: null, expected: null },
  ] };
  const saved = applyFoodChange(data, change);
  assert.equal(saved.meals.length, 2);
  assert.deepEqual(saved.shopping.map((item) => item.name), ["Carrots", "Onion"]);
  const again = applyFoodChange(saved, { ...change, meals: change.meals.map((meal) => ({ ...meal, expected: meal.recipeId })) });
  assert.equal(again.shopping.length, 2);
  assert.throws(() => applyFoodChange(saved, change), /changed on another device/);
  assert.equal(data.meals.length, 0);
  assert.throws(() => applyFoodChange(data, { ...change, meals: [change.meals[0], change.meals[0], change.meals[2]] }), /Invalid daily meal plan/);
});

test("conflicting changes and recipe deletion with newly scheduled meals do not overwrite data", () => {
  const initial = applyFoodChange(empty(), { type: "recipe-add", recipe });
  const scheduled = applyFoodChange(initial, { type: "meal", day: "2027-01-05", slot: "Lunch", recipeId: recipe.id, expected: null });
  assert.throws(() => applyFoodChange(scheduled, { type: "recipe-delete", id: recipe.id, expected: recipe, expectedMeals: [] }), /changed on another device/);
  assert.throws(() => applyFoodChange(scheduled, { type: "meal", day: "2027-01-05", slot: "Lunch", recipeId: null, expected: null }), /changed on another device/);
  const deleted = applyFoodChange(scheduled, { type: "recipe-delete", id: recipe.id, expected: recipe, expectedMeals: scheduled.meals });
  assert.deepEqual(deleted.meals, []);
  assert.equal(deleted.shopping.length, 2);
});

test("rejects malformed or unsafe food data", () => {
  assert.throws(() => validateFood({ ...empty(), version: 2 }), /invalid format/);
  assert.throws(() => applyFoodChange(empty(), { type: "recipe-add", recipe: { ...recipe, sourceUrl: "javascript:alert(1)" } }), /invalid recipe/);
  assert.throws(() => validateFood({ ...empty(), meals: [{ day: "2027-02-31", slot: "Lunch", recipeId: "missing" }] }), /invalid meal/);
});

function githubMock({ isPrivate = true, conflict = false } = {}) {
  let content = null;
  let sha = null;
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    const response = (body, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status });
    if (url.endsWith("/owner/private")) return response({ private: isPrivate, default_branch: "main" });
    if (options.method === "PUT") {
      if (conflict) return response({}, 409);
      const payload = JSON.parse(options.body);
      assert.equal(payload.branch, "main");
      assert.equal(payload.sha || null, sha);
      content = payload.content;
      sha = `sha-${calls.length}`;
      return response({ content: { sha } });
    }
    return content ? response({ type: "file", encoding: "base64", content, sha }) : response({}, 404);
  };
  return { fetcher, calls };
}

test("private repository sync reads latest data and writes UTF-8 content with the current SHA", async () => {
  const mock = githubMock();
  const repo = new FoodRepository("owner/private", "example-token", mock.fetcher);
  assert.deepEqual((await repo.read()).data, empty());
  const saved = await repo.change({ type: "recipe-add", recipe: { ...recipe, name: "Crème soup" } });
  assert.equal(saved.data.recipes[0].name, "Crème soup");
  assert.equal((await repo.read()).data.recipes[0].name, "Crème soup");
  const item = { id: "shopping-1", name: "Milk", source: "", checked: false };
  await repo.change({ type: "shopping-add", item });
  assert.equal((await repo.read()).data.shopping[0].name, "Milk");
});

test("sync refuses public repositories and reports write conflicts", async () => {
  const publicRepo = githubMock({ isPrivate: false });
  await assert.rejects(new FoodRepository("owner/private", "token", publicRepo.fetcher).read(), /private GitHub repository/);
  assert.equal(publicRepo.calls.length, 1);
  const conflicting = githubMock({ conflict: true });
  await assert.rejects(new FoodRepository("owner/private", "token", conflicting.fetcher).change({ type: "recipe-add", recipe }), /no changes were overwritten/);
});

test("sync refuses oversized data before writing", async () => {
  const manyRecipes = Array.from({ length: 60 }, (_, index) => ({
    ...recipe, id: String(index), instructions: "x".repeat(20000),
  }));
  const oversized = { version: 1, recipes: manyRecipes, meals: [], shopping: [] };
  const fetcher = async (url, options) => {
    if (url.endsWith("/owner/private")) return Response.json({ private: true, default_branch: "main" });
    if (options.method === "PUT") throw new Error("Oversized data was written.");
    return Response.json({ type: "file", encoding: "base64", sha: "old", content: Buffer.from(JSON.stringify(oversized)).toString("base64") });
  };
  const repo = new FoodRepository("owner/private", "token", fetcher);
  await assert.rejects(repo.change({ type: "shopping-add", item: { id: "new", name: "Milk", source: "", checked: false } }), /exceeds the 1 MB/);
});

function driveMock() {
  let data = null;
  let version = 0;
  const calls = [];
  return {
    calls,
    client: {
      async request(url, options = {}) {
        calls.push({ url, options });
        if (url.includes("uploadType=multipart")) {
          const parts = options.body.split("\r\n\r\n");
          data = JSON.parse(parts[2].split("\r\n--")[0]);
          return { id: "food-file", version: String(++version) };
        }
        if (options.method === "PATCH") {
          data = JSON.parse(options.body);
          return { id: "food-file", version: String(++version) };
        }
        if (url.includes("alt=media")) return structuredClone(data);
        return { files: data ? [{ id: "food-file", version: String(version) }] : [] };
      },
    },
  };
}

test("planner Drive sync stores a private snapshot and refuses conflicting edits", async () => {
  const drive = driveMock();
  const repo = new DrivePlannerRepository(drive.client);
  const base = emptyPlanner();
  const local = structuredClone(base);
  local.daily = { date: "2027-01-05", tasks: [{ listId: "list", taskId: "task" }] };
  await repo.syncSnapshot(base, local);
  assert.match(drive.calls.find((call) => call.options.method === "POST").options.body, /"name":"jarvis-planner-data\.json","parents":\["appDataFolder"\]/);
  assert.deepEqual((await repo.read()).data, local);
  const other = structuredClone(base);
  other.daily = { date: "2027-01-05", tasks: [{ listId: "list", taskId: "other" }] };
  await assert.rejects(repo.syncSnapshot(base, other), /Pending local changes were retained/);
});

test("fitness workouts support exercises and independently editable sets without mutating the original", () => {
  const original = emptyFitness();
  const workout = { id: "w", name: "Strength", exercises: [] };
  const exercise = { id: "e", name: "Squat", sets: [] };
  const set = { id: "s", reps: 8, weight: 40, unit: "kg", duration: null, notes: "Controlled" };
  const added = applyFitnessChange(original, { type: "workout-add", workout });
  const withExercise = applyFitnessChange(added, { type: "exercise-add", workoutId: "w", exercise });
  const withSet = applyFitnessChange(withExercise, { type: "set-add", workoutId: "w", exerciseId: "e", set });
  const edited = applyFitnessChange(withSet, { type: "set-edit", workoutId: "w", exerciseId: "e", setId: "s", set: { ...set, reps: 10, duration: 30 } });
  assert.equal(edited.workouts[0].exercises[0].sets[0].reps, 10);
  assert.equal(withSet.workouts[0].exercises[0].sets[0].reps, 8);
  assert.deepEqual(original.workouts, []);
  workout.name = "Changed";
  exercise.name = "Changed";
  set.reps = 99;
  assert.equal(added.workouts[0].name, "Strength");
  assert.equal(withExercise.workouts[0].exercises[0].name, "Squat");
  assert.equal(withSet.workouts[0].exercises[0].sets[0].reps, 8);
  assert.throws(() => applyFitnessChange(withSet, { type: "set-edit", workoutId: "w", exerciseId: "e", setId: "s", set: { ...set, id: "other" } }), /identity/);
  const deleted = applyFitnessChange(edited, { type: "exercise-delete", workoutId: "w", exerciseId: "e" });
  assert.deepEqual(deleted.workouts[0].exercises, []);
});

test("fitness set builder creates the requested number of matching sets", () => {
  const data = { version: 1, workouts: [{ id: "w", name: "Workout", exercises: [{ id: "e", name: "Bench", sets: [] }] }] };
  const setTemplate = { reps: 10, weight: 60, unit: "lb", duration: null, notes: "" };
  const sets = Array.from({ length: 3 }, (_, index) => ({ id: `s${index}`, ...setTemplate }));
  const updated = applyFitnessChange(data, { type: "set-add-many", workoutId: "w", exerciseId: "e", count: 3, sets });
  assert.equal(updated.workouts[0].exercises[0].sets.length, 3);
  assert.ok(updated.workouts[0].exercises[0].sets.every((set) => set.reps === 10 && set.weight === 60 && set.unit === "lb"));
  assert.throws(() => applyFitnessChange(data, { type: "set-add-many", workoutId: "w", exerciseId: "e", count: 2, sets }), /Invalid set count/);
  const cleared = applyFitnessChange(updated, { type: "sets-clear", workoutId: "w", exerciseId: "e" });
  assert.deepEqual(cleared.workouts[0].exercises[0].sets, []);
});

test("fitness rejects invalid and empty sets and missing workouts", () => {
  const data = { version: 1, workouts: [{ id: "w", name: "Workout", exercises: [{ id: "e", name: "Run", sets: [] }] }] };
  const set = { id: "s", reps: null, weight: null, unit: "lb", duration: null, notes: "" };
  assert.throws(() => applyFitnessChange(data, { type: "set-add", workoutId: "w", exerciseId: "e", set }), /invalid set/);
  assert.throws(() => applyFitnessChange(data, { type: "set-add", workoutId: "w", exerciseId: "e", set: { ...set, duration: -1 } }), /invalid set/);
  assert.throws(() => applyFitnessChange(data, { type: "workout-edit", workoutId: "missing", name: "Updated" }), /not found/);
  assert.equal(validateFitness(applyFitnessChange(data, { type: "set-add", workoutId: "w", exerciseId: "e", set: { ...set, notes: "Warm-up" } })).workouts[0].exercises[0].sets.length, 1);
});

test("fitness keeps legacy exercises valid and saves per-exercise rest", () => {
  const data = { version: 1, workouts: [{ id: "w", name: "Workout", exercises: [{ id: "e", name: "Squat", sets: [] }] }] };
  assert.equal(validateFitness(data), data);
  const edited = applyFitnessChange(data, { type: "exercise-edit", workoutId: "w", exerciseId: "e", name: "Squat", restSeconds: 0 });
  assert.equal(edited.workouts[0].exercises[0].restSeconds, 0);
  assert.equal(data.workouts[0].exercises[0].restSeconds, undefined);
  for (const value of [-1, 1.5, 3601, null]) {
    assert.throws(() => applyFitnessChange(data, { type: "exercise-edit", workoutId: "w", exerciseId: "e", name: "Squat", restSeconds: value }), /invalid exercise/);
  }
});

function guidedFixture() {
  return { id: "w", name: "Workout", exercises: [
    { id: "e1", name: "Squat", restSeconds: 10, sets: [
      { id: "s1", reps: 8, weight: 40, unit: "lb", duration: 5, notes: "" },
      { id: "s2", reps: 10, weight: 40, unit: "lb", duration: null, notes: "" },
    ] },
    { id: "e2", name: "Plank", restSeconds: 0, sets: [
      { id: "s3", reps: null, weight: null, unit: "lb", duration: 3, notes: "" },
    ] },
  ] };
}

test("guided modes require sets and timed intervals require every duration", () => {
  const workout = guidedFixture();
  assert.throws(() => new GuidedWorkout({ id: "w", name: "Empty", exercises: [] }, "manual", 0), /at least one set/);
  assert.throws(() => new GuidedWorkout(workout, "timed", 0), /Squat, set 2/);
  assert.throws(() => new GuidedWorkout(workout, "unknown", 0), /mode/);
  delete workout.exercises[0].restSeconds;
  assert.equal(new GuidedWorkout(workout, "manual", 0).current.restSeconds, DEFAULT_REST_SECONDS);
  workout.exercises[0].sets[1].duration = 0;
  assert.throws(() => new GuidedWorkout(workout, "timed", 0), /Squat, set 2/);
});

test("mixed guided sessions use deadlines, stop after rest and preserve the workout", () => {
  const workout = guidedFixture();
  const original = structuredClone(workout);
  const session = new GuidedWorkout(workout, "mixed", 1000);
  session.sync(5999);
  assert.equal(session.phase, "set");
  session.sync(10000);
  assert.equal(session.phase, "rest");
  assert.equal(session.remaining(10000), 6000);
  session.sync(40000);
  assert.equal(session.phase, "ready");
  assert.equal(session.index, 0);
  session.startNext(41000);
  assert.equal(session.isTimed(), false);
  assert.equal(session.remaining(50000), null);
  session.finishSet(50000);
  session.skipRest();
  session.startNext(51000);
  assert.equal(session.current.exercise, "Plank");
  session.sync(60000);
  assert.equal(session.phase, "complete");
  assert.equal(session.elapsed(90000), 53000);
  assert.deepEqual(workout, original);
});

test("guided timers pause and resume, support manual mode and skip zero rest", () => {
  const workout = guidedFixture();
  workout.exercises[0].restSeconds = 0;
  const session = new GuidedWorkout(workout, "mixed", 0);
  session.pause(2000);
  assert.equal(session.remaining(8000), 3000);
  assert.equal(session.elapsed(8000), 2000);
  session.resume(12000);
  session.sync(14999);
  assert.equal(session.phase, "set");
  session.sync(15000);
  assert.equal(session.phase, "ready");
  session.startNext(16000);
  session.finishSet(17000);
  assert.equal(session.phase, "ready");
  const manual = new GuidedWorkout(workout, "manual", 0);
  manual.sync(100000);
  assert.equal(manual.phase, "set");
  manual.finishSet(100000);
  assert.equal(manual.phase, "ready");
});

test("guided rest pauses without losing time and resumes to a ready state", () => {
  const session = new GuidedWorkout(guidedFixture(), "manual", 1000);
  session.finishSet(3000);
  session.pause(5000);
  assert.equal(session.remaining(50000), 8000);
  session.resume(20000);
  session.sync(27999);
  assert.equal(session.phase, "rest");
  session.sync(28000);
  assert.equal(session.phase, "ready");
  assert.equal(session.elapsed(28000), 12000);
  assert.throws(() => session.skipRest(), /no rest period/);
});

test("fitness Drive sync uses app data and retains pending changes on conflicts", async () => {
  const drive = driveMock();
  const repo = new DriveFitnessRepository(drive.client);
  const base = emptyFitness();
  const local = applyFitnessChange(base, { type: "workout-add", workout: { id: "w", name: "Strength", exercises: [] } });
  await repo.syncSnapshot(base, local);
  assert.match(drive.calls.find((call) => call.options.method === "POST").options.body, /"name":"jarvis-fitness-data\.json","parents":\["appDataFolder"\]/);
  assert.deepEqual((await repo.read()).data, local);
  const conflicting = applyFitnessChange(base, { type: "workout-add", workout: { id: "other", name: "Other", exercises: [] } });
  await assert.rejects(repo.syncSnapshot(base, conflicting), /Pending local changes were retained/);
  assert.deepEqual((await repo.read()).data, local);
});

test("Drive sync creates and updates separate data for each Google client", async () => {
  const first = driveMock();
  const second = driveMock();
  const repo = new DriveFoodRepository(first.client);
  assert.deepEqual((await repo.read()).data, empty());
  const saved = await repo.change({ type: "recipe-add", recipe });
  assert.equal(saved.sha, "1");
  assert.equal((await repo.read()).data.recipes[0].name, "Soup");
  await repo.change({ type: "shopping-add", item: { id: "item", name: "Milk", source: "", checked: false } });
  assert.equal((await repo.read()).data.shopping[0].name, "Milk");
  assert.deepEqual((await new DriveFoodRepository(second.client).read()).data, empty());
  assert.match(first.calls.find((call) => call.options.method === "POST").options.body, /"parents":\["appDataFolder"\]/);
});

test("Drive uploads keep their content type through the Google client", async () => {
  let saved = null;
  const client = new GoogleClient("token", 60, async (url, options) => {
    if (url.includes("uploadType=multipart")) {
      assert.match(options.headers["Content-Type"], /^multipart\/related; boundary=/);
      assert.equal(options.headers.Authorization, "Bearer token");
      saved = JSON.parse(options.body.split("\r\n\r\n")[2].split("\r\n--")[0]);
      return Response.json({ id: "food-file", version: "1" });
    }
    if (url.includes("uploadType=media")) {
      assert.equal(options.headers["Content-Type"], "application/json");
      saved = JSON.parse(options.body);
      return Response.json({ id: "food-file", version: "2" });
    }
    if (url.includes("alt=media")) return Response.json(saved);
    return Response.json({ files: saved ? [{ id: "food-file", version: "1" }] : [] });
  });
  const repo = new DriveFoodRepository(client);
  await repo.change({ type: "recipe-add", recipe });
  await repo.change({ type: "shopping-add", item: { id: "item", name: "Milk", source: "", checked: false } });
  assert.equal(saved.recipes[0].name, "Soup");
  assert.equal(saved.shopping[0].name, "Milk");
});

test("Drive sync refuses duplicate files and stale item edits", async () => {
  const duplicate = new DriveFoodRepository({ request: async () => ({ files: [{ id: "1" }, { id: "2" }] }) });
  await assert.rejects(duplicate.read(), /Multiple Jayvis food files/);
  const drive = driveMock();
  const repo = new DriveFoodRepository(drive.client);
  await repo.change({ type: "recipe-add", recipe });
  await assert.rejects(repo.change({ type: "recipe-edit", id: recipe.id, expected: { ...recipe, name: "Old" }, recipe }), /changed on another device/);
  assert.equal(drive.calls.filter((call) => call.options.method === "PATCH").length, 0);
});

test("Drive batches a local snapshot into one upload and recognizes a previously completed upload", async () => {
  const drive = driveMock();
  const repo = new DriveFoodRepository(drive.client);
  const base = empty();
  const withRecipe = applyFoodChange(base, { type: "recipe-add", recipe });
  const final = applyFoodChange(withRecipe, { type: "shopping-add", item: { id: "milk", name: "Milk", source: "", checked: false } });
  await repo.syncSnapshot(base, final);
  assert.equal(drive.calls.filter((call) => call.options.method === "POST" || call.options.method === "PATCH").length, 1);
  await repo.syncSnapshot(base, final);
  assert.equal(drive.calls.filter((call) => call.options.method === "POST" || call.options.method === "PATCH").length, 1);
  assert.deepEqual((await repo.read()).data, final);
});

test("Drive rejects a conflicting remote snapshot without overwriting it", async () => {
  const drive = driveMock();
  const repo = new DriveFoodRepository(drive.client);
  const base = empty();
  const local = applyFoodChange(base, { type: "recipe-add", recipe });
  await repo.change({ type: "shopping-add", item: { id: "remote", name: "Bread", source: "", checked: false } });
  await assert.rejects(repo.syncSnapshot(base, local), /Pending local changes were retained/);
  assert.deepEqual((await repo.read()).data.shopping.map((item) => item.name), ["Bread"]);
  assert.equal(drive.calls.filter((call) => call.options.method === "POST" || call.options.method === "PATCH").length, 1);
});

test("expired and revoked Google authorizations identify their client", async () => {
  const expired = new GoogleClient("token", 0);
  await assert.rejects(expired.request("https://example.com"), (error) => error instanceof GoogleAuthorizationError && error.client === expired);
  const revoked = new GoogleClient("token", 60, async () => new Response(null, { status: 401 }));
  await assert.rejects(revoked.request("https://example.com"), (error) => error instanceof GoogleAuthorizationError && error.client === revoked);
});

test("a renewed Google client retries a request refused with its old token", async () => {
  const sent = [];
  const client = new GoogleClient("old", 60, async (url, options) => {
    sent.push(options.headers.Authorization);
    if (sent.length > 1) return new Response('{"ok":true}');
    client.renew("new", 60);
    return new Response(null, { status: 401 });
  });
  assert.deepEqual(await client.request("https://example.com", { method: "PATCH", body: "{}" }), { ok: true });
  assert.deepEqual(sent, ["Bearer old", "Bearer new"]);
  const expired = new GoogleClient("old", 0, async () => new Response("{}"));
  expired.renew("new", 60);
  assert.deepEqual(await expired.request("https://example.com"), {});
});

test("a remembered account skips the chooser and only asks again for granted access", () => {
  const storage = memoryStorage();
  assert.equal(readAccount(storage), null);
  for (const raw of ["{", "null", '{"id":1}']) { storage.setItem(ACCOUNT_KEY, raw); assert.equal(readAccount(storage), null); }
  const account = { id: "p", email: "a@example.com", letters: false };
  storage.setItem(ACCOUNT_KEY, JSON.stringify(account));
  assert.deepEqual(readAccount(storage), account);
  const first = signInOptions(null), again = signInOptions(account);
  assert.equal(first.prompt, "select_account");
  assert.ok(first.scope.includes(LETTERS_SCOPE) && !("login_hint" in first));
  assert.equal(again.prompt, "");
  assert.equal(again.login_hint, "a@example.com");
  assert.ok(!again.scope.includes(LETTERS_SCOPE));
  assert.ok(signInOptions({ ...account, letters: true }).scope.includes(LETTERS_SCOPE));
});

test("another tab's session is used only when valid and for the same account", () => {
  const session = { token: "t", expiresAt: 2000, account: "p" }, raw = JSON.stringify(session);
  assert.deepEqual(sessionFor(raw, { id: "p" }, 1000), session);
  assert.equal(sessionFor(raw, { id: "q" }, 1000), null);
  assert.equal(sessionFor(raw, null, 1000), null);
  assert.equal(sessionFor(raw, { id: "p" }, 2000), null);
  assert.equal(sessionFor("{", { id: "p" }, 1000), null);
  assert.equal(sessionFor(null, { id: "p" }, 1000), null);
});

test("focus timers count down, pause and wait for a choice at the end", () => {
  const start = startPhase({ listId: "l", taskId: "t" }, "focus", 25, 1000), minute = 60_000;
  assert.equal(focusLeft(start, 1000), 25 * minute);
  assert.equal(settleFocus(start, 1000 + 24 * minute), start);
  const paused = togglePause(start, 1000 + 10 * minute);
  assert.ok(isPaused(paused));
  assert.equal(settleFocus(paused, 1000 + 99 * minute), paused);
  const resumed = togglePause(paused, 1000 + 99 * minute);
  assert.equal(focusLeft(resumed, 1000 + 99 * minute), 15 * minute);
  const over = settleFocus(resumed, 1000 + 114 * minute);
  assert.equal(over.phase, "over");
  assert.equal(settleFocus(over, Infinity), over);
  assert.throws(() => togglePause(over), /finished/);
  assert.equal(settleFocus(startPhase(over, "rest", 5, 0), 5 * minute).phase, "ready");
});

test("focus settings are checked and saved timers restore safely", () => {
  assert.deepEqual(focusSettings({ focus: "50", rest: "0", sound: false }), { focus: 50, rest: 0, sound: false });
  for (const bad of [{ focus: "0", rest: "5" }, { focus: "1.5", rest: "5" }, { focus: "181", rest: "5" }, { focus: "25", rest: "61" }, { focus: "25", rest: "" }]) assert.throws(() => focusSettings(bad), /whole number/);
  const session = startPhase({ listId: "l", taskId: "t" }, "focus", 25, 0), saved = JSON.stringify({ focus: 40, rest: 10, sound: false, session });
  assert.deepEqual(readFocus(saved, 1000), { focus: 40, rest: 10, sound: false, session });
  assert.equal(readFocus(saved, 24 * 3_600_000).session, null);
  for (const raw of [null, "{", "3", '{"focus":-1,"session":{"phase":"focus"}}']) assert.deepEqual(readFocus(raw), { ...FOCUS_DEFAULTS, session: null });
});

test("Google sessions persist across tabs and migrate a valid legacy tab session", () => {
  const storage = memoryStorage(), legacy = memoryStorage();
  const session = { token: "token", expiresAt: 2000 };
  legacy.setItem(SESSION_KEY, JSON.stringify(session));
  assert.deepEqual(readGoogleSession(storage, legacy, 1000), session);
  assert.equal(legacy.getItem(SESSION_KEY), null);
  assert.deepEqual(readGoogleSession(storage, memoryStorage(), 1000), session);
  storage.removeItem(SESSION_KEY);
  assert.equal(readGoogleSession(storage, memoryStorage(), 1000), null);
});

test("Google sessions reject expired and malformed cached tokens", () => {
  const storage = memoryStorage(), legacy = memoryStorage();
  storage.setItem(SESSION_KEY, JSON.stringify({ token: "expired", expiresAt: 1000 }));
  assert.equal(readGoogleSession(storage, legacy, 1000), null);
  assert.equal(storage.getItem(SESSION_KEY), null);
  for (const raw of ["", "{", JSON.stringify({ token: "", expiresAt: 2000 })]) {
    storage.setItem(SESSION_KEY, raw);
    assert.throws(() => readGoogleSession(storage, legacy, 1000), /invalid/);
    assert.equal(storage.getItem(SESSION_KEY), null);
  }
});

test("calendar windows handle month boundaries, multiday events, and dates", () => {
  const window = calendarWindow("month", parseDate("2028-02-15"));
  assert.equal(localDate(window.start), "2028-01-31");
  assert.equal(localDate(window.end), "2028-03-06");
  const days = groupEvents([{ start: { date: "2028-02-01" }, end: { date: "2028-02-03" } }], parseDate("2028-02-01"), parseDate("2028-02-04"));
  assert.deepEqual(Object.values(days).map((events) => events.length), [1, 1, 0]);
  assert.equal(localDate(addDays(parseDate("2027-12-31"), 1)), "2028-01-01");
  assert.throws(() => parseDate("2027-02-29"), /valid date/);
  assert.throws(() => eventTimes("2027-02-30T10:00:00Z", "2027-03-02T10:00:00Z", false), /valid date/);
  assert.throws(() => eventTimes("2027-01-01", "2027-01-01", true), /end date/);
});

test("upcoming ranks imminent events, overdue, today, later and undated, skipping what is over", () => {
  const now = new Date(2027, 0, 5, 12), at = (day, hour, minute = 0) => ({ dateTime: new Date(2027, 0, day, hour, minute).toISOString() });
  const event = (id, start, end, extra = {}) => ({ id, start, end, ...extra });
  const due = (title, day, extra = {}) => ({ title, ...(day ? { due: `2027-01-${day}T00:00:00.000Z` } : {}), ...extra });
  const lists = [{ id: "list", tasks: [due("Undated"), due("Later", "08"), due("Today", "05"), due("Late", "04"), due("Later still", "20"),
    due("Latest", "02"), due("Finished", "01", { status: "completed" }), due("Deadline", "19", { deadline: { date: { year: 2027, month: 1, day: 3 } } })] }];
  const evening = event("evening", at(5, 18), at(5, 19));
  const events = [evening, evening, event("tomorrow", at(6, 9), at(6, 10)), event("working", at(5, 9), at(5, 17)), event("soon", at(5, 12, 30), at(5, 13)),
    event("over", at(5, 11), at(5, 12)), event("all-day", { date: "2027-01-05" }, { date: "2027-01-06" }),
    event("declined", at(5, 14), at(5, 15), { attendees: [{ self: true, responseStatus: "declined" }] })];
  const names = (items) => items.map((item) => item.event?.id ?? item.task.title);
  const ranked = rankUpcoming(lists, events, now);
  assert.deepEqual(names(ranked), ["soon", "Latest", "Deadline", "Late", "Today", "working", "evening", "tomorrow", "Later", "Later still", "Undated"]);
  assert.deepEqual(names(upcomingList(ranked.slice(1), now, 4)), ["Latest", "Deadline", "Late", "evening"], "the next event is never crowded out");
  assert.deepEqual(names(upcomingList(ranked.slice(7), now)), ["tomorrow", "Later", "Later still", "Undated"], "with room, every open task is listed");
  assert.deepEqual(upcomingList([], now), []);
});

test("an event leads from 30 minutes before until 15 minutes after it starts", () => {
  const events = [{ id: "call", start: { dateTime: new Date(2027, 0, 5, 12).toISOString() }, end: { dateTime: new Date(2027, 0, 5, 13).toISOString() } }];
  const soon = (hour, minute) => rankUpcoming([], events, new Date(2027, 0, 5, hour, minute))[0]?.soon;
  assert.deepEqual([soon(11, 29), soon(11, 30), soon(12, 14), soon(12, 15), soon(13, 0)], [false, true, true, false, undefined]);
});

test("finances sync creates and updates one private Google Drive app-data file", async () => {
  let data = null;
  let version = 0;
  const calls = [];
  const client = {
    async request(url, options = {}) {
      calls.push({ url, options });
      if (url.includes("uploadType=multipart")) {
        data = JSON.parse(options.body.split("\r\n\r\n")[2].split("\r\n--")[0]);
        return { id: "finances-file", version: String(++version) };
      }
      if (options.method === "PATCH") {
        data = JSON.parse(options.body);
        return { id: "finances-file", version: String(++version) };
      }
      if (url.includes("alt=media")) return structuredClone(data);
      return { files: data ? [{ id: "finances-file", version: String(version) }] : [] };
    },
  };
  const repo = new DriveFinancesRepository(client);
  assert.deepEqual((await repo.read()).data, emptyFinances());
  const base = emptyFinances();
  const local = structuredClone(base);
  local.budget.income = 5000;
  const saved = await repo.syncSnapshot(base, local);
  assert.equal(saved.data.budget.income, 5000);
  assert.match(calls.find((call) => call.options.method === "POST").options.body, /jarvis-finances-data\.json/);
  assert.deepEqual((await repo.read()).data, local);
  validateFinances(local);
});

test("finances sync rejects remote conflicts and malformed data", async () => {
  const repo = new DriveFinancesRepository({
    async request(url) {
      if (url.includes("alt=media")) return { version: 1, budget: { month: "2026-12", income: 7000, categories: [] }, debts: [], plan: Array.from({ length: 5 }, () => ({ year: 2026, goal: "", target: 0 })) };
      return { files: [{ id: "finances-file", version: "2" }] };
    },
  });
  const base = emptyFinances();
  const local = structuredClone(base);
  local.budget.income = 4000;
  await assert.rejects(repo.syncSnapshot(base, local), /changed on another device/);
  assert.throws(() => validateFinances({ version: 1 }), /invalid format/);
});

test("five-year plans accept legacy goals and persist validated completed tasks", async () => {
  const legacy = emptyFinances(2027);
  legacy.plan[0].goal = "Save for a home";
  legacy.plan[0].target = 5000;
  assert.equal(validateFinances(legacy), legacy);
  const updated = structuredClone(legacy);
  updated.plan[0].tasks = [{ text: "Save for a home", completed: true }, { text: "Set a monthly budget", completed: false }];
  const repo = new DriveFinancesRepository({ request: async () => { throw new Error("unexpected request"); } });
  repo.read = async () => ({ data: legacy, id: "file", sha: "1" });
  repo.write = async (current, data) => ({ data, id: current.id, sha: "2" });
  assert.deepEqual((await repo.syncSnapshot(legacy, updated)).data.plan[0], updated.plan[0]);
  assert.equal(updated.plan[0].target, 5000);
  for (const task of [{ text: "", completed: true }, { text: "Task", completed: "yes" }, { text: "x".repeat(501), completed: false }]) {
    const invalid = structuredClone(updated);
    invalid.plan[0].tasks = [task];
    assert.throws(() => validateFinances(invalid), /invalid five-year plan/);
  }
});

test("five-year text preserves existing goals, targets and task states without reviving removed tasks", () => {
  const data = emptyFinances(2027);
  assert.equal(fiveYearPlanText(data), "");
  data.plan[0].goal = "Legacy goal";
  data.plan[0].target = 5000.25;
  data.plan[1].tasks = [{ text: "Finished", completed: true }, { text: "Next", completed: false }];
  data.plan[2].goal = "Removed";
  data.plan[2].tasks = [];
  assert.equal(fiveYearPlanText(data), "2027 (target: 5000.25)\n[ ] Legacy goal\n2028\n[x] Finished\n[ ] Next");
  const originalPlan = structuredClone(data.plan);
  data.planText = "My new plan\nAnother line";
  assert.equal(fiveYearPlanText(validateFinances(data)), data.planText);
  assert.deepEqual(data.plan, originalPlan);
  data.planText = "";
  assert.equal(fiveYearPlanText(validateFinances(data)), "");
  data.planText = 123;
  assert.throws(() => validateFinances(data), /invalid format/);
});

test("Google pagination and task writes use correct API parameters", async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/users/@me/lists")) return Response.json({ items: [{ id: "list", title: "Tasks" }] });
    if (options.method === "PATCH") return Response.json({ id: "task" });
    return Response.json({ items: [{ id: "task", title: "Example" }] });
  };
  const client = new GoogleClient("token", 3600, fetcher);
  assert.equal((await client.loadTasks())[0].tasks[0].title, "Example");
  assert.match(calls[1].url, /showCompleted=true/);
  assert.match(calls[1].url, /showAssigned=true/);
  await client.task("complete", "list", "task", { status: "completed" });
  assert.deepEqual(JSON.parse(calls[2].options.body), { status: "completed" });
});

test("five-year plan text converts to a checklist without losing goals", () => {
  const text = "Buy a house\n\n- Learn Japanese\n2027 (target: 5000.25)\n[ ] Legacy goal\n2028\n[x] Finished";
  const lines = parsePlan(text);
  assert.equal(formatPlan(lines), "[ ] Buy a house\n[ ] Learn Japanese\n2027 (target: 5000.25)\n[ ] Legacy goal\n2028\n[x] Finished");
  assert.deepEqual(parsePlan(formatPlan(lines)), lines);
  assert.equal(planYear(lines, 1), "");
  assert.equal(planYear(lines, 3), "2027");
  assert.equal(formatPlan(lines.toSpliced(3, 1)).includes("2027 (target: 5000.25)"), true, "a year with a target is kept");
  assert.equal(formatPlan(lines.toSpliced(5, 1)).includes("2028"), false, "an empty year disappears");
  assert.deepEqual(parsePlan("[ ] 2029"), [{ type: "item", text: "2029", done: false }]);
});

test("plan goals are added under their year in order", () => {
  let lines = addPlanItem([], { text: "Later" }, "2030");
  lines = addPlanItem(lines, { text: "Sooner" }, "2028");
  lines = addPlanItem(lines, { text: "Any time" });
  lines = addPlanItem(lines, { text: "Also sooner", done: true }, "2028");
  assert.equal(formatPlan(lines), "[ ] Any time\n2028\n[ ] Sooner\n[x] Also sooner\n2030\n[ ] Later");
});

test("budget dates roll over monthly and are validated", () => {
  const at = (day, ...from) => { const date = nextDueDate(day, new Date(...from)); return [date.getFullYear(), date.getMonth() + 1, date.getDate()]; };
  assert.deepEqual(at(15, 2027, 0, 15), [2027, 1, 15]);
  assert.deepEqual(at(5, 2026, 11, 31), [2027, 1, 5]);
  assert.deepEqual(at(31, 2027, 1, 3), [2027, 2, 28]);
  const data = emptyFinances(2027);
  data.budget.categories.push({ id: "a", name: "Rent", planned: 1, actual: 0, dueDay: 1, autopay: true });
  validateFinances(data);
  for (const bad of [{ dueDay: 0 }, { dueDay: 32 }, { dueDay: 1.5 }, { autopay: "yes" }]) {
    const copy = structuredClone(data);
    Object.assign(copy.budget.categories[0], bad);
    assert.throws(() => validateFinances(copy), /invalid budget category/);
  }
});

test("paid items reset each month and unpaid bills become overdue", () => {
  const now = new Date(2027, 0, 10), bill = { id: "a", name: "Rent", planned: 1, actual: 0, dueDay: 31, autopay: false };
  const status = (item, at) => { const { paid, due, late } = billStatus(item, at); return [paid, localDate(due), late]; };
  assert.deepEqual(status(bill, now), [false, "2027-01-31", false]);
  togglePaid(bill, now);
  assert.equal(bill.paid, "2027-01");
  assert.deepEqual(status(bill, now), [true, "2027-02-28", false]);
  assert.equal(isPaid(bill, new Date(2027, 1, 1)), false, "a new month starts unpaid");
  togglePaid(bill, now);
  assert.equal("paid" in bill, false);
  assert.deepEqual(status({ ...bill, dueDay: 5 }, now), [false, "2027-01-05", true]);
  assert.equal(billStatus({ ...bill, dueDay: 10 }, new Date(2027, 0, 10, 18)).late, false, "not overdue on the day");
  assert.equal(billStatus({ ...bill, dueDay: 5, autopay: true }, now).late, false);
  assert.deepEqual(status({ ...bill, dueDay: 5, paid: "2026-12" }, new Date(2026, 11, 20)), [true, "2027-01-05", false]);
  const data = emptyFinances(2027);
  data.budget.categories.push({ ...bill, paid: "2027-01" }, { ...bill, id: "b", dueDay: undefined }, { ...bill, id: "c", dueDay: 2 });
  data.debts.push({ id: "d", name: "Card", balance: 1, minimum: 1, rate: 1, paid: "2027-01" });
  validateFinances(data);
  assert.deepEqual(recurringBills(data).map((item) => item.id), ["c", "a"]);
  for (const list of ["categories", "debts"]) for (const paid of [true, "2027-13", "", null]) {
    const copy = structuredClone(data);
    (list === "debts" ? copy.debts : copy.budget.categories)[0].paid = paid;
    assert.throws(() => validateFinances(copy), /invalid (?:budget category|debt)/);
  }
});

test("the former Tasks card is dropped from saved cards without changing the rest", () => {
  const saved = readCards(JSON.stringify([{ id: "schedule", visible: true }, { id: "tasks", visible: true }, { id: "calendar", visible: false }, { id: "focus", visible: true }]));
  assert.deepEqual(saved.filter((card) => ["schedule", "tasks", "calendar", "focus"].includes(card.id)),
    [{ id: "schedule", visible: true }, { id: "calendar", visible: false }, { id: "focus", visible: true }]);
});

const LETTERS = {
  collection: `Northway Recovery LLC
PO Box 1234
Springfield, IL 62701

Date: December 12, 2026
To: Sample Person

Northway Recovery LLC is a debt collector. We are trying to collect a debt that you owe to Lakeside Bank.
Account number: XXXX-XXXX-4821
As of June 1, 2026, you owed: $1,100.00
You were charged this amount in interest: + $75.50
Total amount of the debt now: $1,175.50
Respond by January 20, 2027`,
  card: `LAKESIDE BANK
Credit Card Statement
Statement Date 12/05/26
Account ending in 9930
Previous Balance $2,300.00
New Balance
$2,412.37
Minimum Payment Due: $48.00
Payment Due Date: 01/02/2027
Credit Limit $5,000`,
};

test("letter text suggests the details of a debt and leaves unknown ones blank", () => {
  const now = new Date(2027, 0, 1);
  assert.deepEqual(readLetter(LETTERS.collection, [], now), { debtId: "", name: "Northway Recovery LLC", type: "Collections", account: "4821", balance: "1175.5", minimum: "", dueDate: "2027-01-20", date: "2026-12-12" });
  assert.deepEqual(readLetter(LETTERS.card, [], now), { debtId: "", name: "LAKESIDE BANK", type: "Credit card", account: "9930", balance: "2412.37", minimum: "48", dueDate: "2027-01-02", date: "2026-12-05" });
  const blank = readLetter("Hello there", [], now);
  assert.deepEqual([blank.balance, blank.minimum, blank.date, blank.dueDate, blank.account, blank.type], ["", "", "", "", "", ""]);
  assert.equal(readLetter("Minimum payment due $35.00", [], now).balance, "", "a payment is never offered as the total owed");
  assert.equal(readLetter("", [], now).name, "");
});

test("letters match a debt by account, then by name, but never across account numbers", () => {
  const now = new Date(2027, 0, 1), match = (debts) => readLetter(LETTERS.card, debts, now).debtId;
  assert.equal(match([{ id: "a", name: "Visa", account: "9930" }, { id: "b", name: "Lakeside Bank" }]), "a");
  assert.equal(match([{ id: "b", name: "Lakeside Bank" }]), "b");
  assert.equal(match([{ id: "b", name: "Lakeside Bank", account: "1111" }]), "");
  assert.equal(match([{ id: "b", name: "Side" }]), "");
});

test("only the newest letter sets a debt's balance, and totals count each debt once", () => {
  const debt = { id: "d", name: "Card", balance: 0, minimum: 0, rate: 20 };
  assert.equal(applyLetter(debt, { id: "1", date: "2026-12-05", balance: 900 }, { minimum: 30, account: "9930", type: "Credit card", dueDate: "2027-01-02" }), true);
  assert.equal(applyLetter(debt, { id: "2", date: "2026-11-05", balance: 1000 }, { minimum: 99, dueDate: "2026-12-02" }), false);
  assert.deepEqual([debt.balance, debt.minimum, debt.dueDate, debt.letters.map((letter) => letter.id)], [900, 30, "2027-01-02", ["1", "2"]]);
  const now = new Date(2027, 0, 10);
  assert.deepEqual(debtDue(debt, now), { day: "2027-01-02", late: true });
  assert.equal(debtDue({ ...debt, paid: "2027-01" }, now), null);
  assert.deepEqual(groupDebts([debt, { ...debt, type: undefined, balance: 50 }, { ...debt, type: "Medical", balance: 2000 }]).map(({ type, total }) => [type, total]), [["Medical", 2000], ["Credit card", 900], ["Not sorted", 50]]);
  const data = emptyFinances(2027);
  data.debts.push(debt);
  validateFinances(data);
  for (const bad of [{ type: "Nope" }, { account: "12345" }, { dueDate: "soon" }, { letters: [{ id: "", date: "2027-01-01", balance: 1 }] }]) {
    assert.throws(() => validateFinances({ ...data, debts: [{ ...debt, ...bad }] }), /invalid debt/);
  }
});

test("letter scans are read through a temporary document that is always deleted", async () => {
  const calls = [];
  let exportStatus = 200;
  const client = new GoogleClient("token", 3600, async (url, { method = "GET", body }) => {
    calls.push(`${method} ${url.replace("https://www.googleapis.com/", "").split("?")[0]}`);
    if (url.includes("/export")) return new Response("Letter text", { status: exportStatus });
    if (method === "DELETE") return new Response(null, { status: 204 });
    if (url.includes("/upload/")) return Response.json({ id: (await body.text()).includes("google-apps.document") ? "temp" : "scan" });
    return Response.json(method === "GET" ? { files: [] } : { id: "folder" });
  });
  const store = new DriveLetterStore(client), file = new Blob(["x"], { type: "application/pdf" });
  const reading = ["POST upload/drive/v3/files", "GET drive/v3/files/temp/export", "DELETE drive/v3/files/temp"];
  assert.equal(await store.read(file), "Letter text");
  assert.deepEqual(calls.splice(0), reading);
  exportStatus = 500;
  await assert.rejects(store.read(file), /500/);
  assert.deepEqual(calls.splice(0), reading);
  assert.equal(await store.save(file, "2027-01-01 Card"), "scan");
  assert.deepEqual(calls, ["GET drive/v3/files", "POST drive/v3/files", "POST upload/drive/v3/files"]);
  const refused = new DriveLetterStore(new GoogleClient("token", 3600, async () => new Response("", { status: 403 })));
  await assert.rejects(refused.read(file), /sign in again/);
});

test("automatic sessions fill missing durations, run hands-free and catch up after sleeping", () => {
  const set = (id, duration) => ({ id, reps: 5, weight: null, unit: "lb", duration, notes: "" });
  const workout = { id: "w", name: "W", exercises: [{ id: "e", name: "Squat", restSeconds: 10, sets: [set("1", null), set("2", 20), set("3", null)] }] };
  const session = new GuidedWorkout(workout, "timed", 0, { setSeconds: 30 });
  session.sync(29999);
  assert.deepEqual([session.phase, session.index], ["set", 0]);
  session.sync(30000);
  assert.equal(session.phase, "rest");
  session.sync(40000);
  assert.deepEqual([session.phase, session.index, session.remaining(40000)], ["set", 1, 20000]);
  session.finishSet(45000);
  session.skipRest(46000);
  assert.deepEqual([session.phase, session.index, session.remaining(46000)], ["set", 2, 30000]);
  const asleep = new GuidedWorkout(workout, "timed", 0, { setSeconds: 30 });
  asleep.sync(65000);
  assert.deepEqual([asleep.phase, asleep.index], ["rest", 1]);
  asleep.sync(1e7);
  assert.deepEqual([asleep.phase, asleep.elapsed(2e7)], ["complete", 100000]);
  assert.equal(workout.exercises[0].sets[0].duration, null);
  for (const setSeconds of [0, 1.5, NaN, 3601]) assert.throws(() => new GuidedWorkout(workout, "timed", 0, { setSeconds }), /Seconds per set/);
});

test("bill reminders repeat monthly, pop up ahead of time and skip ones already missed", async () => {
  const previous = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const bill = (dueDay, days, extra = {}) => ({ name: "Rent", dueDay, autopay: false, reminder: { eventId: "e", days, time: "09:00" }, ...extra });
    const now = new Date(2027, 0, 4, 12);
    const body = billEvent(bill(5, 0), now, "America/New_York");
    assert.equal(body.summary, "Pay Rent");
    assert.equal(body.start.dateTime, "2027-01-05T09:00:00-05:00");
    assert.equal(body.end.dateTime, "2027-01-05T09:15:00-05:00");
    assert.deepEqual(body.recurrence, ["RRULE:FREQ=MONTHLY;BYMONTHDAY=5"]);
    assert.deepEqual(body.reminders, { useDefault: false, overrides: [{ method: "popup", minutes: 0 }] });
    assert.equal(localDate(nextReminder(bill(5, 1), now).at), "2027-02-04", "this month's reminder time has passed");
    assert.equal(billEvent(bill(5, 3), now, "UTC").reminders.overrides[0].minutes, 4320);
    assert.equal(billEvent(bill(5, 0, { autopay: true }), now, "UTC").summary, "Rent comes out");
    const client = new LocalTestClient(memoryStorage());
    await client.event("create", null, { id: "last", ...billEvent(bill(31, 0), now, "America/New_York") });
    const days = (await client.loadEvents(new Date(2027, 0, 1), new Date(2027, 4, 1))).map((event) => event.id);
    assert.deepEqual(days, ["last_2027-01-31", "last_2027-02-28", "last_2027-03-31", "last_2027-04-30"]);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("bill reminder events are reused, recreated, removed and safely retried", async () => {
  const calls = [];
  let fail = {};
  const client = new GoogleClient("token", 3600, async (url, { method, body }) => {
    const id = url.split("/events/")[1] ?? JSON.parse(body).id;
    calls.push(`${method} ${id}`);
    const status = fail[method] ?? 200;
    return status === 200 ? Response.json({}) : new Response("", { status });
  });
  const now = new Date(2027, 0, 1), off = { name: "Rent", dueDay: 5, autopay: false };
  const on = { ...off, reminder: { eventId: "old", days: 1, time: "09:00" } };
  const run = (before, after, failures = {}) => { fail = failures; calls.length = 0; return syncBillEvent(client, before, after, "new", now, "UTC"); };
  assert.equal(await run(undefined, on), "new");
  assert.deepEqual(calls, ["POST new"]);
  assert.equal(await run(on, { ...on, actual: 50 }), null);
  assert.deepEqual(calls, [], "amount changes do not touch the calendar");
  assert.equal(await run(on, { ...on, dueDay: 6 }), "old");
  assert.deepEqual(calls, ["PATCH old"]);
  assert.equal(await run(on, { ...on, dueDay: 6 }, { PATCH: 404 }), "new");
  assert.deepEqual(calls, ["PATCH old", "POST new"]);
  assert.equal(await run(undefined, on, { POST: 409 }), "new");
  assert.deepEqual(calls, ["POST new", "PATCH new"], "a retry updates the event that was already made");
  assert.equal(await run(on, off, { DELETE: 410 }), null);
  assert.deepEqual(calls, ["DELETE old"]);
  await assert.rejects(run(undefined, on, { POST: 500 }), /500/);
  const data = emptyFinances(2027);
  data.budget.categories.push({ id: "a", planned: 1, actual: 0, ...on });
  validateFinances(data);
  for (const bad of [{ dueDay: undefined }, { reminder: { ...on.reminder, time: "25:00" } }, { reminder: { ...on.reminder, days: -1 } }, { reminder: null }]) {
    assert.throws(() => validateFinances({ ...data, budget: { ...data.budget, categories: [{ ...data.budget.categories[0], ...bad }] } }), /invalid budget category/);
  }
});

test("task reminders use one valid event per task and survive a round trip", async () => {
  const previous = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    assert.match(taskEventId("MTIz_-aZ"), /^[a-v0-9]{5,1024}$/);
    assert.notEqual(taskEventId("aB"), taskEventId("Ab"));
    const reminder = { day: "2027-03-15", time: "08:30", days: 3 }, id = taskEventId("t");
    const client = new LocalTestClient(memoryStorage());
    await client.event("create", null, { summary: "Unrelated", start: { dateTime: "2027-03-15T09:00:00Z" }, end: { dateTime: "2027-03-15T10:00:00Z" } });
    await putReminder(client, id, taskEvent("Call", reminder, "America/New_York"));
    await putReminder(client, id, taskEvent("Call back", reminder, "America/New_York"));
    const events = await client.loadTaskReminders();
    assert.deepEqual(events.map(readTaskEvent), [{ eventId: id, title: "Call back", ...reminder }]);
    assert.equal(events[0].reminders.overrides[0].minutes, 4320);
    assert.equal(localDateTimeInput(reminderTime(reminder)), "2027-03-12T08:30");
    await removeReminder(client, id);
    await removeReminder(client, id);
    assert.equal((await client.loadTaskReminders()).length, 0);
    let requested;
    await new GoogleClient("token", 3600, async (url) => { requested = new URL(url); return Response.json({ items: [] }); }).loadTaskReminders();
    assert.equal(requested.searchParams.get("privateExtendedProperty"), "jarvis=task");
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("saving a week keeps other meals, lists repeated ingredients once and rejects conflicts whole", () => {
  let data = applyFoodChange(empty(), { type: "recipe-add", recipe });
  data = applyFoodChange(data, { type: "meal", day: "2027-01-05", slot: "Dinner", recipeId: recipe.id, expected: null });
  const meals = Array.from({ length: 7 }, (_, index) => ({ day: `2027-01-0${index + 3}`, slot: "Breakfast", recipeId: recipe.id, expected: null }));
  const saved = applyFoodChange(data, { type: "meal-week", meals });
  assert.equal(saved.meals.length, 8);
  assert.deepEqual(saved.shopping.map((item) => [item.name, item.source]), [["Carrots", "Soup"], ["Onion", "Soup"]]);
  const cleared = applyFoodChange(saved, { type: "meal-week", meals: [{ ...meals[0], recipeId: null, expected: recipe.id }] });
  assert.equal(cleared.meals.length, 7);
  assert.equal(cleared.shopping.length, 2);
  assert.throws(() => applyFoodChange(saved, { type: "meal-week", meals }), /changed on another device/);
  assert.equal(data.meals.length, 1);
});

test("the round clock maps positions to hours and minutes", () => {
  const at = (turn, radius, options) => clockValue(Math.sin(turn * 2 * Math.PI) * radius, -Math.cos(turn * 2 * Math.PI) * radius, options);
  const am = { part: "hour", hour: 9, twelve: true }, pm = { ...am, hour: 15 }, full = { ...am, twelve: false }, minute = { part: "minute" };
  assert.deepEqual([at(0, .8, am), at(.25, .8, am), at(0, .8, pm), at(11 / 12, .8, pm)], [0, 3, 12, 23]);
  assert.deepEqual([at(0, .8, full), at(.25, .8, full), at(0, .5, full), at(.25, .5, full)], [12, 3, 0, 15]);
  assert.deepEqual([at(17 / 60, .8, minute), at(17 / 60, .8, { ...minute, exact: true }), at(.995, .8, { ...minute, exact: true })], [15, 17, 0]);
});

test("the picker month starts on Monday and holds every day once", () => {
  for (const [year, month, count, lead] of [[2027, 1, 28, 0], [2028, 1, 29, 1], [2027, 7, 31, 6]]) {
    const cells = monthCells(year, month);
    assert.equal(cells.length, 42);
    assert.deepEqual(cells.filter(Boolean).map((date) => date.getDate()), Array.from({ length: count }, (_, index) => index + 1));
    assert.equal(cells.findIndex(Boolean), lead);
  }
});

test("shopping amounts are added up and plain ingredients are listed once", () => {
  const list = (...lines) => { const items = []; for (const [line, count] of lines) addToShopping(items, line, "Soup", count); return items.map((item) => item.name); };
  for (const [line, expected] of [
    ["Rice", "Rice"], ["1 cup rice", "7 cups rice"], ["1/2 cup milk", "3 1/2 cups milk"], ["1½ tsp salt", "10 1/2 tsp salt"], ["400g chicken", "2800g chicken"],
    ["2 eggs", "14 eggs"], ["2-3 carrots", "14-21 carrots"], ["1 (14 oz) can tomatoes", "7 (14 oz) can tomatoes"], ["0.5 kg flour", "3.5kg flour"],
    ["Chicken, 500 g", "Chicken, 3500g"], ["Eggs x2", "Eggs ×14"], ["Juice of 1 lemon", "Juice of 1 lemon ×7"], ["1 clove garlic", "7 cloves garlic"], ["1,000 g potatoes", "7000g potatoes"],
  ]) assert.deepEqual(list([line, 7]), [expected], line);
  assert.deepEqual(list(["1/3 cup oil", 1], ["2/3 cup Oil", 1]), ["1 cup oil"]);
  assert.deepEqual(list(["1 onion", 1], ["2 onions", 1]), ["3 onions"]);
  assert.deepEqual(list(["1 tbsp oil", 1], ["1 tablespoon oil", 1], ["1 cup oil", 1], ["oil", 1]), ["2 tbsp oil", "1 cup oil", "oil"]);
  assert.deepEqual(list(["Juice of 1 lemon", 2], ["Juice of 1 lemon", 1]), ["Juice of 1 lemon ×3"]);
  assert.deepEqual(list(["Bread", 1], ["Breadcrumbs", 1]), ["Bread", "Breadcrumbs"]);
  assert.deepEqual(list(["1 cup rice", 1]), ["1 cup rice"], "a single item keeps its wording");
  const items = [{ id: "a", name: "Rice", source: "", checked: true }];
  addToShopping(items, "Rice", "Soup");
  addToShopping(items, "rice", "Curry");
  assert.deepEqual(items.map((item) => [item.name, item.source, item.checked]), [["Rice", "", true], ["Rice", "Soup, Curry", false]], "bought items stay as they are");
});

test("habits have configurable levels, and numbers take the highest level they reach", () => {
  const data = emptyHabits();
  const levels = readLevels("number", [{ id: "2", color: "#00ff00", value: "10000" }, { id: "1", color: "#ff0000", value: "0" }, { id: "", color: "#0000ff", value: "5000" }, { id: "", color: "#000000", value: "" }]);
  assert.deepEqual(levels.map(({ id, from }) => [id, from]), [["1", 0], ["3", 5000], ["2", 10000]]);
  const steps = { id: "steps", name: "Steps", kind: "number", unit: "steps", levels };
  saveTracker(data, steps);
  setEntry(data, "steps", "2028-02-29", { value: 9999 });
  validateHabits(data);
  assert.equal(levelFor(steps, { value: 9999 }).color, "#0000ff");
  assert.equal(levelFor(steps, { value: 10000 }).color, "#00ff00");
  assert.equal(levelFor(steps, undefined), null);
  assert.equal(levelName(steps, levels[2]), `${(10000).toLocaleString()}+`);
  assert.equal(entryText(data.trackers[1], { value: 7.5, quality: 4 }), `${(7.5).toLocaleString()} hours, Good quality`);
  assert.throws(() => readLevels("number", [{ id: "1", color: "#ff0000", value: "5" }]), /start at 0/);
  assert.throws(() => readLevels("number", [{ id: "1", color: "#ff0000", value: "0" }, { id: "2", color: "#ff0000", value: "0" }]), /different/);
  assert.throws(() => readLevels("choice", [{ id: "1", color: "#ff0000", value: " " }]), /at least one/);
});

test("removing a habit level clears only the days that used it", () => {
  const data = emptyHabits();
  setEntry(data, "mood", "2027-01-01", { value: "1" });
  setEntry(data, "mood", "2027-01-02", { value: "5" });
  const mood = { ...data.trackers[0], levels: data.trackers[0].levels.slice(1) };
  assert.deepEqual(orphanedDays(data, mood), ["2027-01-01"]);
  saveTracker(data, mood);
  assert.deepEqual(validateHabits(data).entries.mood, { "2027-01-02": { value: "5" } });
  setEntry(data, "mood", "2027-01-02", null);
  assert.deepEqual(data.entries.mood, {});
});

test("habit data rejects invalid days, values, colors and missing trackers", () => {
  for (const change of [
    (data) => setEntry(data, "mood", "2027-02-29", { value: "1" }),
    (data) => setEntry(data, "mood", "2027-01-01", { value: "9" }),
    (data) => setEntry(data, "sleep", "2027-01-01", { value: 25 }),
    (data) => setEntry(data, "sleep", "2027-01-01", { value: 8, quality: 6 }),
    (data) => { data.trackers[0].levels[0].color = "red;x"; },
    (data) => { data.trackers.shift(); },
    (data) => { data.entries.unknown = {}; },
  ]) {
    const data = emptyHabits();
    change(data);
    assert.throws(() => validateHabits(data), /Habit data/);
  }
});

test("habits sync to their own private Drive file", async () => {
  const drive = driveMock();
  const repository = new DriveHabitsRepository(drive.client), base = emptyHabits(), data = emptyHabits();
  setEntry(data, "mood", "2027-01-01", { value: "4" });
  await repository.syncSnapshot(base, data);
  assert.deepEqual((await repository.read()).data, data);
  await assert.rejects(repository.syncSnapshot(base, emptyHabits()), /another device/);
});

test("habit days keep one optional note and older files without notes stay valid", () => {
  const data = emptyHabits();
  assert.equal(data.notes, undefined);
  validateHabits(data);
  setNote(data, "2027-01-01", "  Slept badly ");
  assert.deepEqual(validateHabits(data).notes, { "2027-01-01": "Slept badly" });
  setNote(data, "2027-01-01", " ");
  assert.deepEqual(validateHabits(data).notes, {});
  assert.throws(() => setNote(data, "2027-01-01", "x".repeat(2001)), /at most 2000/);
  data.notes = { "2027-02-30": "x" };
  assert.throws(() => validateHabits(data), /invalid note/);
});

test("one-time bills split into past due, upcoming and paid, and older finances stay valid", () => {
  const data = emptyFinances(2027), now = new Date(2027, 0, 10, 18);
  assert.deepEqual(oneTimeBills(validateFinances(data), now), { late: [], upcoming: [], paid: [] });
  const bill = (id, dueDate, paidOn) => ({ id, name: id, amount: 5.5, dueDate, ...(paidOn ? { paidOn } : {}) });
  data.bills = [bill("soon", "2027-02-01"), bill("today", "2027-01-10"), bill("late", "2027-01-09"), bill("older", "2026-11-30"), bill("done", "2026-12-01", "2027-01-02")];
  const ids = Object.fromEntries(Object.entries(oneTimeBills(validateFinances(data), now)).map(([key, items]) => [key, items.map((item) => item.id)]));
  assert.deepEqual(ids, { late: ["older", "late"], upcoming: ["today", "soon"], paid: ["done"] });
  for (const bad of [{ dueDate: "" }, { dueDate: undefined }, { amount: -1 }, { name: "" }, { paidOn: true }, { id: "today" }]) {
    const copy = structuredClone(data);
    Object.assign(copy.bills[0], bad);
    assert.throws(() => validateFinances(copy), /invalid one-time bill/);
  }
});

test("cash on hand is optional and can't be negative or text", () => {
  const data = emptyFinances(2027);
  validateFinances(data);
  for (const cash of [0, 350.25]) validateFinances({ ...data, cash });
  for (const cash of [-1, "5", null, NaN]) assert.throws(() => validateFinances({ ...data, cash }), /invalid format/);
});
