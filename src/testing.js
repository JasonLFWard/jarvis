import { addDays, localDate } from "./google.js";

const prefix = "jarvis-local-test-";
const clone = (value) => structuredClone(value);
const weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

export class LocalSnapshotRepository {
  constructor(storage, name, empty, validate) {
    this.storage = storage;
    this.key = `${prefix}snapshot-${name}`;
    this.empty = empty;
    this.validate = validate;
  }

  async read() {
    const raw = this.storage.getItem(this.key);
    if (raw === null) return { data: this.empty(), sha: null };
    const snapshot = JSON.parse(raw);
    if (!snapshot || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 1) {
      throw new Error("Local test data has an invalid revision.");
    }
    return { data: this.validate(snapshot.data), sha: String(snapshot.revision) };
  }

  async syncSnapshot(base, data) {
    this.validate(base);
    this.validate(data);
    if (new TextEncoder().encode(JSON.stringify(data)).length > 1_000_000) {
      throw new Error("Local test data exceeds 1 MB; nothing was saved.");
    }
    const current = await this.read();
    if (JSON.stringify(current.data) === JSON.stringify(data)) return current;
    if (JSON.stringify(current.data) !== JSON.stringify(base)) {
      throw new Error("Local test data changed in another tab. Pending changes were retained.");
    }
    const revision = current.sha === null ? 1 : Number(current.sha) + 1;
    this.storage.setItem(this.key, JSON.stringify({ revision, data }));
    return { data: clone(data), sha: String(revision) };
  }
}

export class LocalTestClient {
  constructor(storage) {
    this.storage = storage;
  }

  async request(url) {
    if (url === "https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)") {
      return { user: { permissionId: "local-test" } };
    }
    throw new Error("This operation is not available in local testing mode.");
  }

  read(key, initial) {
    const raw = this.storage.getItem(prefix + key);
    return raw === null ? clone(initial) : JSON.parse(raw);
  }

  async loadTasks() {
    return this.read("tasks", [{ id: "local-list", title: "Test tasks", tasks: [] }]);
  }

  async loadEvents(start, end) {
    const events = this.read("events", []);
    if (!start || !end) return events;
    const overrides = this.read("event-overrides", {});
    return events.flatMap((event) => {
      if (!event.recurrence) return [event];
      const weekly = /^RRULE:FREQ=WEEKLY;BYDAY=((?:SU|MO|TU|WE|TH|FR|SA)(?:,(?:SU|MO|TU|WE|TH|FR|SA))*)$/.exec(event.recurrence[0]);
      const monthly = /^RRULE:FREQ=MONTHLY;BYMONTHDAY=(?:(\d+)|([\d,]+);BYSETPOS=-1)$/.exec(event.recurrence[0]);
      if (!(weekly || monthly) || event.recurrence.length !== 1) throw new Error("Unsupported local test recurrence.");
      const monthDay = monthly && Math.max(...(monthly[1] || monthly[2]).split(",").map(Number));
      const occurs = (day) => weekly ? weekly[1].split(",").includes(weekdays[day.getDay()])
        : day.getDate() === (monthly[1] ? monthDay : Math.min(monthDay, new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate()));
      const first = new Date(event.start.dateTime);
      const last = new Date(event.end.dateTime);
      if (Number.isNaN(first.valueOf()) || Number.isNaN(last.valueOf())) throw new Error("Invalid local test recurrence.");
      const firstDay = new Date(first.getFullYear(), first.getMonth(), first.getDate());
      const dayOffset = (Date.UTC(last.getFullYear(), last.getMonth(), last.getDate()) -
        Date.UTC(first.getFullYear(), first.getMonth(), first.getDate())) / 86400000;
      const result = [];
      for (let day = addDays(start, -1); day < end; day = addDays(day, 1)) {
        if (day < firstDay || !occurs(day)) continue;
        const begins = new Date(day.getFullYear(), day.getMonth(), day.getDate(), first.getHours(), first.getMinutes(), first.getSeconds(), first.getMilliseconds());
        const ends = new Date(day.getFullYear(), day.getMonth(), day.getDate() + dayOffset, last.getHours(), last.getMinutes(), last.getSeconds(), last.getMilliseconds());
        const id = `${event.id}_${localDate(day)}`;
        if (Object.hasOwn(overrides, id)) continue;
        const { recurrence, ...base } = event;
        const occurrence = {
          ...base, id, recurringEventId: event.id,
          start: { ...event.start, dateTime: begins.toISOString() },
          end: { ...event.end, dateTime: ends.toISOString() },
        };
        if (new Date(occurrence.end.dateTime) > start && new Date(occurrence.start.dateTime) < end) result.push(occurrence);
      }
      for (const [id, override] of Object.entries(overrides)) {
        if (!id.startsWith(`${event.id}_`) || !override) continue;
        const { recurrence, ...base } = event;
        const occurrence = { ...base, id, recurringEventId: event.id, ...override };
        if (new Date(occurrence.end.dateTime) > start && new Date(occurrence.start.dateTime) < end) result.push(occurrence);
      }
      return result;
    });
  }

  async loadTaskReminders() {
    return this.read("events", []).filter((event) => event.extendedProperties?.private?.jarvis === "task");
  }

  async task(action, listId, taskId, body) {
    const lists = await this.loadTasks();
    const list = lists.find((item) => item.id === listId);
    if (!list) throw new Error("Test task list not found.");
    if (action === "create") {
      list.tasks.push({ ...body, id: crypto.randomUUID(), status: "needsAction" });
    } else {
      const index = list.tasks.findIndex((task) => task.id === taskId);
      if (index < 0) throw new Error("Test task not found.");
      if (action === "delete") list.tasks.splice(index, 1);
      else if (["edit", "complete", "reopen"].includes(action)) Object.assign(list.tasks[index], body);
      else throw new Error("Unknown test task action.");
    }
    this.storage.setItem(prefix + "tasks", JSON.stringify(lists));
  }

  async event(action, eventId, body) {
    const events = await this.loadEvents();
    if (action === "create") {
      if (body.id && events.some((event) => event.id === body.id)) throw Object.assign(new Error("Test event already exists."), { status: 409 });
      events.push({ id: crypto.randomUUID(), ...body });
    } else {
      const index = events.findIndex((event) => event.id === eventId);
      if (index < 0) {
        const master = events.find((event) => event.recurrence && eventId.startsWith(`${event.id}_`) &&
          /^\d{4}-\d{2}-\d{2}$/.test(eventId.slice(event.id.length + 1)));
        if (!master) throw Object.assign(new Error("Test event not found."), { status: 404 });
        const overrides = this.read("event-overrides", {});
        if (action === "delete") overrides[eventId] = null;
        else if (action === "edit") overrides[eventId] = body;
        else throw new Error("Unknown test event action.");
        this.storage.setItem(prefix + "event-overrides", JSON.stringify(overrides));
        return;
      }
      if (action === "delete") events.splice(index, 1);
      else if (action === "edit") Object.assign(events[index], body);
      else throw new Error("Unknown test event action.");
    }
    this.storage.setItem(prefix + "events", JSON.stringify(events));
  }
}
