import { addDays, localDate, monday, parseDate } from "./google.js";
import { $, esc, icon } from "./ui.js";

// An Android-style picker (month calendar and round clock) for every date and time field.
// The native inputs stay underneath, so values, validation and keyboard typing work as before.
const FIELDS = 'input[type="date"], input[type="time"], input[type="datetime-local"]';
const pad = (value) => String(value).padStart(2, "0");
let pick = null;

// x and y run from -1 to 1 from the clock's centre. A tap snaps to five minutes; a drag is exact.
export function clockValue(x, y, { part, hour, twelve, exact = false }) {
  const turn = (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1;
  if (part === "minute") return exact ? Math.round(turn * 60) % 60 : (Math.round(turn * 12) % 12) * 5;
  const mark = Math.round(turn * 12) % 12;
  if (twelve) return mark + (hour >= 12 ? 12 : 0);
  return Math.hypot(x, y) < .66 ? (mark ? mark + 12 : 0) : mark || 12;
}

export function monthCells(year, month) {
  const first = monday(new Date(year, month, 1));
  return Array.from({ length: 42 }, (_, index) => addDays(first, index)).map((date) => date.getMonth() === month ? date : null);
}

const hourLabel = () => pick.twelve ? String(pick.hour % 12 || 12) : pad(pick.hour);
const today = () => parseDate(localDate(new Date()));
const button = (action, label, extra = "", value = "") => `<button type="button" data-pick="${action}" data-pick-value="${value}" ${extra}>${label}</button>`;

function clockFace() {
  const minute = pick.part === "minute", value = minute ? pick.minute : pick.hour;
  const inner = !minute && !pick.twelve && (value === 0 || value > 12);
  const angle = (value / (minute ? 60 : 12)) * 2 * Math.PI, reach = inner ? 50 : 80;
  const at = (turn, radius) => [100 + Math.sin(turn) * radius, 100 - Math.cos(turn) * radius];
  const [x, y] = at(angle, reach);
  const mark = (number, text, index, radius) => {
    const [left, top] = at((index / 12) * 2 * Math.PI, radius);
    return `<text x="${left.toFixed(1)}" y="${top.toFixed(1)}"${number === value ? ' class="on"' : ""}${radius < 80 ? ' data-inner=""' : ""}>${text}</text>`;
  };
  const marks = Array.from({ length: 12 }, (_, index) => {
    if (minute) return mark(index * 5, pad(index * 5), index, 80);
    if (pick.twelve) return mark(index + (pick.hour >= 12 ? 12 : 0), index || 12, index, 80);
    return mark(index || 12, index || 12, index, 80) + mark(index ? index + 12 : 0, index ? index + 12 : "00", index, 50);
  }).join("");
  return `<svg viewBox="0 0 200 200" aria-hidden="true"><circle class="face" cx="100" cy="100" r="100"/><path class="hand" d="M100 100L${x.toFixed(1)} ${y.toFixed(1)}"/><circle class="knob" cx="100" cy="100" r="3"/><circle class="knob" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="17"/>${minute && value % 5 ? `<circle class="dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2"/>` : ""}${marks}</svg>`;
}

function calendar() {
  const { year, month } = pick;
  const title = new Date(year, month, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const chosen = parseDate(pick.date), selected = chosen.getFullYear() === year && chosen.getMonth() === month;
  const heads = Array.from({ length: 7 }, (_, index) => `<span aria-hidden="true">${addDays(monday(today()), index).toLocaleDateString(undefined, { weekday: "narrow" })}</span>`).join("");
  const days = monthCells(year, month).map((date) => {
    if (!date) return "<span></span>";
    const key = localDate(date), on = key === pick.date;
    return button("day", date.getDate(), `aria-label="${esc(date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" }))}" aria-pressed="${on}" tabindex="${on || (!selected && date.getDate() === 1) ? 0 : -1}"${key === localDate(today()) ? ' class="now"' : ""}`, key);
  }).join("");
  const years = `<div class="pick-years">${Array.from({ length: 31 }, (_, index) => today().getFullYear() - 10 + index).map((item) => button("year", item, `aria-pressed="${item === year}"`, item)).join("")}</div>`;
  return `<div class="pick-month">${button("years", title, `class="pick-title" aria-expanded="${pick.years}"`)}
    ${button("month", icon("left"), 'class="icon-button" aria-label="Previous month"', -1)}${button("month", icon("right"), 'class="icon-button" aria-label="Next month"', 1)}</div>
    ${pick.years ? years : `<div class="pick-days">${heads}${days}</div>`}`;
}

function updateClock() {
  const dial = $("#picker-body .pick-clock"), minute = pick.part === "minute";
  dial.innerHTML = clockFace();
  dial.setAttribute("aria-valuenow", minute ? pick.minute : pick.hour);
  dial.setAttribute("aria-valuetext", minute ? `${pick.minute} minutes` : new Date(2000, 0, 1, pick.hour).toLocaleTimeString(undefined, { hour: "numeric" }));
  $("#picker-body [data-pick='part'][data-pick-value='hour']").textContent = hourLabel();
  $("#picker-body [data-pick='part'][data-pick-value='minute']").textContent = pad(pick.minute);
}

function render(focus) {
  const { type, part } = pick, date = parseDate(pick.date);
  const tab = (name, label, title) => button("part", label, `aria-pressed="${part === name}"${title ? ` aria-label="${title}"` : ""}`, name);
  const dateTab = type === "time" ? "" : tab("date", esc(date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(date.getFullYear() === today().getFullYear() ? {} : { year: "numeric" }) })));
  const period = (name, on) => button("period", name, `aria-pressed="${on}"`, name);
  const time = type === "date" ? "" : `<div class="pick-time">${tab("hour", hourLabel(), "Hour")}<span>:</span>${tab("minute", pad(pick.minute), "Minute")}
    ${pick.twelve ? `<div class="pick-period">${period("AM", pick.hour < 12)}${period("PM", pick.hour >= 12)}</div>` : ""}</div>`;
  $("#picker-body").innerHTML = `<div class="pick-head ${type}">${dateTab}${time}</div>
    ${part === "date" ? calendar() : `<div class="pick-clock" role="slider" tabindex="0" aria-label="${part === "hour" ? "Hour" : "Minute"}" aria-valuemin="0" aria-valuemax="${part === "hour" ? 23 : 59}"></div>`}
    <div class="sheet-actions">${pick.input.required ? "" : button("clear", "Clear")}<span class="spacer"></span>${button("cancel", "Cancel")}${button("ok", "OK", 'class="primary"')}</div>`;
  if (part !== "date") updateClock();
  $(".pick-years [aria-pressed='true']")?.scrollIntoView({ block: "center" });
  $(`#picker-body ${focus || (part === "date" ? "[data-pick='day'][tabindex='0']" : ".pick-clock")}`)?.focus({ preventScroll: true });
}

