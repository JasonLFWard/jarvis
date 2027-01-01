const TASKS = "https://tasks.googleapis.com/tasks/v1";
const EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
export const SCOPES = [
  "https://www.googleapis.com/auth/tasks",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/drive.appdata",
];
// Only files Jayvis creates. Optional, so declining it doesn't block the rest of the app.
export const LETTERS_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const CLIENT_ID = "284927355025-7pf92g6l93tksoehmkrjdhedd1k5ug6r.apps.googleusercontent.com";
// The app was called Jarvis. Stored "jarvis" names (browser keys, Drive files, event and folder tags) stay as they are:
// renaming them would lose track of existing data.
export const SESSION_KEY = "jarvis-google-session";
// The last account used on this device, so reconnecting can skip the account chooser.
export const ACCOUNT_KEY = "jarvis-google-account";
export const ABOUT = "https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)";

export function readAccount(storage) {
  let account = null;
  try { account = JSON.parse(storage.getItem(ACCOUNT_KEY)); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  if (typeof account?.id !== "string" || !account.id) return null;
  return { id: account.id, email: typeof account.email === "string" ? account.email : "", letters: account.letters === true };
}

// A session saved by another tab is only usable here if it is still valid and for the same account.
export function sessionFor(raw, account, now = Date.now()) {
  let session = null;
  try { session = JSON.parse(raw); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  const usable = account && session?.account === account.id && typeof session.token === "string" && session.token && session.expiresAt > now;
  return usable ? session : null;
}

// A known account skips the chooser, and Google asks again only for access it hasn't granted.
export function signInOptions(account) {
  return {
    scope: [...SCOPES, ...(!account || account.letters ? [LETTERS_SCOPE] : [])].join(" "),
    prompt: account ? "" : "select_account",
    ...(account?.email ? { login_hint: account.email } : {}),
  };
}

export function readGoogleSession(storage, legacyStorage, now = Date.now()) {
  const saved = storage.getItem(SESSION_KEY);
  const legacy = legacyStorage.getItem(SESSION_KEY);
  const raw = saved ?? legacy;
  if (raw === null) {
    legacyStorage.removeItem(SESSION_KEY);
    return null;
  }
  let session;
  try {
    session = JSON.parse(raw);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    storage.removeItem(SESSION_KEY);
    legacyStorage.removeItem(SESSION_KEY);
    throw new Error("The saved Google session was invalid. Connect Google again.");
  }
  if (typeof session?.token !== "string" || !session.token || !Number.isFinite(session.expiresAt)) {
    storage.removeItem(SESSION_KEY);
    legacyStorage.removeItem(SESSION_KEY);
    throw new Error("The saved Google session was invalid. Connect Google again.");
  }
  if (session.expiresAt <= now) {
    storage.removeItem(SESSION_KEY);
    legacyStorage.removeItem(SESSION_KEY);
    return null;
  }
  if (saved === null) storage.setItem(SESSION_KEY, raw);
  legacyStorage.removeItem(SESSION_KEY);
  return session;
}

export function localDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error("Enter a valid date.");
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (localDate(date) !== value) throw new Error("Enter a valid date.");
  return date;
}

export function addDays(date, count) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  result.setDate(result.getDate() + count);
  return result;
}

export function monday(date) {
  return addDays(date, -((date.getDay() + 6) % 7));
}

export function calendarWindow(view, selected) {
  if (view === "day") return { start: selected, end: addDays(selected, 1), previous: addDays(selected, -1), next: addDays(selected, 1) };
  if (view === "week") return { start: monday(selected), end: addDays(monday(selected), 7), previous: addDays(selected, -7), next: addDays(selected, 7) };
  if (view !== "month") throw new Error("Invalid calendar view.");
  const first = new Date(selected.getFullYear(), selected.getMonth(), 1);
  const next = new Date(selected.getFullYear(), selected.getMonth() + 1, 1);
  const previous = new Date(selected.getFullYear(), selected.getMonth() - 1, 1);
  const last = addDays(next, -1);
  return { start: monday(first), end: addDays(monday(last), 7), previous, next };
}

