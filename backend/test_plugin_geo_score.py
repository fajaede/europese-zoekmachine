"""POST /api/plugin/geo-score: local GEO score for FajaedeAI Geo Pro (scans are faked, no network)."""

import base64
import json
import os
import tempfile
import time
import unittest
from unittest import mock

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend import plugin_cloud
from backend.benchmark import store


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


class PluginGeoScoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.key = Ed25519PrivateKey.generate()
        raw = self.key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
        self.scanned: list[tuple[str, str]] = []

        async def fake_scan(url, *, allowed_domain=None):
            self.scanned.append((url, allowed_domain))
            if "kapot" in url:
                raise httpx.ConnectError("no")
            if "traag" in url:
                raise httpx.ReadTimeout("slow")
            score = 40 if url.endswith(".nl/") else 80
            return {"url": url, "geo_score": score, "seo_score": 70, "coverage": {"geo": 90},
                    "issues": {"geo": [{"code": "reviews", "label": "Review signals", "details": "None found.",
                                        "max_points": 10, "passed": False}], "seo": []}}

        self.patches = [
            mock.patch.dict(os.environ, {"PLUGIN_TICKET_PUBLIC_KEY": base64.b64encode(raw).decode()}),
            mock.patch.object(store, "DB_PATH", os.path.join(self.tmp.name, "benchmark.db")),
            mock.patch.object(plugin_cloud, "scan_page", fake_scan),
            mock.patch.object(plugin_cloud, "geo_sector", lambda domain, score: {"percentile": 55, "top_percent": 45,
                                                                                 "group_size": 120, "cohort_label": "Nederlandse bakkers"}),
        ]
        for patch in self.patches:
            patch.start()
        plugin_cloud._hits.clear()
        plugin_cloud._geo_scans.clear()
        plugin_cloud._geo_cache.clear()
        app = FastAPI()
        app.include_router(plugin_cloud.router)
        self.client = TestClient(app)

    def tearDown(self):
        for patch in self.patches:
            patch.stop()
        self.tmp.cleanup()

    def headers(self, **overrides):
        now = int(time.time())
        payload = {"v": 1, "domain": "jij.nl", "plan": "pro", "lic": 7, "iat": now, "exp": now + 3600, **overrides}
        body = json.dumps(payload, separators=(",", ":")).encode()
        return {"Authorization": "Fajaede-Ticket " + b64url(body) + "." + b64url(self.key.sign(body))}

    def post(self, urls=(), refresh=False, **ticket):
        return self.client.post("/api/plugin/geo-score", json={"urls": list(urls), "refresh": refresh},
                                headers=self.headers(**ticket))

    def test_scans_homepage_and_own_location_pages(self):
        res = self.post(["https://jij.nl/gent/", "http://www.jij.nl/antwerpen/?x=1", "https://jij.nl/"])
        self.assertEqual(res.status_code, 200, res.text)
        data = res.json()
        self.assertEqual([p["url"] for p in data["pages"]],
                         ["https://jij.nl/", "https://jij.nl/gent/", "https://www.jij.nl/antwerpen/?x=1"])
        self.assertTrue(all(domain == "jij.nl" for _, domain in self.scanned), "redirects stay on the site")
        self.assertEqual(data["home_geo_score"], 40)
        self.assertEqual(data["average_geo_score"], 67)
        self.assertEqual(data["pages"][0]["issues"][0]["code"], "reviews")
        self.assertNotIn("passed", data["pages"][0]["issues"][0])
        self.assertEqual(data["sector"]["cohort_label"], "Nederlandse bakkers")
        self.assertFalse(data["cached"])
        self.assertIn("guarantees no ranking", data["note"])

    def test_other_sites_and_bad_urls_are_skipped(self):
        data = self.post(["https://ander.nl/", "https://jij.nl.evil.com/", "ftp://jij.nl/x", "https://user:pw@jij.nl/",
                          "https://jij.nl:8443/", "javascript:alert(1)", "https://sub.jij.nl/"]).json()
        self.assertEqual([p["url"] for p in data["pages"]], ["https://jij.nl/"])
        self.assertEqual(len(data["skipped"]), 7)

    def test_at_most_five_location_pages(self):
        data = self.post([f"https://jij.nl/v{i}/" for i in range(12)]).json()
        self.assertEqual(len(data["pages"]), 1 + plugin_cloud.GEO_MAX_LOCATIONS)

    def test_free_plan_is_locked(self):
        self.assertEqual(self.post(plan="free").status_code, 403)
        self.assertEqual(self.scanned, [])

    def test_invalid_ticket(self):
        res = self.client.post("/api/plugin/geo-score", json={}, headers={"Authorization": "Fajaede-Ticket x.y"})
        self.assertEqual(res.status_code, 401)

    def test_cached_for_six_hours_and_refresh_scans_again(self):
        self.post(["https://jij.nl/gent/"])
        first = len(self.scanned)
        again = self.post(["https://jij.nl/gent/"]).json()
        self.assertTrue(again["cached"])
        self.assertEqual(len(self.scanned), first, "cached answer: no new scan")
        self.post(["https://jij.nl/gent/"], refresh=True)
        self.assertEqual(len(self.scanned), first * 2)

    def test_three_fresh_scans_per_day_then_the_cached_answer(self):
        for _ in range(3):
            self.assertEqual(self.post(refresh=True).status_code, 200)
        res = self.post(refresh=True)
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json().get("quota_reached"))
        # a different set of pages without a cached answer is refused
        self.assertEqual(self.post(["https://jij.nl/nieuw/"], refresh=True).status_code, 429)

    def test_failing_pages_are_reported_not_fatal(self):
        data = self.post(["https://jij.nl/kapot/", "https://jij.nl/traag/"]).json()
        self.assertEqual(data["pages"][1]["error"], "The page could not be fetched.")
        self.assertEqual(data["pages"][2]["error"], "The page did not respond in time.")
        self.assertEqual(data["average_geo_score"], 40)

    def test_same_site_url_helper(self):
        f = plugin_cloud.same_site_url
        self.assertEqual(f("HTTP://WWW.Jij.NL", "jij.nl"), "https://www.jij.nl/")
        self.assertIsNone(f("https://jij.nl.evil.com/", "jij.nl"))
        self.assertIsNone(f("https://[::1/", "jij.nl"))


if __name__ == "__main__":
    unittest.main()
