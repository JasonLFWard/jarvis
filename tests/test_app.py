import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import app
from oauthlib.oauth2 import InvalidGrantError


class TemporaryFoodStorage:
    def set_up_food_storage(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        old_path = app.app.config["FOOD_DATABASE"]
        self.addCleanup(app.app.config.__setitem__, "FOOD_DATABASE", old_path)
        app.app.config["FOOD_DATABASE"] = Path(temporary.name) / "food.sqlite3"


class DashboardTests(TemporaryFoodStorage, unittest.TestCase):
    def setUp(self):
        self.set_up_food_storage()
        app.app.config["TESTING"] = True
        app.credentials_by_session.clear()
        app.pending_flows.clear()
        self.client = app.app.test_client()

    @patch("app.CLIENT_SECRETS")
    @patch("app.make_flow")
    def test_callback_reuses_authorization_flow(self, make_flow, secrets_file):
        secrets_file.is_file.return_value = True
        first_flow = make_flow.return_value
        first_flow.authorization_url.return_value = ("https://example.test/authorize", "expected")
        first_flow.credentials.granted_scopes = app.SCOPES
        with self.client.session_transaction() as session:
            session["csrf_token"] = "token"
        self.assertEqual(self.client.post("/connect", data={"csrf_token": "token"}).status_code, 302)
        response = self.client.get("/oauth/callback?state=expected&code=example")
        self.assertEqual(response.status_code, 302)
        make_flow.assert_called_once_with()
        first_flow.fetch_token.assert_called_once()

    def test_connection_requires_csrf(self):
        self.assertEqual(self.client.post("/connect").status_code, 400)

    def test_callback_rejects_wrong_state(self):
        with self.client.session_transaction() as session:
            session["oauth_state"] = "expected"
        response = self.client.get("/oauth/callback?state=wrong&code=example")
        self.assertEqual(response.status_code, 400)
        self.assertFalse(app.credentials_by_session)

    def test_disconnect_clears_server_credentials(self):
        with self.client.session_transaction() as session:
            session["id"] = "session"
            session["csrf_token"] = "token"
        app.credentials_by_session["session"] = object()
        response = self.client.post("/disconnect", data={"csrf_token": "token"})
        self.assertEqual(response.status_code, 302)
        self.assertFalse(app.credentials_by_session)

    def test_callback_stores_credentials_in_server_memory(self):
        credentials = Mock()
        credentials.granted_scopes = app.SCOPES
        flow = Mock()
        flow.credentials = credentials
        app.pending_flows["expected"] = flow
        with self.client.session_transaction() as session:
            session["oauth_state"] = "expected"
        response = self.client.get("/oauth/callback?state=expected&code=example")
        self.assertEqual(response.status_code, 302)
        with self.client.session_transaction() as session:
            self.assertIs(app.credentials_by_session[session["id"]], credentials)
            self.assertNotIn("oauth_state", session)

    def test_callback_reports_oauth_exchange_failure(self):
        flow = Mock()
        flow.fetch_token.side_effect = InvalidGrantError()
        app.pending_flows["expected"] = flow
        with self.client.session_transaction() as session:
            session["oauth_state"] = "expected"
        response = self.client.get("/oauth/callback?state=expected&code=example")
        self.assertEqual(response.status_code, 400)
        self.assertIn(b"Could not complete authorization", response.data)
        self.assertFalse(app.credentials_by_session)

    def test_callback_rejects_missing_flow(self):
        with self.client.session_transaction() as session:
            session["oauth_state"] = "expected"
        response = self.client.get("/oauth/callback?state=expected&code=example")
        self.assertEqual(response.status_code, 400)
        self.assertIn(b"Authorization session expired", response.data)

    def test_pages_are_combined(self):
        client = Mock()
        first, second = Mock(), Mock()
        first.json.return_value = {"items": [{"id": "a"}], "nextPageToken": "next"}
        second.json.return_value = {"items": [{"id": "b"}]}
        client.get.side_effect = [first, second]
        self.assertEqual(list(app.get_pages(client, "https://example.test", {"maxResults": 100})),
                         [{"id": "a"}, {"id": "b"}])
        self.assertEqual(client.get.call_args_list[1].kwargs["params"]["pageToken"], "next")

    @patch("app.AuthorizedSession")
    def test_dashboard_loads_lists_and_events(self, authorized_session):
        client = authorized_session.return_value
        responses = []
        for data in [
            {"items": [{"id": "list1", "title": "Personal"}]},
            {"items": [{"title": "Buy milk", "due": "2026-12-24T00:00:00.000Z"}]},
            {"items": [{"summary": "Holiday", "start": {"date": "2026-12-25"},
                        "end": {"date": "2026-12-26"}}]},
        ]:
            response = Mock()
            response.json.return_value = data
            responses.append(response)
        client.get.side_effect = responses
        lists, events, today_events = app.load_dashboard(
            object(), date(2026, 12, 21), date(2026, 12, 28), date(2026, 12, 25)
        )
        self.assertEqual(lists[0]["tasks"][0]["title"], "Buy milk")
        self.assertEqual(lists[0]["id"], "list1")
        self.assertEqual(events[date(2026, 12, 25)][0]["display_start"], "2026-12-25 (all day)")
        self.assertEqual(today_events, events[date(2026, 12, 25)])
        self.assertEqual(client.get.call_args_list[1].kwargs["params"]["showAssigned"], "true")
        self.assertEqual(client.get.call_args_list[1].kwargs["params"]["showCompleted"], "true")

    @patch("app.load_dashboard", side_effect=ValueError("bad response"))
    def test_google_failure_is_visible(self, load_dashboard):
        with self.client.session_transaction() as session:
            session["id"] = "session"
        app.credentials_by_session["session"] = object()
        response = self.client.get("/")
        self.assertEqual(response.status_code, 502)
        self.assertIn(b"Could not load Google data", response.data)

    @patch("app.load_dashboard")
    def test_empty_dashboard_uses_neutral_copy(self, load_dashboard):
        today = date.today()
        load_dashboard.return_value = ([], {today: []}, [])
        with self.client.session_transaction() as session:
            session["id"] = "session"
        app.credentials_by_session["session"] = object()
        response = self.client.get("/")
        self.assertIn(b"No events today.", response.data)
        self.assertIn(b"No open tasks to suggest.", response.data)
        self.assertNotIn(b"breathing room", response.data)
        self.assertNotIn(b"make today count", response.data)

    @patch("app.load_dashboard")
    def test_completed_tasks_are_in_collapsed_section(self, load_dashboard):
        today = date.today()
        load_dashboard.return_value = ([{
            "id": "list1", "title": "Personal",
            "tasks": [
                {"id": "open", "title": "Open task", "status": "needsAction"},
                {"id": "done", "title": "Finished task", "status": "completed"},
            ],
        }], {today: []}, [])
        with self.client.session_transaction() as session:
            session["id"] = "session"
        app.credentials_by_session["session"] = object()
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertLess(html.index("Open task"), html.index("Completed tasks (1)"))
        self.assertLess(html.index("<details>\n        <summary>Completed tasks (1)"),
                        html.index("Finished task"))
        self.assertIn('id="food"', html)

    def test_calendar_window_handles_month_and_year_boundaries(self):
        start, end, previous, following = app.calendar_window("month", date(2028, 2, 15))
        self.assertEqual((start, end), (date(2028, 1, 31), date(2028, 3, 6)))
        self.assertEqual((previous, following), (date(2028, 1, 1), date(2028, 3, 1)))
        start, end, previous, following = app.calendar_window("week", date(2027, 1, 1))
        self.assertEqual((start, end), (date(2026, 12, 28), date(2027, 1, 4)))

    def test_multiday_events_appear_only_on_overlapping_dates(self):
        events = [{"summary": "Trip", "start": {"date": "2027-01-02"},
                   "end": {"date": "2027-01-04"}}]
        grouped = app.group_events(events, date(2027, 1, 1), date(2027, 1, 5))
        self.assertFalse(grouped[date(2027, 1, 1)])
        self.assertEqual(len(grouped[date(2027, 1, 2)]), 1)
        self.assertEqual(len(grouped[date(2027, 1, 3)]), 1)
        self.assertFalse(grouped[date(2027, 1, 4)])

    def test_timed_event_ending_at_midnight_does_not_spill_into_next_day(self):
        start = app.datetime(2027, 1, 2, 22).astimezone()
        end = app.datetime(2027, 1, 3, 0).astimezone()
        events = [{"summary": "Late", "start": {"dateTime": start.isoformat()},
                   "end": {"dateTime": end.isoformat()}}]
        grouped = app.group_events(events, date(2027, 1, 2), date(2027, 1, 4))
        self.assertEqual(len(grouped[date(2027, 1, 2)]), 1)
        self.assertFalse(grouped[date(2027, 1, 3)])

    def test_suggestion_uses_earliest_date_and_skips_completed(self):
        task_lists = [{"title": "Personal", "tasks": [
            {"title": "Done", "status": "completed", "due": "2026-01-01T00:00:00Z"},
            {"title": "No date"},
            {"title": "Scheduled", "due": "2027-01-04T00:00:00Z"},
            {"title": "Deadline", "deadline": {"date": {"year": 2027, "month": 1, "day": 3}}},
        ]}]
        suggestion = app.suggest_task(task_lists)
        self.assertEqual(suggestion["title"], "Deadline")
        self.assertEqual(suggestion["reason"], "Deadline: 2027-01-03")
        self.assertIsNone(app.suggest_task([{"title": "Empty", "tasks": []}]))

    @patch("app.AuthorizedSession")
    def test_today_agenda_is_loaded_when_viewing_another_period(self, authorized_session):
        client = authorized_session.return_value
        responses = []
        for data in [
            {"items": []},
            {"items": []},
            {"items": [{"summary": "Today", "start": {"date": "2027-01-02"},
                        "end": {"date": "2027-01-03"}}]},
        ]:
            response = Mock()
            response.json.return_value = data
            responses.append(response)
        client.get.side_effect = responses
        _, grouped, today_events = app.load_dashboard(
            object(), date(2027, 2, 1), date(2027, 2, 2), date(2027, 1, 2)
        )
        self.assertFalse(grouped[date(2027, 2, 1)])
        self.assertEqual(today_events[0]["summary"], "Today")


class WriteTests(TemporaryFoodStorage, unittest.TestCase):
    def setUp(self):
        self.set_up_food_storage()
        app.app.config["TESTING"] = True
        app.credentials_by_session.clear()
        self.client = app.app.test_client()
        with self.client.session_transaction() as session:
            session["id"] = "session"
            session["csrf_token"] = "token"
        app.credentials_by_session["session"] = object()

    @patch("app.load_dashboard")
    def test_dashboard_renders_write_controls(self, load_dashboard):
        today = date.today()
        load_dashboard.return_value = (
            [{"id": "list", "title": "Personal", "tasks": [
                {"id": "task", "title": "Done", "status": "completed"},
            ]}],
            {today: [{"id": "event", "summary": "Holiday", "display_start": "2027-01-02 (all day)",
                      "start_input": "2027-01-02", "end_input": "2027-01-03", "all_day": True}]},
            [],
        )
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        for label in (b"Reopen", b"Delete Done", b"Save event", b"Delete event", b"Add timed event",
                      b"Today's schedule", b"Next task to focus on", b"Month"):
            self.assertIn(label, response.data)
        self.assertIn(b"<summary>Completed tasks (1)</summary>", response.data)

    @patch("app.AuthorizedSession")
    def test_create_and_edit_task(self, authorized_session):
        for action in ("create", "edit"):
            response = self.client.post(f"/tasks/{action}", data={
                "csrf_token": "token", "list_id": "list/one", "task_id": "task",
                "title": "Call back", "due": "2027-01-02",
            })
            self.assertEqual(response.status_code, 302)
            args, kwargs = authorized_session.return_value.request.call_args
            self.assertEqual(args[0], "POST" if action == "create" else "PATCH")
            self.assertIn("list%2Fone", args[1])
            self.assertEqual(kwargs["json"], {"title": "Call back", "due": "2027-01-02T00:00:00.000Z"})

    @patch("app.AuthorizedSession")
    def test_complete_reopen_and_one_click_delete(self, authorized_session):
        client = authorized_session.return_value
        data = {"csrf_token": "token", "list_id": "list", "task_id": "task"}
        self.assertEqual(self.client.post("/tasks/complete", data=data).status_code, 302)
        self.assertEqual(client.request.call_args.kwargs["json"], {"status": "completed"})
        self.assertEqual(self.client.post("/tasks/reopen", data=data).status_code, 302)
        self.assertEqual(client.request.call_args.kwargs["json"], {"status": "needsAction", "completed": None})
        client.request.reset_mock()
        self.assertEqual(self.client.post("/tasks/delete", data=data).status_code, 302)
        self.assertEqual(client.request.call_args.args[0], "DELETE")

    @patch("app.AuthorizedSession")
    def test_task_action_retains_calendar_view(self, authorized_session):
        response = self.client.post("/tasks/complete", data={
            "csrf_token": "token", "list_id": "list", "task_id": "task",
            "calendar_view": "month", "calendar_date": "2027-01-15",
        })
        self.assertEqual(response.status_code, 302)
        self.assertIn("view=month", response.location)
        self.assertIn("date=2027-01-15", response.location)

    @patch("app.AuthorizedSession")
    def test_invalid_calendar_context_is_rejected_before_write(self, authorized_session):
        response = self.client.post("/tasks/complete", data={
            "csrf_token": "token", "list_id": "list", "task_id": "task",
            "calendar_view": "week", "calendar_date": "invalid",
        })
        self.assertEqual(response.status_code, 400)
        authorized_session.assert_not_called()

    @patch("app.AuthorizedSession")
    def test_create_edit_and_delete_events(self, authorized_session):
        client = authorized_session.return_value
        data = {
            "csrf_token": "token", "event_id": "instance",
            "title": "Meeting", "start": "2027-01-02T10:00:00-05:00",
            "end": "2027-01-02T11:00:00-05:00",
        }
        for action in ("create", "edit"):
            self.assertEqual(self.client.post(f"/events/{action}", data=data).status_code, 302)
            args, kwargs = client.request.call_args
            self.assertEqual(args[0], "POST" if action == "create" else "PATCH")
            self.assertEqual(kwargs["json"]["start"], {"dateTime": data["start"]})
        client.request.reset_mock()
        self.assertEqual(self.client.post("/events/delete", data=data).status_code, 400)
        client.request.assert_not_called()
        self.assertEqual(self.client.post("/events/delete", data={**data, "confirm": "yes"}).status_code, 302)
        self.assertEqual(client.request.call_args.args[0], "DELETE")

    @patch("app.AuthorizedSession")
    def test_all_day_event_and_invalid_ranges(self, authorized_session):
        client = authorized_session.return_value
        data = {"csrf_token": "token", "title": "Holiday", "all_day": "true",
                "start": "2027-01-02", "end": "2027-01-03"}
        self.assertEqual(self.client.post("/events/create", data=data).status_code, 302)
        self.assertEqual(client.request.call_args.kwargs["json"]["end"], {"date": "2027-01-03"})
        client.request.reset_mock()
        self.assertEqual(self.client.post("/events/create", data={**data, "end": data["start"]}).status_code, 400)
        self.assertEqual(self.client.post("/events/create", data={
            "csrf_token": "token", "title": "Meeting",
            "start": "2027-01-02T10:00:00", "end": "2027-01-02T11:00:00",
        }).status_code, 400)
        client.request.assert_not_called()

    @patch("app.AuthorizedSession")
    def test_writes_require_session_and_csrf(self, authorized_session):
        self.assertEqual(self.client.post("/tasks/create", data={"list_id": "x", "title": "Test"}).status_code, 400)
        app.credentials_by_session.clear()
        self.assertEqual(self.client.post("/tasks/create", data={
            "csrf_token": "token", "list_id": "x", "title": "Test",
        }).status_code, 401)
        authorized_session.assert_not_called()

    @patch("app.AuthorizedSession")
    def test_google_write_failure_is_visible(self, authorized_session):
        from requests import HTTPError
        authorized_session.return_value.request.return_value.raise_for_status.side_effect = HTTPError("failed")
        response = self.client.post("/tasks/create", data={
            "csrf_token": "token", "list_id": "list", "title": "Test",
        })
        self.assertEqual(response.status_code, 502)
        self.assertIn(b"Google could not save the change", response.data)


class FoodTests(TemporaryFoodStorage, unittest.TestCase):
    def setUp(self):
        self.set_up_food_storage()
        app.app.config["TESTING"] = True
        app.credentials_by_session.clear()
        app.credentials_by_session["session"] = object()
        self.client = app.app.test_client()
        with self.client.session_transaction() as session:
            session["id"] = "session"
            session["csrf_token"] = "token"
        self.context = {
            "csrf_token": "token", "calendar_view": "week",
            "calendar_date": "2027-01-04", "food_week": "2027-01-04",
        }

    def post(self, url, **data):
        return self.client.post(url, data={**self.context, **data})

    def read_food(self):
        return app.load_food(app.app.config["FOOD_DATABASE"], date(2027, 1, 4))

    def create_recipe(self, name="Soup", ingredients="2 carrots\n1 onion"):
        response = self.post(
            "/food/recipes/create", name=name, ingredients=ingredients,
            instructions="Cook", source_url="https://example.com/recipe",
        )
        self.assertEqual(response.status_code, 302)
        return next(recipe["id"] for recipe in self.read_food()[0] if recipe["name"] == name)

    def test_recipe_create_edit_and_invalid_url(self):
        recipe_id = self.create_recipe()
        response = self.post(
            "/food/recipes/edit", recipe_id=str(recipe_id), name="Tomato soup",
            ingredients="Tomatoes", instructions="Simmer", source_url="https://example.com/new",
        )
        self.assertEqual(response.status_code, 302)
        self.assertEqual(self.read_food()[0][0]["ingredients"], "Tomatoes")
        response = self.post("/food/recipes/create", name="Bad", source_url="javascript:alert(1)")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(len(self.read_food()[0]), 1)

    def test_schedule_adds_ingredients_once_and_preserves_items_when_removed(self):
        recipe_id = self.create_recipe()
        meal = {"day": "2027-01-05", "slot": "Dinner", "recipe_id": str(recipe_id)}
        self.assertEqual(self.post("/food/meals", **meal).status_code, 302)
        self.assertEqual(self.post("/food/meals", **meal).status_code, 302)
        _, meals, shopping = self.read_food()
        self.assertEqual(meals[("2027-01-05", "Dinner")], recipe_id)
        self.assertEqual([item["name"] for item in shopping], ["2 carrots", "1 onion"])
        self.assertEqual(self.post("/food/meals", **{**meal, "recipe_id": ""}).status_code, 302)
        _, meals, shopping = self.read_food()
        self.assertFalse(meals)
        self.assertEqual(len(shopping), 2)

    def test_replacing_meal_adds_new_ingredients_and_bad_recipe_rolls_back(self):
        first = self.create_recipe("First", "rice")
        second = self.create_recipe("Second", "beans")
        meal = {"day": "2027-01-04", "slot": "Lunch"}
        self.post("/food/meals", **meal, recipe_id=str(first))
        self.post("/food/meals", **meal, recipe_id=str(second))
        self.assertEqual(self.post("/food/meals", **meal, recipe_id="99999").status_code, 404)
        _, meals, shopping = self.read_food()
        self.assertEqual(meals[("2027-01-04", "Lunch")], second)
        self.assertEqual([item["name"] for item in shopping], ["rice", "beans"])

    def test_shopping_items_can_be_added_edited_checked_and_removed(self):
        self.assertEqual(self.post("/food/shopping/add", name="Milk").status_code, 302)
        item_id = self.read_food()[2][0]["id"]
        self.assertEqual(self.post("/food/shopping/edit", item_id=str(item_id), name="Oat milk").status_code, 302)
        self.assertEqual(self.post("/food/shopping/check", item_id=str(item_id), checked="1").status_code, 302)
        item = self.read_food()[2][0]
        self.assertEqual((item["name"], item["checked"]), ("Oat milk", 1))
        self.assertEqual(self.post("/food/shopping/delete", item_id=str(item_id)).status_code, 302)
        self.assertEqual(self.read_food()[2], [])

    def test_random_choice_and_recipe_deletion(self):
        self.assertEqual(self.post("/food/random").status_code, 400)
        recipe_id = self.create_recipe()
        self.post("/food/meals", day="2027-01-05", slot="Breakfast", recipe_id=str(recipe_id))
        with patch("app.secrets.choice", return_value=recipe_id):
            self.assertEqual(self.post("/food/random").status_code, 302)
        with self.client.session_transaction() as session:
            self.assertEqual(session["food_choice"], recipe_id)
        self.assertEqual(self.post("/food/recipes/delete", recipe_id=str(recipe_id)).status_code, 400)
        self.assertEqual(self.post("/food/recipes/delete", recipe_id=str(recipe_id), confirm="yes").status_code, 302)
        recipes, meals, shopping = self.read_food()
        self.assertEqual((recipes, meals), ([], {}))
        self.assertEqual(len(shopping), 2)

    def test_food_writes_require_session_csrf_and_valid_week(self):
        self.assertEqual(self.client.post("/food/shopping/add", data={"name": "Milk"}).status_code, 400)
        self.assertEqual(self.post("/food/meals", day="2027-01-11", slot="Dinner", recipe_id="").status_code, 400)
        app.credentials_by_session.clear()
        self.assertEqual(self.post("/food/shopping/add", name="Milk").status_code, 401)


if __name__ == "__main__":
    unittest.main()
