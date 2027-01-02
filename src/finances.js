import { addDays, localDate } from "./google.js";
import { DEBT_TYPES } from "./letters.js";
import { isMissing, putReminder, reminderEvent, removeReminder } from "./reminders.js";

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

const YEAR_HEADING = /^(20\d{2})(?: \(target: [\d.]+\))?:?$/;

// The plan is stored as text, one line per heading or "[ ] item", so older saved plans still open.
export function parsePlan(value) {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const heading = YEAR_HEADING.exec(line);
    if (heading) return { type: "heading", text: line, year: heading[1] };
    const box = /^\[([ xX]?)\]\s*(.+)$/.exec(line);
    return box ? { type: "item", text: box[2], done: /x/i.test(box[1]) } : { type: "item", text: line.replace(/^[-*•]\s+/, ""), done: false };
  });
}

export function formatPlan(lines) {
  return lines.filter((line, index) => line.type === "item" || line.text !== line.year || lines[index + 1]?.type === "item")
    .map((line) => line.type === "heading" ? line.text : `[${line.done ? "x" : " "}] ${line.text}`).join("\n");
}

export function planYear(lines, index) {
  return lines.slice(0, index).findLast((line) => line.type === "heading")?.year ?? "";
}

export function addPlanItem(lines, item, year = "") {
  const result = [...lines];
  let start = 0;
  if (year) {
    start = result.findIndex((line) => line.type === "heading" && line.year === year);
    if (start < 0) {
      const later = result.findIndex((line) => line.type === "heading" && line.year > year);
      start = later < 0 ? result.length : later;
      result.splice(start, 0, { type: "heading", text: year, year });
    }
    start += 1;
  }
  const next = result.findIndex((line, index) => index >= start && line.type === "heading");
  result.splice(next < 0 ? result.length : next, 0, { type: "item", done: false, ...item });
  return result;
}

// Monthly bills use the last day of the month when their day doesn't exist.
function dueInMonth(day, from, offset) {
  const last = new Date(from.getFullYear(), from.getMonth() + offset + 1, 0).getDate();
  return new Date(from.getFullYear(), from.getMonth() + offset, Math.min(day, last));
}

export function nextDueDate(day, from) {
  const due = dueInMonth(day, from, 0);
  return due >= from ? due : dueInMonth(day, from, 1);
}

// "paid" holds the month it was ticked for, so every item starts unpaid again in a new month.
export const isPaid = (item, now) => item.paid === localDate(now).slice(0, 7);

export function togglePaid(item, now) {
  if (isPaid(item, now)) delete item.paid;
  else item.paid = localDate(now).slice(0, 7);
}

// The date to show for a bill: this month's until it is paid, then next month's.
export function billStatus(item, now) {
  const paid = isPaid(item, now), due = dueInMonth(item.dueDay, now, paid ? 1 : 0);
  return { paid, due, late: !paid && !item.autopay && localDate(due) < localDate(now) };
}

export function recurringBills(finances) {
  return finances.budget.categories.filter((item) => item.dueDay).sort((a, b) => a.dueDay - b.dueDay);
}

// One-time bills, apart from the monthly budget: unpaid ones soonest first, paid ones latest first.
export function oneTimeBills(finances, now) {
  const day = localDate(now), bills = finances.bills ?? [];
  const unpaid = bills.filter((bill) => !bill.paidOn).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return {
    late: unpaid.filter((bill) => bill.dueDate < day),
    upcoming: unpaid.filter((bill) => bill.dueDate >= day),
    paid: bills.filter((bill) => bill.paidOn).sort((a, b) => b.paidOn.localeCompare(a.paidOn)),
  };
}

// The next time a bill's reminder will go off, and the due date it is for.
export function nextReminder({ dueDay, reminder }, now) {
  const [hour, minute] = reminder.time.split(":").map(Number);
  let due = nextDueDate(dueDay, new Date(now.getFullYear(), now.getMonth(), now.getDate()));
  const at = () => { const day = addDays(due, -reminder.days); return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute); };
  while (at() <= now) due = nextDueDate(dueDay, addDays(due, 1));
  return { due, at: at() };
}