function open(input) {
  const dialog = $("#picker-dialog");
  if (dialog.open) return;
  const { type, value } = input;
  const day = type === "time" ? "" : value.slice(0, 10), time = type === "date" ? "" : value.slice(type === "time" ? 0 : 11).slice(0, 5);
  const [hour, minute] = (time || "09:00").split(":").map(Number), date = day ? parseDate(day) : today();
  const cycle = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hourCycle;
  pick = {
    input, keep: input.dataset.keep, type, hour, minute, date: localDate(date), year: date.getFullYear(), month: date.getMonth(),
    part: type === "time" ? "hour" : "date", years: false, twelve: cycle === "h12" || cycle === "h11", initial: [day, time],
  };
  const label = input.getAttribute("aria-label") || input.closest("label")?.firstChild?.textContent.trim();
  dialog.setAttribute("aria-label", label || (type === "time" ? "Choose a time" : "Choose a date"));
  dialog.showModal();
  render();
}

function commit(value) {
  const { keep } = pick;
  // A background refresh may have redrawn the field while the picker was open.
  const input = pick.input.isConnected ? pick.input : keep && document.querySelector(`[data-keep="${CSS.escape(keep)}"]`);
  $("#picker-dialog").close();
  if (!input) return;
  if (input.value !== value) {
    input.value = value;
    for (const name of ["input", "change"]) input.dispatchEvent(new Event(name, { bubbles: true }));
  }
  input.focus({ preventScroll: true });
}

function accept() {
  const { type, date } = pick, time = `${pad(pick.hour)}:${pad(pick.minute)}`, [day, before] = pick.initial;
  // Leaving the choice alone keeps any seconds the field had.
  if ((type === "time" || date === day) && (type === "date" || time === before)) commit(pick.input.value);
  else commit(type === "date" ? date : type === "time" ? time : `${date}T${time}`);
}

