import fnmatch
import hashlib
import os
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from bs4 import BeautifulSoup
from fastapi import BackgroundTasks, FastAPI, HTTPException, Request

from backend import main


class FakeRedis:
    """The few Redis commands the reindex flow uses."""

    def __init__(self):
        self.sets: dict[str, set[str]] = {}
        self.values: dict[str, str] = {}
        self.lists: dict[str, list[str]] = {}
        self.zsets: dict[str, dict[str, float]] = {}
        self.expires: dict[str, int] = {}

    # Lists: index 0 is the left end, like Redis.
    async def lpush(self, name, *values):
        target = self.lists.setdefault(name, [])
        for value in values:
            target.insert(0, value)
        return len(target)

    async def rpush(self, name, *values):
        target = self.lists.setdefault(name, [])
        target.extend(values)
        return len(target)

    async def rpop(self, name):
        target = self.lists.get(name)
        if not target:
            return None
        value = target.pop()
        if not target:
            del self.lists[name]
        return value

    async def llen(self, name):
        return len(self.lists.get(name, []))

    async def exists(self, *names):
        return sum(name in self.lists or name in self.sets or name in self.values for name in names)

    async def rename(self, source, target):
        if source not in self.lists:
            raise RuntimeError("ERR no such key")
        self.lists[target] = self.lists.pop(source)
        self.expires.pop(target, None)

    async def get(self, name):
        return self.values.get(name)

    async def zadd(self, name, mapping, nx=False):
        target = self.zsets.setdefault(name, {})
        for member, score in mapping.items():
            if not (nx and member in target):
                target[member] = score

    async def zrem(self, name, *members):
        for member in members:
            self.zsets.get(name, {}).pop(member, None)

    async def zrangebyscore(self, name, low, high, start=0, num=None):
        ranked = sorted((score, member) for member, score in self.zsets.get(name, {}).items())
        return [m for score, m in ranked if float(low) <= score <= float(high)][start:start + num]

    async def incrby(self, name, amount):
        self.values[name] = str(int(self.values.get(name, 0)) + amount)

    async def ttl(self, name):
        if not await self.exists(name):
            return -2
        return self.expires.get(name, -1)

    async def scan_iter(self, match=None):
        for name in [*self.lists, *self.sets, *self.values]:
            if match is None or fnmatch.fnmatchcase(name, match):
                yield name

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
            self.lists.pop(name, None)
            self.zsets.pop(name, None)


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
            main.CrawlRequest(url="https://www.fd.nl/"),
            make_request(self.app, admin_key),
            tasks,
        )
        return response, tasks

    async def test_requires_admin_key(self):
        with self.assertRaises(HTTPException) as raised:
            await self.call(admin_key=None)
        self.assertEqual(raised.exception.status_code, 401)

    async def test_waits_in_line_while_another_crawl_runs(self):
        self.redis.values["crawler:is_running"] = "1"
        self.redis.sets["crawler:visited_urls"] = {"https://fd.nl/a"}

        response, tasks = await self.call()

        self.assertEqual(response["status"], "pending")
        self.assertEqual(len(tasks.tasks), 0)
        self.assertEqual(self.redis.sets["crawler:visited_urls"], {"https://fd.nl/a"})
        self.assertEqual(self.redis.lists["crawler:pending_sites"], ["https://www.fd.nl/"])

    async def test_queued_reindex_runs_after_the_current_site(self):
        self.redis.values["crawler:is_running"] = "1"
        self.redis.sets["crawler:visited_urls"] = {"https://www.fd.nl/", "https://menen.be/x"}
        await self.redis.rpush(main.frontier_key_for("fd.nl"), "https://fd.nl/deep")
        # The nightly crawl cron queued the domain first; the reindex must still count.
        await main.add_pending_site(self.redis, "https://fd.nl/")
        await self.call()
        crawler = main.Crawler(AsyncMock(), self.redis)
        crawled = []

        async def fake_crawl_site(url, pages):
            crawled.append((url, pages, set(self.redis.sets["crawler:visited_urls"])))
            return False

        crawler._crawl_site = fake_crawl_site
        await crawler.run("https://menen.be/", max_pages=25, lock_acquired=True)

        self.assertEqual(crawled, [
            ("https://menen.be/", 25, {"https://www.fd.nl/", "https://menen.be/x"}),
            ("https://fd.nl/", main.MAX_CRAWL_PAGES, {"https://menen.be/x"}),
        ])
        self.assertFalse(await self.redis.exists(main.frontier_key_for("fd.nl")))
        self.assertFalse(self.redis.sets[main.PENDING_REINDEX_KEY])

    async def test_starts_crawl_for_the_domain(self):
        self.redis.sets["crawler:visited_urls"] = {"https://fd.nl/a", "https://other.eu/b"}
        self.redis.sets["crawler:indexed_urls"] = {"https://fd.nl/a"}

        response, tasks = await self.call()

        self.assertEqual(response["status"], "started")
        self.assertEqual(response["domain"], "fd.nl")
        self.assertIn("fd.nl", self.redis.sets[main.PENDING_REINDEX_KEY])
        self.assertEqual(self.redis.values["crawler:domain"], "fd.nl")
        self.assertEqual(len(tasks.tasks), 1)
        self.assertEqual(tasks.tasks[0].args, ("https://www.fd.nl/",))
        self.assertTrue(tasks.tasks[0].kwargs["lock_acquired"])


