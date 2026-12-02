"""Which audit issues matter: a model learned from the public .nl/.be sites FajaedeBot crawls.

For every crawled site we derive which site-audit issues it has (from the stored pages) and whether it is a
strong site: in the top quarter of Common Crawl authority within its own sector. A logistic regression per
sector (controlled for site size) then tells per issue how much it goes together with being a weaker site.

Only public benchmark data is used: no customer site, no audit result and no personal data. The outcome is a
small JSON file; the site audit uses it to put the issues that matter most for a sector at the top and to
show the evidence ("strong sites in your sector have this on 12% of sites, the others on 31%").

It is correlation, not a guarantee: the audit text says so. An issue only gets an impact when the link is
statistically clear (z >= 3, as many issue/sector pairs are tested at once); otherwise it keeps its normal place.

    python -m backend.benchmark.impact train      # writes the model next to the benchmark database
    python -m backend.benchmark.impact show       # prints the current model
"""

from __future__ import annotations

import json
import math
import os
import sys
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit

from backend.benchmark import authority, rules, store

# Site-audit issue codes that can be derived from the pages FajaedeBot stores.
FEATURES = ["http_error", "missing_title", "duplicate_title", "missing_description", "duplicate_description",
            "missing_h1", "thin_content", "noindex", "canonical_elsewhere", "duplicate_content",
            "no_structured_data", "mobile_language"]
SIZE_BUCKETS = [(10, "10-24"), (25, "25-49"), (50, "50+")]   # sites with 3-9 pages are the baseline
SHARE = 0.2              # a site "has" an issue when it is on at least this share of its pages
MIN_PAGES = 3            # fewer ok pages say too little about a site
STRONG_TOP = 0.25        # strong = top quarter of authority within the sector
MIN_SITES = 1000         # smallest sector that gets its own model (otherwise the model of all sectors)
MIN_STRONG = 100
MIN_Z = 3.0              # an issue gets an impact only when the link is statistically clear; 3, not 2, because
                         # one training tests ~84 issue/sector pairs (at 2, about two would pass by chance)
RIDGE = 1.0
THIN_WORDS = 200
ALL = "_all"


def model_path() -> str:
    return os.getenv("IMPACT_MODEL_PATH", os.path.join(os.path.dirname(os.path.abspath(store.DB_PATH)), "impact_model.json"))


# --- features --------------------------------------------------------------------------------

def _norm(url: str) -> str:
    parts = urlsplit(url or "")
    path = (parts.path or "/").rstrip("/") or "/"
    return f"{(parts.hostname or '').lower().removeprefix('www.')}{path}"


def site_issues(pages: list[dict[str, Any]]) -> dict[str, bool] | None:
    """Which issues a site has, from its stored pages (url, http_status, title, meta_description, h1, word_count,
    language, canonical_url, robots_directive, schema_types, content_hash). None when there are too few pages."""
    ok = [p for p in pages if p.get("http_status") and p["http_status"] < 400]
    if len(ok) < MIN_PAGES:
        return None
    counts: dict[str, int] = defaultdict(int)
    groups: dict[str, dict[str, int]] = {"title": defaultdict(int), "description": defaultdict(int), "content": defaultdict(int)}
    for p in ok:
        for key, field in (("title", "title"), ("description", "meta_description"), ("content", "content_hash")):
            value = (p.get(field) or "").strip().lower()
            if value:
                groups[key][value] += 1
    for p in ok:
        noindex = "noindex" in (p.get("robots_directive") or "").lower()
        title = (p.get("title") or "").strip().lower()
        description = (p.get("meta_description") or "").strip().lower()
        content = (p.get("content_hash") or "").strip().lower()
        checks = {
            "missing_title": not title,
            "duplicate_title": bool(title) and groups["title"][title] > 1,
            "missing_description": not description,
            "duplicate_description": bool(description) and groups["description"][description] > 1,
            "missing_h1": not (p.get("h1") or "").strip(),
            "thin_content": (p.get("word_count") or 0) < THIN_WORDS and not noindex,
            "noindex": noindex,
            "canonical_elsewhere": bool(p.get("canonical_url")) and _norm(p["canonical_url"]) != _norm(p.get("url", "")),
            "duplicate_content": bool(content) and groups["content"][content] > 1,
            "no_structured_data": not (p.get("schema_types") or "").strip(),
            "mobile_language": not (p.get("language") or "").strip(),
        }
        for code, hit in checks.items():
            counts[code] += hit
    result = {code: counts[code] / len(ok) >= SHARE for code in FEATURES if code != "http_error"}
    result["http_error"] = (len(pages) - len(ok)) / len(pages) >= SHARE
    result["_pages"] = len(ok)
    return result


