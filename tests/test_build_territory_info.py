"""scripts/build-territory-info.py の、説明を短くする処理の確認。"""

import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("build_territory_info", ROOT / "scripts" / "build-territory-info.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


class SummarizeTest(unittest.TestCase):
    def test_brackets_are_dropped(self):
        self.assertEqual(build.summarize("明（みん、1368年 - 1644年）は、中国の王朝である。"), "明は、中国の王朝である。")

    def test_cut_at_sentence_end(self):
        text = "一つ目の文である。" + "長い文" * 60 + "。"
        self.assertEqual(build.summarize(text), "一つ目の文である。")

    def test_long_first_sentence_is_truncated(self):
        summary = build.summarize("長い文" * 100 + "。")
        self.assertEqual(len(summary), build.SUMMARY_MAX)
        self.assertTrue(summary.endswith("…"))

    def test_bundled_info_matches_entities(self):
        directory = ROOT / "assets" / "history"
        info = json.loads((directory / "territory-info.json").read_text(encoding="utf-8"))["info"]
        names = {entity["name"] for entity in json.loads((directory / "territories.json").read_text(encoding="utf-8"))["entities"]}
        self.assertGreater(len(info), 1000)
        for name, entry in info.items():
            self.assertIn(name, names)
            self.assertTrue(0 < len(entry["summary"]) <= build.SUMMARY_MAX)


if __name__ == "__main__":
    unittest.main()
