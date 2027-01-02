# Design principles

These preferences guide future changes to Jayvis. Preserve explicit user
choices below unless the user asks to change them.

## Purpose and interaction

- Support people dealing with ADHD, task paralysis, and a need for routines,
  deadlines, and accountability. Make the next action clear without adding
  unnecessary choices or clutter.
- Keep the interface minimal without removing features. Show selection-dependent
  actions only when there is a relevant selection; event edit and delete
  controls appear only for a selected event.
- Keep the background (thin grid, tiny droplets) still and faint behind text.
- Give each screen one glowing primary action. Everything else stays quiet.
- Show frequent actions directly; open an item to edit or delete it. Keep to two
  levels: the screen, then one dialog.
- A checkbox always completes the thing beside it. Selecting items for bulk
  actions happens only after **Select**.
- Use recognizable icons with accessible names: plus signs for add and floppy
  disks for save. Pair the icon with a word on primary or ambiguous actions.
- Center icons within their boxes with a consistent, soft border. Indicate
  keyboard focus with color and a glow rather than a drawn outline.
- Keep text short. Say what the user needs at that moment, and leave
  explanations to the README. Do not label the ordinary case (for example, only
  mark events that *are* recurring).
- Confirm destructive actions in the app's own dialog, and offer Undo where the
  action can be safely reversed. Keep unsaved text when the screen refreshes.
- Keep buttons aligned and use readable spacing, clear grouping, sufficient
  contrast, visible keyboard focus, and comfortable interaction targets.
- Default to dark mode while respecting an explicitly saved theme.

## Visual direction

- Use a calm, restrained palette with a single primary action color. Cyan means
  interactive or done, magenta means now, overdue, or over budget, and event
  colors come from the calendar.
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

- Open on **Today**. Give each area its own screen, with navigation along the top
  on desktop and along the bottom on phones. Design both with equal care.
- Let people choose and order the Today cards in Settings; the app handles sizes.
- Keep the calendar full width. Show a week as a vertical list on phones; allow
  the month grid itself to scroll sideways. Avoid horizontal page overflow.
- Place the day, week, and month controls directly above the calendar and
  labeled previous and next navigation below it. Put the day-level plus action
  at the bottom right of each day.
- Do not show a weekly date-range heading in the calendar. Display event times
  to the minute, without altering the underlying event timestamps.
- Show sync status in small text beside the section heading only while something
  is pending or wrong. Keep all sync controls in Settings.

## Feature priorities

- Show the daily top three in the next-task focus section, with one Upcoming list
  of tasks and timed events below. Do not repeat tasks in a separate Today card. An event about to start takes the lead.
- Support routine building with selectable days and calendar export. Preserve
  bulk deletion of selected past and future routine occurrences or series.
- Keep habits inside Routines. Each tracker has its own levels and colors, and the
  year shows one tracker at a time.
- Keep cash on hand, income, remaining money, budget vs actual, and total debt visible in
  finances. The income card opens its editor, and the budget and debt cards show
  their lists;
  categories and individual debts continue to determine the calculated totals.
- Give every budget item and debt a checkbox for whether it is paid this month.
  Show dated items under Recurring bills, soonest first, and the rest under Budget.
- Keep past due and one-time bills in their own section above Recurring bills.
- Treat details read from scanned letters as suggestions. Never change a debt until
  they are confirmed, and never add two letters about one debt together.
- Keep the five-year plan as a checklist, optionally grouped by year.
- Give each budget category a monthly date and say whether it is paid by hand or
  comes out automatically. Phone reminders are optional and off by default.
- Show the calendar on Today, under the focus section. Routines start folded on Today and fully open on
  the Routines screen.
- Pick dates on a month calendar and times on a round, Android-style clock, the
  same on every device. Typing into the field still works from a keyboard.
- Let any open task start a focus timer with its own focus and break lengths. Keep
  the countdown in view on every screen, and let the person choose what comes next
  when time is up.
- Always offer both manual and automatic (timed) workout sessions.

## Local testing

- Keep a localhost-only testing mode that bypasses Google without affecting
  real data, a visible version identifier, and the single-script local test
  workflow. Do not expose private repository files through a preview server.
- Keep the hidden `jarvis` names used to store data (browser keys, Drive files, and
  event and folder tags). They predate the rename, and changing them loses track of
  existing data.
