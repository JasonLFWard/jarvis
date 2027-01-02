import { DriveSnapshotRepository } from "./drive-snapshot.js";

export const MAX_LEVELS = 10;
export const MAX_NOTE = 2000;
export const QUALITY = ["Poor", "Fair", "Okay", "Good", "Great"];
const ramp = (colors, build) => colors.map((color, index) => ({ id: String(index + 1), color, ...build(index) }));
const BLUES = ["#cfe3f7", "#9dc4ec", "#659fdc", "#3a7cc4", "#245a98"];

// The label and number ranges new habits start from.
export const starterLevels = (kind) => ramp(BLUES, (index) => kind === "choice"
  ? { label: ["Not at all", "A little", "Halfway", "Mostly", "Fully"][index] }
  : { from: index ? null : 0 });

export const emptyHabits = () => ({
  version: 1,
  trackers: [
    { id: "mood", name: "Mood", kind: "choice", unit: "", levels: ramp(["#d9542b", "#eba27a", "#b9bac6", "#7cb7e6", "#2f7fd0"], (index) => ({ label: ["Awful", "Bad", "Okay", "Good", "Great"][index] })) },
    { id: "sleep", name: "Sleep", kind: "number", unit: "hours", levels: ramp(["#d5cdf8", "#b3a5f0", "#8f7be6", "#6e57d4", "#5340b5"], (index) => ({ from: [0, 5, 6, 7, 9][index] })) },
    { id: "activity", name: "Activity", kind: "number", unit: "minutes", levels: ramp(["#cdebd6", "#93d6a8", "#5cbd80", "#34a065", "#1f7d4d"], (index) => ({ from: [0, 15, 30, 60, 90][index] })) },
  ],
  entries: {},
});

export const BUILT_IN = ["mood", "sleep", "activity"];
export const maxValue = (id) => id === "sleep" ? 24 : id === "activity" ? 1440 : 1_000_000;

const text = (value, limit, required = false) =>
  typeof value === "string" && value.length <= limit && (!required || value.trim().length > 0);
const plain = (value) => value && typeof value === "object" && !Array.isArray(value);
const number = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
const date = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
};

function validTracker(tracker) {
  if (!plain(tracker) || !text(tracker.id, 100, true) || !text(tracker.name, 100, true) || !text(tracker.unit, 30) ||
      !["choice", "number"].includes(tracker.kind) || !Array.isArray(tracker.levels) ||
      !tracker.levels.length || tracker.levels.length > MAX_LEVELS) return false;
  return new Set(tracker.levels.map((level) => level?.id)).size === tracker.levels.length &&
    tracker.levels.every((level, index) => plain(level) && text(level.id, 100, true) &&
      typeof level.color === "string" && /^#[0-9a-f]{6}$/i.test(level.color) &&
      (tracker.kind === "choice" ? text(level.label, 60, true)
        : number(level.from, 1_000_000) && (index ? level.from > tracker.levels[index - 1].from : level.from === 0)));
}

function validEntry(tracker, entry) {
  return plain(entry) &&
    (tracker.kind === "choice" ? tracker.levels.some((level) => level.id === entry.value) : number(entry.value, maxValue(tracker.id))) &&
    (entry.quality === undefined || (tracker.id === "sleep" && Number.isInteger(entry.quality) && entry.quality >= 1 && entry.quality <= 5)) &&
    (entry.type === undefined || (tracker.id === "activity" && text(entry.type, 60, true)));
}

export function validateHabits(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.trackers) || !plain(data.entries) ||
      !data.trackers.every(validTracker) || new Set(data.trackers.map((tracker) => tracker.id)).size !== data.trackers.length ||
      BUILT_IN.some((id) => !data.trackers.some((tracker) => tracker.id === id))) {
    throw new Error("Habit data has an unsupported or invalid format; nothing was changed.");
  }
  for (const [id, days] of Object.entries(data.entries)) {
    const tracker = data.trackers.find((item) => item.id === id);
    if (!tracker || !plain(days) || !Object.entries(days).every(([day, entry]) => date(day) && validEntry(tracker, entry))) {
      throw new Error("Habit data contains an invalid day.");
    }
  }
  // Files saved before notes existed don't have any.
  if (data.notes !== undefined && (!plain(data.notes) || !Object.entries(data.notes).every(([day, note]) => date(day) && text(note, MAX_NOTE, true)))) {
    throw new Error("Habit data contains an invalid note.");
  }
  return data;
}