class DropFromIndexTests(unittest.IsolatedAsyncioTestCase):
    """A page that no longer qualifies loses its older indexed version."""

    URL = "https://fd.nl/podcasts"
    DOC_ID = hashlib.sha256(URL.encode()).hexdigest()

    def setUp(self):
        self.redis = FakeRedis()
        self.redis.sets["crawler:indexed_urls"] = {self.URL, "https://fd.nl/andere"}
        self.redis.sets[main.REINDEX_URLS_KEY] = {self.URL}
        self.meili = AsyncMock()
        self.crawler = main.Crawler(self.meili, self.redis)
        self.crawler.start_domain = "fd.nl"
        robots = MagicMock()
        robots.mtime.return_value = 0
        for target, value in (
            (self.crawler, ("_get_robot_parser", AsyncMock(return_value=robots))),
            (main.asyncio, ("sleep", AsyncMock())),
        ):
            patcher = patch.object(target, value[0], value[1])
            patcher.start()
            self.addCleanup(patcher.stop)

    async def process(self, html: str):
        fetch = AsyncMock(
            return_value=(html.encode(), self.URL, 200, {"Content-Type": "text/html"})
        )
        with patch.object(main, "fetch_public_resource", fetch):
            await self.crawler._process_page(self.URL)

    async def test_thin_page_is_removed(self):
        await self.process(
            '<html><head><link rel="canonical" href="https://fd.nl/podcasts"></head>'
            '<body><div class="hidden-menu-item">Close sub menu</div>'
            "<main>Podcasts</main></body></html>"
        )
        self.meili.delete_document.assert_awaited_once_with(self.DOC_ID)
        self.meili.add_documents.assert_not_awaited()
        self.assertEqual(self.redis.sets["crawler:indexed_urls"], {"https://fd.nl/andere"})

    async def test_noindex_page_is_removed(self):
        await self.process(
            '<html><head><meta name="robots" content="noindex"></head>'
            f"<body><main>{' '.join(['woord'] * 150)}</main></body></html>"
        )
        self.meili.delete_document.assert_awaited_once_with(self.DOC_ID)
        self.meili.add_documents.assert_not_awaited()

    async def test_full_page_is_indexed_not_removed(self):
        await self.process(
            '<html><head><title>Podcasts</title></head>'
            f"<body><main>{' '.join(f'woord{i}' for i in range(150))}</main></body></html>"
        )
        self.meili.add_documents.assert_awaited_once()
        self.meili.delete_document.assert_not_awaited()

    async def test_meilisearch_error_does_not_stop_the_crawl(self):
        self.meili.delete_document.side_effect = main.httpx.ConnectError("down")
        await self.crawler._drop_from_index(self.URL, "test")
        self.assertIn(self.URL, self.redis.sets["crawler:indexed_urls"])


