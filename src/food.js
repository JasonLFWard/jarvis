const FILE = "food-data.json";
const SLOTS = new Set(["Breakfast", "Lunch", "Dinner"]);
export const emptyFood = () => ({ version: 1, recipes: [], meals: [], shopping: [] });
const clone = (value) => structuredClone(value);

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function text(value, limit, required = false) {
  return typeof value === "string" && value.length <= limit && (!required || value.trim().length > 0);
}

export function validUrl(value) {
  if (!value) return true;
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

export function validateFood(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.recipes) ||
      !Array.isArray(data.meals) || !Array.isArray(data.shopping)) {
    throw new Error("Food data has an unsupported or invalid format; nothing was changed.");
  }
  const ids = new Set();
  for (const recipe of data.recipes) {
    if (!recipe || !text(recipe.id, 100, true) || ids.has(recipe.id) ||
        !text(recipe.name, 200, true) || !text(recipe.ingredients, 20000) ||
        !text(recipe.instructions, 20000) || !text(recipe.sourceUrl, 2048) ||
        !validUrl(recipe.sourceUrl) ||
        (recipe.attribution !== undefined && !validAttribution(recipe.attribution))) {
      throw new Error("Food data contains an invalid recipe; nothing was changed.");
    }
    ids.add(recipe.id);
  }
  const slots = new Set();
  for (const meal of data.meals) {
    const key = `${meal?.day}:${meal?.slot}`;
    if (!meal || !validDate(meal.day) || !SLOTS.has(meal.slot) ||
        !ids.has(meal.recipeId) || slots.has(key)) {
      throw new Error("Food data contains an invalid meal; nothing was changed.");
    }
    slots.add(key);
  }
  ids.clear();
  for (const item of data.shopping) {
    if (!item || !text(item.id, 100, true) || ids.has(item.id) ||
        !text(item.name, 500, true) || !text(item.source, 200) ||
        typeof item.checked !== "boolean") {
      throw new Error("Food data contains an invalid shopping item; nothing was changed.");
    }
    ids.add(item.id);
  }
  return data;
}

function validAttribution(value) {
  return value && text(value.credit, 2000, true) && text(value.changes, 2000, true) &&
    value.license === "CC-BY-SA-4.0" && typeof value.machineTranslated === "boolean" &&
    [value.url, value.revisionUrl, value.historyUrl, value.licenseUrl]
      .every((url) => text(url, 2048, true) && validUrl(url));
}

function unchanged(actual, expected) {
  if (JSON.stringify(actual ?? null) !== JSON.stringify(expected ?? null)) {
    throw new Error("This item changed on another device. Refresh food data and review it before trying again.");
  }
}

export function applyFoodChange(original, change) {
  const data = clone(validateFood(original));
  const find = (items) => items.find((item) => item.id === change.id);
  switch (change.type) {
    case "recipe-add":
      data.recipes.push(change.recipe);
      break;
    case "recipe-edit": {
      const recipe = find(data.recipes);
      unchanged(recipe, change.expected);
      if (!recipe) throw new Error("Recipe not found.");
      Object.assign(recipe, change.recipe);
      break;
    }
    case "recipe-delete": {
      const recipe = find(data.recipes);
      unchanged(recipe, change.expected);
      if (!recipe) throw new Error("Recipe not found.");
      unchanged(data.meals.filter((meal) => meal.recipeId === change.id), change.expectedMeals);
      data.recipes = data.recipes.filter((item) => item.id !== change.id);
      data.meals = data.meals.filter((meal) => meal.recipeId !== change.id);
      break;
    }
    case "meal": {
      const current = data.meals.find((meal) => meal.day === change.day && meal.slot === change.slot);
      unchanged(current?.recipeId ?? null, change.expected);
      if (!validDate(change.day) || !SLOTS.has(change.slot)) throw new Error("Invalid meal slot.");
      if (current?.recipeId === change.recipeId || (!current && !change.recipeId)) break;
      data.meals = data.meals.filter((meal) => meal !== current);
      if (change.recipeId) {
        const recipe = data.recipes.find((item) => item.id === change.recipeId);
        if (!recipe) throw new Error("That recipe no longer exists.");
        data.meals.push({ day: change.day, slot: change.slot, recipeId: recipe.id });
        for (const line of recipe.ingredients.split(/\r?\n/).map((part) => part.trim()).filter(Boolean)) {
          if (line.length > 500) throw new Error("Each ingredient must be 500 characters or fewer.");
          data.shopping.push({ id: crypto.randomUUID(), name: line, source: recipe.name, checked: false });
        }
      }
      break;
    }
    case "meal-day": {
      if (!Array.isArray(change.meals) || change.meals.length !== SLOTS.size ||
          change.meals.some((meal) => !meal || !SLOTS.has(meal.slot)) ||
          new Set(change.meals.map((meal) => meal.slot)).size !== SLOTS.size) {
        throw new Error("Invalid daily meal plan.");
      }
      let updated = data;
      for (const meal of change.meals) {
        updated = applyFoodChange(updated, {
          type: "meal", day: change.day, slot: meal.slot, recipeId: meal.recipeId, expected: meal.expected,
        });
      }
      return updated;
    }
    case "shopping-add":
      data.shopping.push(change.item);
      break;
    case "shopping-edit":
    case "shopping-check":
    case "shopping-delete": {
      const item = find(data.shopping);
      unchanged(item, change.expected);
      if (!item) throw new Error("Shopping item not found.");
      if (change.type === "shopping-delete") data.shopping = data.shopping.filter((entry) => entry.id !== change.id);
      if (change.type === "shopping-edit") item.name = change.name;
      if (change.type === "shopping-check") item.checked = !item.checked;
      break;
    }
    default:
      throw new Error("Unknown food action.");
  }
  return validateFood(data);
}

