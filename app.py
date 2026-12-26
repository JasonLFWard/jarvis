import calendar
import os
import re
import secrets
import sqlite3
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, urlsplit

from flask import Flask, abort, redirect, render_template, request, session, url_for
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import AuthorizedSession
from google_auth_oauthlib.flow import Flow
from oauthlib.oauth2 import OAuth2Error
from requests import RequestException
from food import food_database, load_food


BASE_DIR = Path(__file__).resolve().parent
CLIENT_SECRETS = BASE_DIR / "client_secret.json"
REDIRECT_URI = "http://localhost:5000/oauth/callback"
SCOPES = [
    "https://www.googleapis.com/auth/tasks",
    "https://www.googleapis.com/auth/calendar.events",
]
TASKS_URL = "https://tasks.googleapis.com/tasks/v1"
EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events"

# Google permits HTTP for local development; this app must not be exposed publicly.
os.environ["OAUTHLIB_INSECURE_TRANSPORT"] = "1"

app = Flask(__name__)
app.secret_key = secrets.token_bytes(32)
app.config.update(
    SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax",
    FOOD_DATABASE=BASE_DIR / "food.sqlite3",
)
credentials_by_session = {}
pending_flows = {}
MEAL_SLOTS = ("Breakfast", "Lunch", "Dinner")


def csrf_token():
    if "csrf_token" not in session:
        session["csrf_token"] = secrets.token_urlsafe(32)
    return session["csrf_token"]


def require_csrf():
    expected = session.get("csrf_token", "")
    supplied = request.form.get("csrf_token", "")
    if not expected or not secrets.compare_digest(expected, supplied):
        abort(400, "Invalid form token. Reload the page and try again.")


def make_flow(state=None):
    return Flow.from_client_secrets_file(
        str(CLIENT_SECRETS), scopes=SCOPES, state=state, redirect_uri=REDIRECT_URI
    )


def get_pages(client, url, params=None):
    params = dict(params or {})
    while True:
        response = client.get(url, params=params, timeout=15)
        response.raise_for_status()
        page = response.json()
        yield from page.get("items", [])
        token = page.get("nextPageToken")
        if not token:
            break
        params["pageToken"] = token


def calendar_window(view, selected):
    if view == "day":
        return selected, selected + timedelta(days=1), selected - timedelta(days=1), selected + timedelta(days=1)
    if view == "week":
        start = selected - timedelta(days=selected.weekday())
        return start, start + timedelta(days=7), selected - timedelta(days=7), selected + timedelta(days=7)
    weeks = calendar.Calendar().monthdatescalendar(selected.year, selected.month)
    previous = selected.replace(day=1) - timedelta(days=1)
    following = weeks[-1][-1] + timedelta(days=1)
    next_month = (selected.replace(day=28) + timedelta(days=4)).replace(day=1)
    return weeks[0][0], following, previous.replace(day=1), next_month


def load_events(client, start, end):
    return list(get_pages(
        client, EVENTS_URL,
        {
            "timeMin": datetime.combine(start, datetime.min.time()).astimezone().isoformat(),
            "timeMax": datetime.combine(end, datetime.min.time()).astimezone().isoformat(),
            "singleEvents": "true",
            "orderBy": "startTime",
            "maxResults": 250,
        },
    ))


def group_events(events, start, end):
    grouped = {start + timedelta(days=i): [] for i in range((end - start).days)}
    for event in events:
        event_start = event["start"]
        event_end = event["end"]
        if "dateTime" in event_start:
            start_time = datetime.fromisoformat(event_start["dateTime"].replace("Z", "+00:00"))
            end_time = datetime.fromisoformat(event_end["dateTime"].replace("Z", "+00:00"))
            first = start_time.astimezone().date()
            last = (end_time.astimezone(timezone.utc) - timedelta(microseconds=1)).astimezone().date()
            event["start_input"] = event_start["dateTime"]
            event["end_input"] = event_end["dateTime"]
            event["all_day"] = False
            event["display_start"] = start_time.astimezone().strftime("%a, %b %d at %I:%M %p")
        else:
            first = date.fromisoformat(event_start["date"])
            last = date.fromisoformat(event_end["date"]) - timedelta(days=1)
            event["start_input"] = event_start["date"]
            event["end_input"] = event_end["date"]
            event["all_day"] = True
            event["display_start"] = f"{event_start['date']} (all day)"
        current = max(first, start)
        while current <= last and current < end:
            grouped[current].append(event)
            current += timedelta(days=1)
    return grouped


