"""scripts/build-invasions.py の、国へのつなぎ方と攻め込んだ国の求め方の確認。"""

import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("build_invasions", ROOT / "scripts" / "build-invasions.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


def square(west: float, south: float, east: float, north: float) -> list:
    return [[[west, south, east, south, east, north, west, north]]]


# 西の国 (0〜10 度)、東の国 (10〜20 度)、東の国の植民地 (遠く)、西の国を含む帝国の全体
DOCUMENT = {
    "entities": [
        {"name": "Westland", "ja": "西王国"},
        {"name": "Eastland", "ja": "東帝国"},
        {"name": "Eastland Colony", "ja": "東帝国領"},
        {"name": "Union", "ja": "連合", "composite": True},
        {"name": "Northland", "ja": "北公国"},
    ],
    "records": [
        {"e": 0, "from": 1000, "to": 1100, "area": 100, "memberOf": [3]},
        {"e": 1, "from": 1000, "to": 1100, "area": 100},
        {"e": 2, "from": 1000, "to": 1100, "area": 400},
        {"e": 3, "from": 1000, "to": 1100, "area": 300},
        {"e": 4, "from": 1000, "to": 1100, "area": 50, "memberOf": [3]},
    ],
}
SHAPES = [square(0, 0, 10, 10), square(10, 0, 20, 10), square(100, 0, 120, 10), square(0, 0, 10, 20), square(0, 10, 10, 20)]
BATTLE = [1050, 5.0, 8.0, 20, "西の戦い", "Q1"]  # 西王国の中 (緯度 5、経度 8)


class BuildInvasionsTest(unittest.TestCase):
    def test_geometry(self):
        self.assertTrue(build.contains(SHAPES[0], 8, 5))
        self.assertFalse(build.contains(SHAPES[0], 12, 5))
        holed = [[[0, 0, 10, 0, 10, 10, 0, 10], [4, 4, 6, 4, 6, 6, 4, 6]]]
        self.assertFalse(build.contains(holed, 5, 5))
        self.assertAlmostEqual(build.wrap(190), -170)
        self.assertEqual(build.origin([], 0, 0), None)

    def test_clean_and_match(self):
        self.assertEqual(build.clean("イギリス軍"), "イギリス")
        self.assertEqual(build.clean("神聖ローマ帝国（ハプスブルク帝国）"), "神聖ローマ帝国")
        candidates = [(1, "東帝国", "Eastland", 100.0), (2, "東帝国領", "Eastland Colony", 400.0)]
        self.assertEqual(build.match("東帝国", candidates), 1)
        self.assertEqual(build.match("東帝国軍", candidates), 1)
        self.assertEqual(build.match("南軍", candidates), None)
        # 名前を含むだけのときは、近い国
        near = {1: 900.0, 2: 10.0}
        self.assertEqual(build.match("東", candidates), None)
        self.assertEqual(build.match("東帝", candidates, lambda entity: near[entity]), 2)
        self.assertEqual(build.match("東帝", candidates), 2)

    def test_attacker_from_other_side(self):
        index = build.Index(DOCUMENT, SHAPES)
        rows = build.invasions_of(index, BATTLE, {"groups": [["西王国"], ["東帝国"]]})
        self.assertEqual(len(rows), 1)
        entity, lat, lon, owner = rows[0]
        self.assertEqual((entity, owner), (1, 0))
        # 根元は東帝国の中で、縁から少し入った所
        self.assertTrue(10 < lon < 20 and 0 < lat < 10)

    def test_no_arrow_for_own_side_or_union(self):
        index = build.Index(DOCUMENT, SHAPES)
        # 同じ側の国、同じまとまりの国は攻め込んだことにしない
        self.assertEqual(build.invasions_of(index, BATTLE, {"groups": [["西王国", "東帝国"], ["反乱軍"]]}), [])
        self.assertEqual(build.invasions_of(index, BATTLE, {"groups": [["西王国"], ["北公国"]]}), [])
        # 持ち主の側が国につながらないときは、もう一方を攻め込んだ国とする
        rows = build.invasions_of(index, BATTLE, {"groups": [["王の軍"], ["東帝国"]]})
        self.assertEqual([row[0] for row in rows], [1])
        # どの国の中でもない戦い
        sea = [1050, -30.0, 50.0, 20, "海戦", "Q2"]
        self.assertEqual(build.invasions_of(index, sea, {"groups": [["西王国"], ["東帝国"]]}), [])

    def test_sides_without_groups(self):
        index = build.Index(DOCUMENT, SHAPES)
        self.assertEqual([row[0] for row in build.invasions_of(index, BATTLE, {"sides": ["西王国", "東帝国"]})], [1])
        # 側が分からず、3 つ以上がつながるときは決めない
        self.assertEqual(build.invasions_of(index, BATTLE, {"sides": ["西王国", "東帝国", "東帝国領"]}), [])
        self.assertEqual(build.invasions_of(index, BATTLE, {}), [])

    def test_bundled_data(self):
        directory = ROOT / "assets" / "history"
        path = directory / "invasions.json"
        if not path.exists():
            self.skipTest("invasions.json がない")
        data = json.loads(path.read_text(encoding="utf-8"))["invasions"]
        events = {row[5] for row in json.loads((directory / "events.json").read_text(encoding="utf-8"))["events"]}
        count = len(json.loads((directory / "territories.json").read_text(encoding="utf-8"))["entities"])
        self.assertGreater(len(data), 500)
        for qid, rows in data.items():
            self.assertIn(qid, events)
            self.assertTrue(0 < len(rows) <= build.MAX_ATTACKERS)
            for entity, lat, lon, owner in rows:
                self.assertTrue(0 <= entity < count and 0 <= owner < count and entity != owner)
                self.assertTrue(-90 <= lat <= 90 and -180 <= lon <= 180)


if __name__ == "__main__":
    unittest.main()
