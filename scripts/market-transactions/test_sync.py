import json
import tempfile
import unittest
from copy import deepcopy
from datetime import date
from pathlib import Path

from collect import ROSTER, date_window, months_between, estate_match, parse_page
from reconcile import reconcile


class RegistrationSyncTests(unittest.TestCase):
    def test_street_aliases(self):
        estates = {e["slug"]: e for e in ROSTER}
        self.assertTrue(estate_match(estates["napa"], "屯門 掃管笏路88號"))
        self.assertFalse(estate_match(estates["napa"], "名賢居"))
        self.assertFalse(estate_match(estates["oma-by-the-sea"], "青山公路168號大欖段"))
        self.assertFalse(estate_match(estates["long-beach-gardens"], "海韻花園"))

    def test_filtered_empty_page_in_new_year(self):
        estate = next(e for e in ROSTER if e["slug"] == "hoi-wan-toi")
        html = """<html><input name=bname value="海韻臺"><select name=dcode><option selected value=NTW>荃灣</option></select><select name=year><option selected value=2027>本年度</option></select><table><tr><td><input name=allbox>登記日期 詳細內容</td></tr><tr><td class=stdPrevNext>首頁 <b>1</b> 尾頁</td></tr></table></html>"""
        self.assertEqual(parse_page(html.encode(), estate, 2027, 1), ([2027], 1, []))
        for bad in [
            html.replace("尾頁", ""),
            html.replace('value="海韻臺"', 'value=""'),
            html.replace("value=2027", "value=2026"),
        ]:
            with self.assertRaises(ValueError):
                parse_page(bad.encode(), estate, 2027, 1)

    def test_incremental_boundaries(self):
        self.assertEqual(
            str(date_window({"registrationThrough": "2026-11-19"})), "2026-11-20"
        )
        self.assertEqual(
            str(date_window({"registrationThrough": "2026-11-26"})), "2026-11-26"
        )
        self.assertEqual(
            months_between(date(2026, 12, 30), date(2027, 1, 3)), ["2026-12", "2027-01"]
        )

    def test_replay_and_missing_month(self):
        repo = Path(__file__).resolve().parents[2]
        doc = json.loads(
            (
                repo
                / "src/content/fixtures/market-transactions-62-estates-20261123.json"
            ).read_text("utf-8")
        )
        months = ["2026-11", "2026-12"]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            index = {
                "start": "2026-11-20",
                "end": "2026-12-04",
                "months": months,
                "lists": {e["slug"]: {m: [] for m in months} for e in ROSTER},
            }
            (root / "index.json").write_text(json.dumps(index))
            with self.assertRaises(FileNotFoundError):
                reconcile(root, deepcopy(doc))
            (root / "complete.json").write_text(
                json.dumps(
                    {"at": "2026-12-04T02:20:00+08:00", "estates": 62, "details": 0}
                )
            )
            reconcile(root, deepcopy(doc))
            fresh = json.loads((root / "snapshot.json").read_bytes())
            self.assertEqual(fresh, doc)
            index["lists"]["bellagio"].pop("2026-12")
            (root / "index.json").write_text(json.dumps(index))
            with self.assertRaisesRegex(ValueError, "incomplete month coverage"):
                reconcile(root, deepcopy(doc))


if __name__ == "__main__":
    unittest.main()