export function groupEvents(events, start, end) {
  const days = {};
  for (let day = start; day < end; day = addDays(day, 1)) days[localDate(day)] = [];
  for (const event of events) {
    let first, last;
    if (event.start?.date && event.end?.date) {
      first = parseDate(event.start.date);
      last = addDays(parseDate(event.end.date), -1);
    } else if (event.start?.dateTime && event.end?.dateTime) {
      first = new Date(event.start.dateTime);
      last = new Date(new Date(event.end.dateTime).getTime() - 1);
      if (Number.isNaN(first.valueOf()) || Number.isNaN(last.valueOf())) throw new Error("Google returned an invalid event time.");
    } else {
      throw new Error("Google returned an event without a valid start and end.");
    }
    for (let day = new Date(first.getFullYear(), first.getMonth(), first.getDate()); day <= last && day < end; day = addDays(day, 1)) {
      if (day >= start) days[localDate(day)].push(event);
    }
  }
  return days;
}

export function suggestTask(lists) {
  const candidates = [];
  for (const list of lists) {
    for (const task of list.tasks) {
      if (task.status === "completed") continue;
      const dates = [];
      const deadline = task.deadline?.date;
      if (deadline?.year && deadline?.month && deadline?.day) {
        dates.push([`${deadline.year}-${String(deadline.month).padStart(2, "0")}-${String(deadline.day).padStart(2, "0")}`, "Deadline"]);
      }
      if (task.due) dates.push([task.due.slice(0, 10), "Scheduled"]);
      dates.sort((a, b) => a[0].localeCompare(b[0]));
      candidates.push({ listId: list.id, taskId: task.id, title: task.title || "Untitled task", list: list.title, date: dates[0]?.[0] || "9999-12-31", reason: dates[0]?.[1] || "" });
    }
  }
  candidates.sort((a, b) => a.date.localeCompare(b.date));
  return candidates[0] || null;
}

export function localDateTimeInput(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) throw new Error("Google returned an invalid event time.");
  const pad = (number) => String(number).padStart(2, "0");
  let result = `${localDate(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.getSeconds() || date.getMilliseconds()) result += `:${pad(date.getSeconds())}`;
  if (date.getMilliseconds()) result += `.${String(date.getMilliseconds()).padStart(3, "0")}`;
  return result;
}

export function localDateTimeOffset(value, original = "") {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!match) throw new Error("Choose a valid date and time.");
  const date = parseDate(match[1]);
  const hour = Number(match[2]), minute = Number(match[3]), second = Number(match[4] || 0);
  const millisecond = Number((match[5] || "").padEnd(3, "0"));
  if (hour > 23 || minute > 59 || second > 59) throw new Error("Choose a valid date and time.");
  const normalized = `${match[1]}T${match[2]}:${match[3]}${second || millisecond ? `:${String(second).padStart(2, "0")}` : ""}${millisecond ? `.${String(millisecond).padStart(3, "0")}` : ""}`;
  if (original && normalized === localDateTimeInput(original)) return original;
  date.setHours(hour, minute, second, millisecond);
  if (localDate(date) !== match[1] || date.getHours() !== hour || date.getMinutes() !== minute ||
      date.getSeconds() !== second || date.getMilliseconds() !== millisecond) {
    throw new Error("That local time does not exist. Choose another time.");
  }
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
  const minutes = String(Math.abs(offset) % 60).padStart(2, "0");
  return `${match[1]}T${match[2]}:${match[3]}:${String(second).padStart(2, "0")}${millisecond ? `.${String(millisecond).padStart(3, "0")}` : ""}${sign}${hours}:${minutes}`;
}

export function eventTimes(start, end, allDay) {
  if (allDay) {
    parseDate(start);
    parseDate(end);
    if (end <= start) throw new Error("The all-day end date must be after the start date.");
    return { start: { date: start }, end: { date: end } };
  }
  const pattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  const startTime = new Date(start);
  const endTime = new Date(end);
  if (!pattern.test(start) || !pattern.test(end) || Number.isNaN(startTime.valueOf()) || Number.isNaN(endTime.valueOf())) {
    throw new Error("Timed events require dates, seconds, and a UTC offset.");
  }
  parseDate(start.slice(0, 10));
  parseDate(end.slice(0, 10));
  if (endTime <= startTime) throw new Error("The event end must be after its start.");
  return { start: { dateTime: start }, end: { dateTime: end } };
}

export class GoogleAuthorizationError extends Error {
  constructor(message, client) {
    super(message);
    this.client = client;
  }
}

export function recurringDeletionTargets(events, scope) {
  if (!["occurrences", "series"].includes(scope)) throw new Error("Choose a valid deletion scope.");
  if (!events.length || events.some((event) => !event.id || !event.recurringEventId)) {
    throw new Error("Select at least one recurring occurrence.");
  }
  return [...new Set(events.map((event) => scope === "series" ? event.recurringEventId : event.id))];
}

export async function deleteRecurringEvents(client, events, scope, onDeleted) {
  const targets = recurringDeletionTargets(events, scope);
  let completed = 0;
  for (const id of targets) {
    try {
      await client.event("delete", id);
    } catch (error) {
      if (error instanceof GoogleAuthorizationError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${completed} of ${targets.length} ${scope} deleted. The failed request may have succeeded; check the calendar before retrying. ${message}`);
    }
    completed++;
    if (onDeleted(id) === false) break;
  }
  return completed;
}

