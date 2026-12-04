import os
import tempfile
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from backend.benchmark import index_feeder, store


class IndexFeederTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.patcher = patch.object(store, "DB_PATH", os.path.join(self.tmp.name, "b.db"))
        self.patcher.start()
        store.init()
        with store.connect() as conn:
            store.add_domains(conn, [{"domain": "sterk.nl", "hostname": "www.sterk.nl", "priority": 40},
                                     {"domain": "zwak.be", "priority": 2},
                                     {"domain": "geblokkeerd.nl", "priority": 39}], "commoncrawl")
            store.add_domains(conn, [{"domain": "alindex.nl", "priority": 50}], "index")
            conn.execute("UPDATE domains SET index_status='ok' WHERE root_domain != 'geblokkeerd.nl'")
            conn.execute("UPDATE domains SET index_status='blocked' WHERE root_domain = 'geblokkeerd.nl'")

    def tearDown(self):
        self.patcher.stop()
        self.tmp.cleanup()

    def test_strongest_reachable_domain_first_and_never_twice(self):
        now = datetime(2026, 12, 5, 9, tzinfo=timezone.utc)
        with store.connect() as conn:
            first = index_feeder.take_next(conn, now)
            second = index_feeder.take_next(conn, now)
            third = index_feeder.take_next(conn, now)
            self.assertEqual(index_feeder.fed_today(conn, now), 2)
        # blocked and already-searchable (source 'index') domains are skipped
        self.assertEqual(first, {"domain": "sterk.nl", "url": "https://www.sterk.nl/"})
        self.assertEqual(second["domain"], "zwak.be")
        self.assertIsNone(third)

    def test_daily_limit_and_disk_guard(self):
        now = datetime(2026, 12, 5, 9, tzinfo=timezone.utc)
        with patch.dict(os.environ, {"INDEX_FEEDER_SITES_PER_DAY": "1"}):
            self.assertEqual(index_feeder.next_site(now)["domain"], "sterk.nl")
            self.assertIsNone(index_feeder.next_site(now))                  # limit reached today
            tomorrow = datetime(2026, 12, 6, 9, tzinfo=timezone.utc)
            with patch.object(index_feeder, "disk_ok", return_value=False):
                self.assertIsNone(index_feeder.next_site(tomorrow))         # too little free space
            self.assertEqual(index_feeder.next_site(tomorrow)["domain"], "zwak.be")
        self.assertEqual(index_feeder.status()["fed_total"], 2)


if __name__ == "__main__":
    unittest.main()
