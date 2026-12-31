import { DriveSnapshotRepository } from "./drive-snapshot.js";

export const emptyFitness = () => ({ version: 1, workouts: [] });

const text = (value, limit, required = false) =>
  typeof value === "string" && value.length <= limit && (!required || value.trim().length > 0);
const number = (value, integer = false) =>
  value === null || (Number.isFinite(value) && value >= 0 && value <= 1_000_000 && (!integer || Number.isInteger(value)));

export function validateFitness(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.workouts)) {
    throw new Error("Fitness data has an unsupported or invalid format; nothing was changed.");
  }
  const workouts = new Set();
  for (const workout of data.workouts) {
    if (!workout || !text(workout.id, 100, true) || workouts.has(workout.id) ||
        !text(workout.name, 200, true) || !Array.isArray(workout.exercises)) {
      throw new Error("Fitness data contains an invalid workout.");
    }
    workouts.add(workout.id);
    const exercises = new Set();
    for (const exercise of workout.exercises) {
      if (!exercise || !text(exercise.id, 100, true) || exercises.has(exercise.id) ||
          !text(exercise.name, 200, true) || !Array.isArray(exercise.sets) ||
          (exercise.restSeconds !== undefined &&
            (!Number.isInteger(exercise.restSeconds) || exercise.restSeconds < 0 || exercise.restSeconds > 3600))) {
        throw new Error("Fitness data contains an invalid exercise.");
      }
      exercises.add(exercise.id);
      const sets = new Set();
      for (const set of exercise.sets) {
        if (!set || !text(set.id, 100, true) || sets.has(set.id) ||
            !number(set.reps, true) || !number(set.weight) || !number(set.duration, true) ||
            !["lb", "kg"].includes(set.unit) || !text(set.notes, 2000) ||
            (set.reps === null && set.weight === null && set.duration === null && !set.notes.trim())) {
          throw new Error("Fitness data contains an invalid set.");
        }
        sets.add(set.id);
      }
    }
  }
  return data;
}

export function applyFitnessChange(original, change) {
  const data = structuredClone(validateFitness(original));
  if (change.type === "workout-add") {
    data.workouts.push(structuredClone(change.workout));
  } else {
    const workout = data.workouts.find((item) => item.id === change.workoutId);
    if (!workout) throw new Error("Workout not found. Refresh fitness data.");
    if (change.type === "workout-edit") workout.name = change.name;
    else if (change.type === "workout-delete") data.workouts = data.workouts.filter((item) => item.id !== workout.id);
    else if (change.type === "exercise-add") workout.exercises.push(structuredClone(change.exercise));
    else {
      const exercise = workout.exercises.find((item) => item.id === change.exerciseId);
      if (!exercise) throw new Error("Exercise not found. Refresh fitness data.");
      if (change.type === "exercise-edit") {
        exercise.name = change.name;
        if (change.restSeconds !== undefined) exercise.restSeconds = change.restSeconds;
      }
      else if (change.type === "exercise-delete") workout.exercises = workout.exercises.filter((item) => item.id !== exercise.id);
      else if (change.type === "set-add") exercise.sets.push(structuredClone(change.set));
      else if (change.type === "set-add-many") {
        if (!Number.isInteger(change.count) || change.count < 1 || change.count > 100 ||
            !Array.isArray(change.sets) || change.sets.length !== change.count) {
          throw new Error("Invalid set count.");
        }
        for (const set of change.sets) exercise.sets.push(structuredClone(set));
      }
      else if (change.type === "sets-clear") exercise.sets = [];
      else {
        const index = exercise.sets.findIndex((item) => item.id === change.setId);
        if (index < 0) throw new Error("Set not found. Refresh fitness data.");
        if (change.type === "set-edit") {
          if (change.set?.id !== change.setId) throw new Error("Cannot change a set's identity.");
          exercise.sets[index] = structuredClone(change.set);
        }
        else if (change.type === "set-delete") exercise.sets.splice(index, 1);
        else throw new Error("Unknown fitness action.");
      }
    }
  }
  return validateFitness(data);
}

export class DriveFitnessRepository extends DriveSnapshotRepository {
  constructor(client) {
    super(client, { filename: "jarvis-fitness-data.json", label: "Fitness", empty: emptyFitness, validate: validateFitness });
  }
}