def suggest_task(task_lists):
    candidates = []
    for task_list in task_lists:
        for task in task_list["tasks"]:
            if task.get("status") == "completed":
                continue
            dates = []
            deadline = task.get("deadline", {}).get("date", {})
            if all(deadline.get(part) for part in ("year", "month", "day")):
                dates.append((date(deadline["year"], deadline["month"], deadline["day"]), "Deadline"))
            if task.get("due"):
                dates.append((date.fromisoformat(task["due"][:10]), "Scheduled"))
            earliest = min(dates, default=(date.max, ""))
            candidates.append((earliest[0], task, task_list["title"], earliest[1]))
    if not candidates:
        return None
    chosen_date, task, list_title, reason = min(candidates, key=lambda item: item[0])
    return {
        "title": task.get("title") or "Untitled task",
        "list_title": list_title,
        "reason": f"{reason}: {chosen_date.isoformat()}" if reason else "First open task; no dated tasks available.",
    }


def load_dashboard(credentials, start, end, today):
    client = AuthorizedSession(credentials)
    task_lists = []
    for task_list in get_pages(
        client, f"{TASKS_URL}/users/@me/lists",
        {"maxResults": 100},
    ):
        tasks = list(get_pages(
            client,
            f"{TASKS_URL}/lists/{quote(task_list['id'], safe='')}/tasks",
            {"maxResults": 100, "showCompleted": "true", "showHidden": "true", "showAssigned": "true"},
        ))
        task_lists.append({"id": task_list["id"], "title": task_list["title"], "tasks": tasks})

    grouped = group_events(load_events(client, start, end), start, end)
    if start <= today < end:
        today_events = grouped[today]
    else:
        tomorrow = today + timedelta(days=1)
        today_events = group_events(load_events(client, today, tomorrow), today, tomorrow)[today]
    return task_lists, grouped, today_events


def required_form(name, label):
    value = request.form.get(name, "").strip()
    if not value:
        abort(400, f"{label} is required.")
    return value


def parse_date(value):
    try:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() != value:
            raise ValueError
        return parsed
    except ValueError:
        abort(400, "Enter a valid date in YYYY-MM-DD format.")


def parse_week(value):
    day = parse_date(value)
    if not 2 <= day.year <= 9998:
        abort(400, "Choose a date between years 2 and 9998.")
    return day - timedelta(days=day.weekday())


def positive_id(value, label):
    if not value.isascii() or not value.isdigit() or len(value) > 19 or not 1 <= int(value) <= 9223372036854775807:
        abort(400, f"Invalid {label}.")
    return int(value)


def food_form_context():
    if session.get("id") not in credentials_by_session:
        abort(401, "Connect Google before using the dashboard.")
    view = required_form("calendar_view", "Calendar view")
    selected = parse_date(required_form("calendar_date", "Calendar date"))
    if view not in {"day", "week", "month"} or not 2 <= selected.year <= 9998:
        abort(400, "Invalid calendar view.")
    week = parse_week(required_form("food_week", "Meal plan week"))
    return view, selected, week


def food_redirect(context):
    view, selected, week = context
    return redirect(url_for("index", view=view, date=selected.isoformat(),
                            week=week.isoformat(), _anchor="food"))


def recipe_fields():
    name = required_form("name", "Recipe name")
    ingredients = request.form.get("ingredients", "").strip()
    instructions = request.form.get("instructions", "").strip()
    source_url = request.form.get("source_url", "").strip()
    if len(name) > 200 or len(ingredients) > 20000 or len(instructions) > 20000 or len(source_url) > 2048:
        abort(400, "Recipe details are too long.")
    if source_url:
        try:
            parsed = urlsplit(source_url)
            if parsed.scheme not in {"http", "https"} or not parsed.hostname:
                raise ValueError
        except ValueError:
            abort(400, "The recipe link must be a valid HTTP or HTTPS URL.")
    return name, ingredients, instructions, source_url


