"""scripts/build-event-info.py の、記事名の取り出しと説明の組み立ての確認。"""

import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("build_event_info", ROOT / "scripts" / "build-event-info.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


class EventInfoTest(unittest.TestCase):
    def test_ids_are_unique_and_ordered(self):
        document = {"events": [[1600, 35.0, 136.0, 40, "戦い", "Q20"], [1615, 34.0, 135.0, 30, "陣", "Q3"]], "wars": [[1904, 1905, 80, "戦争", "Q3", []]]}
        self.assertEqual(build.event_ids(document), ["Q3", "Q20"])

    def test_facts_keep_only_what_exists(self):
        rows = [
            {"item": "http://www.wikidata.org/entity/Q1", "title": "関ヶ原の戦い", "desc": "1600年の合戦", "places": "関ケ原町", "parts": "", "sides": "東軍|西軍|東軍"},
            {"item": "http://www.wikidata.org/entity/Q2", "title": "", "desc": "", "places": "", "parts": "", "sides": ""},
        ]
        self.assertEqual(
            build.facts_from(rows),
            {"Q1": {"wiki": "関ヶ原の戦い", "desc": "1600年の合戦", "places": ["関ケ原町"], "sides": ["東軍", "西軍"]}, "Q2": {}},
        )

    def test_info_uses_summary_when_extract_exists(self):
        facts = {"Q1": {"wiki": "関ヶ原の戦い", "desc": "合戦"}, "Q2": {"wiki": "ない記事"}, "Q3": {"desc": "説明だけ"}}
        info = build.build_info(facts, {"関ヶ原の戦い": "関ヶ原の戦い（せきがはらのたたかい）は、合戦である。", "ない記事": ""})
        self.assertEqual(
            info,
            {"Q1": {"desc": "合戦", "summary": "関ヶ原の戦いは、合戦である。", "wiki": "関ヶ原の戦い"}, "Q3": {"desc": "説明だけ"}},
        )

    def test_battle_box_splits_sides(self):
        lead = (
            "{{Battlebox\n|conflict=[[日露戦争]]\n|combatant1={{JPN1889}}\n"
            "|combatant2={{flagicon|RUS1883}} [[ロシア帝国]]<ref>注</ref>\n|commander1=[[東郷平八郎]]\n"
            "|result=日本の勝利<br />艦隊の壊滅\n}}"
        )
        self.assertEqual(build.battle_box(lead), {"groups": [["日本"], ["ロシア帝国"]], "result": "日本の勝利", "commanders": [["東郷平八郎"]]})

    def test_battle_box_lists_and_links(self):
        lead = "{{Battlebox|combatant1={{Plainlist|\n* [[徳川氏|徳川家康]]\n* {{仮リンク|福島軍|en|X}}\n}}|combatant2=[[石田三成]]<br>[[毛利氏]]}}"
        self.assertEqual(build.battle_box(lead)["groups"], [["徳川家康", "福島軍"], ["石田三成", "毛利氏"]])

    def test_battle_box_gives_up_on_unknown_template(self):
        lead = "{{Battlebox|combatant1={{なぞの旗}}|combatant2=[[石田三成]]|result=引き分け}}"
        self.assertEqual(build.battle_box(lead), {"result": "引き分け"})

    def test_battle_box_strength_and_casualties(self):
        lead = (
            "{{Battlebox|combatant1=[[フランス]]|combatant2=[[オーストリア]]\n"
            "|commander1=[[ナポレオン・ボナパルト|ナポレオン]]\n|commander2=[[フランツ2世]]<br>[[クトゥーゾフ]]\n"
            "|strength1=73,000人<ref>注</ref>\n|strength2=\n|strength3=5,000\n"
            "|casualties1=戦死1,305人<br />負傷6,940人<br>捕虜573人<br>砲1門\n|casualties2=死傷者15,000人\n}}"
        )
        box = build.battle_box(lead)
        self.assertEqual(box["commanders"], [["ナポレオン"], ["フランツ2世", "クトゥーゾフ"]])
        # 書かれていない側は空のまま、番号をそろえる
        self.assertEqual(box["strength"], ["73,000人", "", "5,000"])
        # 損害は、はじめの 3 行まで
        self.assertEqual(box["casualties"], ["戦死1,305人 / 負傷6,940人 / 捕虜573人", "死傷者15,000人"])

    def test_battle_box_needs_two_sides(self):
        self.assertEqual(build.battle_box("{{Battlebox|combatant1=[[徳川家康]]}}"), {})
        self.assertEqual(build.battle_box("本文だけ"), {})

    def test_bundled_info_matches_events(self):
        directory = ROOT / "assets" / "history"
        path = directory / "event-info.json"
        if not path.exists():
            self.skipTest("event-info.json がない")
        info = json.loads(path.read_text(encoding="utf-8"))["info"]
        ids = set(build.event_ids(json.loads((directory / "events.json").read_text(encoding="utf-8"))))
        self.assertTrue(info)
        self.assertLessEqual(set(info), ids)
        for entry in info.values():
            self.assertLessEqual(len(entry.get("summary", "")), build.SUMMARY_MAX)
            for key in ("strength", "casualties"):
                for value in entry.get(key, []):
                    self.assertLessEqual(len(value), build.STAT_MAX)
        self.assertGreater(sum("strength" in entry for entry in info.values()), 1000)


if __name__ == "__main__":
    unittest.main()
