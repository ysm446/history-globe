"""scripts/build-events.py の変換の確認。"""

import importlib.util
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "build-events.py"
spec = importlib.util.spec_from_file_location("build_events", SCRIPT)
build_events = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build_events)


def row(item, name, date, prec="11", coord="Point(136.46 35.37)", links="20"):
    return {"item": f"http://www.wikidata.org/entity/{item}", "ja": name, "date": date, "prec": prec, "coord": coord, "links": links}


class BuildEventsTest(unittest.TestCase):
    def test_year_before_common_era_is_shifted_by_one(self):
        self.assertEqual(build_events.parse_year("-0479-08-06T00:00:00Z"), -480)
        self.assertEqual(build_events.parse_year("0000-01-01T00:00:00Z"), 0)
        self.assertEqual(build_events.parse_year("1600-10-21T00:00:00Z"), 1600)

    def test_point_is_lat_lon(self):
        self.assertEqual(build_events.parse_point("Point(136.4616 35.3708)"), (35.371, 136.462))
        self.assertIsNone(build_events.parse_point("Point(200 95)"))
        self.assertIsNone(build_events.parse_point(""))

    def test_name_qualifier_is_dropped(self):
        self.assertEqual(build_events.clean_name("テルモピュライの戦い (紀元前191年)"), "テルモピュライの戦い")
        self.assertEqual(build_events.clean_name("関ヶ原の戦い"), "関ヶ原の戦い")

    def test_one_entry_per_item_sorted_by_year(self):
        events = build_events.build_events(
            [
                row("Q2", "関ヶ原の戦い", "1600-10-21T00:00:00Z"),
                row("Q1", "マラトンの戦い", "-0489-01-01T00:00:00Z", prec="9"),
                row("Q1", "マラトンの戦い", "-0489-09-05T00:00:00Z"),
                row("Q3", "世紀しか分からない戦い", "1200-01-01T00:00:00Z", prec="7"),
                row("Q4", "Q4", "1300-01-01T00:00:00Z"),
                row("Q5", "座標のおかしい戦い", "1300-01-01T00:00:00Z", coord="Point(x y)"),
            ]
        )
        self.assertEqual([event[5] for event in events], ["Q1", "Q2"])
        self.assertEqual(events[0][:4], [-490, 35.37, 136.46, 20])

    def test_wars_need_two_known_participants(self):
        def war(item, name, start, end, participant):
            base = "http://www.wikidata.org/entity/"
            return {"item": base + item, "ja": name, "start": start, "end": end, "links": "30", "participant": base + participant}

        wars = build_events.build_wars(
            [
                war("Q10", "百年戦争", "1337-01-01T00:00:00Z", "1453-01-01T00:00:00Z", "Q1"),
                war("Q10", "百年戦争", "1337-01-01T00:00:00Z", "1453-01-01T00:00:00Z", "Q2"),
                war("Q10", "百年戦争", "1337-01-01T00:00:00Z", "1453-01-01T00:00:00Z", "Q999"),
                war("Q11", "相手の分からない戦争", "1500-01-01T00:00:00Z", "", "Q1"),
                war("Q12", "終わりのない戦争", "-0264-01-01T00:00:00Z", "", "Q1"),
                war("Q12", "終わりのない戦争", "-0264-01-01T00:00:00Z", "", "Q2"),
            ],
            {"Q1", "Q2"},
        )
        self.assertEqual(wars, [[-265, -265, 30, "終わりのない戦争", "Q12", ["Q1", "Q2"]], [1337, 1453, 30, "百年戦争", "Q10", ["Q1", "Q2"]]])


if __name__ == "__main__":
    unittest.main()
