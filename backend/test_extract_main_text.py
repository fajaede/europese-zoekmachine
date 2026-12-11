import unittest

from bs4 import BeautifulSoup

from backend.main import extract_main_text

FILLER = " ".join(f"woord{i}" for i in range(120))


def extract(html: str) -> str:
    return extract_main_text(BeautifulSoup(html, "html.parser"))


class ExtractMainTextTests(unittest.TestCase):
    def test_prefers_article_and_drops_semantic_chrome(self):
        text = extract(
            f"""<html><body>
            <header>Logo Home Nieuws</header>
            <nav>Menu Sport Economie</nav>
            <article><h1>Waterstof</h1><p>{FILLER}</p></article>
            <footer>Contact Privacy</footer>
            </body></html>"""
        )
        self.assertTrue(text.startswith("Waterstof"))
        for chrome in ("Logo", "Menu Sport", "Contact Privacy"):
            self.assertNotIn(chrome, text)

    def test_drops_chrome_marked_only_by_class(self):
        # Overview page without main/article: the crawler falls back to <body>.
        text = extract(
            f"""<html><body class="category">
            <div class="header-placeholder">
              <div class="mobile-header-background-overlay hidden-menu-item">
                <div class="aria-label">Close sub menu</div>
              </div>
            </div>
            <div id="cookie-consent">Wij gebruiken cookies</div>
            <div class="teasers"><p>Waterstoflek op de Maasvlakte {FILLER}</p></div>
            </body></html>"""
        )
        self.assertTrue(text.startswith("Waterstoflek op de Maasvlakte"))
        self.assertNotIn("sub menu", text)
        self.assertNotIn("cookies", text)

    def test_keeps_wrapper_that_holds_most_of_the_page(self):
        text = extract(
            f"""<html><body>
            <div class="layout-with-header"><p>Hoofdtekst {FILLER}</p></div>
            <div class="share-buttons">Deel via mail</div>
            </body></html>"""
        )
        self.assertIn("Hoofdtekst", text)
        self.assertNotIn("Deel via mail", text)

    def test_keeps_wrapper_around_main(self):
        text = extract(
            f"""<html><body><div class="site-header-wrap">
            <main><p>Inhoud {FILLER}</p></main>
            </div></body></html>"""
        )
        self.assertIn("Inhoud", text)

    def test_drops_hidden_and_screen_reader_text(self):
        text = extract(
            f"""<html><body><main>
            <span class="sr-only">Ga naar inhoud</span>
            <div aria-hidden="true">Decoratie</div>
            <div hidden>Verborgen</div>
            <div style="display: none">Onzichtbaar</div>
            <p>Zichtbaar {FILLER}</p>
            </main></body></html>"""
        )
        self.assertTrue(text.startswith("Zichtbaar"))
        for hidden in ("Ga naar inhoud", "Decoratie", "Verborgen", "Onzichtbaar"):
            self.assertNotIn(hidden, text)

    def test_thin_page_falls_back_to_first_candidate(self):
        text = extract("<html><body><article>Kort bericht</article></body></html>")
        self.assertEqual(text, "Kort bericht")

    def test_leaves_callers_soup_intact(self):
        soup = BeautifulSoup(
            '<html><body><nav>Menu</nav><script type="application/ld+json">{}</script>'
            f"<main>{FILLER}</main></body></html>",
            "html.parser",
        )
        extract_main_text(soup)
        self.assertIsNotNone(soup.find("nav"))
        self.assertIsNotNone(soup.find("script", type="application/ld+json"))


if __name__ == "__main__":
    unittest.main()
