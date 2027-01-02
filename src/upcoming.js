import { addDays, localDate, parseDate } from "./google.js";

const MINUTE = 60_000;
const SOON = 30 * MINUTE, JUST_STARTED = 15 * MINUTE, TASK_DAYS = 7;
const RANK = { soon: 0, overdue: 1, today: 2, event: 3, later: 4, undated: 5 };

function taskDay(task) {
  const { year, month, day } = task.deadline?.date ?? {};
  const deadline = year && month && day ? `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` : "";
  return [deadline, task.due?.slice(0, 10)].filter(Boolean).sort()[0] ?? "";
}

// Most pressing first: an event about to start, overdue tasks, tasks due today, the rest of
// today's events, later days in date order, then tasks without a date.
export function rankUpcoming(lists, events, now) {
  const today = localDate(now), time = now.getTime(), items = [], seen = new Set();
  for (const list of lists) {
    for (const task of list.tasks) {
      if (task.status === "completed") continue;
      const day = taskDay(task);
      items.push({ list, task, day, start: 0, rank: !day ? RANK.undated : day < today ? RANK.overdue : day === today ? RANK.today : RANK.later });
    }
  }
  for (const event of events) {
    if (!event.start?.dateTime || !event.end?.dateTime || seen.has(event.id)) continue;
    if (event.attendees?.some((person) => person.self && person.responseStatus === "declined")) continue;
    seen.add(event.id);
    const start = new Date(event.start.dateTime).getTime(), end = new Date(event.end.dateTime).getTime();
    if (end <= time) continue;
    const started = start <= time, day = started ? today : localDate(new Date(start));
    const soon = start - SOON <= time && time < start + JUST_STARTED;
    items.push({ event, day, start, started, soon, rank: soon ? RANK.soon : day === today ? RANK.event : RANK.later });
  }
  return items.sort((a, b) => a.rank - b.rank || a.day.localeCompare(b.day) || a.start - b.start);
}

// A short list that always keeps the next event of the day, however many tasks are overdue.
export function upcomingList(items, now, limit = 4) {
  const today = localDate(now), last = localDate(addDays(parseDate(today), TASK_DAYS));
  const near = items.filter((item) => item.day && item.day <= last), shown = near.slice(0, limit);
  const next = near.find((item) => item.event && !item.started && item.day === today);
  if (next && !shown.includes(next)) shown[shown.length - 1] = next;
  return shown;
}
