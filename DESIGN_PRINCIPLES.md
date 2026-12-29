# Design principles

These preferences guide future changes to Jarvis. Preserve explicit user
choices below unless the user asks to change them.

## Purpose and interaction

- Support people dealing with ADHD, task paralysis, and a need for routines,
  deadlines, and accountability. Make the next action clear without adding
  unnecessary choices or clutter.
- Keep the interface minimal without removing features. Show selection-dependent
  actions only when there is a relevant selection; event edit and delete
  controls appear only for a selected event.
- Prefer icon-only buttons where practical, using recognizable icons and
  accessible names. Use plus signs for add actions and floppy disks for save
  actions where practical.
- Give icon controls a consistent, visible border and center icons within their
  boxes. Indicate keyboard focus visibly without adding an outline.
- Keep buttons aligned and use readable spacing, clear grouping, sufficient
  contrast, visible keyboard focus, and comfortable interaction targets.
- Default to dark mode while respecting an explicitly saved theme.

## Visual direction

- Use a calm, restrained palette with a single primary action color; reserve
  other accents for section identity and meaningful status.
- Prefer solid, clearly separated surfaces and readable type; reserve gradients,
  glows, and transparency for the dark theme's nighttime atmosphere and key
  actions.
- Keep dark mode defaulted to a Tokyo-at-night palette: deep midnight surfaces
  with restrained cyan, magenta, and violet neon accents; keep light mode calm.
- Keep light and dark themes independently legible, with visible borders and
  keyboard focus in both.
- Keep navigation available while scrolling and horizontally accessible on
  narrow screens without introducing page-level horizontal overflow.

## Layout

- Let sections resize to use available space, while preserving user-customized
  layouts. Keep the calendar full width by default.
- Preserve the restored original desktop page margins and responsive mobile
  spacing. Avoid horizontal page overflow; allow the calendar itself to scroll
  sideways when needed.
- Place the day, week, and month controls directly above the calendar and
  labeled previous and next navigation below it. Put the day-level plus action
  at the bottom right of each day.
- Do not show a weekly date-range heading. Display event times to the minute,
  without altering the underlying event timestamps.
- Place Drive sync status in smaller text beside the section heading; keep sync
  controls and errors accessible.

## Feature priorities

- Show the daily top three in the next-task focus section.
- Support routine building with selectable days and calendar export. Preserve
  bulk deletion of selected past and future routine occurrences or series.
- Keep income, remaining money, budget vs actual, and total debt visible in
  finances. The income, budget, and debt summary cards open their editors;
  categories and individual debts continue to determine the calculated totals.
- Keep the five-year plan as one editable text box.

## Local testing

- Keep a localhost-only testing mode that bypasses Google without affecting
  real data, a visible version identifier, and the single-script local test
  workflow. Do not expose private repository files through a preview server.
