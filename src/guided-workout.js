import { validateFitness } from "./fitness.js";

export const DEFAULT_REST_SECONDS = 60;

export class GuidedWorkout {
  constructor(workout, mode, now = Date.now()) {
    validateFitness({ version: 1, workouts: [workout] });
    if (!["manual", "timed", "mixed"].includes(mode)) throw new Error("Choose a session mode.");
    this.name = workout.name;
    this.mode = mode;
    this.sets = workout.exercises.flatMap((exercise) => exercise.sets.map((set, index) => ({
      ...structuredClone(set), exercise: exercise.name, setNumber: index + 1,
      setCount: exercise.sets.length, restSeconds: exercise.restSeconds ?? DEFAULT_REST_SECONDS,
    })));
    if (!this.sets.length) throw new Error("Add at least one set before starting a session.");
    if (mode === "timed") {
      const missing = this.sets.find((set) => !(set.duration > 0));
      if (missing) throw new Error(`Add a duration greater than zero to ${missing.exercise}, set ${missing.setNumber}, before starting timed intervals.`);
    }
    this.index = 0;
    this.phase = "set";
    this.paused = false;
    this.startedAt = now;
    this.pausedAt = null;
    this.pausedTotal = 0;
    this.finishedAt = null;
    this.deadline = this.isTimed() ? now + this.current.duration * 1000 : null;
  }

  get current() { return this.sets[this.index]; }
  isTimed() { return this.mode !== "manual" && this.current.duration > 0; }

  elapsed(now = Date.now()) {
    return Math.max(0, (this.finishedAt ?? this.pausedAt ?? now) - this.startedAt - this.pausedTotal);
  }

  remaining(now = Date.now()) {
    return this.deadline === null ? null : Math.max(0, this.deadline - (this.pausedAt ?? now));
  }

  sync(now = Date.now()) {
    if (this.paused || this.deadline === null || now < this.deadline) return;
    const endedAt = this.deadline;
    if (this.phase === "set") this.finishSet(endedAt);
    if (this.phase === "rest" && now >= this.deadline) {
      this.phase = "ready";
      this.deadline = null;
    }
  }

  finishSet(now = Date.now()) {
    if (this.paused || this.phase !== "set") throw new Error("The current set cannot be completed right now.");
    if (this.index === this.sets.length - 1) {
      this.phase = "complete";
      this.finishedAt = now;
      this.deadline = null;
    } else if (this.current.restSeconds > 0) {
      this.phase = "rest";
      this.deadline = now + this.current.restSeconds * 1000;
    } else {
      this.phase = "ready";
      this.deadline = null;
    }
  }

  skipRest() {
    if (this.paused || this.phase !== "rest") throw new Error("There is no rest period to skip.");
    this.phase = "ready";
    this.deadline = null;
  }

  startNext(now = Date.now()) {
    if (this.paused || this.phase !== "ready") throw new Error("The next set is not ready.");
    this.index += 1;
    this.phase = "set";
    this.deadline = this.isTimed() ? now + this.current.duration * 1000 : null;
  }

  pause(now = Date.now()) {
    this.sync(now);
    if (this.paused || this.phase === "complete") throw new Error("The session cannot be paused right now.");
    this.paused = true;
    this.pausedAt = now;
  }

  resume(now = Date.now()) {
    if (!this.paused) throw new Error("The session is not paused.");
    const pausedFor = Math.max(0, now - this.pausedAt);
    this.pausedTotal += pausedFor;
    if (this.deadline !== null) this.deadline += pausedFor;
    this.paused = false;
    this.pausedAt = null;
  }
}
