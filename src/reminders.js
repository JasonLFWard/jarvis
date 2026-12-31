import { eventTimes, localDateTimeInput, localDateTimeOffset, parseDate, addDays } from "./google.js";

// Phone notifications are Google Calendar events with a popup; the phone's Calendar app shows them.

export function reminderEvent({ summary, description, day, time, days }, timeZone) {
  if (!timeZone) throw new Error("Your device's time zone could not be determined.");
  const start = localDateTimeOffset(`${day}T${time}`);
  const end = localDateTimeOffset(localDateTimeInput(new Date(new Date(start).getTime() + 15 * 60_000)));
  const times = eventTimes(start, end, false);
  return {
    summary, description, status: "confirmed", transparency: "transparent",
    start: { ...times.start, timeZone }, end: { ...times.end, timeZone },
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: days * 1440 }] },
  };
}

export const isMissing = (error) => error?.status === 404 || error?.status === 410;

export async function removeReminder(client, eventId) {
  try { await client.event("delete", eventId); } catch (error) { if (!isMissing(error)) throw error; }
}

// Google keeps the ids of deleted and unconfirmed events, so a clash means "update that one".
export async function putReminder(client, eventId, body) {
  try { await client.event("create", null, { id: eventId, ...body }); } catch (error) {
    if (error?.status !== 409) throw error;
    await client.event("edit", eventId, body);
  }
}

// Derived from the task, so no link has to be stored. Google event ids allow only 0-9 and a-v.
export const taskEventId = (taskId) => `task${[...new TextEncoder().encode(taskId)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;

export function taskEvent(title, { day, time, days }, timeZone) {
  return {
    ...reminderEvent({ summary: title, description: "Task reminder from Jarvis. Change it under Tasks.", day, time, days }, timeZone),
    extendedProperties: { private: { jarvis: "task" } },
  };
}

export function readTaskEvent(event) {
  const [day, time] = localDateTimeInput(event.start?.dateTime).split("T");
  return { eventId: event.id, title: event.summary || "", day, time: time.slice(0, 5), days: Math.round((event.reminders?.overrides?.[0]?.minutes ?? 0) / 1440) };
}

export function reminderTime({ day, time, days }) {
  const date = addDays(parseDate(day), -days), [hour, minute] = time.split(":").map(Number);
  date.setHours(hour, minute);
  return date;
}