class CrawlFrontierTests(unittest.IsolatedAsyncioTestCase):
    """A capped crawl keeps its unvisited queue; the next crawl of the domain resumes it."""

    def setUp(self):
        self.redis = FakeRedis()
        self.crawler = main.Crawler(AsyncMock(), self.redis)
        self.processed: list[str] = []
        self.links: dict[str, list[str]] = {}

        async def fake_process_page(url):
            await self.redis.sadd("crawler:visited_urls", url)
            self.processed.append(url)
            for link in self.links.get(url, []):
                await self.redis.lpush("crawler:queue", link)

        self.crawler._process_page = fake_process_page

    async def test_capped_crawl_saves_the_rest_and_next_crawl_resumes(self):
        self.links["https://fd.nl/"] = [f"https://fd.nl/p{i}" for i in range(5)]

        stopped = await self.crawler._crawl_site("https://fd.nl/", max_pages=3)

        self.assertFalse(stopped)
        self.assertEqual(self.processed, ["https://fd.nl/", "https://fd.nl/p0", "https://fd.nl/p1"])
        frontier = main.frontier_key_for("fd.nl")
        self.assertEqual(await self.redis.llen(frontier), 3)
        self.assertEqual(self.redis.expires[frontier], main.FRONTIER_TTL_SECONDS)
        self.assertEqual(await self.redis.llen("crawler:queue"), 0)

        self.processed.clear()
        await self.crawler._crawl_site("https://www.fd.nl/", max_pages=3)

        self.assertEqual(
            self.processed,
            ["https://www.fd.nl/", "https://fd.nl/p2", "https://fd.nl/p3"],
        )
        self.assertEqual(self.redis.lists[frontier], ["https://fd.nl/p4"])

    async def test_visited_urls_do_not_count_toward_the_limit(self):
        await self.redis.sadd("crawler:visited_urls", "https://fd.nl/", "https://fd.nl/old")
        await self.redis.rpush(
            main.frontier_key_for("fd.nl"), "https://fd.nl/new2", "https://fd.nl/new1", "https://fd.nl/old"
        )

        await self.crawler._crawl_site("https://fd.nl/", max_pages=2)

        self.assertEqual(self.processed, ["https://fd.nl/new1", "https://fd.nl/new2"])
        self.assertFalse(await self.redis.exists(main.frontier_key_for("fd.nl")))

    async def test_stop_keeps_the_url_it_was_about_to_crawl(self):
        self.links["https://fd.nl/"] = ["https://fd.nl/a", "https://fd.nl/b"]
        original = self.crawler._process_page

        async def process_then_stop(url):
            await original(url)
            await self.redis.set("crawler:stop_flag", "1")

        self.crawler._process_page = process_then_stop

        stopped = await self.crawler._crawl_site("https://fd.nl/", max_pages=10)

        self.assertTrue(stopped)
        self.assertEqual(self.processed, ["https://fd.nl/"])
        self.assertEqual(
            sorted(self.redis.lists[main.frontier_key_for("fd.nl")]),
            ["https://fd.nl/a", "https://fd.nl/b"],
        )

    async def test_other_domains_frontier_is_left_alone(self):
        await self.redis.rpush(main.frontier_key_for("trouw.nl"), "https://trouw.nl/x")

        await self.crawler._crawl_site("https://fd.nl/", max_pages=5)

        self.assertEqual(self.processed, ["https://fd.nl/"])
        self.assertEqual(self.redis.lists[main.frontier_key_for("trouw.nl")], ["https://trouw.nl/x"])

    async def test_reindex_starts_over(self):
        await self.redis.rpush(main.frontier_key_for("fd.nl"), "https://fd.nl/deep")
        await self.redis.sadd("crawler:visited_urls", "https://fd.nl/")
        await self.redis.sadd(main.PENDING_REINDEX_KEY, "fd.nl")

        await self.crawler.run("https://fd.nl/", lock_acquired=True)

        self.assertEqual(self.processed, ["https://fd.nl/"])
        self.assertFalse(await self.redis.exists(main.frontier_key_for("fd.nl")))


class StartCrawlTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.redis = FakeRedis()
        self.app = FastAPI()
        self.app.state.redis_client = self.redis
        self.app.state.meili_index = AsyncMock()
        for patcher in (
            patch.object(main, "validate_public_url", AsyncMock(side_effect=lambda url: url)),
            patch.object(main, "enforce_request_rate_limit", AsyncMock()),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    async def call(self, url):
        tasks = BackgroundTasks()
        response = await main.start_crawl(main.CrawlRequest(url=url), make_request(self.app), tasks)
        return response["status"], len(tasks.tasks)

    async def test_started_then_same_site_queued_then_other_site_pending(self):
        self.assertEqual(await self.call("https://www.fd.nl/"), ("started", 1))
        self.assertEqual(self.redis.values["crawler:domain"], "fd.nl")
        self.assertEqual(await self.call("https://beurs.fd.nl/x"), ("queued", 0))
        self.assertEqual(await self.call("https://notfd.nl/"), ("pending", 0))
        self.assertEqual(self.redis.lists["crawler:queue"], ["https://beurs.fd.nl/x"])
        self.assertEqual(self.redis.lists["crawler:pending_sites"], ["https://notfd.nl/"])


class ExposedEndpointTests(unittest.IsolatedAsyncioTestCase):
    def test_seo_render_is_gone(self):
        self.assertNotIn("/seo/render", main.app.openapi()["paths"])

    async def test_scan_is_rate_limited_before_fetching(self):
        limited = AsyncMock(side_effect=HTTPException(status_code=429))
        scan = AsyncMock()
        with patch.object(main, "enforce_request_rate_limit", limited), patch.object(
            main, "scan_seo_geo_page", scan
        ), self.assertRaises(HTTPException):
            await main.benchmark_seo_geo(make_request(FastAPI()), "https://fd.nl/")
        scan.assert_not_awaited()


class NewsRoundTests(unittest.IsolatedAsyncioTestCase):
    HOME, ECONOMY, POLITICS = "https://fd.nl/", "https://fd.nl/economie", "https://fd.nl/politiek"

    def setUp(self):
        self.redis = FakeRedis()
        self.redis.sets["crawler:indexed_urls"] = {
            self.HOME, self.ECONOMY, self.POLITICS,
            "https://fd.nl/economie/123/artikel", "https://fd.nl/artikel-1582", "https://fd.nl/een-lang-los-artikel",
            "https://beurs.fd.nl/aandelen", "https://notfd.nl/economie", "https://fd.nl/zoek?q=x",
        }
        self.redis.sets["crawler:visited_urls"] = {self.HOME, self.ECONOMY, self.POLITICS, "https://fd.nl/oud"}
        self.links = {
            self.HOME: ["https://fd.nl/h1", "https://fd.nl/h2", "https://fd.nl/h3", "https://fd.nl/oud"],
            self.ECONOMY: ["https://fd.nl/e1", "https://fd.nl/h1"],
            self.POLITICS: ["https://fd.nl/p1"],
        }
        self.processed = []
        self.crawler = main.Crawler(AsyncMock(), self.redis)

        async def fake_process_page(url):
            self.assertFalse(await self.redis.sismember("crawler:visited_urls", url))
            await self.redis.sadd("crawler:visited_urls", url)
            self.processed.append(url)
            for link in self.links.get(url, []):
                if not await self.redis.sismember("crawler:visited_urls", link):
                    await self.redis.lpush("crawler:queue", link)

        self.crawler._process_page = fake_process_page

    async def run_news(self):
        await self.redis.sadd(main.PENDING_NEWS_KEY, "fd.nl")
        await self.crawler.run(self.HOME, lock_acquired=True)

    async def test_only_overview_pages_and_new_links_in_turn(self):
        await self.redis.rpush(main.frontier_key_for("fd.nl"), "https://fd.nl/deep")

        await self.run_news()

        self.assertEqual(self.processed, [
            self.HOME, self.ECONOMY, self.POLITICS,
            "https://fd.nl/h1", "https://fd.nl/e1", "https://fd.nl/p1", "https://fd.nl/h2", "https://fd.nl/h3",
        ])
        self.assertIn("https://fd.nl/oud", self.redis.sets["crawler:visited_urls"])
        self.assertEqual(self.redis.lists[main.frontier_key_for("fd.nl")], ["https://fd.nl/deep"])
        self.assertFalse(await self.redis.exists("crawler:is_running"))

    async def test_page_limit_and_leftovers_join_the_back_of_the_frontier(self):
        await self.redis.rpush(main.frontier_key_for("fd.nl"), "https://fd.nl/deep")

        with patch.object(main, "MAX_CRAWL_PAGES", 5), patch.object(main, "MAX_CRAWL_QUEUE", 3):
            await self.run_news()

        self.assertEqual(len(self.processed), 5)
        frontier = self.redis.lists[main.frontier_key_for("fd.nl")]
        self.assertEqual(frontier, ["https://fd.nl/h2", "https://fd.nl/p1", "https://fd.nl/deep"])

    async def test_endpoint_needs_admin_and_marks_the_site(self):
        app = FastAPI()
        app.state.redis_client, app.state.meili_index = self.redis, AsyncMock()
        self.redis.values["crawler:is_running"] = "1"
        with patch.dict(os.environ, {"ADMIN_API_KEY": "k"}), patch.object(
            main, "validate_public_url", AsyncMock(side_effect=lambda url: url)
        ):
            body = main.CrawlRequest(url=self.HOME)
            with self.assertRaises(HTTPException) as raised:
                await main.news_round(body, make_request(app), BackgroundTasks())
            response = await main.news_round(body, make_request(app, "k"), BackgroundTasks())
        self.assertEqual(raised.exception.status_code, 401)
        self.assertEqual(response["status"], "pending")
        self.assertEqual(self.redis.sets[main.PENDING_NEWS_KEY], {"fd.nl"})


if __name__ == "__main__":
    unittest.main()