// Number levels start at a value and run up to the next one.
export const levelFor = (tracker, entry) => !entry ? null : tracker.kind === "choice"
  ? tracker.levels.find((level) => level.id === entry.value) ?? null
  : tracker.levels.findLast((level) => entry.value >= level.from) ?? null;

const amount = (value, unit) => `${value.toLocaleString()}${unit ? ` ${unit}` : ""}`;

export function levelName(tracker, level) {
  if (tracker.kind === "choice") return level.label;
  const next = tracker.levels[tracker.levels.indexOf(level) + 1];
  return level.from === 0 && next ? `Under ${amount(next.from, "")}` : `${amount(level.from, "")}+`;
}

export function entryText(tracker, entry) {
  if (!entry) return "";
  if (tracker.kind === "choice") return levelFor(tracker, entry)?.label ?? "";
  return [amount(entry.value, tracker.unit), entry.quality ? `${QUALITY[entry.quality - 1]} quality` : "", entry.type ?? ""].filter(Boolean).join(", ");
}

export const daysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();

// Rows left blank are skipped. Number levels are put in order.
export function readLevels(kind, rows) {
  let next = Math.max(0, ...rows.map((row) => Number(row.id) || 0));
  const levels = rows.filter((row) => String(row.value).trim() !== "").map((row) => ({
    id: row.id || String(++next), color: row.color,
    ...(kind === "choice" ? { label: String(row.value).trim() } : { from: Number(row.value) }),
  }));
  if (!levels.length) throw new Error("Add at least one level.");
  if (levels.length > MAX_LEVELS) throw new Error(`Use at most ${MAX_LEVELS} levels.`);
  if (kind === "choice") {
    if (levels.some((level) => level.label.length > 60)) throw new Error("Level names must be at most 60 characters.");
    return levels;
  }
  if (levels.some((level) => !number(level.from, 1_000_000))) throw new Error("Levels must start between 0 and 1,000,000.");
  levels.sort((a, b) => a.from - b.from);
  if (levels[0].from !== 0) throw new Error("One level must start at 0.");
  if (levels.some((level, index) => index && level.from === levels[index - 1].from)) throw new Error("Each level needs a different starting number.");
  return levels;
}

// Days rated with a level that no longer exists.
export const orphanedDays = (data, tracker) => tracker.kind === "choice"
  ? Object.entries(data.entries[tracker.id] ?? {}).filter(([, entry]) => !tracker.levels.some((level) => level.id === entry.value)).map(([day]) => day)
  : [];

export function saveTracker(data, tracker) {
  for (const day of orphanedDays(data, tracker)) delete data.entries[tracker.id][day];
  const index = data.trackers.findIndex((item) => item.id === tracker.id);
  if (index < 0) data.trackers.push(tracker);
  else data.trackers[index] = tracker;
}

export function setEntry(data, id, day, entry) {
  if (!data.trackers.some((tracker) => tracker.id === id)) throw new Error("Habit not found. Refresh and try again.");
  if (entry) (data.entries[id] ??= {})[day] = entry;
  else if (data.entries[id]) delete data.entries[id][day];
}

// One note per day, shared by every tracker. An empty note removes it.
export function setNote(data, day, value) {
  const note = String(value ?? "").trim();
  if (note.length > MAX_NOTE) throw new Error(`Notes must be at most ${MAX_NOTE} characters.`);
  if (note) (data.notes ??= {})[day] = note;
  else if (data.notes) delete data.notes[day];
}

export class DriveHabitsRepository extends DriveSnapshotRepository {
  constructor(client) {
    super(client, { filename: "jarvis-habits-data.json", label: "Habits", empty: emptyHabits, validate: validateHabits });
  }
}
