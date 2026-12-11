import os
import unittest
from unittest.mock import patch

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