@app.post("/food/recipes/<action>")
def change_recipe(action):
    require_csrf()
    context = food_form_context()
    if action not in {"create", "edit", "delete"}:
        abort(404)
    recipe_id = None if action == "create" else positive_id(
        required_form("recipe_id", "Recipe"), "recipe"
    )
    fields = recipe_fields() if action != "delete" else None
    if action == "delete" and request.form.get("confirm") != "yes":
        abort(400, "Confirm deletion before deleting a recipe.")
    with food_database(app.config["FOOD_DATABASE"]) as connection:
        if action == "create":
            connection.execute(
                "INSERT INTO recipes (name, ingredients, instructions, source_url) VALUES (?, ?, ?, ?)",
                fields,
            )
        elif action == "edit":
            result = connection.execute(
                "UPDATE recipes SET name = ?, ingredients = ?, instructions = ?, source_url = ? WHERE id = ?",
                (*fields, recipe_id),
            )
            if result.rowcount == 0:
                abort(404, "Recipe not found.")
        else:
            result = connection.execute("DELETE FROM recipes WHERE id = ?", (recipe_id,))
            if result.rowcount == 0:
                abort(404, "Recipe not found.")
    if action == "delete" and session.get("food_choice") == recipe_id:
        session.pop("food_choice", None)
    return food_redirect(context)


@app.post("/food/meals")
def change_meal():
    require_csrf()
    context = food_form_context()
    _, _, week = context
    day = parse_date(required_form("day", "Meal date"))
    slot = required_form("slot", "Meal slot")
    if not week <= day < week + timedelta(days=7) or slot not in MEAL_SLOTS:
        abort(400, "Invalid meal slot.")
    value = request.form.get("recipe_id", "").strip()
    recipe_id = positive_id(value, "recipe") if value else None
    with food_database(app.config["FOOD_DATABASE"]) as connection:
        current = connection.execute(
            "SELECT recipe_id FROM meals WHERE day = ? AND slot = ?", (day.isoformat(), slot)
        ).fetchone()
        if recipe_id is None:
            connection.execute("DELETE FROM meals WHERE day = ? AND slot = ?", (day.isoformat(), slot))
        else:
            recipe = connection.execute(
                "SELECT name, ingredients FROM recipes WHERE id = ?", (recipe_id,)
            ).fetchone()
            if recipe is None:
                abort(404, "Recipe not found.")
            if current is None or current["recipe_id"] != recipe_id:
                connection.execute(
                    "INSERT INTO meals (day, slot, recipe_id) VALUES (?, ?, ?) "
                    "ON CONFLICT(day, slot) DO UPDATE SET recipe_id = excluded.recipe_id",
                    (day.isoformat(), slot, recipe_id),
                )
                connection.executemany(
                    "INSERT INTO shopping_items (name, source) VALUES (?, ?)",
                    [(line.strip(), recipe["name"]) for line in recipe["ingredients"].splitlines() if line.strip()],
                )
    return food_redirect(context)


@app.post("/food/shopping/<action>")
def change_shopping(action):
    require_csrf()
    context = food_form_context()
    if action not in {"add", "edit", "check", "delete"}:
        abort(404)
    item_id = None if action == "add" else positive_id(required_form("item_id", "Item"), "item")
    name = required_form("name", "Shopping item") if action in {"add", "edit"} else None
    if name and len(name) > 500:
        abort(400, "Shopping item is too long.")
    checked = request.form.get("checked")
    if action == "check" and checked not in {"0", "1"}:
        abort(400, "Invalid shopping item status.")
    with food_database(app.config["FOOD_DATABASE"]) as connection:
        if action == "add":
            connection.execute("INSERT INTO shopping_items (name) VALUES (?)", (name,))
        elif action == "edit":
            result = connection.execute("UPDATE shopping_items SET name = ? WHERE id = ?", (name, item_id))
        elif action == "check":
            result = connection.execute(
                "UPDATE shopping_items SET checked = ? WHERE id = ?", (int(checked), item_id)
            )
        else:
            result = connection.execute("DELETE FROM shopping_items WHERE id = ?", (item_id,))
        if action != "add" and result.rowcount == 0:
            abort(404, "Shopping item not found.")
    return food_redirect(context)


