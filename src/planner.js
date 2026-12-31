import { DriveSnapshotRepository } from "./drive-snapshot.js";
import { addDays, eventTimes, localDate, localDateTimeOffset, parseDate } from "./google.js";

export const emptyPlanner = () => ({ version: 1, routines: [], daily: null });
export const weekdayCodes = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

const text = (value, limit, required = false) =>
  typeof value === "string" && value.length <= limit && (!required || value.trim().length > 0);
const time = (value) => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const eventColor = (value) => value === undefined || value === null || (typeof value === "string" && /^(?:[1-9]|10|11)$/.test(value));
const date = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
};

function validRoutine(routine) {
  return routine && text(routine.id, 100, true) && text(routine.name, 200, true) &&
    eventColor(routine.colorId) &&
    time(routine.start) && time(routine.end) && routine.start !== routine.end &&
    Array.isArray(routine.days) && routine.days.length > 0 && routine.days.length <= 7 &&
    routine.days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) &&
    new Set(routine.days).size === routine.days.length &&
    Array.isArray(routine.steps) && routine.steps.length <= 50 &&
    routine.steps.every((step) => text(step, 200, true)) &&
    (routine.progress === null || (routine.progress && date(routine.progress.date) &&
      Array.isArray(routine.progress.checked) &&
      routine.progress.checked.every((index) => Number.isInteger(index) && index >= 0 && index < routine.steps.length) &&
      new Set(routine.progress.checked).size === routine.progress.checked.length));
}

export function validatePlanner(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.routines) ||
      data.routines.some((routine) => !validRoutine(routine)) ||
      new Set(data.routines.map((routine) => routine.id)).size !== data.routines.length) {
    throw new Error("Routine data has an invalid format.");
  }
  if (data.daily !== null && (!data.daily || !date(data.daily.date) ||
      !Array.isArray(data.daily.tasks) || data.daily.tasks.length > 3 ||
      data.daily.tasks.some((task) => !task || !text(task.listId, 2048, true) || !text(task.taskId, 2048, true)) ||
      new Set(data.daily.tasks.map((task) => JSON.stringify([task.listId, task.taskId]))).size !== data.daily.tasks.length)) {
    throw new Error("Daily priorities have an invalid format.");
  }
  return data;
}

export function routineEvent(routine, startDate, timeZone) {
  if (!validRoutine(routine)) throw new Error("The routine is invalid.");
  if (!date(startDate)) throw new Error("Choose a valid start date.");
  if (!text(timeZone, 200, true)) throw new Error("Your device's time zone could not be determined.");
  let first = parseDate(startDate);
  while (!routine.days.includes(first.getDay())) first = addDays(first, 1);
  const endDay = routine.end < routine.start ? addDays(first, 1) : first;
  const start = localDateTimeOffset(`${localDate(first)}T${routine.start}`);
  const end = localDateTimeOffset(`${localDate(endDay)}T${routine.end}`);
  const times = eventTimes(start, end, false);
  return {
    summary: routine.name,
    ...(routine.colorId ? { colorId: routine.colorId } : {}),
    ...(routine.steps.length ? { description: routine.steps.map((step) => `- ${step}`).join("\n") } : {}),
    start: { ...times.start, timeZone },
    end: { ...times.end, timeZone },
    recurrence: [`RRULE:FREQ=WEEKLY;BYDAY=${weekdayCodes.filter((_, index) => routine.days.includes(index)).join(",")}`],
  };
}

export class DrivePlannerRepository extends DriveSnapshotRepository {
  constructor(client) {
    super(client, { filename: "jarvis-planner-data.json", label: "Planner", empty: emptyPlanner, validate: validatePlanner });
  }
}