function showMonth(offset) {
  const date = new Date(pick.year, pick.month + offset, 1);
  Object.assign(pick, { year: date.getFullYear(), month: date.getMonth(), years: false });
}

const actions = {
  part: (value) => { pick.part = value; pick.years = false; render(); },
  period: (value) => { pick.hour = (pick.hour % 12) + (value === "PM" ? 12 : 0); render(`[data-pick-value='${value}']`); },
  day: (value) => { pick.date = value; if (pick.type === "datetime-local") pick.part = "hour"; render(); },
  month: (value) => { showMonth(Number(value)); render(`[data-pick='month'][data-pick-value='${value}']`); },
  years: () => { pick.years = !pick.years; render("[data-pick='years']"); },
  year: (value) => { pick.year = Number(value); pick.years = false; render("[data-pick='years']"); },
  clear: () => commit(""),
  cancel: () => $("#picker-dialog").close(),
  ok: accept,
};

function moveDay(event) {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
  const months = { PageUp: -1, PageDown: 1 }[event.key];
  if (!step && !months) return;
  event.preventDefault();
  let date = parseDate(event.target.dataset.pickValue);
  if (step) date = addDays(date, step);
  else date = new Date(date.getFullYear(), date.getMonth() + months, Math.min(date.getDate(), new Date(date.getFullYear(), date.getMonth() + months + 1, 0).getDate()));
  Object.assign(pick, { date: localDate(date), year: date.getFullYear(), month: date.getMonth() });
  render();
}

function moveHand(event) {
  if (event.key === "Enter") { event.preventDefault(); if (pick.part === "hour") actions.part("minute"); else accept(); return; }
  const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 }[event.key];
  if (!step) return;
  event.preventDefault();
  if (pick.part === "hour") pick.hour = (pick.hour + step + 24) % 24;
  else pick.minute = (pick.minute + step + 60) % 60;
  if (pick.part === "hour") render(); else updateClock();
}

export function installPicker() {
  const body = $("#picker-body");
  let drag = null;
  // Touch would otherwise open the device's own picker or keyboard.
  document.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" && event.target.matches?.(FIELDS)) event.target.readOnly = true;
  }, true);
  document.addEventListener("click", (event) => {
    if (!event.target.matches?.(FIELDS) || event.target.disabled) return;
    event.preventDefault();
    open(event.target);
  }, true);
  document.addEventListener("keydown", (event) => {
    if (!event.target.matches?.(FIELDS) || !(event.key === " " || event.key === "F4" || (event.altKey && event.key === "ArrowDown"))) return;
    event.preventDefault();
    open(event.target);
  }, true);
  body.addEventListener("click", (event) => {
    const target = event.target.closest("[data-pick]");
    if (target && pick) actions[target.dataset.pick](target.dataset.pickValue);
  });
  body.addEventListener("keydown", (event) => {
    if (event.target.matches("[data-pick='day']")) moveDay(event);
    else if (event.target.matches(".pick-clock")) moveHand(event);
  });
  const turn = (event) => {
    const box = drag.dial.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 2 - 1, y = ((event.clientY - box.top) / box.height) * 2 - 1;
    pick[pick.part] = clockValue(x, y, { part: pick.part, hour: pick.hour, twelve: pick.twelve, exact: drag.moved });
    updateClock();
  };
  body.addEventListener("pointerdown", (event) => {
    const dial = event.target.closest(".pick-clock");
    if (!dial || !pick || drag || event.button) return;
    dial.setPointerCapture(event.pointerId);
    drag = { dial, id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    turn(event);
  });
  body.addEventListener("pointermove", (event) => {
    if (event.pointerId !== drag?.id) return;
    drag.moved ||= Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 8;
    if (drag.moved) turn(event);
  });
  body.addEventListener("pointerup", (event) => {
    if (event.pointerId !== drag?.id) return;
    drag = null;
    if (pick?.part === "hour") actions.part("minute");
  });
  body.addEventListener("pointercancel", () => { drag = null; });
  $("#picker-dialog").addEventListener("close", (event) => {
    // This event arrives late, so the picker may already be open again for another field.
    if (event.target.open) return;
    pick = null;
    drag = null;
    body.replaceChildren();
  });
}
