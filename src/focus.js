// A focus timer for one task. Times are stored as deadlines, so reloading or a sleeping tab can't drift.

export const FOCUS_DEFAULTS = { focus: 25, rest: 5, sound: true };
const STALE = 12 * 3_600_000;
const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export function focusSettings({ focus, rest, sound }) {
  const settings = { focus: Number(focus), rest: Number(rest), sound: Boolean(sound) };
  if (!whole(settings.focus, 1, 180)) throw new Error("Focus minutes must be a whole number from 1 to 180.");
  if (rest === "" || !whole(settings.rest, 0, 60)) throw new Error("Break minutes must be a whole number from 0 to 60.");
  return settings;
}

// Phases: "focus" and "rest" count down; "over" and "ready" wait for the person to choose what's next.
export const startPhase = ({ listId, taskId }, phase, minutes, now = Date.now()) =>
  ({ listId, taskId, phase, length: minutes * 60_000, deadline: now + minutes * 60_000, left: null });

export const isRunning = (session) => session.phase === "focus" || session.phase === "rest";
export const isPaused = (session) => isRunning(session) && session.left !== null;
export const focusLeft = (session, now = Date.now()) => isRunning(session) ? Math.max(0, session.left ?? session.deadline - now) : 0;

export function togglePause(session, now = Date.now()) {
  if (!isRunning(session)) throw new Error("The timer has already finished.");
  return isPaused(session) ? { ...session, deadline: now + session.left, left: null } : { ...session, left: focusLeft(session, now) };
}

// Returns the same object until the countdown runs out.
export function settleFocus(session, now = Date.now()) {
  if (!isRunning(session) || isPaused(session) || now < session.deadline) return session;
  return { ...session, phase: session.phase === "focus" ? "over" : "ready" };
}

// Anything unreadable falls back to the defaults: a timer is never worth an error at startup.
export function readFocus(raw, now = Date.now()) {
  let saved = null;
  try { saved = JSON.parse(raw); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  let settings = FOCUS_DEFAULTS;
  try { if (saved) settings = focusSettings(saved); } catch { /* keep the defaults */ }
  const session = saved?.session;
  const valid = session && typeof session.listId === "string" && typeof session.taskId === "string" &&
    ["focus", "rest", "over", "ready"].includes(session.phase) && session.length > 0 && Number.isFinite(session.deadline) &&
    (session.left === null || (session.left >= 0 && session.left <= session.length)) && (isPaused(session) || now - session.deadline < STALE);
  return { ...settings, session: valid ? session : null };
}

let chime = null;

export function cancelChime() {
  chime?.context.close();
  chime = null;
}

// Handed to the audio clock in advance, because browsers slow page timers down in background tabs.
export function scheduleChime(milliseconds) {
  cancelChime();
  if (!globalThis.AudioContext) return;
  const context = new AudioContext(), at = context.currentTime + milliseconds / 1000;
  const current = chime = { context, at };
  const notes = [523.25, 659.25, 783.99].map((frequency, index) => {
    const note = context.createOscillator(), gain = context.createGain(), start = at + index * 0.28;
    note.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.25, start + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 1.1);
    note.connect(gain).connect(context.destination);
    note.start(start);
    note.stop(start + 1.2);
    return note;
  });
  notes.at(-1).onended = () => { if (chime === current) cancelChime(); };
}

// The audio clock stops while a computer sleeps, so a chime can still be waiting when time is up.
export function ringIfLate() {
  if (chime && chime.at - chime.context.currentTime > 0.5) scheduleChime(0);
}
