"""Tests for builder credits and bounded OpenAI generation."""

# Tests deliberately exercise private helpers and use small inline fakes.
# pylint: disable=protected-access,missing-function-docstring,missing-class-docstring
# pylint: disable=too-few-public-methods,consider-using-with

import asyncio
import json
import os
import re
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import httpx
import openai
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from api.disposable_domains import is_disposable_email
from api.ai_model import model_options
from api.routes import builder
from api.routes.website_generator import (
    PHOTO_LIBRARY,
    DEFAULT_MODEL,
    FALLBACK_MODEL,
    TRADE_PHOTOS,
    WebsiteGeneratorService,
    _photo_category,
)
from api.site_template import ACCENTS, FONTS, ICONS, SiteContent, _headline, content_schema, load_template


def sample_content(**changes):
    """Complete texts for one site, as the model returns them."""
    def card(title):
        return {"titel": title, "tekst": f"Tekst over {title}.", "icoon": "ster"}

    content = {
        "bedrijfsnaam": "Huize Jansen", "plaats": "Utrecht", "accent": "branche",
        "google_titel": "Bakker in Utrecht", "google_omschrijving": "Vers brood in Utrecht.",
        "hero_bovenkop": "Bakker in Utrecht", "hero_kop": "Elke dag vers brood",
        "hero_tekst": "Wij bakken zelf.", "voordelen": [card("Vers"), card("Lokaal"), card("Snel")],
        "aanbod_kop": "Brood en gebak", "aanbod_tekst": "", "aanbod": [card("Brood"), card("Taart"), card("Koek")],
        "stappen_kop": "Zo bestelt u", "stappen": [{"titel": f"S{n}", "tekst": "x"} for n in range(4)],
        "prijzen_kop": "De kaart", "prijzen_tekst": "", "prijzen": [{"naam": "Lunch", "items": [
            {"naam": "Soep", "prijs": "€ 6,50", "tekst": "Van de dag", "labels": ["v"], "allergenen": "Bevat: selderij"}]}],
        "galerij_kop": "Sfeer", "galerij_onderschriften": ["Een", "Twee", "Drie"],
        "over_kop": "Bakkers met liefde", "over_alineas": ["Alinea."], "over_punten": ["Punt"], "extra": [],
        "vragen": [{"vraag": "Bakt u zelf?", "antwoord": "Ja."}],
        "contact_kop": "Kom langs", "contact_tekst": "", "slot_kop": "Tot snel", "slot_tekst": "Proef het.",
        "adres": "", "postcode": "", "telefoon": "", "email": "", "openingstijden": [],
        "doelgroep": "Buurtbewoners", "zoekwoorden": ["bakker"], "kernboodschap": "Vers brood",
    }
    return {**content, **changes}


