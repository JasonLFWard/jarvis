# Jayvis

Jayvis is a browser-only dashboard designed for GitHub Pages. It connects to
Google Tasks and the primary Google Calendar, and stores recipes, weekly meals,
and shopping items in each user's private Google Drive app-data folder. Recipes
can be entered manually or imported from supported links.

See [Design principles](DESIGN_PRINCIPLES.md) before changing the interface.

## Run and test locally before pushing

The published app is the static site, not the legacy Flask app. These steps use
PowerShell on Windows.

For an automated test run and isolated preview, install the tools in step 1,
then run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\run-local.ps1
```

The script runs the static tests, shows a Git change summary, opens the preview,
and removes its temporary files when you press Enter. It does not stage, commit,
or push changes. Use `-Port 8001` to choose another port or `-NoBrowser` to open
the printed URL yourself. The preview displays the current Git commit and marks
uncommitted changes; restart the script after making changes to refresh the
preview and version. This identifier does not uniquely identify different
uncommitted edits. Connected testing still requires the Google setup and manual
checks in step 4. The manual steps below remain available.

On localhost, **Try local testing mode** opens the dashboard without Google
sign-in. Tasks, events, routines, habits, priorities, food, finances, fitness, and layout changes are kept
separately in this browser for that origin; they are not sent to Google.
Submitted planner, habit, food, finance, and fitness changes are stored locally
immediately and the sync controls move them into local test storage. Unsubmitted forms are not
saved. Clearing site data removes test data, and different ports have separate
storage. Recipe-link imports still contact the external recipe service. Exit
testing mode to return to sign-in. Test mode is not shown on the published site.
The manually created preview below does not include Git revision information.

**Settings** contains the theme, the Today screen cards, data sync, and sign-out.
A section shows its sync status beside its heading only while changes are waiting
or something failed. Refresh and conflict-recovery actions are under
**Settings > Data**.

1. Install [Node.js](https://nodejs.org/) 20 or newer, Python 3 with the Windows
   Python launcher (`py`), and Git. Open PowerShell in the repository folder and
   check the tools:

   ```powershell
   node --version
   py -3 --version
   git --version
   ```

2. Run the static app's automated tests:

   ```powershell
   node --test tests\static.test.js
   ```

   The tests use mock services; they do not require a Google account. For the
   legacy Flask prototype, its separate tests require its Python dependencies:
   `.\.venv\Scripts\python -m unittest discover -s tests`.

3. Make an isolated preview containing only the public site files. **Do not run
   a generic web server from the repository root**: it could expose
   `client_secret.json` and the local food database.

   ```powershell
   $repo = (Get-Location).Path
   $preview = Join-Path $env:TEMP ("jayvis-preview-" + [guid]::NewGuid().ToString("N"))
   New-Item -ItemType Directory -Path $preview
   Write-Host "Preview folder: $preview"
   Copy-Item -Path .\index.html, .\style.css -Destination $preview
   Copy-Item -Path .\src -Destination $preview -Recurse
   Set-Location $preview
   py -3 -m http.server 8000 --bind 127.0.0.1
   ```

   Open [http://localhost:8000/](http://localhost:8000/) in a browser. Keep the
   PowerShell window open while testing. If port 8000 is in use, choose another
   port in the command and URL.

4. The sign-in screen can be inspected without signing in. To test connected
   features, follow **Configure Google** below and add `http://localhost:8000`
   as an authorized JavaScript origin for your Web application client. Use the
   same hostname and port in the browser; if you change the port, authorize
   that origin instead. Sign in with an allowed test account.

   **Connected tests use real Google data.** Create temporary tasks and events
   you can safely remove, and use a test account or carefully chosen food data.
   Check calendar navigation and event creation, task completion and selection,
   Today cards, and meal saving. Food changes are saved locally and later
   synced to Drive; use **Sync now** to verify without waiting.

