import os
import time
import unittest
from unittest.mock import AsyncMock, patch

from backend import main
from backend.benchmark import index_feeder
from backend.test_reindex import FakeRedis


class FeederResumeTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.redis = FakeRedis()
        self.new_sites: list[dict] = []
        patchers = [
            patch.object(index_feeder, "next_site", side_effect=self._next_site),
            patch.object(index_feeder, "disk_ok", return_value=True),
            patch.dict(os.environ, {"INDEX_FEEDER_RESUME": "1"}),
        ]
        for patcher in patchers:
            patcher.start()
            self.addCleanup(patcher.stop)

    def _next_site(self):
        return self.new_sites.pop(0) if self.new_sites else None

    async def add_frontier(self, domain: str, ttl: int):
        key = main.frontier_key_for(domain)
        await self.redis.rpush(key, f"https://{domain}/page")
        await self.redis.expire(key, ttl)

    async def test_stalest_frontier_wins(self):
        await self.add_frontier("menen.be", ttl=2_000_000)
        await self.add_frontier("boekengilde.nl", ttl=1_000_000)
        await self.add_frontier("fd.nl", ttl=2_500_000)

        self.assertEqual(await main.stalest_frontier_url(self.redis), "https://boekengilde.nl/")

    async def test_alternates_new_site_and_frontier(self):
        self.new_sites = [{"url": "https://nieuw1.nl/"}, {"url": "https://nieuw2.nl/"}]
        await self.add_frontier("menen.be", ttl=1_000)

        picks = [await main.pick_feeder_site(self.redis) for _ in range(3)]

        self.assertEqual(
            picks,
            [("new", "https://nieuw1.nl/"), ("frontier", "https://menen.be/"), ("new", "https://nieuw2.nl/")],
        )

    async def test_falls_back_to_whatever_is_available(self):
        await self.add_frontier("menen.be", ttl=1_000)
        self.assertEqual(await main.pick_feeder_site(self.redis), ("frontier", "https://menen.be/"))
        self.assertEqual(await main.pick_feeder_site(self.redis), ("frontier", "https://menen.be/"))

        await self.redis.delete(main.frontier_key_for("menen.be"))
        self.new_sites = [{"url": "https://nieuw.nl/"}]
        self.assertEqual(await main.pick_feeder_site(self.redis), ("new", "https://nieuw.nl/"))
        self.assertIsNone(await main.pick_feeder_site(self.redis))

    async def test_resume_can_be_disabled_and_respects_disk_guard(self):
        await self.add_frontier("menen.be", ttl=1_000)

        with patch.dict(os.environ, {"INDEX_FEEDER_RESUME": "0"}):
            self.assertIsNone(await main.pick_feeder_site(self.redis))
        with patch.object(index_feeder, "disk_ok", return_value=False):
            self.assertIsNone(await main.pick_feeder_site(self.redis))


class RefreshOldestTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.redis = FakeRedis()
        self.redis.sets["crawler:indexed_urls"] = {"https://a.nl/1", "https://www.a.nl/2", "https://b.nl/1"}
        for patcher in (
            patch.object(index_feeder, "next_site", return_value=None),
            patch.object(index_feeder, "disk_ok", return_value=True),
            patch.dict(os.environ, {
                "INDEX_FEEDER_REFRESH_PER_DAY": "1000", "INDEX_FEEDER_REFRESH_AFTER_DAYS": "30",
            }),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    async def test_untracked_pages_are_due_and_recent_pages_are_not(self):
        await self.redis.zadd(main.INDEXED_AT_KEY, {"https://a.nl/1": time.time()})

        batch = await main.oldest_indexed_batch(self.redis)

        self.assertEqual(batch, ["https://b.nl/1", "https://www.a.nl/2"])

    async def test_one_turn_fills_up_with_pages_of_the_next_sites(self):
        crawler = main.Crawler(AsyncMock(), self.redis)
        visits = []

        async def visit(url):
            visits.append((crawler.start_domain, url))

        crawler._process_page = visit
        with patch.dict(os.environ, {"INDEX_FEEDER_PAGES": "2"}):
            self.assertEqual(len(await main.oldest_indexed_batch(self.redis)), 2)
        await crawler.run_refresh()

        self.assertEqual(visits, [
            ("a.nl", "https://a.nl/1"), ("a.nl", "https://www.a.nl/2"), ("b.nl", "https://b.nl/1"),
        ])

    async def test_stop_during_the_last_page_of_a_site_skips_the_next_sites(self):
        self.redis.sets["crawler:indexed_urls"] = {"https://a.nl/1", "https://b.nl/1"}
        crawler = main.Crawler(AsyncMock(), self.redis)
        visits = []

        async def visit(url):
            visits.append(url)
            await self.redis.set("crawler:stop_flag", "1")

        crawler._process_page = visit
        await crawler.run_refresh()

        self.assertEqual(visits, ["https://a.nl/1"])
        self.assertFalse(await self.redis.exists("crawler:is_running"))

    async def test_refresh_visits_each_page_once_even_when_it_fails(self):
        processed = []
        for _ in range(3):
            crawler = main.Crawler(AsyncMock(), self.redis)
            crawler._process_page = AsyncMock(side_effect=processed.append)
            await crawler.run_refresh()

        self.assertEqual(sorted(processed), sorted(self.redis.sets["crawler:indexed_urls"]))
        self.assertEqual(await main.oldest_indexed_batch(self.redis), [])
        self.assertEqual(await self.redis.get(main.refresh_day_key()), "3")

    async def test_refresh_lets_unchanged_pages_through_and_keeps_the_frontier(self):
        url = "https://b.nl/1"
        self.redis.sets["crawler:indexed_urls"] = {url}
        self.redis.sets["crawler:visited_urls"] = {url}
        await self.redis.rpush(main.frontier_key_for("b.nl"), "https://b.nl/deep")
        crawler = main.Crawler(AsyncMock(), self.redis)

        async def check(page):
            self.assertFalse(await self.redis.sismember("crawler:visited_urls", page))
            self.assertTrue(await self.redis.sismember(main.REINDEX_URLS_KEY, page))

        crawler._process_page = AsyncMock(side_effect=check)
        await crawler.run_refresh()

        crawler._process_page.assert_awaited_once_with(url)
        self.assertEqual(self.redis.lists[main.frontier_key_for("b.nl")], ["https://b.nl/deep"])

    async def test_daily_limit_and_off_switch(self):
        with patch.dict(os.environ, {"INDEX_FEEDER_REFRESH_PER_DAY": "1"}):
            self.assertEqual(len(await main.oldest_indexed_batch(self.redis)), 1)
            await self.redis.incrby(main.refresh_day_key(), 1)
            self.assertEqual(await main.oldest_indexed_batch(self.redis), [])
        with patch.dict(os.environ, {"INDEX_FEEDER_REFRESH_PER_DAY": "0"}):
            self.assertIsNone(await main.pick_feeder_site(self.redis))

    async def test_feeder_takes_turns_between_frontier_and_refresh(self):
        key = main.frontier_key_for("menen.be")
        await self.redis.rpush(key, "https://menen.be/x")
        await self.redis.expire(key, 1000)

        kinds = [(await main.pick_feeder_site(self.redis))[0] for _ in range(4)]

        self.assertEqual(kinds, ["frontier", "refresh", "frontier", "refresh"])


class FeederIntervalTests(unittest.TestCase):
    def test_default_one_minute_configurable_with_floor(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("INDEX_FEEDER_INTERVAL_SECONDS", None)
            self.assertEqual(index_feeder.settings()["interval_seconds"], 60)
        with patch.dict(os.environ, {"INDEX_FEEDER_INTERVAL_SECONDS": "300"}):
            self.assertEqual(index_feeder.settings()["interval_seconds"], 300)
        with patch.dict(os.environ, {"INDEX_FEEDER_INTERVAL_SECONDS": "1"}):
            self.assertEqual(index_feeder.settings()["interval_seconds"], 10)
        with patch.dict(os.environ, {"INDEX_FEEDER_INTERVAL_SECONDS": "snel"}):
            self.assertEqual(index_feeder.settings()["interval_seconds"], 60)


if __name__ == "__main__":
    unittest.main()
