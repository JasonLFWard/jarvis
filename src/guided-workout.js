import { validateFitness } from "./fitness.js";

export const DEFAULT_REST_SECONDS = 60;

export class GuidedWorkout {
  // With setSeconds, a timed session is hands-free: sets without a duration use it, and each
  // set starts by itself once the rest ends.
  constructor(workout, mode, now = Date.now(), { setSeconds = null } = {}) {
    validateFitness({ version: 1, workouts: [workout] });
    if (!["manual", "timed", "mixed"].includes(mode)) throw new Error("Choose a session mode.");
    if (setSeconds !== null && (!Number.isInteger(setSeconds) || setSeconds < 1 || setSeconds > 3600)) {
      throw new Error("Seconds per set must be a whole number from 1 to 3600.");
    }
    this.name = workout.name;
    this.mode = mode;
    this.automatic = mode === "timed" && setSeconds !== null;
    this.sets = workout.exercises.flatMap((exercise) => exercise.sets.map((set, index) => ({
      ...structuredClone(set), exercise: exercise.name, setNumber: index + 1,
      setCount: exercise.sets.length, restSeconds: exercise.restSeconds ?? DEFAULT_REST_SECONDS,
    })));
    if (!this.sets.length) throw new Error("Add at least one set before starting a session.");
    if (this.automatic) for (const set of this.sets) if (!(set.duration > 0)) set.duration = setSeconds;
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
    // A background tab may wake up several phases late, so catch up one deadline at a time.
    while (!this.paused && this.deadline !== null && now >= this.deadline) {
      if (this.phase === "set") this.finishSet(this.deadline);
      else this.becomeReady(this.deadline);
    }
  }

  becomeReady(now) {
    this.phase = "ready";
    this.deadline = null;
    if (this.automatic) this.startNext(now);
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
    } else this.becomeReady(now);
  }

  skipRest(now = Date.now()) {
    if (this.paused || this.phase !== "rest") throw new Error("There is no rest period to skip.");
    this.becomeReady(now);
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
