"""One SEO + local GEO scan of a public page: the page itself, robots.txt and the sitemap, then
seo_geo_audit.audit_seo_geo(). Shared by GET /api/benchmark/seo-geo and the plugin route
/api/plugin/geo-score. Network errors are raised to the caller (httpx / ValueError), which maps them
to HTTP answers.
"""

from __future__ import annotations

import asyncio
import time
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx

from backend.benchmark.rules import RobotsTxt
from backend.seo_geo_audit import SCAN_TOKEN, audit_seo_geo, fetch_public_page


async def scan_page(url: str, *, allowed_domain: str | None = None) -> dict[str, Any]:
    """Audit one page. `allowed_domain` keeps every redirect on that site (plugin scans)."""
    started_at = time.monotonic()
    html, final_url, response_status, html_bytes = await fetch_public_page(url, allowed_domain=allowed_domain)
    page_response_time_ms = round((time.monotonic() - started_at) * 1000)
    site_root = f"{urlsplit(final_url).scheme}://{urlsplit(final_url).netloc}/"

    async def probe(target: str) -> tuple[int | None, str]:
        try:
            content, _, status_code, _ = await fetch_public_page(
                urljoin(site_root, target),
                timeout_seconds=3.0,
                max_bytes=200_000,
                expect_html=False,
                allow_http_errors=True,
                allowed_domain=allowed_domain,
            )
            return status_code, content
        except (httpx.RequestError, ValueError):
            return None, ""

    robots_status, robots_content = await probe("robots.txt")
    robots_allowed = None
    if robots_status is not None and robots_status < 400:
        # RFC 9309 matching ('*' and '$' wildcards); urllib.robotparser gets those wrong.
        robots_allowed = RobotsTxt(robots_content).can_fetch(SCAN_TOKEN, final_url)
    declared_sitemaps = [
        line.split(":", 1)[1].strip()
        for line in robots_content.splitlines()
        if line.lower().startswith("sitemap:") and line.split(":", 1)[1].strip()
    ][:3]
    sitemap_targets = declared_sitemaps or ["sitemap.xml", "sitemap_index.xml", "wp-sitemap.xml"]
    sitemap_results = await asyncio.gather(*(probe(target) for target in sitemap_targets))
    sitemap_match = next(
        (
            (target, result)
            for target, result in zip(sitemap_targets, sitemap_results)
            if result[0] is not None and result[0] < 400
        ),
        None,
    )
    if sitemap_match:
        sitemap_url = urljoin(site_root, sitemap_match[0])
        sitemap_status = sitemap_match[1][0]
        sitemap_content = sitemap_match[1][1]
    else:
        sitemap_match = next(
            (
                (target, result)
                for target, result in zip(sitemap_targets, sitemap_results)
                if result[0] is not None
            ),
            None,
        )
        sitemap_url = urljoin(site_root, sitemap_match[0]) if sitemap_match else None
        sitemap_status = sitemap_match[1][0] if sitemap_match else None
        sitemap_content = sitemap_match[1][1] if sitemap_match else ""
    audit = audit_seo_geo(
        html,
        final_url,
        response_status=response_status,
        response_time_ms=page_response_time_ms,
        robots_status=robots_status,
        sitemap_status=sitemap_status,
        sitemap_url=sitemap_url,
        sitemap_valid=(
            None if sitemap_status is None
            else sitemap_content if sitemap_status < 400
            else False
        ),
        robots_allowed=robots_allowed,
    )
    audit["html_bytes"] = html_bytes
    return audit
