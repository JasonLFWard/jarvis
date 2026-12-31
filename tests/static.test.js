import test from "node:test";
import assert from "node:assert/strict";
import { DriveFoodRepository, FoodRepository, applyFoodChange, validateFood } from "../src/food.js";
import { GoogleAuthorizationError, GoogleClient, SESSION_KEY, addDays, calendarWindow, deleteRecurringEvents, eventTimes, groupEvents, localDate, localDateTimeInput, localDateTimeOffset, parseDate, readGoogleSession, recurringDeletionTargets, suggestTask } from "../src/google.js";
import { importRecipe } from "../src/recipe-import.js";
import { resizeColumns } from "../src/layout.js";
import { DriveFinancesRepository, emptyFinances, fiveYearPlanText, validateFinances } from "../src/finances.js";
import { DriveFitnessRepository, applyFitnessChange, emptyFitness, validateFitness } from "../src/fitness.js";
import { DEFAULT_REST_SECONDS, GuidedWorkout } from "../src/guided-workout.js";
import { LocalSnapshotRepository, LocalTestClient } from "../src/testing.js";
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

test("horizontal resize keeps the opposite edge fixed and stays inside the grid", () => {
  assert.deepEqual(resizeColumns(4, 6, 2, "w"), { start: 6, width: 4 });
  assert.deepEqual(resizeColumns(4, 6, -8, "w"), { start: 1, width: 9 });
  assert.deepEqual(resizeColumns(4, 6, 10, "w"), { start: 8, width: 2 });
  assert.deepEqual(resizeColumns(4, 6, 2, "e"), { start: 4, width: 8 });
  assert.deepEqual(resizeColumns(4, 6, -10, "e"), { start: 4, width: 2 });
  assert.deepEqual(resizeColumns(4, 6, 10, "e"), { start: 4, width: 9 });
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
  assert.equal(saved.shopping.length, 4);
  const again = applyFoodChange(saved, { ...change, meals: change.meals.map((meal) => ({ ...meal, expected: meal.recipeId })) });
  assert.equal(again.shopping.length, 4);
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
  await assert.rejects(duplicate.read(), /Multiple Jarvis food files/);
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

test("task suggestion prefers the earliest task date and ignores completed tasks", () => {
  const result = suggestTask([{ title: "Personal", tasks: [
    { title: "Finished", status: "completed", due: "2026-01-01T00:00:00Z" },
    { title: "Unscheduled" },
    { title: "Soon", due: "2027-01-01T00:00:00Z" },
  ] }]);
  assert.equal(result.title, "Soon");
  assert.equal(result.reason, "Scheduled");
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
