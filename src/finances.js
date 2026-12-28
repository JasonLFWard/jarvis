export const emptyFinances = (year = new Date().getFullYear()) => ({
  version: 1,
  budget: { month: `${year}-${String(new Date().getMonth() + 1).padStart(2, "0")}`, income: 0, categories: [] },
  debts: [],
  plan: Array.from({ length: 5 }, (_, index) => ({ year: year + index, goal: "", target: 0 })),
});

function text(value, limit, required = false) {
  return typeof value === "string" && value.length <= limit && (!required || value.trim().length > 0);
}

function nonnegativeNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function fiveYearPlanText(finances) {
  if (finances.planText !== undefined) return finances.planText;
  return finances.plan.flatMap((item) => {
    const tasks = item.tasks ?? (item.goal.trim() ? [{ text: item.goal, completed: false }] : []);
    if (!tasks.length && !item.target) return [];
    return [`${item.year}${item.target ? ` (target: ${item.target})` : ""}`,
      ...tasks.map((task) => `[${task.completed ? "x" : " "}] ${task.text}`)];
  }).join("\n");
}

export function validateFinances(value) {
  if (!value || value.version !== 1 || !value.budget ||
      !/^\d{4}-\d{2}$/.test(value.budget.month) ||
      !nonnegativeNumber(value.budget.income) ||
      !Array.isArray(value.budget.categories) ||
      !Array.isArray(value.debts) || !Array.isArray(value.plan) ||
      value.plan.length !== 5 ||
      (value.planText !== undefined && !text(value.planText, 1_000_000))) {
    throw new Error("Finances data has an unsupported or invalid format.");
  }

  const categoryIds = new Set();
  for (const category of value.budget.categories) {
    if (!category || !text(category.id, 100, true) || categoryIds.has(category.id) ||
        !text(category.name, 100, true) || !nonnegativeNumber(category.planned) ||
        !nonnegativeNumber(category.actual)) {
      throw new Error("Finances data contains an invalid budget category.");
    }
    categoryIds.add(category.id);
  }

  const debtIds = new Set();
  for (const debt of value.debts) {
    if (!debt || !text(debt.id, 100, true) || debtIds.has(debt.id) ||
        !text(debt.name, 100, true) || !nonnegativeNumber(debt.balance) ||
        !nonnegativeNumber(debt.minimum) || !nonnegativeNumber(debt.rate)) {
      throw new Error("Finances data contains an invalid debt.");
    }
    debtIds.add(debt.id);
  }

  for (const item of value.plan) {
    if (!item || !Number.isInteger(item.year) || item.year < 2000 || item.year > 2100 ||
        !text(item.goal, 200) || !nonnegativeNumber(item.target) ||
        (item.tasks !== undefined && (!Array.isArray(item.tasks) ||
          item.tasks.some((task) => !task || !text(task.text, 500, true) || typeof task.completed !== "boolean")))) {
      throw new Error("Finances data contains an invalid five-year plan.");
    }
  }
  return value;
}

export class DriveFinancesRepository {
  constructor(client) {
    this.client = client;
  }

  async read() {
    const params = new URLSearchParams({
      spaces: "appDataFolder",
      q: "name = 'jarvis-finances-data.json' and trashed = false",
      fields: "nextPageToken,files(id,version)",
      pageSize: "2",
    });
    const result = await this.client.request(`https://www.googleapis.com/drive/v3/files?${params}`);
    if (!Array.isArray(result.files)) throw new Error("Google Drive returned an invalid finances file list.");
    if (result.nextPageToken || result.files.length > 1) {
      throw new Error("Multiple Jarvis finances files exist in Google Drive. Sync stopped to protect your data.");
    }
    if (!result.files.length) return { data: emptyFinances(), sha: null, id: null };
    const { id, version } = result.files[0];
    if (typeof id !== "string" || typeof version !== "string") {
      throw new Error("Google Drive returned invalid finances file details.");
    }
    const data = await this.client.request(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`);
    return { data: validateFinances(data), sha: version, id };
  }

  async syncSnapshot(base, data) {
    validateFinances(base);
    validateFinances(data);
    const current = await this.read();
    if (JSON.stringify(current.data) === JSON.stringify(data)) return current;
    if (JSON.stringify(current.data) !== JSON.stringify(base)) {
      throw new Error("Finances changed on another device. Pending local changes were retained; resolve the conflict before syncing.");
    }
    return this.write(current, data);
  }

  async write(current, data) {
    if (JSON.stringify(data) === JSON.stringify(current.data)) return current;
    const content = JSON.stringify(data);
    if (new TextEncoder().encode(content).length > 1_000_000) {
      throw new Error("Finances data exceeds 1 MB; nothing was saved.");
    }
    let response;
    if (current.id) {
      response = await this.client.request(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(current.id)}?uploadType=media&fields=id,version`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: content,
      });
    } else {
      const boundary = `jarvis-${crypto.randomUUID()}`;
      const metadata = JSON.stringify({ name: "jarvis-finances-data.json", parents: ["appDataFolder"], mimeType: "application/json" });
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--\r\n`;
      response = await this.client.request("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,version", {
        method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body,
      });
    }
    if (typeof response.id !== "string" || typeof response.version !== "string") {
      throw new Error("Google Drive did not confirm the finances save. Refresh before retrying.");
    }
    return { data, sha: response.version, id: response.id };
  }
}