def collect(db_path: str | None = None) -> list[dict[str, Any]]:
    """[{domain, category, issues..., _pages}] for every crawled site with enough pages."""
    sites = []
    with store.connect(db_path) as conn:
        domains = {row["id"]: (row["root_domain"], row["category"])
                   for row in conn.execute("SELECT id, root_domain, category FROM domains WHERE index_status='ok'")}
        current, pages = None, []
        rows = conn.execute("SELECT domain_id, url, http_status, title, meta_description, h1, word_count, language,"
                            " canonical_url, robots_directive, schema_types, content_hash FROM pages ORDER BY domain_id")
        for row in rows:
            if row["domain_id"] != current:
                if current in domains and pages:
                    _add_site(sites, domains[current], pages)
                current, pages = row["domain_id"], []
            pages.append(dict(row))
        if current in domains and pages:
            _add_site(sites, domains[current], pages)
    return sites


def _add_site(sites: list[dict[str, Any]], domain: tuple[str, str], pages: list[dict[str, Any]]) -> None:
    issues = site_issues(pages)
    if issues is not None:
        sites.append({"domain": domain[0], "category": domain[1], **issues})


def label_strong(sites: list[dict[str, Any]], scores: dict[str, int | None]) -> None:
    """Marks each site strong when its authority is in the top STRONG_TOP of its sector (unknown authority = 0)."""
    by_category: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for site in sites:
        site["_authority"] = scores.get(site["domain"]) or 0
        by_category[site["category"]].append(site)
    for group in by_category.values():
        ordered = sorted((s["_authority"] for s in group), reverse=True)
        cut = ordered[max(0, math.ceil(len(ordered) * STRONG_TOP) - 1)]
        for site in group:
            site["_strong"] = site["_authority"] > 0 and site["_authority"] >= cut


# --- logistic regression (pure Python; rows are compressed into unique patterns) -------------------

def _row(site: dict[str, Any]) -> tuple[int, ...]:
    pages = site["_pages"]
    return (1, *(int(bool(site[c])) for c in FEATURES), *(int(pages >= low) for low, _ in SIZE_BUCKETS))


def _solve(a: list[list[float]], b: list[float]) -> list[float]:
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(m[r][col]))
        m[col], m[pivot] = m[pivot], m[col]
        if abs(m[col][col]) < 1e-12:
            raise ValueError("singular")
        for r in range(n):
            if r != col:
                f = m[r][col] / m[col][col]
                if f:
                    for c in range(col, n + 1):
                        m[r][c] -= f * m[col][c]
    return [m[i][n] / m[i][i] for i in range(n)]


def fit(sites: list[dict[str, Any]]) -> tuple[list[float], list[float]]:
    """Coefficients and standard errors of P(strong) ~ issues + size (ridge-stabilised IRLS)."""
    patterns: dict[tuple[int, ...], list[int]] = defaultdict(lambda: [0, 0])
    for site in sites:
        cell = patterns[_row(site)]
        cell[0] += 1
        cell[1] += int(site["_strong"])
    k = 1 + len(FEATURES) + len(SIZE_BUCKETS)
    beta = [0.0] * k
    hessian = [[0.0] * k for _ in range(k)]
    for _ in range(50):
        grad = [0.0] * k
        hessian = [[0.0] * k for _ in range(k)]
        for x, (n, y) in patterns.items():
            z = sum(b * xi for b, xi in zip(beta, x))
            p = 1 / (1 + math.exp(-max(-30.0, min(30.0, z))))
            w = n * p * (1 - p)
            for i in range(k):
                if x[i]:
                    grad[i] += (y - n * p)
                    for j in range(k):
                        if x[j]:
                            hessian[i][j] += w
        for i in range(1, k):        # ridge (not on the intercept): no infinite weights for rare patterns
            grad[i] -= RIDGE * beta[i]
            hessian[i][i] += RIDGE
        step = _solve(hessian, grad)
        beta = [b + s for b, s in zip(beta, step)]
        if max(abs(s) for s in step) < 1e-7:
            break
    se = []
    for i in range(k):
        unit = [0.0] * k
        unit[i] = 1.0
        se.append(math.sqrt(max(_solve(hessian, unit)[i], 0.0)))
    return beta, se


def model_for(sites: list[dict[str, Any]]) -> dict[str, Any]:
    beta, se = fit(sites)
    strong = [s for s in sites if s["_strong"]]
    other = [s for s in sites if not s["_strong"]]
    issues = {}
    for i, code in enumerate(FEATURES, start=1):
        z = beta[i] / se[i] if se[i] else 0.0
        clear = z <= -MIN_Z
        issues[code] = {
            "impact": round(100 * (1 - math.exp(beta[i]))) if clear else 0,   # 0-100: how much lower the odds of being strong
            "odds_ratio": round(math.exp(beta[i]), 3),
            "z": round(z, 2),
            "strong_pct": round(100 * sum(bool(s[code]) for s in strong) / len(strong), 1) if strong else None,
            "other_pct": round(100 * sum(bool(s[code]) for s in other) / len(other), 1) if other else None,
        }
    return {"sites": len(sites), "strong": len(strong), "issues": issues}


