"""Index feeder: grows the search index (Meilisearch) from the benchmark.

When the search crawler is idle and nobody's site is waiting, the strongest benchmark domain that was
reachable (index_status 'ok') and was never fed before goes to the search crawler, a few pages per site.
"Strongest" = crawl_priority, which the authority seed sets from the Common Crawl rank; domains that came
from the search index itself (source 'index') are skipped, they are already searchable.

Off unless INDEX_FEEDER=1. Limits (env): INDEX_FEEDER_SITES_PER_DAY (20), INDEX_FEEDER_PAGES (25),
INDEX_FEEDER_MIN_FREE_GB (5): no feeding when the disk has less free space than that,
INDEX_FEEDER_INTERVAL_SECONDS (60, minimum 10): how long the feeder waits before checking for idle time again.
Between new sites the feeder also continues saved crawl frontiers (see pick_feeder_site in main.py);
INDEX_FEEDER_RESUME=0 turns that off. It also re-crawls the oldest indexed pages:
INDEX_FEEDER_REFRESH_PER_DAY (1000, 0 = off) pages that are over INDEX_FEEDER_REFRESH_AFTER_DAYS (30) old.
"""

from __future__ import annotations

import os
import shutil
import sqlite3
from datetime import datetime, timezone
from typing import Any

from backend.benchmark import store


def settings() -> dict[str, float]:
    def number(name: str, default: float) -> float:
        try:
            return float(os.getenv(name, default))
        except ValueError:
            return default
    return {"sites_per_day": int(number("INDEX_FEEDER_SITES_PER_DAY", 20)),
            "pages": max(1, int(number("INDEX_FEEDER_PAGES", 25))),
            "min_free_gb": number("INDEX_FEEDER_MIN_FREE_GB", 5),
            "interval_seconds": max(10, int(number("INDEX_FEEDER_INTERVAL_SECONDS", 60))),
            "refresh_per_day": max(0, int(number("INDEX_FEEDER_REFRESH_PER_DAY", 1000))),
            "refresh_after_days": max(1, number("INDEX_FEEDER_REFRESH_AFTER_DAYS", 30))}


def disk_ok(min_free_gb: float, path: str = "/") -> bool:
    return shutil.disk_usage(path).free >= min_free_gb * 1024 ** 3


def fed_today(conn: sqlite3.Connection, now: datetime | None = None) -> int:
    day = (now or datetime.now(timezone.utc)).date().isoformat()
    return conn.execute("SELECT COUNT(*) FROM domains WHERE search_fed_at >= ?", (day,)).fetchone()[0]


def take_next(conn: sqlite3.Connection, now: datetime | None = None) -> dict[str, Any] | None:
    """The next domain for the search index, marked as fed (so a crash never feeds it twice). None when done."""
    row = conn.execute(
        "SELECT id, root_domain, hostname FROM domains WHERE index_status = 'ok' AND search_fed_at IS NULL"
        " AND source != 'index' ORDER BY crawl_priority DESC, id LIMIT 1").fetchone()
    if row is None:
        return None
    conn.execute("UPDATE domains SET search_fed_at = ? WHERE id = ?", (store.now_iso(now), row["id"]))
    host = (row["hostname"] or row["root_domain"]).lower()
    return {"domain": row["root_domain"], "url": f"https://{host}/"}


def next_site(now: datetime | None = None) -> dict[str, Any] | None:
    """Respecting the daily limit and free disk space: the next site to feed, or None."""
    limits = settings()
    if limits["sites_per_day"] <= 0 or not disk_ok(limits["min_free_gb"]):
        return None
    store.init()
    with store.connect() as conn:
        if fed_today(conn, now) >= limits["sites_per_day"]:
            return None
        return take_next(conn, now)


def status() -> dict[str, Any]:
    store.init()
    with store.connect() as conn:
        fed = conn.execute("SELECT COUNT(*) FROM domains WHERE search_fed_at IS NOT NULL").fetchone()[0]
        waiting = conn.execute("SELECT COUNT(*) FROM domains WHERE index_status = 'ok' AND search_fed_at IS NULL"
                               " AND source != 'index'").fetchone()[0]
        return {"enabled": os.getenv("INDEX_FEEDER") == "1", "fed_total": fed, "fed_today": fed_today(conn),
                "waiting": waiting, **settings()}