@app.post("/food/random")
def random_recipe():
    require_csrf()
    context = food_form_context()
    with food_database(app.config["FOOD_DATABASE"]) as connection:
        ids = [row["id"] for row in connection.execute("SELECT id FROM recipes")]
    if not ids:
        abort(400, "Add a recipe before choosing one at random.")
    session["food_choice"] = secrets.choice(ids)
    return food_redirect(context)


def event_times():
    start = required_form("start", "Start")
    end = required_form("end", "End")
    if request.form.get("all_day") == "true":
        if parse_date(end) <= parse_date(start):
            abort(400, "The all-day end date must be after the start date.")
        return {"start": {"date": start}, "end": {"date": end}}
    parsed = []
    for value in (start, end):
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})", value):
            abort(400, "Timed events require a date, time, seconds, and UTC offset.")
        try:
            parsed.append(datetime.fromisoformat(value.replace("Z", "+00:00")))
        except ValueError:
            abort(400, "Enter a valid date, time, and UTC offset.")
    if parsed[1] <= parsed[0]:
        abort(400, "The event end must be after its start.")
    return {"start": {"dateTime": start}, "end": {"dateTime": end}}


def write_google(method, url, body=None):
    credentials = credentials_by_session.get(session.get("id"))
    if not credentials:
        abort(401, "Connect Google before making changes.")
    view = request.form.get("calendar_view")
    selected = request.form.get("calendar_date")
    food_week = request.form.get("food_week")
    if view or selected:
        if view not in {"day", "week", "month"} or not selected:
            abort(400, "Invalid calendar view.")
        if not 2 <= parse_date(selected).year <= 9998:
            abort(400, "Choose a date between years 2 and 9998.")
    if food_week:
        food_week = parse_week(food_week).isoformat()
    try:
        client = AuthorizedSession(credentials)
        response = client.request(method, url, json=body, timeout=15)
        response.raise_for_status()
    except (RequestException, GoogleAuthError):
        app.logger.exception("Google write request failed")
        return render_template(
            "index.html", connected=True,
            error="Google could not save the change. Check your permissions and try again. "
                  "Some assigned tasks and calendar events cannot be changed here.",
        ), 502
    if view and selected:
        return redirect(url_for("index", view=view, date=selected, week=food_week))
    return redirect(url_for("index"))


@app.post("/tasks/<action>")
def change_task(action):
    require_csrf()
    if action not in {"create", "edit", "complete", "reopen", "delete"}:
        abort(404)
    list_id = quote(required_form("list_id", "Task list"), safe="")
    url = f"{TASKS_URL}/lists/{list_id}/tasks"
    if action != "create":
        url += "/" + quote(required_form("task_id", "Task"), safe="")
    if action == "delete":
        return write_google("DELETE", url)
    if action in {"complete", "reopen"}:
        body = {"status": "completed" if action == "complete" else "needsAction"}
        if action == "reopen":
            body["completed"] = None
    else:
        title = required_form("title", "Task title")
        if len(title) > 1024:
            abort(400, "Task title is too long.")
        due = request.form.get("due", "").strip()
        body = {"title": title, "due": f"{parse_date(due).isoformat()}T00:00:00.000Z" if due else None}
    return write_google("POST" if action == "create" else "PATCH", url, body)


@app.post("/events/<action>")
def change_event(action):
    require_csrf()
    if action not in {"create", "edit", "delete"}:
        abort(404)
    url = EVENTS_URL
    if action != "create":
        url += "/" + quote(required_form("event_id", "Event"), safe="")
    if action == "delete":
        if request.form.get("confirm") != "yes":
            abort(400, "Confirm deletion before deleting an event.")
        return write_google("DELETE", url)
    body = {"summary": required_form("title", "Event title"), **event_times()}
    return write_google("POST" if action == "create" else "PATCH", url, body)


@app.context_processor
def inject_csrf_token():
    return {"csrf_token": csrf_token}


@app.after_request
def prevent_caching(response):
    response.headers["Cache-Control"] = "no-store"
    return response


@app.errorhandler(sqlite3.Error)
def food_storage_error(error):
    app.logger.exception("Unable to access food storage", exc_info=error)
    connected = session.get("id") in credentials_by_session
    return render_template(
        "index.html", connected=connected, configured=CLIENT_SECRETS.is_file(),
        error="Could not access local food data. Check the application logs and storage permissions.",
    ), 500


