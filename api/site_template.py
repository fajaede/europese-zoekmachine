"""Fixed website templates: the AI supplies only texts, this module builds the page.

Every sector has one file in api/builder_templates/ (sections, photos, menu names, form) and
every design one stylesheet in api/builder_styles/. All texts are escaped here, so nothing the
model or the customer writes can become HTML, CSS or a script.
"""

import json
import re
from functools import lru_cache
from html import escape
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote

from pydantic import BaseModel, ConfigDict

ROOT = Path(__file__).resolve().parent
TEMPLATE_DIR = ROOT / "builder_templates"
STYLE_DIR = ROOT / "builder_styles"
DESIGNS = ("licht", "modern")

# name: (accent, second accent on dark, dark shade on light). White text on the accent and on the
# dark shade is >= 4.5:1; the accent is >= 3:1 on the dark background.
ACCENTS: dict[str, tuple[str, str, str]] = {
    "blauw": ("#2f5bd3", "#7dd3fc", "#1e3a8a"),
    "petrol": ("#0f766e", "#5eead4", "#134e4a"),
    "groen": ("#15803d", "#86efac", "#14532d"),
    "oranje": ("#c2410c", "#fbbf24", "#7c2d12"),
    "rood": ("#c81e1e", "#fca5a5", "#7f1d1d"),
    "roze": ("#be185d", "#f9a8d4", "#831843"),
    "paars": ("#6a4cf5", "#22c3ee", "#3b2a9e"),
}
FONTS = {"serif": 'Georgia,"Times New Roman",serif', "sans": "var(--font)"}

ICONS: dict[str, str] = {
    "ster": '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z"/>',
    "klok": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    "schild": '<path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z"/><path d="m9 12 2 2 4-4"/>',
    "hart": '<path d="M12 20S4 15 4 9a4 4 0 0 1 8-1.5A4 4 0 0 1 20 9c0 6-8 11-8 11z"/>',
    "locatie": '<path d="M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    "gereedschap": '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>',
    "bezorging": '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
    "mensen": '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2 .8 3 2.8 3 5.5"/>',
    "blad": '<path d="M5 19c0-9 5-14 15-14 0 10-5 15-13 14zM5 21c1-5 4-8 8-10"/>',
    "gesprek": '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
    "document": '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
    "weegschaal": '<path d="M12 4v16M8 20h8M5 7h14M5 7l-3 7h6zM19 7l-3 7h6z"/>',
    "laptop": '<path d="M5 5h14v10H5zM2 19h20"/>',
    "penseel": '<path d="M20 4 10 14M10 14c-3 0-4 2-4 4 0 1-1 2-2 2 4 1 8 0 8-4z"/>',
    "foto": '<path d="M4 7h4l1.5-2h5L16 7h4v12H4z"/><circle cx="12" cy="13" r="3.5"/>',
    "tas": '<path d="M5 8h14l1 12H4zM9 8V6a3 3 0 0 1 6 0v2"/>',
    "euro": '<path d="M18 6.5A7 7 0 1 0 18 17.5M4 10.5h9M4 13.5h9"/>',
    "kalender": '<path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"/>',
    "bestek": '<path d="M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-3 1-4 4-4 7v3h4"/>',
    "koffie": '<path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M12 3v3"/>',
}


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


IconName = Literal[
    "ster", "klok", "schild", "hart", "locatie", "gereedschap", "bezorging", "mensen", "blad", "gesprek",
    "document", "weegschaal", "laptop", "penseel", "foto", "tas", "euro", "kalender", "bestek", "koffie",
]
AccentName = Literal["branche", "blauw", "petrol", "groen", "oranje", "rood", "roze", "paars"]


class Card(_Strict):
    titel: str
    tekst: str
    icoon: IconName


class Step(_Strict):
    titel: str
    tekst: str


class PriceItem(_Strict):
    naam: str
    prijs: str
    tekst: str
    labels: list[str]
    allergenen: str


class PriceGroup(_Strict):
    naam: str
    items: list[PriceItem]


class Question(_Strict):
    vraag: str
    antwoord: str


class Extra(_Strict):
    titel: str
    alineas: list[str]
    punten: list[str]


class Hours(_Strict):
    dag: str
    tijd: str


