# Jarvis

Jarvis is a browser-only dashboard designed for GitHub Pages. It connects to
Google Tasks and the primary Google Calendar, and stores recipes, weekly meals,
and shopping items in each user's private Google Drive app-data folder. Recipes
can be entered manually or imported from supported links.

## 1. Publish the app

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

## 2. Configure Google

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

Task deletion is immediate. Deleting a task assigned from Docs or Chat may also
delete its original. Recurring event changes affect the displayed occurrence
only. Calendar occurrences are labeled as recurring or not. The Google Tasks
REST API does not expose a task's recurrence, so the app cannot determine
whether a task repeats; check Google Tasks for that information. Timed event inputs need seconds and a UTC offset, such as
`2026-12-25T10:00:00-05:00`; all-day end dates are exclusive. The next-task
suggestion uses task dates and list order, not availability or priorities.

## 3. Food sync

Food data syncs automatically to the signed-in user's Google Drive app-data
folder. It is not visible in the normal Drive file list and isn't shared with
other users. The folder is deleted if the user removes the app's data or
uninstalls the app from Drive; it is not a separate backup. Use a trusted browser:
page code and browser extensions can access the data and token.

Changes save immediately and the app checks for updates approximately every
30 seconds; unsaved form edits defer background refresh. Stale edits to the same
item are rejected where detected. **Avoid saving from two devices at the same
time**: Drive writes are not atomic conditional updates, so simultaneous saves
can overwrite one another or create duplicate files. If duplicates are detected,
sync stops rather than picking one. Use **Refresh food data** to reload manually.
Saves require an internet connection and are not an offline queue. If a
connection drops during a save, refresh before retrying to check whether it
completed. The food file is limited to 1 MB.

Existing food data in a private GitHub repository is not migrated or deleted;
Drive starts empty. The old GitHub token is removed from this tab's session
storage when the updated app opens. Revoke any token you no longer need in
GitHub settings.

Save all three meal selections for a day together with **Save day**. Adding or
replacing a meal copies its ingredient lines to the shopping list.
Saving an unchanged slot does not add them again. Ingredients are not combined,
and deleting a meal or recipe does not remove shopping items. Deleting a recipe
removes it from meal slots.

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

## Tests

```powershell
node --test tests\static.test.js
.\.venv\Scripts\python -m unittest discover -s tests
```
