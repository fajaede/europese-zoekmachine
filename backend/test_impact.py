"""Impact model: which audit issues go together with weaker sites, learned from the public benchmark crawl."""

import os
import random
import tempfile
import unittest
from unittest import mock

from backend.benchmark import impact, site_audit, store


def pg(url, **kw):
    base = {"url": url, "http_status": 200, "title": f"Titel {url}", "meta_description": f"Omschrijving {url}",
            "h1": "Kop", "word_count": 500, "language": "nl", "canonical_url": url, "robots_directive": None,
            "schema_types": "Organization", "content_hash": url}
    base.update(kw)
    return base


def synthetic_sites(n=4000, seed=7):
    """Sites where a missing title clearly lowers the chance of being strong, structured data says nothing
    and bigger sites are stronger."""
    rnd = random.Random(seed)
    sites = []
    for i in range(n):
        site = {code: False for code in impact.FEATURES}
        site.update(domain=f"site{i}.nl", category="mkb", _pages=rnd.choice([5, 15, 30, 60]))
        site["missing_title"] = rnd.random() < 0.3
        site["no_structured_data"] = rnd.random() < 0.5
        site["thin_content"] = rnd.random() < 0.4
        logit = -1.0 - 1.6 * site["missing_title"] + 0.9 * (site["_pages"] >= 25)
        site["_strong"] = rnd.random() < 1 / (1 + 2.718281828 ** -logit)
        sites.append(site)
    return sites


class FeatureTests(unittest.TestCase):
    def test_site_issues_from_stored_pages(self):
        pages = [pg("https://a.nl/", title="Zelfde"), pg("https://a.nl/b", title="Zelfde", meta_description=None),
                 pg("https://a.nl/c", word_count=50, schema_types=None, language=None),
                 pg("https://a.nl/d", canonical_url="https://a.nl/", h1=None), pg("https://a.nl/e", http_status=404)]
        found = impact.site_issues(pages)
        self.assertTrue(found["duplicate_title"] and found["missing_description"] and found["thin_content"])
        self.assertTrue(found["canonical_elsewhere"] and found["missing_h1"] and found["no_structured_data"])
        self.assertTrue(found["http_error"])            # 1 of 5 pages = 20%
        self.assertFalse(found["noindex"] or found["duplicate_content"] or found["missing_title"])
        self.assertEqual(found["_pages"], 4)

    def test_canonical_with_www_or_slash_is_the_same_page(self):
        pages = [pg("https://a.nl/x", canonical_url="https://www.a.nl/x/") for _ in range(3)]
        for i, p in enumerate(pages):
            p["url"] = p["canonical_url"] = f"https://a.nl/p{i}"
        pages[0]["canonical_url"] = "https://www.a.nl/p0/"
        self.assertFalse(impact.site_issues(pages)["canonical_elsewhere"])

    def test_too_few_pages_say_nothing(self):
        self.assertIsNone(impact.site_issues([pg("https://a.nl/"), pg("https://a.nl/b")]))

    def test_strong_is_top_quarter_within_the_sector(self):
        sites = [{"domain": f"s{i}.nl", "category": "mkb"} for i in range(8)] + \
                [{"domain": f"n{i}.nl", "category": "nieuws"} for i in range(4)]
        scores = {f"s{i}.nl": i * 10 for i in range(8)} | {f"n{i}.nl": 50 + i for i in range(4)}
        scores["s0.nl"] = None
        impact.label_strong(sites, scores)
        strong = sorted(s["domain"] for s in sites if s["_strong"])
        self.assertEqual(strong, ["n3.nl", "s6.nl", "s7.nl"])


class ModelTests(unittest.TestCase):
    def test_learns_the_issue_that_matters_and_ignores_noise(self):
        model = impact.model_for(synthetic_sites())
        issues = model["issues"]
        self.assertGreater(issues["missing_title"]["impact"], 60)        # true effect: odds x0.2 -> ~80
        self.assertLess(issues["missing_title"]["z"], -impact.MIN_Z)
        self.assertEqual(issues["no_structured_data"]["impact"], 0)      # no real effect: no impact
        self.assertEqual(issues["thin_content"]["impact"], 0)
        self.assertLess(issues["missing_title"]["strong_pct"], issues["missing_title"]["other_pct"])

    def test_size_is_controlled_for(self):
        # bigger sites are stronger AND have more duplicate titles: the issue itself must not get the blame
        rnd = random.Random(3)
        sites = []
        for i in range(4000):
            big = rnd.random() < 0.5
            site = {code: False for code in impact.FEATURES}
            site.update(domain=f"x{i}.nl", category="mkb", _pages=60 if big else 5)
            site["duplicate_title"] = rnd.random() < (0.7 if big else 0.2)
            site["_strong"] = rnd.random() < (0.5 if big else 0.1)
            sites.append(site)
        self.assertEqual(impact.model_for(sites)["issues"]["duplicate_title"]["impact"], 0)


class TrainAndUseTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = os.path.join(self.tmp.name, "benchmark.db")
        self.model_file = os.path.join(self.tmp.name, "impact_model.json")
        self.patches = [mock.patch.object(store, "DB_PATH", self.db),
                        mock.patch.dict(os.environ, {"IMPACT_MODEL_PATH": self.model_file}),
                        mock.patch.object(impact, "MIN_SITES", 200), mock.patch.object(impact, "MIN_STRONG", 20)]
        for p in self.patches:
            p.start()
        store.init()
        impact._cache.clear()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        impact._cache.clear()
        self.tmp.cleanup()

    def _fill(self):
        rnd = random.Random(11)
        scores = {}
        with store.connect() as conn:
            for i in range(400):
                domain = f"shop{i}.nl"
                cur = conn.execute("INSERT INTO domains (root_domain, hostname, category, country, source, first_seen_at,"
                                   " next_crawl_at, index_status) VALUES (?, ?, 'ecommerce', 'NL', 'test', '2026', '2026', 'ok')",
                                   (domain, domain))
                bad = rnd.random() < 0.4
                for j in range(5):
                    url = f"https://{domain}/p{j}"
                    conn.execute("INSERT INTO pages (domain_id, url, http_status, title, meta_description, h1, word_count,"
                                 " language, canonical_url, schema_types, content_hash, fetched_at)"
                                 " VALUES (?, ?, 200, ?, 'omschrijving', 'kop', 500, 'nl', ?, 'Product', ?, '2026')",
                                 (cur.lastrowid, url, None if bad else f"Titel {j}", url, url))
                scores[domain] = rnd.randint(1, 30) if bad else rnd.randint(20, 90)
        return scores

    def test_train_save_and_annotate_an_audit(self):
        scores = self._fill()
        with mock.patch.object(impact, "_authority", return_value={d: {"score": s} for d, s in scores.items()}):
            model = impact.train()
        self.assertIn("ecommerce", model["models"])
        self.assertIn(impact.ALL, model["models"])
        self.assertGreater(model["models"]["ecommerce"]["issues"]["missing_title"]["impact"], 0)
        impact.save(model)
        loaded = impact.load()
        self.assertEqual(loaded["sites"], 400)

        report = {"issues": [
            {"code": "no_structured_data", "severity": "tip", "count": 3},
            {"code": "duplicate_title", "severity": "belangrijk", "count": 2},
            {"code": "missing_title", "severity": "belangrijk", "count": 1},
            {"code": "http_error", "severity": "kritiek", "count": 1}]}
        out = impact.annotate(report, loaded, impact.category_of("shop1.nl"))
        self.assertEqual([i["code"] for i in out["issues"]], ["http_error", "missing_title", "duplicate_title", "no_structured_data"])
        first = out["issues"][1]
        self.assertGreater(first["impact"], 0)
        self.assertEqual(first["evidence"]["sector"], "E-commerce")
        self.assertEqual(first["evidence"]["sector_key"], "ecommerce")   # the plugin translates the sector by key
        self.assertEqual(out["impact_model"]["sites"], 400)

    def test_unknown_sector_uses_the_model_of_all_sectors(self):
        model = {"trained_at": "t", "models": {impact.ALL: {"sites": 9, "strong": 3, "issues": {"missing_h1": {
            "impact": 40, "odds_ratio": 0.6, "z": -3, "strong_pct": 5.0, "other_pct": 20.0}}}}}
        out = impact.annotate({"issues": [{"code": "missing_h1", "severity": "belangrijk"}]}, model, "klein")
        self.assertEqual(out["issues"][0]["impact"], 40)
        self.assertIsNone(out["issues"][0]["evidence"]["sector"])
        self.assertIsNone(out["issues"][0]["evidence"]["sector_key"])

    def test_without_model_the_report_is_unchanged(self):
        report = {"issues": [{"code": "missing_h1", "severity": "belangrijk"}]}
        self.assertIs(impact.annotate(report, None, "mkb"), report)
        self.assertNotIn("impact", report["issues"][0])
        self.assertIsNone(impact.load())

    def test_model_file_is_reread_after_a_new_training(self):
        impact.save({"sites": 1, "models": {}})
        self.assertEqual(impact.load()["sites"], 1)
        impact.save({"sites": 2, "models": {}})
        self.assertEqual(impact.load()["sites"], 2)

    def test_a_broken_model_never_breaks_an_audit(self):
        site = {"url": "https://x.nl/", "sitemap_valid": True, "robots_blocked": []}
        with mock.patch.object(impact, "load", side_effect=RuntimeError("kapot")):
            report = site_audit._report_with_impact(site, [], {}, "x.nl")
        self.assertIn("issues", report)
        self.assertNotIn("impact_model", report)


if __name__ == "__main__":
    unittest.main()