class SiteContent(_Strict):
    """All texts of one website; the JSON schema that the model must fill."""

    bedrijfsnaam: str
    plaats: str
    accent: AccentName
    google_titel: str
    google_omschrijving: str
    hero_bovenkop: str
    hero_kop: str
    hero_tekst: str
    voordelen: list[Card]
    aanbod_kop: str
    aanbod_tekst: str
    aanbod: list[Card]
    stappen_kop: str
    stappen: list[Step]
    prijzen_kop: str
    prijzen_tekst: str
    prijzen: list[PriceGroup]
    galerij_kop: str
    galerij_onderschriften: list[str]
    over_kop: str
    over_alineas: list[str]
    over_punten: list[str]
    extra: list[Extra]
    vragen: list[Question]
    contact_kop: str
    contact_tekst: str
    slot_kop: str
    slot_tekst: str
    adres: str
    postcode: str
    telefoon: str
    email: str
    openingstijden: list[Hours]
    doelgroep: str
    zoekwoorden: list[str]
    kernboodschap: str


def content_schema() -> dict[str, Any]:
    """The response format that forces the model to return exactly these fields."""
    return {
        "type": "json_schema",
        "json_schema": {"name": "website_teksten", "strict": True, "schema": SiteContent.model_json_schema()},
    }