class BuilderTests(unittest.TestCase):
    """Builder accounts, credits, payments, abuse limits and generated HTML."""

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.temp_dir.name) / "builder.db")
        self.db_patch = patch.object(builder, "DB_PATH", self.db_path)
        self.db_patch.start()
        builder.init_builder_storage()
        connection = builder._connect()
        connection.execute(
            "INSERT INTO builder_accounts (id, email, created_at) VALUES (?, ?, ?)",
            ("account-1", "builder@example.test", int(time.time())),
        )
        connection.commit()
        connection.close()

    def tearDown(self):
        self.db_patch.stop()
        self.temp_dir.cleanup()

    def test_free_generation_is_once_and_failed_generation_is_refunded(self):
        usage_id, charge_type = builder._reserve_usage("account-1")
        self.assertEqual(charge_type, "free")

        with self.assertRaises(HTTPException) as error:
            builder._reserve_usage("account-1")
        self.assertEqual(error.exception.status_code, 402)

        builder._finish_usage(usage_id, refund=True)
        usage_id, charge_type = builder._reserve_usage("account-1")
        self.assertEqual(charge_type, "free")
        builder._finish_usage(usage_id, refund=False)

        with self.assertRaises(HTTPException) as error:
            builder._reserve_usage("account-1")
        self.assertEqual(error.exception.status_code, 402)

    def test_credit_generation_consumes_and_refunds_one_credit(self):
        connection = builder._connect()
        connection.execute(
            "UPDATE builder_accounts SET free_used = 1, credits = 10 WHERE id = ?",
            ("account-1",),
        )
        connection.commit()
        connection.close()

        usage_id, charge_type = builder._reserve_usage("account-1")
        self.assertEqual(charge_type, "credit")
        connection = builder._connect()
        self.assertEqual(
            connection.execute(
                "SELECT credits FROM builder_accounts WHERE id = ?",
                ("account-1",),
            ).fetchone()["credits"],
            9,
        )
        connection.close()

        builder._finish_usage(usage_id, refund=True)
        connection = builder._connect()
        self.assertEqual(
            connection.execute(
                "SELECT credits FROM builder_accounts WHERE id = ?",
                ("account-1",),
            ).fetchone()["credits"],
            10,
        )
        connection.close()

    def test_expired_reservations_are_refunded(self):
        connection = builder._connect()
        connection.execute(
            "UPDATE builder_accounts SET free_used = 1, credits = 9 WHERE id = ?",
            ("account-1",),
        )
        connection.execute(
            """
            INSERT INTO builder_usage (id, account_id, charge_type, status, created_at)
            VALUES ('stale-credit', 'account-1', 'credit', 'reserved', ?)
            """,
            (int(time.time()) - 3600,),
        )
        connection.commit()
        connection.close()

        builder.init_builder_storage()
        connection = builder._connect()
        account = connection.execute(
            "SELECT credits FROM builder_accounts WHERE id = ?",
            ("account-1",),
        ).fetchone()
        usage = connection.execute(
            "SELECT status FROM builder_usage WHERE id = 'stale-credit'"
        ).fetchone()
        connection.close()
        self.assertEqual(account["credits"], 10)
        self.assertEqual(usage["status"], "refunded")

    def test_mollie_requires_test_key_and_public_https_webhook(self):
        with patch.dict(
            os.environ,
            {
                "MOLLIE_MODE": "test",
                "MOLLIE_API_KEY": "live_not-a-test-key",
                "BUILDER_WEBHOOK_URL": "https://fajaede.eu/api/builder/payments/webhook",
            },
        ):
            self.assertIsNone(builder._mollie_config())
            os.environ["MOLLIE_API_KEY"] = "test_example"
            self.assertEqual(builder._mollie_config(), ("test", "test_example"))
            os.environ["BUILDER_WEBHOOK_URL"] = "http://localhost/webhook"
            self.assertIsNone(builder._mollie_config())

    def test_verified_email_creates_session_and_one_free_credit(self):
        app = FastAPI()
        app.include_router(builder.router, prefix="/api/builder")
        with (
            TestClient(app) as client,
            patch.object(builder, "send_email") as send_email_mock,
            patch.dict(os.environ, {"BUILDER_PUBLIC_URL": "https://fajaede.eu"}),
        ):
            response = client.post(
                "/api/builder/auth/request-verification",
                json={"email": "new-user@example.com"},
            )
            self.assertEqual(response.status_code, 200)
            email_body = send_email_mock.call_args.args[2]
            verification_url = next(
                line for line in email_body.splitlines() if "?verify=" in line
            )
            token = parse_qs(urlsplit(verification_url).query)["verify"][0]

            response = client.post(
                "/api/builder/auth/verify",
                json={"token": token},
            )
            self.assertEqual(response.status_code, 200)
            self.assertIn("builder_session", response.cookies)

            account = client.get("/api/builder/account").json()
            self.assertTrue(account["authenticated"])
            self.assertEqual(account["email"], "new-user@example.com")
            self.assertTrue(account["free_available"])
            self.assertEqual(account["credits"], 0)

            repeated_verification = client.post(
                "/api/builder/auth/verify",
                json={"token": token},
            )
            self.assertEqual(repeated_verification.status_code, 400)

    def test_verification_mail_is_limited_per_email_regardless_of_ip(self):
        app = FastAPI()
        app.include_router(builder.router, prefix="/api/builder")
        with (
            TestClient(app) as client,
            patch.object(builder, "send_email") as send_email_mock,
            patch.dict(os.environ, {"BUILDER_PUBLIC_URL": "https://fajaede.eu"}),
        ):
            statuses = [
                client.post(
                    "/api/builder/auth/request-verification",
                    json={"email": "victim@example.com"},
                    headers={"x-forwarded-for": f"10.0.0.{index}"},
                ).status_code
                for index in range(5)
            ]
        self.assertEqual(statuses, [200, 200, 200, 429, 429])
        self.assertEqual(send_email_mock.call_count, 3)

    def test_captcha_is_required_when_turnstile_is_configured(self):
        app = FastAPI()
        app.include_router(builder.router, prefix="/api/builder")
        turnstile_calls = []

        async def fake_post(_client, url, data=None, **_kwargs):
            turnstile_calls.append(data)
            request = builder.httpx.Request("POST", url)
            success = data["response"] == "good-token"
            return builder.httpx.Response(200, json={"success": success}, request=request)

        with (
            TestClient(app) as client,
            patch.object(builder, "send_email") as send_email_mock,
            patch.object(builder.httpx.AsyncClient, "post", fake_post),
            patch.dict(
                os.environ,
                {
                    "BUILDER_PUBLIC_URL": "https://fajaede.eu",
                    "TURNSTILE_SECRET_KEY": "test-secret",
                },
            ),
        ):
            missing = client.post(
                "/api/builder/auth/request-verification",
                json={"email": "user@example.com"},
            )
            bad = client.post(
                "/api/builder/auth/request-verification",
                json={"email": "user@example.com", "captcha_token": "bad-token"},
            )
            good = client.post(
                "/api/builder/auth/request-verification",
                json={"email": "user@example.com", "captcha_token": "good-token"},
            )
        self.assertEqual(missing.status_code, 400)
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(good.status_code, 200)
        self.assertEqual(len(turnstile_calls), 2)
        self.assertEqual(turnstile_calls[0]["secret"], "test-secret")
        self.assertEqual(send_email_mock.call_count, 1)

    def test_disposable_email_domains_are_blocked(self):
        self.assertTrue(is_disposable_email("x@mailinator.com"))
        self.assertTrue(is_disposable_email("x@sub.yopmail.com"))
        self.assertFalse(is_disposable_email("x@gmail.com"))
        self.assertFalse(is_disposable_email("x@fajaede.nl"))
        with patch.dict(os.environ, {"BUILDER_BLOCKED_EMAIL_DOMAINS": "spam.example, @junk.test"}):
            self.assertTrue(is_disposable_email("x@junk.test"))
            self.assertTrue(is_disposable_email("x@spam.example"))

        app = FastAPI()
        app.include_router(builder.router, prefix="/api/builder")
        with (
            TestClient(app) as client,
            patch.object(builder, "send_email") as send_email_mock,
            patch.dict(os.environ, {"BUILDER_PUBLIC_URL": "https://fajaede.eu"}),
        ):
            response = client.post(
                "/api/builder/auth/request-verification",
                json={"email": "someone@yopmail.com"},
            )
        self.assertEqual(response.status_code, 400)
        send_email_mock.assert_not_called()

    def test_cross_site_requests_are_rejected_and_logout_all_ends_sessions(self):
        app = FastAPI()
        app.include_router(builder.router, prefix="/api/builder")
        connection = builder._connect()
        for token in ("phone-session", "laptop-session"):
            connection.execute(
                "INSERT INTO builder_sessions (token_hash, account_id, expires_at) "
                "VALUES (?, ?, ?)",
                (builder._hash(token), "account-1", int(time.time()) + 3600),
            )
        connection.commit()
        connection.close()

        with (
            TestClient(app) as client,
            patch.dict(os.environ, {"BUILDER_PUBLIC_URL": "https://fajaede.eu"}),
        ):
            client.cookies.set(builder.SESSION_COOKIE, "phone-session")
            foreign = client.post(
                "/api/builder/generate",
                json={
                    "industry": "horeca",
                    "style": "modern",
                    "description": "Een gezellig restaurant.",
                },
                headers={"origin": "https://evil.example"},
            )
            self.assertEqual(foreign.status_code, 403)

            logout_all = client.post(
                "/api/builder/auth/logout-all",
                headers={"origin": "https://www.fajaede.eu"},
            )
            self.assertEqual(logout_all.status_code, 200)

        connection = builder._connect()
        remaining = connection.execute(
            "SELECT COUNT(*) AS n FROM builder_sessions WHERE account_id = 'account-1'"
        ).fetchone()["n"]
        free_used = connection.execute(
            "SELECT free_used FROM builder_accounts WHERE id = 'account-1'"
        ).fetchone()["free_used"]
        connection.close()
        self.assertEqual(remaining, 0)
        self.assertEqual(free_used, 0)  # the rejected request did not consume anything

    def test_normalize_email_merges_common_variants(self):
        n = builder.normalize_email
        self.assertEqual(n("Naam+promo@Gmail.com"), "naam@gmail.com")
        self.assertEqual(n("n.a.am@googlemail.com"), "naam@gmail.com")
        self.assertEqual(n("jan+1@outlook.com"), "jan@outlook.com")
        # Dots only matter for Gmail; other providers keep them.
        self.assertEqual(n("j.an@outlook.com"), "j.an@outlook.com")

    def test_email_variant_cannot_get_a_second_free_generation(self):
        connection = builder._connect()
        connection.execute(
            "INSERT INTO builder_accounts (id, email, created_at) VALUES (?, ?, ?)",
            ("variant", "n.aam+extra@gmail.com", int(time.time())),
        )
        connection.execute(
            "INSERT INTO builder_accounts (id, email, created_at) VALUES (?, ?, ?)",
            ("original", "naam@gmail.com", int(time.time())),
        )
        connection.commit()
        connection.close()

        usage_id, charge_type = builder._reserve_usage("original", "198.51.100.1")
        self.assertEqual(charge_type, "free")

        with self.assertRaises(HTTPException) as error:
            builder._reserve_usage("variant", "198.51.100.2")
        self.assertEqual(error.exception.status_code, 402)

        # A failed (refunded) free generation releases the claim again.
        builder._finish_usage(usage_id, refund=True)
        _, charge_type = builder._reserve_usage("variant", "198.51.100.2")
        self.assertEqual(charge_type, "free")

    def test_free_generations_are_capped_per_ip(self):
        connection = builder._connect()
        for index in range(5):
            connection.execute(
                "INSERT INTO builder_accounts (id, email, created_at) VALUES (?, ?, ?)",
                (f"free-{index}", f"free-{index}@example.test", int(time.time())),
            )
        connection.commit()
        connection.close()

        for index in range(3):
            _, charge_type = builder._reserve_usage(f"free-{index}", "203.0.113.9")
            self.assertEqual(charge_type, "free")
        with self.assertRaises(HTTPException) as error:
            builder._reserve_usage("free-3", "203.0.113.9")
        self.assertEqual(error.exception.status_code, 429)
        _, charge_type = builder._reserve_usage("free-4", "198.51.100.7")
        self.assertEqual(charge_type, "free")

    def _rewrite(self, answer, credits, texts=("Kop", "Bel [telefoonnummer]")):
        app = FastAPI()
        app.include_router(builder.router, prefix="/api/builder")

        class FakeCompletions:
            async def create(self, **_kwargs):
                return SimpleNamespace(
                    choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(answer)))]
                )

        app.state.openai_client = SimpleNamespace(chat=SimpleNamespace(completions=FakeCompletions()))
        connection = builder._connect()
        connection.execute("UPDATE builder_accounts SET credits = ? WHERE id = 'account-1'", (credits,))
        connection.execute(
            "INSERT OR REPLACE INTO builder_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)",
            (builder._hash("rewrite-session"), "account-1", int(time.time()) + 3600),
        )
        connection.commit()
        connection.close()
        with TestClient(app) as client:
            client.cookies.set(builder.SESSION_COOKIE, "rewrite-session")
            response = client.post(
                "/api/builder/rewrite",
                json={"texts": list(texts), "instruction": "Maak het korter", "industry": "Bakker"},
            )
        connection = builder._connect()
        row = connection.execute("SELECT credits, free_used FROM builder_accounts WHERE id = 'account-1'").fetchone()
        connection.close()
        return response, row["credits"], row["free_used"]

    def test_rewrite_costs_one_credit_and_never_the_free_request(self):
        good = {"teksten": {"1": "Nieuwe kop", "2": "Bel [telefoonnummer]"}}
        response, credits, free_used = self._rewrite(good, 2)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["texts"], ["Nieuwe kop", "Bel [telefoonnummer]"])
        self.assertEqual((credits, free_used), (1, 0))

        response, credits, free_used = self._rewrite(good, 0)
        self.assertEqual(response.status_code, 402)
        self.assertEqual((credits, free_used), (0, 0))

    def test_failed_rewrite_is_refunded_and_large_input_refused(self):
        for bad in ({"teksten": {"1": "Alleen de kop"}}, {"teksten": ["x"]}, {}):
            response, credits, _ = self._rewrite(bad, 3)
            self.assertEqual(response.status_code, 502)
            self.assertEqual(credits, 3)
        response, credits, _ = self._rewrite({}, 3, texts=["x" * 2000] * 7)
        self.assertEqual(response.status_code, 422)
        self.assertEqual(credits, 3)

    def test_checkout_fails_closed_when_mollie_is_not_configured(self):
        app = FastAPI()
        app.include_router(builder.router, prefix="/api/builder")
        session_token = "test-session-token"
        connection = builder._connect()
        connection.execute(
            "INSERT INTO builder_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)",
            (builder._hash(session_token), "account-1", int(time.time()) + 3600),
        )
        connection.commit()
        connection.close()

        with (
            TestClient(app) as client,
            patch.dict(
                os.environ,
                {
                    "MOLLIE_MODE": "test",
                    "MOLLIE_API_KEY": "",
                    "BUILDER_WEBHOOK_URL": "https://fajaede.eu/api/builder/payments/webhook",
                    "BUILDER_PUBLIC_URL": "https://fajaede.eu",
                },
            ),
        ):
            client.cookies.set(builder.SESSION_COOKIE, session_token)
            without_consent = client.post("/api/builder/checkout")
            partial_consent = client.post(
                "/api/builder/checkout",
                json={"accept_terms": True, "waive_withdrawal": False},
            )
            response = client.post(
                "/api/builder/checkout",
                json={"accept_terms": True, "waive_withdrawal": True},
            )
        self.assertEqual(without_consent.status_code, 400)
        self.assertEqual(partial_consent.status_code, 400)
        self.assertEqual(response.status_code, 503)
        self.assertIn("Mollie", response.json()["detail"])

    def test_paid_mollie_webhook_grants_credits_once(self):
        order_id = "order-1"
        connection = builder._connect()
        connection.execute(
            """
            INSERT INTO builder_payments
                (order_id, account_id, credits, amount, mode, status, created_at)
            VALUES (?, ?, 10, '5.00', 'test', 'open', ?)
            """,
            (order_id, "account-1", int(time.time())),
        )
        connection.commit()
        connection.close()

        payment_data = {
            "id": "tr_test123",
            "mode": "test",
            "status": "paid",
            "amount": {"currency": "EUR", "value": "5.00"},
            "metadata": {
                "builder_order": order_id,
                "account_id": "account-1",
                "credits": 10,
            },
        }

        class FakePaymentResponse:
            def raise_for_status(self):
                return None

            def json(self):
                return payment_data

        class FakeMollieClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def get(self, *_args, **_kwargs):
                return FakePaymentResponse()

        class FakeRequest:
            async def body(self):
                return b"id=tr_test123"

        request = FakeRequest()
        with (
            patch.object(builder, "_mollie_config", return_value=("test", "test_key")),
            patch.object(builder.httpx, "AsyncClient", FakeMollieClient),
            patch.object(builder, "send_email") as send_email_mock,
        ):
            asyncio.run(builder.mollie_webhook(request))
            asyncio.run(builder.mollie_webhook(request))

        # Exactly one purchase confirmation, recording the withdrawal waiver.
        self.assertEqual(send_email_mock.call_count, 1)
        self.assertEqual(send_email_mock.call_args.args[1], "builder@example.test")
        self.assertIn("herroepingsrecht", send_email_mock.call_args.args[2])

        connection = builder._connect()
        credit_balance = connection.execute(
            "SELECT credits FROM builder_accounts WHERE id = ?",
            ("account-1",),
        ).fetchone()["credits"]
        connection.close()
        self.assertEqual(credit_balance, 10)

    def _generate(self, payload, **changes):
        seen = {}

        class FakeCompletions:
            async def create(self, **kwargs):
                seen.update(kwargs)
                message = SimpleNamespace(content=json.dumps(sample_content(**changes)))
                return SimpleNamespace(choices=[SimpleNamespace(message=message)])

        client = SimpleNamespace(chat=SimpleNamespace(completions=FakeCompletions()))
        base = {"site_type": "general_business", "industry": "Ambacht", "design": "licht", "style": "",
                "description": "Wij zijn Huize Jansen uit Utrecht."}
        return asyncio.run(WebsiteGeneratorService().generate_website({**base, **payload}, client)), seen

    def test_model_returns_texts_and_template_builds_the_page(self):
        result, request = self._generate({})
        self.assertEqual(request["response_format"]["type"], "json_schema")
        self.assertEqual(request["model"], DEFAULT_MODEL)
        self.assertLessEqual(request["max_completion_tokens"], 16000)
        html = result["html"]
        self.assertTrue(html.startswith("<!DOCTYPE html>"))
        self.assertIn('<h1>Elke dag vers <span class="grad">brood</span></h1>', html)
        self.assertEqual(html.count("<h1"), 1)
        self.assertIn("--light:1", html)
        self.assertEqual(result["site_brief"]["keywords"], ["bakker"])
        # every menu link has a target
        ids = set(re.findall(r'\bid="([^"]+)"', html))
        self.assertEqual({link for link in re.findall(r'href="#([^"]+)"', html)} - ids, set())

    def test_texts_can_not_become_html(self):
        attack = '</title></style><script>alert(1)</script><img src=x onerror="alert(1)">'
        changes = {key: attack for key, value in sample_content().items() if isinstance(value, str) and key != "accent"}
        changes["vragen"] = [{"vraag": attack, "antwoord": attack}]
        for design in ("licht", "modern"):
            result, _ = self._generate({"design": design, "description": f"Een bakker. {attack}"}, **changes)
            html = result["html"]
            self.assertEqual(re.findall(r"<script\b[^>]*>", html), ['<script type="application/ld+json">'])
            self.assertNotIn("<img src=x", html)
            self.assertEqual(html.count("</style>"), 1)
            data = json.loads(re.search(r"ld\+json\">(.*?)</script>", html, re.S).group(1))
            self.assertEqual(data["name"], attack)

    def test_invented_contact_details_and_policies_are_removed(self):
        invented = {
            "telefoon": "030 123 45 67", "email": "info@verzonnen.example", "adres": "Dorpsstraat 1", "postcode": "3511 AA",
            "openingstijden": [{"dag": "Maandag", "tijd": "9:00 - 17:00"}],
            "vragen": [
                {"vraag": "Kan ik ruilen?", "antwoord": "Binnen 14 dagen."},
                {"vraag": "Wanneer bent u er?", "antwoord": "Dagelijks geopend."},
                {"vraag": "Bakt u zelf?", "antwoord": "Ja."},
                {"vraag": "Ook voor een bruiloft?", "antwoord": "Een ideale taart."},
            ],
        }
        html = self._generate({}, **invented)[0]["html"]
        for text in ("030 123", "verzonnen", "Dorpsstraat", "3511", "9:00", "14 dagen", "Dagelijks"):
            self.assertNotIn(text, html)
        for field in ("[telefoonnummer]", "[e-mailadres]", "[straat en huisnummer]", "[postcode]"):
            self.assertIn(field, html)
        self.assertIn("Bakt u zelf?", html)
        self.assertIn("Ook voor een bruiloft?", html)

    def test_given_contact_details_are_used(self):
        result, _ = self._generate(
            {"description": "Huize Jansen, Dorpsstraat 12, 3511 AB Utrecht. Bel +31 (0)30 123 45 67 of mail "
                            "brood@jansen.example. Open ma-za 8.00-17.00. Ruilen kan niet."},
            adres="Dorpsstraat 12", postcode="3511 AB", openingstijden=[{"dag": "Ma t/m za", "tijd": "8.00 - 17.00"}],
        )
        html = result["html"]
        self.assertIn('href="tel:+31301234567"', html)
        self.assertIn('href="mailto:brood@jansen.example"', html)
        self.assertIn("Dorpsstraat 12, 3511 AB Utrecht", html)
        self.assertIn("8.00 - 17.00", html)
        self.assertNotIn("[", html[html.index("<body>"):])
        self.assertEqual(len(result["validation_report"]["warnings"]), 2)

    def test_prices_only_when_given_except_for_food(self):
        self.assertNotIn('id="prijzen"', self._generate({})[0]["html"])
        html = self._generate({"description": "Knippen kost € 25 in onze zaak in Utrecht."})[0]["html"]
        self.assertIn('id="prijzen"', html)
        self.assertNotIn("Voorbeeldprijzen", html)
        html = self._generate({"site_type": "restaurant"})[0]["html"]
        self.assertIn("Voorbeeldprijzen", html)
        self.assertIn('<span class="label">V</span>', html)

    def test_photos_follow_the_trade(self):
        cases = {
            ("general_business", "Fietsenmaker", "Reparatie."): "1485965120184",
            ("general_business", "Automatisering", "Software voor bedrijven."): "1522071820081",
            ("webshop", "Winkel", "Dameskleding in Breda."): "1441984904996",
            ("portfolio", "Fotograaf", "Bruiloften in Maastricht."): "1516035069371",
            ("restaurant", "Fietscafe", "Koffie voor fietsers."): "1517248135467",
        }
        for (site_type, industry, description), photo in cases.items():
            html = self._generate({"site_type": site_type, "industry": industry, "description": description})[0]["html"]
            self.assertIn(f"photo-{photo}", html[html.index('<section class="hero'):html.index("</section>")], industry)
        for _, photos in TRADE_PHOTOS:
            self.assertEqual(len(photos), 3)

    def test_moderne_is_not_fashion(self):
        payload = {"site_type": "general_business", "industry": "Coaching", "description": "Moderne en betaalbare hulp."}
        self.assertEqual(_photo_category(payload), "business")

    def test_incomplete_texts_are_refused(self):
        for changes in ({"aanbod": []}, {"hero_kop": " "}, {"accent": "neon"}):
            with self.assertRaises((RuntimeError, ValueError)):
                self._generate({}, **changes)

    def test_every_sector_renders_in_both_designs(self):
        sites = {"restaurant": "food", "law_firm": "legal", "medical": "medical", "webshop": "shop",
                 "portfolio": "creative", "general_business": "business"}
        self.assertEqual(set(sites.values()), set(PHOTO_LIBRARY))
        for site_type, category in sites.items():
            template = load_template(category)
            self.assertIn(template["accent"], ACCENTS)
            self.assertIn(template["font"], FONTS)
            for design in ("licht", "modern"):
                html = self._generate({"site_type": site_type, "industry": "Zaak", "design": design})[0]["html"]
                self.assertIn(template["schema_type"], html)
                self.assertIn(f'--accent:{ACCENTS[template["accent"]][0]}', html)
                self.assertEqual("--light:1" in html, design == "licht")

    def test_schema_icons_and_headline(self):
        schema = content_schema()["json_schema"]["schema"]
        self.assertEqual(set(schema["required"]), set(SiteContent.model_fields))
        self.assertEqual(set(schema["$defs"]["Card"]["properties"]["icoon"]["enum"]), set(ICONS))
        self.assertEqual(_headline("Welkom"), "Welkom")
        self.assertEqual(_headline("Duurzame mode voor jou"), 'Duurzame mode <span class="grad">voor jou</span>')

    def test_fallback_model_when_the_key_has_no_access(self):
        used = []

        class FakeCompletions:
            async def create(self, **kwargs):
                used.append(kwargs["model"])
                if kwargs["model"] == DEFAULT_MODEL:
                    response = httpx.Response(403, request=httpx.Request("POST", "https://api.openai.com"))
                    raise openai.PermissionDeniedError("no access", response=response, body=None)
                message = SimpleNamespace(content=json.dumps({"teksten": {"1": "Nieuw"}}))
                return SimpleNamespace(choices=[SimpleNamespace(message=message)])

        client = SimpleNamespace(chat=SimpleNamespace(completions=FakeCompletions()))
        texts = asyncio.run(WebsiteGeneratorService().rewrite_texts(["Oud"], "anders", "Bakker", client))
        self.assertEqual(texts, ["Nieuw"])
        self.assertEqual(used, [DEFAULT_MODEL, FALLBACK_MODEL])

    def test_newer_models_get_other_options(self):
        self.assertIn("temperature", model_options("gpt-4o-2024-08-06", 100, 0.6))
        self.assertEqual(
            model_options("gpt-6-luna", 100, 0.6), {"model": "gpt-6-luna", "max_completion_tokens": 200}
        )
        self.assertEqual(model_options("gpt-6-luna", 100, effort="none")["reasoning_effort"], "none")
        self.assertNotIn("reasoning_effort", model_options("gpt-4o-mini", 100, effort="none"))

    def test_website_request_design_choice(self):
        base = {"industry": "Bakker", "description": "Een lokale ambachtelijke bakkerij."}
        self.assertEqual(builder.WebsiteRequest(**base).design, "licht")
        self.assertEqual(builder.WebsiteRequest(**base).style, "")
        self.assertEqual(builder.WebsiteRequest(**base, design="modern").design, "modern")
        with self.assertRaises(ValueError):
            builder.WebsiteRequest(**base, design="neon")

    def test_photo_category_follows_site_type_and_keywords(self):
        self.assertEqual(_photo_category({"site_type": "restaurant"}), "food")
        self.assertEqual(
            _photo_category({"site_type": "general_business", "industry": "horeca"}),
            "food",
        )
        self.assertEqual(
            _photo_category({"site_type": "general_business", "industry": "IT-advies"}),
            "business",
        )


if __name__ == "__main__":
    unittest.main()
