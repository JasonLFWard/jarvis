# Jarvis

Jarvis is a browser-only dashboard designed for GitHub Pages. It connects to
Google Tasks and the primary Google Calendar, and stores recipes, weekly meals,
and shopping items in each user's private Google Drive app-data folder. Recipes
can be entered manually or imported from supported links.

## Run and test locally before pushing

The published app is the static site, not the legacy Flask app. These steps use
PowerShell on Windows.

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
   $preview = Join-Path $env:TEMP ("jarvis-preview-" + [guid]::NewGuid().ToString("N"))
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
   Check calendar navigation and event creation, task selection, homepage
   customization, and meal saving. Food changes are saved locally and later
   synced to Drive; use **Sync now** to verify without waiting.

5. Press **Ctrl+C** in PowerShell to stop the server. Return to the repository
   with `Set-Location $repo`. Preview files are copies: after making changes,
   repeat step 3 to create a fresh preview. You can delete the printed
   `jarvis-preview-...` temporary folder when finished. Before pushing, review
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
   and `drive.appdata` scopes. For an external app in testing, add each
   Google account as a test user.
3. Configure the OAuth **Web application** client used in `src/google.js`.
   Add the Pages site's origin, such as `https://USERNAME.github.io`, under
   **Authorized JavaScript origins**. The origin does not include the
   repository path. If hosting your own copy, replace `CLIENT_ID` with your
   own Web client ID.
4. Open Jarvis, select **Continue with Google**, and grant the requested
   permissions.

The client ID is public; do not upload a client secret. Google access tokens
are stored in the current tab's session storage so a refresh can restore the
session until the token expires. Scripts and extensions with access to the page
may access the token; use a trusted browser and sign out on shared devices.
Reconnect after expiration. Sign out clears the stored token and
Jarvis's displayed data but does not sign you out of Google or revoke the app's
permissions. Public use may require Google OAuth verification. The app can
create, edit, complete, reopen, and delete tasks, and create, edit, and delete
primary-calendar events.

Use the checkboxes to complete or delete multiple selected tasks. The arrows
above the calendar move to the previous or next displayed period. The calendar
uses the full dashboard width by default; existing customized layouts are retained. Right-click a
day (or use its **Add event** control) to create a timed or all-day event.
**Customize homepage** lets you move sections by dragging their titles or using
the move buttons. Drag a section's edges or corners to resize it; widths snap
to the grid, and shorter sections scroll. Moving sections reflows their grid
positions. The bottom-right resize handle also supports arrow keys, and width
and height controls remain available. On narrow
screens, sections fill the available width. The layout is saved for that Google
account in this browser, not synced between devices. The theme defaults to dark;
use **Light mode** or **Dark mode** to change it for this browser and origin.

Task deletion is immediate. Deleting a task assigned from Docs or Chat may also
delete its original. Recurring event changes affect the displayed occurrence
only. Calendar occurrences are labeled as recurring or not. The Google Tasks
REST API does not expose a task's recurrence, so the app cannot determine
whether a task repeats; check Google Tasks for that information. Events open in
a dialog with native date and time controls (their appearance depends on the
browser and device). Timed events use the device's local time zone; unchanged
event times retain their original instant. All-day end dates are exclusive. The next-task
suggestion uses task dates and list order, not availability or priorities.

## Finances

The income, expenses and debt buttons open their respective editors; the summary
remains visible. The five-year plan supports multiple written tasks per year.
Check completed tasks and save the plan to retain changes. Existing yearly goals
appear as tasks, and existing monetary targets remain editable. Finance changes
are saved locally and synced to the account's private Drive app-data folder.
Unsubmitted edits are not synced.

## Fitness

Create workouts, add exercises and add individual sets. Each set can contain
reps, weight in pounds or kilograms, duration in seconds, and notes. Edit or
delete workouts, exercises and sets from the Fitness section.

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
started, sync stops and keeps the local copy. Under **Sync options**, export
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

Save all three meal selections for a day together with **Save day**. Adding or
replacing a meal copies its ingredient lines to the shopping list.
Saving an unchanged slot does not add them again. Ingredients are not combined,
and deleting a meal or recipe does not remove shopping items. Deleting a recipe
removes it from meal slots. A day with saved meals shows **Reset**; select it to
edit the day without deleting its saved meals.

### Import recipes

In **Add recipe**, paste an individual link from the
[Open Recipe Corpus cookbook](https://cookbook.airon.app/) and select **Try
importing link**. Review the fields before saving. Imports use the corpus API;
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
