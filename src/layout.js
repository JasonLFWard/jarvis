export const TODAY_CARDS = [
  { id: "focus", name: "Next up, top three and upcoming", visible: true },
  { id: "calendar", name: "Calendar", visible: true },
  { id: "tasks", name: "Tasks", visible: true },
  { id: "schedule", name: "Schedule", visible: true },
  { id: "routines", name: "Routines", visible: true },
  { id: "habits", name: "Habits", visible: false },
  { id: "meals", name: "Meals", visible: false },
  { id: "money", name: "Money", visible: false },
  { id: "workouts", name: "Workouts", visible: false },
];

const defaults = () => TODAY_CARDS.map(({ id, visible }) => ({ id, visible }));

// These are display preferences, so anything unreadable falls back to the defaults.
export function readCards(raw) {
  let saved;
  try { saved = JSON.parse(raw); } catch { return defaults(); }
  if (!Array.isArray(saved)) return defaults();
  const cards = [];
  for (const item of saved) {
    if (TODAY_CARDS.some((card) => card.id === item?.id) && typeof item.visible === "boolean" &&
        !cards.some((card) => card.id === item.id)) cards.push({ id: item.id, visible: item.visible });
  }
  // Cards added since the preferences were saved go next to their usual neighbor.
  defaults().forEach((card, index, all) => {
    if (cards.some((item) => item.id === card.id)) return;
    cards.splice(index ? cards.findIndex((item) => item.id === all[index - 1].id) + 1 : 0, 0, card);
  });
  return cards;
}

export function moveCard(cards, id, offset) {
  const from = cards.findIndex((card) => card.id === id), to = from + offset;
  if (from < 0 || to < 0 || to >= cards.length) return cards;
  const result = [...cards];
  result.splice(to, 0, ...result.splice(from, 1));
  return result;
}
