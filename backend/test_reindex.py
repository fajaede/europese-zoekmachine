import fnmatch
import os
import unittest
from unittest.mock import AsyncMock, patch

from bs4 import BeautifulSoup
from fastapi import BackgroundTasks, FastAPI, HTTPException, Request

from backend import main


class FakeRedis:
    """The few Redis commands the reindex flow uses."""

    def __init__(self):
        self.sets: dict[str, set[str]] = {}
        self.values: dict[str, str] = {}
        self.expires: dict[str, int] = {}

    async def sscan_iter(self, name, match=None):
        for member in list(self.sets.get(name, set())):
            if match is None or fnmatch.fnmatchcase(member, match):
                yield member

    async def sadd(self, name, *members):
        target = self.sets.setdefault(name, set())
        added = len(set(members) - target)
        target.update(members)
        return added

    async def srem(self, name, *members):
        target = self.sets.get(name, set())
        removed = len(set(members) & target)
        target.difference_update(members)
        return removed

    async def sismember(self, name, member):
        return member in self.sets.get(name, set())

    async def expire(self, name, seconds):
        self.expires[name] = seconds

    async def set(self, name, value, ex=None, nx=False):
        if nx and name in self.values:
            return None
        self.values[name] = value
        return True

    async def delete(self, *names):
        for name in names:
            self.values.pop(name, None)
            self.sets.pop(name, None)


def make_request(app, admin_key=None):
    headers = [(b"x-admin-key", admin_key.encode())] if admin_key else []
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/crawl/reindex",
            "headers": headers,
            "query_string": b"",
            "client": ("127.0.0.1", 1),
            "app": app,
        }
    )


class PrepareReindexTests(unittest.IsolatedAsyncioTestCase):
    async def test_forgets_only_the_domain_and_marks_indexed_pages(self):
        redis_client = FakeRedis()
        redis_client.sets["crawler:visited_urls"] = {
            "https://fd.nl/samenleving",
            "https://www.fd.nl/opinie",
            "https://data.fd.nl/koersen",
            "https://notfd.nl/page",
            "https://example.com/?ref=fd.nl",
        }
        redis_client.sets["crawler:indexed_urls"] = {
            "https://fd.nl/samenleving",
            "https://example.com/?ref=fd.nl",
        }

        forgotten, refreshing = await main.prepare_reindex(redis_client, "fd.nl")

        self.assertEqual((forgotten, refreshing), (3, 1))
        self.assertEqual(
            redis_client.sets["crawler:visited_urls"],
            {"https://notfd.nl/page", "https://example.com/?ref=fd.nl"},
        )
        self.assertEqual(
            redis_client.sets[main.REINDEX_URLS_KEY], {"https://fd.nl/samenleving"}
        )
        self.assertEqual(
            redis_client.expires[main.REINDEX_URLS_KEY], main.REINDEX_URLS_TTL_SECONDS
        )


class SkipAsDuplicateTests(unittest.IsolatedAsyncioTestCase):
    async def test_refreshed_page_passes_once_then_dedup_applies_again(self):
        redis_client = FakeRedis()
        crawler = main.Crawler(AsyncMock(), redis_client)
        soup = BeautifulSoup("<p>Zelfde tekst</p>", "html.parser")
        url = "https://fd.nl/samenleving"

        self.assertFalse(await crawler._skip_as_duplicate(url, soup))
        self.assertTrue(await crawler._skip_as_duplicate(url, soup))

        await redis_client.sadd(main.REINDEX_URLS_KEY, url)
        self.assertFalse(await crawler._skip_as_duplicate(url, soup))
        self.assertTrue(await crawler._skip_as_duplicate(url, soup))


class ReindexEndpointTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.app = FastAPI()
        self.redis = FakeRedis()
        self.app.state.redis_client = self.redis
        self.app.state.meili_index = AsyncMock()
        env = patch.dict(os.environ, {"ADMIN_API_KEY": "test-admin"})
        env.start()
        self.addCleanup(env.stop)
        validate = patch.object(
            main, "validate_public_url", AsyncMock(side_effect=lambda url: url)
        )
        validate.start()
        self.addCleanup(validate.stop)

    async def call(self, admin_key="test-admin"):
        tasks = BackgroundTasks()
        response = await main.reindex_site(
            main.ReindexRequest(url="https://www.fd.nl/"),
            make_request(self.app, admin_key),
            tasks,
        )
        return response, tasks

    async def test_requires_admin_key(self):
        with self.assertRaises(HTTPException) as raised:
            await self.call(admin_key=None)
        self.assertEqual(raised.exception.status_code, 401)

    async def test_refuses_while_another_crawl_runs(self):
        self.redis.values["crawler:is_running"] = "1"
        self.redis.sets["crawler:visited_urls"] = {"https://fd.nl/a"}

        with self.assertRaises(HTTPException) as raised:
            await self.call()

        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(self.redis.sets["crawler:visited_urls"], {"https://fd.nl/a"})

    async def test_starts_crawl_for_the_domain(self):
        self.redis.sets["crawler:visited_urls"] = {"https://fd.nl/a", "https://other.eu/b"}
        self.redis.sets["crawler:indexed_urls"] = {"https://fd.nl/a"}

        response, tasks = await self.call()

        self.assertEqual(response["status"], "started")
        self.assertEqual(response["domain"], "fd.nl")
        self.assertEqual(response["forgotten_urls"], 1)
        self.assertEqual(response["refreshing_indexed_urls"], 1)
        self.assertEqual(self.redis.values["crawler:domain"], "fd.nl")
        self.assertEqual(len(tasks.tasks), 1)
        self.assertEqual(tasks.tasks[0].args, ("https://www.fd.nl/",))
        self.assertTrue(tasks.tasks[0].kwargs["lock_acquired"])


if __name__ == "__main__":
    unittest.main()
