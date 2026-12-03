import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path

from collect import ROSTER, estate_match, parse_page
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

    def test_replay_and_missing_rows(self):
        repo = Path(__file__).resolve().parents[2]
        doc = json.loads(
            next(
                (repo / "src/content/fixtures").glob("market-transactions-62-*.json")
            ).read_text("utf-8")
        )
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            # An offered new year can legitimately contain no rows yet.
            index = {
                "checked": [2027],
                "years": [2026, 2027],
                "lists": {e["slug"]: {"2027": []} for e in ROSTER},
                "fingerprints": {},
            }
            (root / "index.json").write_text(json.dumps(index))
            with self.assertRaises(FileNotFoundError):
                reconcile(root, deepcopy(doc), {})
            (root / "complete.json").write_text(
                json.dumps(
                    {"at": "2027-01-01T08:00:00+08:00", "estates": 62, "full": False}
                )
            )
            reconcile(root, deepcopy(doc), {})
            first = (root / "snapshot.json").read_bytes()
            reconcile(root, json.loads(first), {})
            self.assertEqual(first, (root / "snapshot.json").read_bytes())
            index["checked"] = [2026]
            index["lists"] = {e["slug"]: {"2026": []} for e in ROSTER}
            (root / "index.json").write_text(json.dumps(index))
            with self.assertRaisesRegex(
                ValueError, "previously published registrations missing"
            ):
                reconcile(root, deepcopy(doc), {})


if __name__ == "__main__":
    unittest.main()
