import test from "node:test";
import assert from "node:assert/strict";
import { FoodRepository, applyFoodChange, validateFood } from "../src/food.js";
import { GoogleClient, addDays, calendarWindow, eventTimes, groupEvents, localDate, parseDate, suggestTask } from "../src/google.js";

const empty = () => ({ version: 1, recipes: [], meals: [], shopping: [] });
const recipe = { id: "recipe-1", name: "Soup", ingredients: "Carrots\nOnion", instructions: "Cook", sourceUrl: "https://example.com" };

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
