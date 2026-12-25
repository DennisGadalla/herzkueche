"""Behobene Fehler und bewusst Entferntes, das nicht zurückkommen soll."""
import unittest

from site_pages import PAGES, for_pages, read


class RegressionTests(unittest.TestCase):
    def test_header_height_has_no_measure_write_feedback_loop(self):
        for token in ("ResizeObserver", "syncHeaderHeight", 'setProperty("--header-h"'):
            self.assertNotIn(token, read("assets/js/site.js"))

    @for_pages(*PAGES)
    def test_cancelled_event_stays_removed(self, doc):
        """Das Dinner im Januar 2027 wurde von der Seite genommen; Supperclubs als Angebot bleiben."""
        for token in ("supperclub-2027-01-16", "Supperclub Dinner", "16. Januar 2027", "109 €", "event-poster",
                      "poster-dialog", "data-event", '"Event"', "assets/events/", "img/events/"):
            self.assertNotIn(token, doc.html)

    def test_cancelled_event_is_absent_from_the_script(self):
        for token in ("supperclub-2027-01-16", "Supperclub Dinner", "EventLifecycle", "16.01.2027", "data-event"):
            self.assertNotIn(token, read("assets/js/site.js"))

    def test_gallery_descriptions_use_real_umlauts(self):
        for transliterated in ("fuer", "Kueche", "Menues", "Eindruecke", "Vielfaeltige", "Anlaesse"):
            self.assertNotIn(transliterated, read("assets/img/galeries/galleries.json"))


if __name__ == "__main__":
    unittest.main()