5. Press **Ctrl+C** in PowerShell to stop the server. Return to the repository
   with `Set-Location $repo`. Preview files are copies: after making changes,
   repeat step 3 to create a fresh preview. You can delete the printed
   `jayvis-preview-...` temporary folder when finished. Before pushing, review
   `git status --short` and `git diff`, and make sure no secrets or local food
   data are included.

6. Stage only files you reviewed (repeat the first command for each file), then
   inspect, commit, and push them:

   ```powershell
   git add -- .\style.css
   git diff --cached
   git commit -m "Update dashboard"
   git push
   ```

   If Git says the branch has no upstream, follow its suggested `git push`
   command to set one. Do not stage `client_secret.json` or `food.sqlite3`.

## Publish the app

Create a GitHub repository for the website and publish its root using
[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site).
At minimum, publish `index.html`, `style.css`, and the `src` folder, preserving
their paths. The site code is public on a typical personal GitHub Pages site.
Never put tokens, Google client secrets, or food data in the published files.
The files `client_secret.json` and `food.sqlite3` are ignored by Git; confirm
they are not selected before publishing.

The URL normally looks like `https://USERNAME.github.io/REPOSITORY/`.
GitHub Pages must serve the files over HTTPS. The app does not need a Python
server after publication.

## Configure Google

