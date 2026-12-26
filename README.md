# Jarvis

Jarvis is a browser-only dashboard designed for GitHub Pages. It connects to
Google Tasks and the primary Google Calendar, and keeps recipes, weekly meals,
and shopping items in a **separate private GitHub repository**. Recipe details
are entered manually; recipe links are not imported.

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
   Google Tasks API and Google Calendar API.
2. Configure the OAuth consent screen. For an external app in testing, add your
   Google account as a test user.
3. Create or edit an OAuth **Web application** client. Add the Pages site's
   origin, such as `https://USERNAME.github.io`, under **Authorized JavaScript
   origins**. The origin does not include the repository path.
4. Enter the client ID in Jarvis and select **Connect Google**. Grant both
   requested permissions.

The client ID is not a secret and is remembered in the browser's local storage.
Do not upload a client secret. Google access tokens are held in memory; reconnect
after a page reload or expiration. The app can create, edit, complete, reopen,
and delete tasks, and create, edit, and delete primary-calendar events.

Task deletion is immediate. Deleting a task assigned from Docs or Chat may also
delete its original. Recurring event changes affect the displayed occurrence
only. Timed event inputs need seconds and a UTC offset, such as
`2026-12-25T10:00:00-05:00`; all-day end dates are exclusive. The next-task
suggestion uses task dates and list order, not availability or priorities.

## 3. Set up private food sync

1. Create a **separate private repository**, for example `jarvis-food-backup`,
   initialized with a README so it has a default branch. Do not enable Pages
   for that repository.
2. Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens)
   restricted to that repository, with **Contents: read and write** permission
   and the required metadata read permission. Choose an expiration date.
3. In Jarvis, enter the repository as `owner/name` and the token, then select
   **Connect food sync**. Repeat on each device.

The token remains in that tab's session storage and is not included in the site
or Git repository. Browser session restore may retain session storage; use
**Disconnect** and revoke the token on a shared or compromised device. The
token and data are accessible to code running in the page and potentially to
browser extensions: use a trusted browser and never enter a token into an
untrusted copy of the site. Anyone can view a typical personal Pages site, even
when its source repository is private; only the separate data repository is
private.

Food changes are saved immediately as `food-data.json` in the repository's
default branch. While the app is open, it checks for updates approximately every
30 seconds; unsaved form edits defer background refresh. On conflicts it refuses
to overwrite and asks you to refresh and review. Use **Refresh food data** to
reload manually. Saves require an internet connection and are not an offline
queue. If a connection drops during a save, refresh before retrying to check
whether it completed. Each save creates a Git commit; deleted data remains in
repository history, and GitHub API limits apply. The food file is limited to
1 MB. Keep sensitive information out of Git history.

Adding or replacing a meal copies its ingredient lines to the shopping list.
Saving an unchanged slot does not add them again. Ingredients are not combined,
and deleting a meal or recipe does not remove shopping items. Deleting a recipe
removes it from meal slots.

## Legacy local prototype

The previous Flask app and its local SQLite database are left in place but are
not used by the static app. Food sync starts fresh; existing local food data is
not migrated automatically. The local prototype must not be exposed to the
internet. Do not serve the entire project folder with a generic web server:
it can expose `client_secret.json` and the local food database.

## Tests

```powershell
node --test tests\static.test.js
.\.venv\Scripts\python -m unittest discover -s tests
```