// A monthly Google Calendar event whose popup is what notifies the phone.
export function billEvent(item, now, timeZone) {
  const { due } = nextReminder(item, now);
  const days = item.dueDay > 28 ? `${Array.from({ length: item.dueDay - 27 }, (_, index) => 28 + index).join(",")};BYSETPOS=-1` : item.dueDay;
  return {
    ...reminderEvent({
      summary: item.autopay ? `${item.name} comes out` : `Pay ${item.name}`,
      description: "Bill reminder from Jayvis. Change it under Finances.",
      day: localDate(due), time: item.reminder.time, days: item.reminder.days,
    }, timeZone),
    recurrence: [`RRULE:FREQ=MONTHLY;BYMONTHDAY=${days}`],
  };
}

// Makes the calendar match the bill and returns the event id, or null when nothing had to change.
// The caller picks newId and reuses it on a retry, so an unconfirmed create can't leave two series.
export async function syncBillEvent(client, previous, item, newId, now, timeZone) {
  const old = previous?.reminder;
  if (!item.reminder) {
    if (old) await removeReminder(client, old.eventId);
    return null;
  }
  const relevant = ({ name, dueDay, autopay, reminder }) => JSON.stringify([name, dueDay, Boolean(autopay), reminder.days, reminder.time]);
  if (old && relevant(previous) === relevant(item)) return null;
  const body = billEvent(item, now, timeZone);
  if (old) {
    try { await client.event("edit", old.eventId, body); return old.eventId; } catch (error) { if (!isMissing(error)) throw error; }
  }
  await putReminder(client, newId, body);
  return newId;
}

const validPaid = (value) => value === undefined || (typeof value === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value));

function validReminder(value) {
  return value && text(value.eventId, 1024, true) && Number.isInteger(value.days) && value.days >= 0 && value.days <= 28 &&
    typeof value.time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.time);
}

const validDay = (value) => typeof value === "string" && /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(value);

function validLetterDetails(debt) {
  return (debt.type === undefined || DEBT_TYPES.includes(debt.type)) &&
    (debt.account === undefined || (typeof debt.account === "string" && /^[a-z0-9]{1,4}$/i.test(debt.account))) &&
    (debt.dueDate === undefined || validDay(debt.dueDate)) &&
    (debt.letters === undefined || (Array.isArray(debt.letters) && debt.letters.every((letter) => letter && text(letter.id, 200, true) &&
      validDay(letter.date) && nonnegativeNumber(letter.balance))));
}

// A letter's due date matters until the debt is ticked as paid for that month or later.
export function debtDue(debt, now) {
  if (!debt.dueDate || (debt.paid && debt.paid >= debt.dueDate.slice(0, 7))) return null;
  return { day: debt.dueDate, late: debt.dueDate < localDate(now) };
}

export function validateFinances(value) {
  if (!value || value.version !== 1 || !value.budget ||
      !/^\d{4}-\d{2}$/.test(value.budget.month) ||
      !nonnegativeNumber(value.budget.income) ||
      (value.cash !== undefined && !nonnegativeNumber(value.cash)) ||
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
        !nonnegativeNumber(category.actual) || !validPaid(category.paid) ||
        (category.dueDay !== undefined && (!Number.isInteger(category.dueDay) || category.dueDay < 1 || category.dueDay > 31)) ||
        (category.autopay !== undefined && typeof category.autopay !== "boolean") ||
        (category.reminder !== undefined && (!category.dueDay || !validReminder(category.reminder)))) {
      throw new Error("Finances data contains an invalid budget category.");
    }
    categoryIds.add(category.id);
  }

  // Finances saved before one-time bills existed don't have any.
  if (value.bills !== undefined && (!Array.isArray(value.bills) || new Set(value.bills.map((bill) => bill?.id)).size !== value.bills.length ||
      !value.bills.every((bill) => bill && text(bill.id, 100, true) && text(bill.name, 100, true) && nonnegativeNumber(bill.amount) &&
        validDay(bill.dueDate) && (bill.paidOn === undefined || validDay(bill.paidOn))))) {
    throw new Error("Finances data contains an invalid one-time bill.");
  }

  const debtIds = new Set();
  for (const debt of value.debts) {
    if (!debt || !text(debt.id, 100, true) || debtIds.has(debt.id) ||
        !text(debt.name, 100, true) || !nonnegativeNumber(debt.balance) ||
        !nonnegativeNumber(debt.minimum) || !nonnegativeNumber(debt.rate) || !validPaid(debt.paid) || !validLetterDetails(debt)) {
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
      throw new Error("Multiple Jayvis finances files exist in Google Drive. Sync stopped to protect your data.");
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
      const boundary = `jayvis-${crypto.randomUUID()}`;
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