@lru_cache(maxsize=None)
def load_template(category: str) -> dict[str, Any]:
    """The sector file, e.g. builder_templates/food.json."""
    return json.loads((TEMPLATE_DIR / f"{category}.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=None)
def _css(design: str) -> str:
    names = ["modern", "licht", "blokken"] if design == "licht" else ["modern", "blokken"]
    return "".join((STYLE_DIR / f"{name}.css").read_text(encoding="utf-8") for name in names)


def e(text: str) -> str:
    """Escape one text for HTML; also for attributes."""
    return escape(" ".join(str(text).split()), quote=True)


# Policies that a page must not promise when the customer did not mention them.
POLICY_WORDS = (
    "ruilen", "omruil", "retour", "betaalm", "betaalw", "betalen", "creditcard", "bancontact", "aanbetal",
    "levertijd", "geleverd", "verzend", "bezorgkosten", "annuleer", "annuler", "parkeer", "garantie", "vergoed",
)


def _digits(text: str) -> str:
    return re.sub(r"\D", "", text)


def keep_only_given_facts(content: SiteContent, source: str) -> SiteContent:
    """Replace contact details that the customer did not give by fill-in fields.

    The prompt forbids inventing them; this makes sure of it.
    """
    lowered = source.lower()
    source_digits = _digits(source)
    updates: dict[str, Any] = {}

    phone = re.search(r"(?<![\d€])(?:\+|00?)[1-9](?:[ ./()-]{0,2}\d){7,11}(?!\d)", source)
    updates["telefoon"] = phone.group(0) if phone else "[telefoonnummer]"
    email = re.search(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+", source)
    updates["email"] = email.group(0) if email else "[e-mailadres]"
    street = re.sub(r"[^\w ]", "", content.adres).lower().split()
    number = _digits(content.adres)
    if not street or street[0] not in lowered or not number or number not in source_digits:
        updates["adres"] = "[straat en huisnummer]"
    postcode = re.search(r"\b\d{4,5}(?: ?[A-Z]{2}\b)?", content.postcode)
    given = postcode is not None and _digits(postcode.group(0)) in source_digits
    updates["postcode"] = postcode.group(0) if given else "[postcode]"
    for field in ("bedrijfsnaam", "plaats"):
        value = getattr(content, field).strip().lower()
        if not value or value not in lowered:
            updates[field] = f"[{field}]"

    has_times = re.search(r"\d{1,2}[:.]\d{2}|\d{1,2} ?uur|\d{1,2} ?(?:-|–|tot) ?\d{1,2}", lowered)
    hours = [row for row in content.openingstijden if row.dag.strip() and row.tijd.strip()]
    if not hours or not has_times:
        hours = [
            Hours(dag="Maandag t/m vrijdag", tijd="[openingstijden doordeweeks]"),
            Hours(dag="Zaterdag", tijd="[openingstijden zaterdag]"),
            Hours(dag="Zondag", tijd="[openingstijden zondag]"),
        ]
    updates["openingstijden"] = hours[:7]

    # "jarenlange ervaring" is the model's favourite invention
    if not re.search(r"jaren|\d+ jaar|sinds", lowered):
        updates["over_alineas"] = [
            " ".join(part for part in re.split(r"(?<=[.!?]) ", text) if "jarenlang" not in part.lower())
            for text in content.over_alineas
        ]

    forbidden = [word for word in POLICY_WORDS if word not in lowered]
    if not has_times:
        forbidden += ["openingstijd", "geopend"]
    updates["vragen"] = [
        item for item in content.vragen
        if not any(re.search(rf"\b{word}", f"{item.vraag} {item.antwoord}".lower()) for word in forbidden)
    ]
    return content.model_copy(update=updates)


def _headline(text: str) -> str:
    """The headline with its last word (two when that is short) in the accent colour."""
    words = text.split()
    count = 2 if len(words) > 3 and len(words[-1].strip(".!?")) < 5 else 1
    if len(words) <= count:
        return e(text)
    return f'{e(" ".join(words[:-count]))} <span class="grad">{e(" ".join(words[-count:]))}</span>'


def _phone_href(phone: str) -> str:
    return f"tel:{phone}" if phone.startswith("[") else "tel:" + re.sub(r"[^\d+]", "", phone.replace("(0)", ""))


class _Page:
    """Renders one page; every method returns the HTML of one building block."""

    TARGETS = {
        "offer": "aanbod", "steps": "werkwijze", "prices": "prijzen", "gallery": "galerij",
        "about": "over-ons", "faq": "vragen", "contact": "contact",
    }

    def __init__(self, content: SiteContent, template: dict[str, Any], photos: list[tuple[str, str]],
                 photo_url: str, prices_are_examples: bool):
        self.c = content
        self.t = template
        self.photos = photos
        self.photo_url = photo_url
        self.prices_are_examples = prices_are_examples
        self.map_url = "https://www.google.com/maps/search/?api=1&amp;query=" + quote(
            f"{content.adres} {content.postcode} {content.plaats}", safe=""
        )
        self.blocks = {}
        for name in template["sections"]:
            html = getattr(self, f"_{name}")()
            if html:
                self.blocks[name] = html

    def _img(self, index: int, size: tuple[int, int], css: str = "", lazy: bool = True) -> str:
        photo_id, description = self.photos[index % len(self.photos)]
        width, height = size
        attributes = f' class="{css}"' if css else ""
        loading = 'loading="lazy"' if lazy else 'fetchpriority="high"'
        return (
            f'<img{attributes} src="{escape(self.photo_url.format(id=photo_id, w=width))}" alt="{e(description)}" '
            f'width="{width}" height="{height}" {loading} decoding="async">'
        )

    @staticmethod
    def _icon(name: str) -> str:
        return f'<div class="icon" aria-hidden="true"><svg viewBox="0 0 24 24">{ICONS[name]}</svg></div>'

    @staticmethod
    def _ticks(points: list[str]) -> str:
        items = "".join(f"<li>{e(text)}</li>" for text in points if text.strip())
        return f'<ul class="ticks">{items}</ul>' if items else ""

    @staticmethod
    def _paragraphs(texts: list[str]) -> str:
        return "".join(f"<p>{e(text)}</p>" for text in texts[:3] if text.strip())

    def _section(self, name: str, title: str, inner: str, lead: str = "", center: bool = False) -> str:
        label = self.t["nav"].get(name, "")
        eyebrow = f'<span class="eyebrow">{e(label)}</span>' if label and label != title else ""
        intro = f'<p class="lead">{e(lead)}</p>' if lead.strip() else ""
        return (
            f'<section class="section" id="{self.TARGETS[name]}"><div class="wrap">'
            f'<div class="section-head{" center" if center else ""}">{eyebrow}<h2>{e(title)}</h2>{intro}</div>'
            f"{inner}</div></section>"
        )

    def _hero(self) -> str:
        c = self.c
        second = "prijzen" if self.t["prices"] == "altijd" and "prices" in self.blocks else "aanbod"
        copy = (
            f'<div class="hero-copy"><span class="eyebrow">{e(c.hero_bovenkop)}</span>'
            f'<h1>{_headline(c.hero_kop)}</h1>'
            f'<p class="lead">{e(c.hero_tekst)}</p><div class="hero-actions">'
            f'<a class="btn btn-primary" href="#contact">{e(self.t["knoppen"][0])}</a>'
            f'<a class="btn btn-ghost" href="#{second}">{e(self.t["knoppen"][1])}</a></div></div>'
        )
        if self.t["hero"] == "cover":
            photo = self._img(self.t["hero_photo"], (1600, 1067), css="bg", lazy=False)
            return f'<section class="hero cover">{photo}<div class="wrap">{copy}</div></section>'
        photo = self._img(self.t["hero_photo"], (1200, 900), lazy=False)
        return f'<section class="hero"><div class="wrap">{copy}<div class="frame">{photo}</div></div></section>'

    def _usps(self) -> str:
        cards = "".join(
            f'<article class="card">{self._icon(card.icoon)}<h2 class="h3">{e(card.titel)}</h2><p>{e(card.tekst)}</p></article>'
            for card in self.c.voordelen[:3]
        )
        return f'<section class="section tight"><div class="wrap usps">{cards}</div></section>' if cards else ""

    def _offer(self) -> str:
        cards = []
        for number, card in enumerate(self.c.aanbod[:6]):
            inner = f"{self._icon(card.icoon)}<h3>{e(card.titel)}</h3><p>{e(card.tekst)}</p>"
            if number == 0:
                photo = self._img(self.t["offer_photo"], (900, 506))
                cards.append(f'<article class="card wide reveal"><div>{inner}</div>{photo}</article>')
            else:
                cards.append(f'<article class="card reveal">{inner}</article>')
        return self._section("offer", self.c.aanbod_kop, f'<div class="bento">{"".join(cards)}</div>', self.c.aanbod_tekst)

    def _steps(self) -> str:
        if len(self.c.stappen) < 3:
            return ""
        steps = "".join(
            f'<li class="reveal"><h3>{e(step.titel)}</h3><p>{e(step.tekst)}</p></li>' for step in self.c.stappen[:4]
        )
        return self._section("steps", self.c.stappen_kop, f'<ol class="steps">{steps}</ol>')

    @staticmethod
    def _price_item(item: PriceItem, marks: list[str]) -> str:
        text = f"<p>{e(item.tekst)}</p>" if item.tekst.strip() else ""
        labels = "".join(f'<span class="label">{mark}</span>' for mark in marks)
        allergens = f'<p class="allergens">{e(item.allergenen)}</p>' if item.allergenen.strip() else ""
        return (
            f'<div class="menu-item"><div class="menu-row"><span>{e(item.naam)}</span>'
            f'<span class="price">{e(item.prijs)}</span></div>{text}'
            + (f'<div class="labels">{labels}</div>' if labels else "")
            + f"{allergens}</div>"
        )

    def _prices(self) -> str:
        groups = [group for group in self.c.prijzen[:6] if group.items]
        if not groups:
            return ""
        html, has_labels = [], False
        for group in groups:
            items = ""
            for item in group.items[:8]:
                marks = [mark.strip().upper() for mark in item.labels if mark.strip().upper() in ("V", "VG")]
                has_labels = has_labels or bool(marks)
                items += self._price_item(item, marks)
            html.append(f'<div class="menu-cat reveal"><h3>{e(group.naam)}</h3>{items}</div>')
        notes = ["V = vegetarisch · VG = veganistisch"] if has_labels else []
        if self.prices_are_examples:
            notes.append("Voorbeeldprijzen – pas aan naar uw eigen kaart")
        legend = f'<p class="legend">{" · ".join(notes)}</p>' if notes else ""
        single = " single" if len(groups) == 1 else ""
        inner = f'<div class="menu{single}">{"".join(html)}</div>{legend}'
        return self._section("prices", self.c.prijzen_kop, inner, self.c.prijzen_tekst, center=True)

    def _gallery(self) -> str:
        shots = "".join(
            f'<figure class="shot reveal">{self._img(photo, (800, 600))}<figcaption><b>{e(caption)}</b></figcaption></figure>'
            for photo, caption in zip(self.t["gallery_photos"], self.c.galerij_onderschriften)
        )
        return self._section("gallery", self.c.galerij_kop, f'<div class="gallery">{shots}</div>') if shots else ""

    def _about(self) -> str:
        c = self.c
        photo = self._img(self.t["about_photo"], (900, 675), css="reveal")
        return (
            f'<section class="section" id="over-ons"><div class="wrap split">{photo}<div class="reveal">'
            f'<span class="eyebrow">{e(self.t["nav"]["about"])}</span><h2>{e(c.over_kop)}</h2>'
            f"{self._paragraphs(c.over_alineas)}{self._ticks(c.over_punten[:4])}</div></div></section>"
        )

    def _extra(self) -> str:
        html = ""
        for number, extra in enumerate(self.c.extra[:4], 1):
            inner = self._paragraphs(extra.alineas) + self._ticks(extra.punten[:10])
            if inner and extra.titel.strip():
                html += (
                    f'<section class="section" id="extra-{number}"><div class="wrap"><div class="section-head">'
                    f'<h2>{e(extra.titel)}</h2></div><div class="card">{inner}</div></div></section>'
                )
        return html

    def _faq(self) -> str:
        items = "".join(
            f"<details><summary>{e(item.vraag)}</summary><p>{e(item.antwoord)}</p></details>"
            for item in self.c.vragen[:6]
        )
        return self._section("faq", "Veelgestelde vragen", f'<div class="faq">{items}</div>', center=True) if items else ""

    def _form(self) -> str:
        fields = [("naam", "Naam", "text", "name"), ("telefoon", "Telefoon", "tel", "tel")]
        kind = self.t["form"]
        if kind == "reserveren":
            fields += [
                ("datum", "Datum", "date", "off"),
                ("tijd", "Tijd", "time", "off"),
                ("personen", "Aantal personen", "number", "off"),
            ]
            message, button = "Opmerkingen of allergieën", "Reservering aanvragen"
        else:
            fields.insert(1, ("email", "E-mailadres", "email", "email"))
            message = "Waar kunnen we mee helpen?"
            button = "Offerte aanvragen" if kind == "offerte" else "Bericht versturen"
        html = "".join(
            f'<div class="field"><label for="f-{name}">{label}</label><input id="f-{name}" name="{name}" '
            f'type="{input_type}" autocomplete="{complete}"{" min=1" if input_type == "number" else ""} required></div>'
            for name, label, input_type, complete in fields
        )
        return (
            f'<form method="post" action="#">{html}<div class="field"><label for="f-bericht">{message}</label>'
            '<textarea id="f-bericht" name="bericht"></textarea></div>'
            f'<button class="btn btn-primary" type="submit">{button}</button>'
            '<p class="form-note">Let op: koppel dit formulier nog aan een e-mail- of reserveringsdienst.</p></form>'
        )

    def _contact(self) -> str:
        c = self.c
        hours = "".join(f"<tr><td>{e(row.dag)}</td><td>{e(row.tijd)}</td></tr>" for row in c.openingstijden)
        inner = (
            f'<div class="contact"><div class="card">{self._form()}</div><aside class="card"><h3>Gegevens</h3>'
            f'<ul class="info-list"><li><span>Adres</span><b>{e(c.adres)}, {e(c.postcode)} {e(c.plaats)}</b></li>'
            f'<li><span>Telefoon</span><a href="{e(_phone_href(c.telefoon))}">{e(c.telefoon)}</a></li>'
            f'<li><span>E-mail</span><a href="mailto:{e(c.email)}">{e(c.email)}</a></li></ul>'
            f'<table aria-label="Openingstijden">{hours}</table>'
            f'<p><a class="btn btn-ghost" href="{self.map_url}">Plan uw route</a></p></aside></div>'
        )
        return self._section("contact", c.contact_kop, inner, c.contact_tekst)

    def _cta(self) -> str:
        c = self.c
        return (
            f'<section class="section tight cta-wrap"><div class="wrap"><div class="cta reveal"><h2>{e(c.slot_kop)}</h2>'
            f'<p class="lead">{e(c.slot_tekst)}</p><a class="btn btn-primary" href="#contact">{e(self.t["knoppen"][0])}</a>'
            "</div></div></section>"
        )

    def _links(self) -> str:
        return "".join(
            f'<li><a href="#{self.TARGETS[name]}">{e(label)}</a></li>'
            for name, label in self.t["nav"].items()
            if name in self.blocks
        )

    def body(self) -> str:
        """The complete <body> content."""
        c = self.c
        phone = f'<a href="{e(_phone_href(c.telefoon))}">{e(c.telefoon)}</a>'
        hours = "".join(f"<li>{e(row.dag)}: {e(row.tijd)}</li>" for row in c.openingstijden)
        logo = f'<a class="logo" href="#home"><span class="logo-mark" aria-hidden="true"></span>{e(c.bedrijfsnaam)}</a>'
        # every second section gets a soft background, so blocks are easy to tell apart
        sections, alternate = "", False
        for name, html in self.blocks.items():
            if name in self.TARGETS:
                if alternate:
                    html = html.replace('class="section"', 'class="section alt"', 1)
                alternate = not alternate
            sections += html
        return (
            f'<div class="topbar"><div class="wrap"><span>{e(c.adres)}, {e(c.plaats)}</span>{phone}'
            f'<a href="{self.map_url}">Route</a></div></div>'
            f'<header class="nav"><div class="wrap">{logo}<nav aria-label="Hoofdmenu"><ul>{self._links()}</ul></nav>'
            f'<a class="btn btn-primary" href="#contact">{e(self.t["knoppen"][0])}</a></div></header>'
            f'<main id="home">{self._hero()}{sections}</main>'
            f'<footer><div class="wrap"><div class="footer-grid"><div>{logo}<p>{e(c.kernboodschap)}</p></div>'
            f"<div><h3>Menu</h3><ul>{self._links()}</ul></div>"
            f"<div><h3>Contact</h3><ul><li>{e(c.adres)}</li><li>{e(c.postcode)} {e(c.plaats)}</li>"
            f'<li>{phone}</li><li><a href="mailto:{e(c.email)}">{e(c.email)}</a></li></ul></div>'
            f"<div><h3>Openingstijden</h3><ul>{hours}</ul></div></div>"
            f'<div class="legal"><span>© {e(c.bedrijfsnaam)}</span></div></div></footer>'
        )


def _json_ld(content: SiteContent, schema_type: str, image: str) -> str:
    data = {
        "@context": "https://schema.org",
        "@type": schema_type,
        "name": content.bedrijfsnaam,
        "description": content.google_omschrijving,
        "image": image,
        "telephone": content.telefoon,
        "email": content.email,
        "address": {
            "@type": "PostalAddress",
            "streetAddress": content.adres,
            "postalCode": content.postcode,
            "addressLocality": content.plaats,
        },
    }
    return json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")


def render_site(
    content: SiteContent,
    template: dict[str, Any],
    design: str,
    photos: list[tuple[str, str]],
    photo_url: str,
    prices_are_examples: bool = False,
) -> str:
    """Build the complete HTML document."""
    name = content.accent if content.accent in ACCENTS else template["accent"]
    accent, bright, dark = ACCENTS[name]
    # the builder page recognises exactly this :root for its own accent colour picker
    colors = (
        f":root{{--accent:{accent};--accent-2:{dark};--light:1}}" if design == "licht"
        else f":root{{--accent:{accent};--accent-2:{bright}}}"
    )
    shape = f':root{{--radius:{template["radius"]}px;--head:{FONTS[template["font"]]}}}'
    image = photo_url.format(id=photos[template["hero_photo"] % len(photos)][0], w=1200)
    title, description = e(content.google_titel), e(content.google_omschrijving)
    body = _Page(content, template, photos, photo_url, prices_are_examples).body()
    return (
        '<!DOCTYPE html>\n<html lang="nl"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        f'<title>{title}</title><meta name="description" content="{description}">'
        f'<meta property="og:title" content="{title}"><meta property="og:description" content="{description}">'
        f'<meta property="og:type" content="website"><meta property="og:image" content="{escape(image)}">'
        f"<style>{_css(design)}\n{shape}\n{colors}</style>"
        f'<script type="application/ld+json">{_json_ld(content, template["schema_type"], image)}</script>'
        f"</head><body>{body}</body></html>"
    )