@app.get("/")
def index():
    credentials = credentials_by_session.get(session.get("id"))
    if not credentials:
        return render_template("index.html", configured=CLIENT_SECRETS.is_file())
    view = request.args.get("view", "week")
    if view not in {"day", "week", "month"}:
        abort(400, "Choose a day, week, or month calendar view.")
    today = date.today()
    selected = parse_date(request.args["date"]) if "date" in request.args else today
    if not 2 <= selected.year <= 9998:
        abort(400, "Choose a date between years 2 and 9998.")
    food_week = parse_week(request.args.get("week", today.isoformat()))
    start, end, previous, following = calendar_window(view, selected)
    try:
        task_lists, grouped, today_events = load_dashboard(credentials, start, end, today)
        suggestion = suggest_task(task_lists)
    except (RequestException, GoogleAuthError, ValueError, KeyError):
        app.logger.exception("Unable to load Google data")
        return render_template(
            "index.html", connected=True,
            error="Could not load Google data. Check that both APIs are enabled, "
                  "then try again or disconnect and reconnect.",
        ), 502
    recipes, meals, shopping = load_food(app.config["FOOD_DATABASE"], food_week)
    choice = next((recipe for recipe in recipes if recipe["id"] == session.get("food_choice")), None)
    return render_template(
        "index.html", connected=True, task_lists=task_lists, suggestion=suggestion,
        today=today, today_events=today_events, grouped=grouped, view=view,
        selected=selected, previous=previous, following=following,
        food_week=food_week, food_days=[food_week + timedelta(days=i) for i in range(7)],
        food_previous=food_week - timedelta(days=7), food_next=food_week + timedelta(days=7),
        meal_slots=MEAL_SLOTS, recipes=recipes, meals=meals, shopping=shopping, food_choice=choice,
    )


@app.post("/connect")
def connect():
    require_csrf()
    if not CLIENT_SECRETS.is_file():
        return render_template("index.html", configured=False, error="Add your OAuth client file first."), 400
    try:
        flow = make_flow()
        authorization_url, state = flow.authorization_url(
            access_type="offline", prompt="consent"
        )
    except (ValueError, KeyError):
        app.logger.exception("Invalid OAuth client configuration")
        return render_template(
            "index.html", configured=False,
            error="The OAuth client file is invalid. Download a Web application client from Google.",
        ), 400
    old_state = session.get("oauth_state")
    if old_state:
        pending_flows.pop(old_state, None)
    session["oauth_state"] = state
    pending_flows[state] = flow
    return redirect(authorization_url)


@app.get("/oauth/callback")
def oauth_callback():
    state = session.pop("oauth_state", None)
    flow = pending_flows.pop(state, None) if state else None
    if not state or not secrets.compare_digest(state, request.args.get("state", "")):
        abort(400, "Invalid authorization state. Start the connection again.")
    if flow is None:
        abort(400, "Authorization session expired. Start the connection again.")
    if request.args.get("error"):
        return render_template(
            "index.html", configured=CLIENT_SECRETS.is_file(),
            error="Google authorization was declined or interrupted. Try connecting again.",
        ), 400
    try:
        flow.fetch_token(authorization_response=request.url)
        credentials = flow.credentials
        if credentials.granted_scopes is not None and not set(SCOPES).issubset(credentials.granted_scopes):
            raise ValueError("Google did not grant both required permissions")
    except (ValueError, KeyError, RequestException, GoogleAuthError, OAuth2Error, Warning):
        app.logger.exception("Google authorization failed")
        return render_template(
            "index.html", configured=CLIENT_SECRETS.is_file(),
            error="Could not complete authorization. Ensure both permissions are granted and try again.",
        ), 400
    old_id = session.get("id")
    if old_id:
        credentials_by_session.pop(old_id, None)
    session["id"] = secrets.token_urlsafe(32)
    credentials_by_session[session["id"]] = credentials
    return redirect(url_for("index"))


@app.post("/disconnect")
def disconnect():
    require_csrf()
    credentials_by_session.pop(session.get("id"), None)
    pending_flows.pop(session.get("oauth_state"), None)
    session.clear()
    return redirect(url_for("index"))


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