export class DriveFoodRepository {
  constructor(client) {
    this.client = client;
  }

  async read() {
    const params = new URLSearchParams({
      spaces: "appDataFolder",
      q: "name = 'jarvis-food-data.json' and trashed = false",
      fields: "nextPageToken,files(id,version)",
      pageSize: "2",
    });
    const result = await this.client.request(`https://www.googleapis.com/drive/v3/files?${params}`);
    if (!Array.isArray(result.files)) throw new Error("Google Drive returned an invalid file list.");
    if (result.nextPageToken || result.files.length > 1) {
      throw new Error("Multiple Jarvis food files exist in Google Drive. Sync stopped to protect your data.");
    }
    if (!result.files.length) return { data: emptyFood(), sha: null, id: null };
    const { id, version } = result.files[0];
    if (typeof id !== "string" || typeof version !== "string") throw new Error("Google Drive returned invalid food file details.");
    const data = await this.client.request(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`);
    return { data: validateFood(data), sha: version, id };
  }

  async change(change) {
    const current = await this.read();
    const data = applyFoodChange(current.data, change);
    return this.write(current, data);
  }

  async syncSnapshot(base, data) {
    validateFood(base);
    validateFood(data);
    const current = await this.read();
    if (JSON.stringify(current.data) === JSON.stringify(data)) return current;
    if (JSON.stringify(current.data) !== JSON.stringify(base)) {
      throw new Error("Food data changed on another device. Pending local changes were retained; resolve the conflict before syncing.");
    }
    return this.write(current, data);
  }

  async write(current, data) {
    if (JSON.stringify(data) === JSON.stringify(current.data)) return current;
    const content = JSON.stringify(data);
    if (new TextEncoder().encode(content).length > 1_000_000) throw new Error("Food data exceeds 1 MB; nothing was saved.");
    let response;
    if (current.id) {
      response = await this.client.request(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(current.id)}?uploadType=media&fields=id,version`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: content,
      });
    } else {
      const boundary = `jarvis-${crypto.randomUUID()}`;
      const metadata = JSON.stringify({ name: "jarvis-food-data.json", parents: ["appDataFolder"], mimeType: "application/json" });
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--\r\n`;
      response = await this.client.request("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,version", {
        method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body,
      });
    }
    if (typeof response.id !== "string" || typeof response.version !== "string") {
      throw new Error("Google Drive did not confirm the save. Refresh before retrying.");
    }
    return { data, sha: response.version, id: response.id };
  }
}

function encode(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value, null, 2) + "\n");
  if (bytes.length > 1_000_000) throw new Error("Food data exceeds the 1 MB GitHub file limit; nothing was saved.");
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decode(value) {
  const bytes = Uint8Array.from(atob(value.replace(/\s/g, "")), (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

export class FoodRepository {
  constructor(repo, token, fetcher = (...args) => globalThis.fetch(...args)) {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error("Enter the repository as owner/name.");
    if (!token.trim()) throw new Error("Enter a GitHub token.");
    this.repo = repo;
    this.token = token.trim();
    this.fetcher = fetcher;
    this.branch = null;
  }

  async request(path, options = {}) {
    const response = await this.fetcher(`https://api.github.com/repos/${this.repo}${path}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...options.headers,
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok && response.status !== 404) {
      if (response.status === 409 || response.status === 422) {
        throw new Error("Food data changed during sync. Refresh and retry; no changes were overwritten.");
      }
      throw new Error(`GitHub request failed (${response.status}). Check the repository and token permissions.`);
    }
    return response;
  }

  async read() {
    const repository = await this.request("");
    if (repository.status === 404) throw new Error("Private repository not found or token cannot access it.");
    const meta = await repository.json();
    if (meta.private !== true) throw new Error("Food sync requires a private GitHub repository.");
    if (typeof meta.default_branch !== "string" || !meta.default_branch) throw new Error("The repository has no default branch. Initialize it with a README.");
    this.branch = meta.default_branch;
    const response = await this.request(`/contents/${FILE}?ref=${encodeURIComponent(this.branch)}`);
    if (response.status === 404) return { data: emptyFood(), sha: null };
    const file = await response.json();
    if (file.type !== "file" || file.encoding !== "base64" || typeof file.sha !== "string" || typeof file.content !== "string") {
      throw new Error("Food data could not be read; nothing was changed.");
    }
    let data;
    try {
      data = decode(file.content);
    } catch {
      throw new Error("Food data is not valid UTF-8 JSON; nothing was changed.");
    }
    return { data: validateFood(data), sha: file.sha };
  }

  async change(change) {
    const current = await this.read();
    const data = applyFoodChange(current.data, change);
    if (JSON.stringify(data) === JSON.stringify(current.data)) return { ...current, data };
    const payload = { message: "Update food planning data", content: encode(data), branch: this.branch };
    if (current.sha) payload.sha = current.sha;
    const response = await this.request(`/contents/${FILE}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (response.status === 404) throw new Error("Cannot write food data. Check repository permissions.");
    const result = await response.json();
    if (typeof result.content?.sha !== "string") throw new Error("GitHub did not confirm the save. Refresh before retrying.");
    return { data, sha: result.content.sha };
  }
}