export class GoogleClient {
  constructor(token, expiresIn, fetcher = (...args) => globalThis.fetch(...args)) {
    this.renew(token, expiresIn);
    this.fetcher = fetcher;
  }

  renew(token, expiresIn) {
    this.token = token;
    this.expiresAt = Date.now() + expiresIn * 1000;
  }

  async request(url, { as = "json", timeout = 20000, ...options } = {}) {
    if (Date.now() >= this.expiresAt) throw new GoogleAuthorizationError("Google authorization expired. Connect Google again.", this);
    const { token } = this;
    const response = await this.fetcher(url, {
      ...options,
      headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeout),
    });
    // Reconnected while this was in flight. Google refused it, so sending it again is safe.
    if (response.status === 401 && token !== this.token) return this.request(url, { as, timeout, ...options });
    if (response.status === 401) throw new GoogleAuthorizationError("Google authorization expired or was revoked. Connect Google again.", this);
    if (!response.ok) throw Object.assign(new Error(`Google request failed (${response.status}). Check permissions or reconnect Google.`), { status: response.status });
    return response.status === 204 ? null : response[as]();
  }

  async pages(url, parameters) {
    const items = [];
    let token;
    do {
      const params = new URLSearchParams(parameters);
      if (token) params.set("pageToken", token);
      const result = await this.request(`${url}?${params}`);
      items.push(...(result.items || []));
      token = result.nextPageToken;
    } while (token);
    return items;
  }

  async loadTasks() {
    const lists = await this.pages(`${TASKS}/users/@me/lists`, { maxResults: "100" });
    return Promise.all(lists.map(async (list) => ({
      id: list.id, title: list.title,
      tasks: await this.pages(`${TASKS}/lists/${encodeURIComponent(list.id)}/tasks`, {
        maxResults: "100", showCompleted: "true", showHidden: "true", showAssigned: "true",
      }),
    })));
  }

  loadEvents(start, end) {
    return this.pages(EVENTS, {
      timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: "true",
      orderBy: "startTime", maxResults: "250",
    });
  }

  loadTaskReminders() {
    return this.pages(EVENTS, { privateExtendedProperty: "jarvis=task", maxResults: "250" });
  }

  task(action, listId, taskId, body) {
    let url = `${TASKS}/lists/${encodeURIComponent(listId)}/tasks`;
    if (taskId) url += `/${encodeURIComponent(taskId)}`;
    return this.request(url, { method: action === "create" ? "POST" : action === "delete" ? "DELETE" : "PATCH", ...(body ? { body: JSON.stringify(body) } : {}) });
  }

  event(action, eventId, body) {
    const url = eventId ? `${EVENTS}/${encodeURIComponent(eventId)}` : EVENTS;
    return this.request(url, { method: action === "create" ? "POST" : action === "delete" ? "DELETE" : "PATCH", ...(body ? { body: JSON.stringify(body) } : {}) });
  }
}