1. In [Google Cloud Console](https://console.cloud.google.com/), enable the
   Google Tasks API, Google Calendar API, and Google Drive API.
2. Configure the OAuth consent screen and declare the Tasks, Calendar events,
   `drive.appdata`, and `drive.file` scopes. The last is only for debt letters;
   the rest of Jayvis works without it. For an external app in testing, add each
   Google account as a test user.
3. Configure the OAuth **Web application** client used in `src/google.js`.
   Add the Pages site's origin, such as `https://USERNAME.github.io`, under
   **Authorized JavaScript origins**. The origin does not include the
   repository path. If hosting your own copy, replace `CLIENT_ID` with your
   own Web client ID.
4. Open Jayvis, select **Continue with Google**, and grant the requested
   permissions.

The client ID is public; do not upload a client secret. Google access tokens
are stored in this browser's local storage so reopening the app or using
another tab can restore the session until the token expires. Google tokens are
short-lived, lasting about an hour. Jayvis then keeps the page and any open form
in place and shows **Reconnect**. One tap usually renews access without choosing
an account; the browser must allow pop-ups. The account's ID and email address
are remembered in this browser until you sign out. While the app's publishing
status is **Testing** in Google Cloud, Google asks for approval again every seven
days. Scripts and extensions with access to
the page may access the token, and anyone using this browser profile may access
the account while it remains valid. Use a trusted browser and sign out on shared
devices. Sign out clears the stored token, the remembered account, and Jayvis's displayed data in open
tabs, but does not sign you out of Google or revoke the app's permissions.
Reconnecting in one tab also reconnects other tabs using the same account. If
another tab signs out or changes accounts, reload to connect to that session;
unsubmitted form edits in the current tab are discarded. Public use may require
Google OAuth verification. The app can
create, edit, complete, reopen, and delete tasks, and create, edit, and delete
primary-calendar events.

The app opens on **Today**: what to do now, your top three, what is
upcoming (tasks and events together), the calendar, today's schedule, and today's routines. Meals, money, and workout cards are optional. Choose and
order cards under **Settings > Today screen**; the choice is saved for that Google
account in this browser, not synced between devices. It replaces the earlier
drag-and-resize homepage layout. The theme defaults to dark.

Checking a task completes it, with **Undo**. Open a task to edit or delete it.
With a date set, **Phone reminder** adds an event to the primary Google Calendar
with a popup on the day or up to a week before; the phone's Google Calendar app
shows it. Completing or deleting the task in Jayvis removes the event. A task
completed in another app loses its reminder the next time Jayvis loads, but one
rescheduled or deleted elsewhere keeps its old reminder.
The timer icon beside an open task, or **Focus** on Today, starts a focus timer
for it. Choose the focus and break minutes (a break of 0 turns breaks off) and
whether to play a sound; the choices are remembered for that account in this
browser. The countdown stays visible on every screen and in the browser tab, and
survives a reload. When time is up, mark the task done, take a break or keep
going. Completing the task ends its timer, and signing out ends any timer. There
is one timer at a time. Keep Jayvis open to hear the sound; a phone may delay or
silence it while the screen is locked.
**Select** completes or deletes several at once. Under **Completed**, clear tasks
one by one or with **Clear all**; clearing permanently deletes them from Google
Tasks. Open a calendar event to edit or
delete it. Right-click a day (or use its **+** button) to create a timed or
all-day event. The labeled arrows below the calendar move between periods.

Task deletion cannot be undone. Deleting a task assigned from Docs or Chat may also
delete its original. Recurring event changes affect the displayed occurrence
only. Calendar occurrences are labeled as recurring or not. The Google Tasks
REST API does not expose a task's recurrence, so the app cannot determine
whether a task repeats; check Google Tasks for that information. Events open in
a dialog with the app's own date and time picker. Timed events use the device's local time zone; unchanged
event times retain their original instant. All-day events end on the last day you choose.

The large item on Today is, in order: the task with a running focus timer, a timed
event starting within 30 minutes (or started in the last 15), the first unfinished
top-three task, overdue tasks, tasks due today, today's other timed events, later
tasks by date, then tasks without a date. **Upcoming** below it has a box to add a task
for today and lists up to six more items in the same order, leaving out tasks already in the top three. It looks at
today's and tomorrow's timed events and all open tasks, and always keeps
today's next event even when many tasks are open; the rest are on the Tasks screen. All-day and declined events
are left out.

## Routines and daily priorities

Create a routine with a name, start and end times, selected weekdays, and
optional checklist steps. An end time earlier than the start is on the next
day. Checkmarks apply to the device's current local date; editing the steps
resets that day's checkmarks. The routine's selected days describe its schedule;
the checklist remains available on other days too.

**Export to calendar** creates a new weekly recurring series on the days chosen
in the export dialog (the routine's own days unless you change them, which does not
change the routine), starting on or after the chosen date, using the device's time zone.
There is no automatic end date. Each export creates another series, so check the
calendar before retrying an uncertain export. Calendar events are independent:
editing or deleting the routine does not update or remove exported events.
In Calendar, open an event to edit or delete it. Use **Select** to choose recurring
occurrences across dates, review the selection,
and delete either those occurrences or their entire series. Bulk deletion applies
only to recurring events, even when non-recurring events are selected. The
selection persists while navigating dates but clears on reload or sign-out. Deleting
an entire series removes its past and future occurrences, including edited
occurrences; it does not delete the routine template. This also works for other
recurring events, not just routines exported by Jayvis. Local testing mode simulates weekly
occurrences using the device's current time zone; it is not a full Calendar
simulation.

On **Today**, choose up to three existing open tasks as your top three for the
current local date, and move one up with its arrow. The first unfinished choice becomes the focus suggestion,
unless an event is about to start; if none is available, the usual suggestion remains. Completed choices
stay visible for that day. Unavailable or deleted tasks remain listed until
removed. The next day starts with an empty list; saving new choices replaces
the previous day's list.

Routines, today's checklist states, and priorities are saved locally and batched
to the signed-in account's private Google Drive app-data folder, separately from
tasks and calendar events. Use **Sync now** to sync sooner. Pending changes
survive sign-out in the same browser and origin; clearing site data removes
them. Unsubmitted forms are not saved. Sync stops on a conflicting Drive copy;
export pending changes under **Settings > Data** before discarding them. Avoid
simultaneous edits in multiple tabs or devices because Drive writes are not
atomic conditional updates. The planner file is limited to 1 MB.

### Habits

**Routines > Habits** tracks mood, sleep (hours and optional quality), physical
activity (minutes and optional type), and any habits you add. Tap a tracker under
Today to log it, or tap any past day in the year to fill it in, change it or clear
it. Arrow keys move between days. Each day can also have one note, shared by all
trackers; days with a note show a dot in the year, and emptying a note removes it.

Each tracker has its own levels and colors. A habit is rated either by picking a
named level or by entering a number, such as steps, which takes the color of the
highest level it reaches. The rating method is fixed once the habit is created.
Editing number levels recolors past days; removing a named level clears the days
that used it, after confirmation. A **Habits** card for Today is available in
Settings.

Habits sync like routines, in their own private Google Drive app-data file, which
is also limited to 1 MB.

## Finances

Select cash on hand to enter how much you have now; it only changes when you edit
it and is separate from the money left this month. Select income to edit it, or budget vs actual or total debt to show that list.
Select a category or debt to edit or delete it.
Budget and debt totals are calculated from categories and individual debts;
monthly remaining is income minus actual expenses. The summary remains visible.
Budget items with a day of the month appear under **Recurring bills**; the rest
stay under **Budget**. Tick the checkbox beside an item or debt once it is paid
this month. Checkboxes clear when a new calendar month starts, and a bill you pay
yourself shows as overdue if its day passes unticked. Ticking does not change the
actual amount, debt balance, or phone reminder.

**Past due and one-time bills** holds bills that don't repeat. Give each a name,
amount and due date; unpaid ones whose date has passed are listed first as past
due. Ticking one moves it to **Paid**, and unticking brings it back. They are not
part of the budget totals or money left this month, and have no phone reminders.

A budget category can have a day of the month and either **I pay it** or **Comes
out automatically**; the list shows the next date. With a day set, **Phone
reminder** adds a monthly event to the primary Google Calendar with a popup on
the day or up to a week before, at the chosen time. The phone's Google Calendar
app shows the notification, so it must be signed in to the same account with
notifications allowed. Editing, turning off, or deleting the reminder or its
category updates that event; editing the event in Google Calendar does not
change Jayvis. Local testing mode sends no notifications. 

Under **Total debt**, **Add letters** takes photos or PDFs of debt letters, one
file per letter and up to 5 MB each. On a phone, scan with the Google Drive app
and then choose Drive in the file picker. Google Drive reads the text through a
temporary document that Jayvis deletes straight away, and Jayvis suggests the
company, type, last four account digits, amounts, and dates. Check them before
saving: suggestions can be wrong. Google recommends clear, upright scans of 2 MB
or less. Saved scans go to a **Jayvis letters** folder in your Drive; your original
scan is not changed. Each letter belongs to one debt, and only the newest letter
sets its balance, so repeat letters are not added twice. Open a debt to see or
delete its letters; deleted scans move to the Drive trash. People who signed in
before this feature must sign out and in again to allow it. Testing mode neither
reads nor keeps scans.

The five-year plan is a
checklist: add goals, optionally under a year, check them off, or select one to
edit or delete it. Text from the earlier plan box becomes one goal per line. Finance changes
are saved locally and synced to the account's private Drive app-data folder.
Unsubmitted edits are not synced.

## Fitness

Create workouts and exercises, then add sets together with reps, weight, and an
optional duration. Open an exercise to add sets, or select a set to edit it,
including duration and notes. Set a rest time for
each exercise when adding or editing it; older exercises default to 60 seconds.

**Start** guides you through the workout in this tab. Choose **Manual** (press
**Complete set** yourself) or **Automatic**, where sets and rests run on a timer
and the next set starts by itself. Sets without their own duration use the
seconds you enter when starting. **Mixed** appears when only some sets have a
duration: those count down and the rest are manual. The exercise's rest follows
each set except the final one; skip it if needed. An automatic session keeps
running in a background tab, so pause it if you step away. Pause and resume stop and restart the clock. Timers use
elapsed time and catch up when the tab becomes active. Session progress is not
saved and ends when the session is closed, the page is reloaded, or you sign
out; the saved workout is not changed.

**Schedule** creates a timed event on the primary Google Calendar, using the
workout's name and the device's local time zone. Multiple events can be
created for one workout. Events are independent copies: change or delete them
in Calendar, and later edits or deletion of a workout do not change events.
Exercise and set details are not copied to the event.

Fitness data is stored in the signed-in account's private Google Drive
app-data folder. Submitted changes are saved in this browser and synced about
every two minutes, or sooner with **Sync now**. Pending changes survive sign-out
in the same browser and origin, but clearing site data removes them. Unsubmitted
forms are not saved. If the Drive copy changed, sync stops and keeps pending
changes; export them before discarding and refreshing. Avoid concurrent saves
on multiple tabs or devices: Drive writes are not atomic conditional updates.
The fitness file is limited to 1 MB. This app-data folder is not a backup and
is deleted when the app's Drive data is removed.

## Food sync

Food data syncs automatically to the signed-in user's Google Drive app-data
folder. It is not visible in the normal Drive file list and isn't shared with
other users. The folder is deleted if the user removes the app's data or
uninstalls the app from Drive; it is not a separate backup. Use a trusted browser:
page code and browser extensions can access the data and token.

Submitted food changes are saved in this browser and batched to Drive about
every two minutes while the app is open. **Sync now** sends them sooner.
Closing the tab or signing out retains pending changes for the same Google
account on this browser and origin; reconnect there to resume sync. Local preview
and GitHub Pages have separate browser storage. Clearing site data removes
pending changes, and other page scripts or browser extensions can read them. Unsubmitted
form edits are not saved. Tasks and calendar events still update Google
immediately.

The app also checks Drive about every two minutes when there are no pending
changes or unsaved form edits. If Drive data has changed since the local batch
started, sync stops and keeps the local copy. Under **Settings > Data**, export
pending changes before discarding them and refreshing, then review and re-enter
any needed changes.
**Avoid saving from multiple tabs or devices at the same time**: Drive writes
are not atomic conditional updates, so simultaneous saves can overwrite one
another or create duplicate files. If duplicates are detected, sync stops rather
than picking one. The food file is limited to 1 MB.

Existing food data in a private GitHub repository is not migrated or deleted;
Drive starts empty. The old GitHub token is removed from this tab's session
storage when the updated app opens. Revoke any token you no longer need in
GitHub settings.

Select a day in the meal plan to choose its three meals, then **Save**. Adding or
replacing a meal copies its ingredient lines to the shopping list. **Plan week**
edits breakfast, lunch, and dinner for the displayed week together: pick a
recipe for every day or day by day, then **Save all**. An ingredient already on
the list and not ticked off isn't added again. If it has an amount, the amounts
are added up ("1 cup rice" on seven days is "7 cups rice"). Different units stay
separate, and amounts that can't be read are counted ("Juice of 1 lemon ×7").
Saving an unchanged slot does not add ingredients again,
and deleting a meal or recipe does not remove shopping items. Deleting a recipe
removes it from meal slots.

### Import recipes

In **New recipe**, paste an individual link from the
[Open Recipe Corpus cookbook](https://cookbook.airon.app/) and select **Import
from link**. Review the fields before saving. Imports use the corpus API;
some cookbook recipes may not be available there. Unsupported links and failed
imports leave the form available for manual entry. Importing replaces the
current recipe fields after confirmation and preserves the source and licence
attribution with the saved recipe. Corpus recipes are CC BY-SA 4.0; retain their
attribution and meet the share-alike terms when redistributing adaptations.
Requests go directly from your browser to the corpus API, which receives your IP
address. Other linked recipe websites are suggestions for manual entry only.

## Legacy local prototype

The previous Flask app and its local SQLite database are left in place but are
not used by the static app. Existing local food data is not migrated
automatically. The local prototype must not be exposed to the
internet. Do not serve the entire project folder with a generic web server:
it can expose `client_secret.json` and the local food database.
