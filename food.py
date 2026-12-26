import sqlite3
from contextlib import contextmanager
from datetime import timedelta


@contextmanager
def food_database(path):
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        connection.executescript("""
            CREATE TABLE IF NOT EXISTS recipes (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                ingredients TEXT NOT NULL,
                instructions TEXT NOT NULL,
                source_url TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS meals (
                day TEXT NOT NULL,
                slot TEXT NOT NULL CHECK (slot IN ('Breakfast', 'Lunch', 'Dinner')),
                recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
                PRIMARY KEY (day, slot)
            );
            CREATE TABLE IF NOT EXISTS shopping_items (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT '',
                checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1))
            );
        """)
        with connection:
            yield connection
    finally:
        connection.close()


def load_food(path, week):
    with food_database(path) as connection:
        recipes = [dict(row) for row in connection.execute(
            "SELECT id, name, ingredients, instructions, source_url FROM recipes ORDER BY name COLLATE NOCASE, id"
        )]
        meals = {
            (row["day"], row["slot"]): row["recipe_id"]
            for row in connection.execute(
                "SELECT day, slot, recipe_id FROM meals WHERE day >= ? AND day < ?",
                (week.isoformat(), (week + timedelta(days=7)).isoformat()),
            )
        }
        shopping = [dict(row) for row in connection.execute(
            "SELECT id, name, source, checked FROM shopping_items ORDER BY checked, id"
        )]
    return recipes, meals, shopping
