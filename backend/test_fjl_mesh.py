import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI, Request

from backend import main


class FakeIndex:
    def __init__(self, hits):
        self.hits = hits
        self.query = None
        self.options = None

    async def search(self, query, **options):
        self.query = query
        self.options = options
        return SimpleNamespace(hits=self.hits)


def make_request(app):
    return Request(
        {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "https",
            "path": "/api/fjl",
            "raw_path": b"/api/fjl",
            "query_string": b"",
            "headers": [],
            "server": ("api.fajaede.eu", 443),
            "client": ("127.0.0.1", 12345),
            "root_path": "",
            "app": app,
        }
    )


class FjlMeshTests(unittest.IsolatedAsyncioTestCase):
    async def test_returns_bounded_text_results_and_skips_unsafe_urls(self):
        index = FakeIndex(
            [
                {
                    "title": "Groene waterstof",
                    "url": "https://fajaede.eu/waterstof",
                    "content": "<p>Nieuwe pijpleidingen.</p><script>ignored()</script>",
                    "human_score": 0.99,
                },
                {
                    "title": "Unsafe link",
                    "url": "javascript:alert(1)",
                    "content": "Deze link mag niet terugkomen.",
                },
            ]
        )
        app = FastAPI()
        app.state.meili_index = index
        request = make_request(app)
        rate_limit = AsyncMock()

        with patch.object(main, "enforce_request_rate_limit", rate_limit):
            response = await main.fjl_mesh_search(
                request,
                main.FjlMeshRequest(
                    query="  duurzame haven  ",
                    filters=["human_only", "no_pii"],
                    limit=3,
                ),
            )

        self.assertEqual(index.query, "duurzame haven")
        self.assertEqual(
            index.options,
            {
                "limit": 3,
                "attributes_to_crop": ["summary", "content"],
                "crop_length": main.FJL_SNIPPET_WORDS,
                "crop_marker": "…",
            },
        )
        rate_limit.assert_awaited_once_with(
            request,
            "fjl_mesh",
            limit=60,
            window_seconds=60,
            global_limit=600,
        )
        self.assertEqual(response["source"], "fajaede.eu-eu-index")
        self.assertEqual(
            response["results"],
            [
                {
                    "title": "Groene waterstof",
                    "url": "https://fajaede.eu/waterstof",
                    "snippet": "Nieuwe pijpleidingen.",
                    "human_score": 0.99,
                }
            ],
        )

    async def test_prefers_cropped_snippet_and_collapses_whitespace(self):
        index = FakeIndex(
            [
                {
                    "title": "Waterstof",
                    "url": "https://example.eu/waterstof",
                    "content": "Close sub menu\nHome\nNieuws\nWaterstoflek op de Maasvlakte",
                    "_formatted": {
                        "content": "…Nieuws\n  Waterstoflek   op de\tMaasvlakte",
                    },
                },
            ]
        )
        app = FastAPI()
        app.state.meili_index = index

        with patch.object(main, "enforce_request_rate_limit", AsyncMock()):
            response = await main.fjl_mesh_search(
                make_request(app),
                main.FjlMeshRequest(query="waterstof"),
            )

        self.assertEqual(
            response["results"][0]["snippet"],
            "…Nieuws Waterstoflek op de Maasvlakte",
        )

    async def test_unavailable_index_returns_service_unavailable(self):
        app = FastAPI()
        app.state.meili_index = None

        with self.assertRaises(main.HTTPException) as raised:
            await main.fjl_mesh_search(
                make_request(app),
                main.FjlMeshRequest(query="duurzame haven"),
            )

        self.assertEqual(raised.exception.status_code, 503)