def train(db_path: str | None = None, authority_path: str | None = None) -> dict[str, Any]:
    sites = collect(db_path)
    scores = {domain: info.get("score") for domain, info in _authority([s["domain"] for s in sites], authority_path).items()}
    label_strong(sites, scores)
    models: dict[str, Any] = {}
    if len(sites) >= MIN_SITES and sum(s["_strong"] for s in sites) >= MIN_STRONG:
        models[ALL] = model_for(sites)
    by_category: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for site in sites:
        by_category[site["category"]].append(site)
    for category, group in sorted(by_category.items()):
        if category != "onbekend" and len(group) >= MIN_SITES and sum(s["_strong"] for s in group) >= MIN_STRONG:
            models[category] = model_for(group)
    release = None
    try:
        with authority.connect(authority_path) as conn:
            release = (authority.meta(conn).get("last_import") or {}).get("release")
    except Exception:  # pylint: disable=broad-exception-caught
        pass
    return {"version": 1, "trained_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
            "authority_release": release, "share": SHARE, "strong_top": STRONG_TOP, "min_z": MIN_Z,
            "sites": len(sites), "models": models}


def _authority(domains: list[str], path: str | None = None) -> dict[str, dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    for start in range(0, len(domains), 900):           # SQLite variable limit
        found.update(authority.lookup(domains[start:start + 900], path))
    return found


def save(model: dict[str, Any], path: str | None = None) -> str:
    path = path or model_path()
    tmp = f"{path}.tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(model, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, path)
    _cache.clear()
    return path


# --- use in the site audit -------------------------------------------------------------------------

_cache: dict[str, tuple[float, dict[str, Any] | None]] = {}


def load(path: str | None = None) -> dict[str, Any] | None:
    path = path or model_path()
    try:
        mtime = os.path.getmtime(path)
    except OSError:
        return None
    cached = _cache.get(path)
    if cached and cached[0] == mtime:
        return cached[1]
    try:
        with open(path, encoding="utf-8") as fh:
            model = json.load(fh)
    except (OSError, ValueError):
        model = None
    _cache[path] = (mtime, model)
    return model


def category_of(domain: str, db_path: str | None = None) -> str | None:
    try:
        with store.connect(db_path) as conn:
            row = conn.execute("SELECT category FROM domains WHERE root_domain=?", (domain,)).fetchone()
    except Exception:  # pylint: disable=broad-exception-caught
        return None
    return row["category"] if row else None


def annotate(report: dict[str, Any], model: dict[str, Any] | None, category: str | None) -> dict[str, Any]:
    """Adds impact and evidence to the report's issues and puts the issues that matter most first within each
    severity. Without a model the report is returned unchanged."""
    if not model or not model.get("models"):
        return report
    models = model["models"]
    key = category if category in models else ALL
    chosen = models.get(key)
    if not chosen:
        return report
    label = rules.CATEGORIES[key].label if key in rules.CATEGORIES else None
    for issue in report.get("issues", []):
        info = chosen["issues"].get(issue["code"])
        if info and info["impact"] > 0:
            issue["impact"] = info["impact"]
            issue["evidence"] = {"strong_pct": info["strong_pct"], "other_pct": info["other_pct"],
                                 "sector": label, "sector_key": key if key != ALL else None, "sites": chosen["sites"]}
    severity = {"kritiek": 0, "belangrijk": 1, "tip": 2}
    # stable sort: issues with the same impact keep the order of the audit's own table
    report["issues"] = sorted(report.get("issues", []), key=lambda i: (severity.get(i["severity"], 3), -i.get("impact", 0)))
    report["impact_model"] = {"trained_at": model.get("trained_at"), "sector": label, "sites": chosen["sites"]}
    return report


def _print(model: dict[str, Any]) -> None:
    print(f"trained {model['trained_at']} on {model['sites']} sites (authority release {model.get('authority_release')})")
    for key, m in model["models"].items():
        print(f"\n== {key}: {m['sites']} sites, {m['strong']} strong")
        print(f"{'issue':24} {'impact':>6} {'odds':>6} {'z':>7} {'strong%':>8} {'other%':>7}")
        for code, info in sorted(m["issues"].items(), key=lambda kv: -kv[1]["impact"]):
            print(f"{code:24} {info['impact']:>6} {info['odds_ratio']:>6} {info['z']:>7} {info['strong_pct']!s:>8} {info['other_pct']!s:>7}")


def main(argv: list[str]) -> int:
    command = argv[1] if len(argv) > 1 else "show"
    if command == "train":
        model = train()
        if not model["models"]:
            print(f"not enough data: {model['sites']} sites with {MIN_PAGES}+ pages (need {MIN_SITES}, {MIN_STRONG} strong)")
            return 1
        print("saved", save(model))
        _print(model)
        return 0
    model = load()
    if not model:
        print("no model yet: run `python -m backend.benchmark.impact train`")
        return 1
    _print(model)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
