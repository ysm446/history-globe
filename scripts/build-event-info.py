"""出来事 (戦いと戦争) の説明を Wikidata と日本語版 Wikipedia から取り、assets/history/event-info.json を作る。

使い方:
    python scripts/build-event-info.py assets/history [--cache path/to/event-info-cache.json] [--no-fetch] [--no-extracts]

events.json (scripts/build-events.py が作る) の戦いと戦争について、Wikidata (CC0) から、短い説明、場所 (P276)、
属する戦争など (P361)、参加した勢力 (P710)、日本語版 Wikipedia の記事名を取る。名前は日本語のラベルがあるものだけ。
記事があるものは、その冒頭を短くして summary に置く (CC BY-SA 4.0)。キーは Wikidata の ID。
Wikipedia の API は続けて尋ねると断られることがある。断られたらそこでやめ、取れた分だけで作る。
--cache を渡すと取った結果をそこに置き、次に実行したときは、まだ取れていない記事だけを尋ねる。
--no-fetch は何も尋ねず、--no-extracts は Wikipedia だけ尋ねない。標準ライブラリだけで動く。
記事の冒頭の取り方と短くし方は build-territory-info.py と同じものを使う。
"""

from __future__ import annotations

import argparse
import csv
import importlib.util
import io
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ENDPOINT = "https://query.wikidata.org/sparql"
BATCH = 200  # Wikidata には 1 回に 200 件ずつ尋ねる
EXTRACT_BATCH = 20  # Wikipedia の記事の冒頭は 1 回に 20 件まで
EXTRACT_PAUSE = 2.0  # Wikipedia に続けて尋ねるときの間 (秒)
SUMMARY_MAX = 200  # 説明の最大の文字数
LIST_MAX = 8  # 場所、属する戦争、参加した勢力は、それぞれここまで
SEPARATOR = "|"
FACT_QUERY = """
SELECT ?item ?title ?desc
  (GROUP_CONCAT(DISTINCT ?placeName; separator="|") AS ?places)
  (GROUP_CONCAT(DISTINCT ?partName; separator="|") AS ?parts)
  (GROUP_CONCAT(DISTINCT ?sideName; separator="|") AS ?sides) WHERE {
  VALUES ?item { %s }
  OPTIONAL { ?article schema:about ?item ; schema:isPartOf <https://ja.wikipedia.org/> ; schema:name ?title . }
  OPTIONAL { ?item schema:description ?desc . FILTER(LANG(?desc) = "ja") }
  OPTIONAL { ?item wdt:P276 ?place . ?place rdfs:label ?placeName . FILTER(LANG(?placeName) = "ja") }
  OPTIONAL { ?item wdt:P361 ?part . ?part rdfs:label ?partName . FILTER(LANG(?partName) = "ja") }
  OPTIONAL { ?item wdt:P710 ?side . ?side rdfs:label ?sideName . FILTER(LANG(?sideName) = "ja") }
} GROUP BY ?item ?title ?desc
"""

_spec = importlib.util.spec_from_file_location("build_territory_info", Path(__file__).with_name("build-territory-info.py"))
territory_info = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(territory_info)


def event_ids(document: dict) -> list[str]:
    """events.json の戦いと戦争の Wikidata の ID (重なりを除き、並べる)。"""
    ids = {row[5] for row in document.get("events", [])} | {row[4] for row in document.get("wars", [])}
    return sorted(ids, key=lambda qid: int(qid[1:]))


def names(value: str) -> list[str]:
    """区切って並べた名前を、空と重なりを除いて LIST_MAX 個までにする。"""
    seen: list[str] = []
    for name in (value or "").split(SEPARATOR):
        name = name.strip()
        if name and name not in seen:
            seen.append(name)
    return seen[:LIST_MAX]


def facts_from(rows: list[dict[str, str]]) -> dict[str, dict]:
    """SPARQL の答えの行から、ID → 記事名 (wiki)、短い説明 (desc)、場所、属する戦争、参加した勢力。ないものは入れない。"""
    result: dict[str, dict] = {}
    for row in rows:
        qid = row.get("item", "").rsplit("/", 1)[-1]
        if not qid:
            continue
        entry = result.setdefault(qid, {})
        for key, value in (
            ("wiki", row.get("title", "").strip()),
            ("desc", row.get("desc", "").strip()),
            ("places", names(row.get("places", ""))),
            ("parts", names(row.get("parts", ""))),
            ("sides", names(row.get("sides", ""))),
        ):
            if value and key not in entry:
                entry[key] = value
    return result


def fetch_facts(ids: list[str]) -> dict[str, dict]:
    result: dict[str, dict] = {}
    for start in range(0, len(ids), BATCH):
        values = " ".join(f"wd:{qid}" for qid in ids[start : start + BATCH])
        data = urllib.parse.urlencode({"query": FACT_QUERY % values}).encode()
        request = urllib.request.Request(ENDPOINT, data=data, headers={"User-Agent": territory_info.USER_AGENT, "Accept": "text/csv"})
        for attempt in range(4):
            try:
                with urllib.request.urlopen(request, timeout=180) as response:
                    result.update(facts_from(list(csv.DictReader(io.StringIO(response.read().decode("utf-8"))))))
                break
            except urllib.error.HTTPError as error:
                if error.code not in (429, 500, 502, 503, 504) or attempt == 3:
                    raise
                # 混んでいるときは、言われた時間 (なければ少しずつ長く) 待ってやり直す
                time.sleep(min(120.0, float(error.headers.get("Retry-After") or 10 * (attempt + 1))))
        print(f"facts {min(start + BATCH, len(ids))} / {len(ids)}", flush=True)
        time.sleep(1.0)
    return result


def fetch_extracts(titles: list[str], extracts: dict[str, str]) -> None:
    """まだ取れていない記事の冒頭を extracts に足す。断られたらそこでやめる (やり直しはしない)。"""
    missing = [title for title in titles if title not in extracts]
    for start in range(0, len(missing), EXTRACT_BATCH):
        batch = missing[start : start + EXTRACT_BATCH]
        params = {
            "action": "query",
            "format": "json",
            "formatversion": "2",
            "redirects": "1",
            "prop": "pageprops|extracts",
            "ppprop": "disambiguation",
            "exintro": "1",
            "explaintext": "1",
            "exlimit": str(EXTRACT_BATCH),
            "titles": "|".join(batch),
        }
        request = urllib.request.Request(f"{territory_info.API}?{urllib.parse.urlencode(params)}", headers={"User-Agent": territory_info.USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                data = json.load(response)["query"]
        except urllib.error.HTTPError as error:
            print(f"Wikipedia に断られたので、ここでやめる (HTTP {error.code})。残り {len(missing) - start} 件", flush=True)
            return
        resolved = {title: title for title in batch}
        for step in ("normalized", "redirects"):
            for entry in data.get(step, []):
                for asked, current in resolved.items():
                    if current == entry["from"]:
                        resolved[asked] = entry["to"]
        pages = {page["title"]: page for page in data.get("pages", [])}
        for asked, title in resolved.items():
            page = pages.get(title)
            usable = page and not page.get("missing") and "disambiguation" not in page.get("pageprops", {})
            extracts[asked] = (page.get("extract") or "") if usable else ""  # 空は、尋ねたが使えなかった印
        print(f"extracts {min(start + EXTRACT_BATCH, len(missing))} / {len(missing)}", flush=True)
        time.sleep(EXTRACT_PAUSE)


def build_info(facts: dict[str, dict], extracts: dict[str, str]) -> dict[str, dict]:
    info = {}
    for qid, entry in sorted(facts.items(), key=lambda item: int(item[0][1:])):
        out = {key: entry[key] for key in ("desc", "places", "parts", "sides") if entry.get(key)}
        summary = territory_info.summarize(extracts.get(entry.get("wiki", ""), ""), SUMMARY_MAX)
        if summary:
            out["summary"] = summary
            out["wiki"] = entry["wiki"]
        if out:
            info[qid] = out
    return info


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("out_dir", type=Path)
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--no-fetch", action="store_true")
    parser.add_argument("--no-extracts", action="store_true")
    args = parser.parse_args()

    ids = event_ids(json.loads((args.out_dir / "events.json").read_text(encoding="utf-8")))
    cached = json.loads(args.cache.read_text(encoding="utf-8")) if args.cache and args.cache.exists() else {}
    facts: dict[str, dict] = cached.get("facts", {})
    extracts: dict[str, str] = cached.get("extracts", {})
    if args.no_fetch:
        if not cached:
            parser.error("--no-fetch には、取ってある --cache が要ります")
    else:
        if not all(qid in facts for qid in ids):
            fetched = fetch_facts(ids)
            facts = {qid: fetched.get(qid, {}) for qid in ids}
        if not args.no_extracts:
            fetch_extracts(sorted({entry["wiki"] for entry in facts.values() if entry.get("wiki")}), extracts)
        if args.cache:
            args.cache.write_text(json.dumps({"facts": facts, "extracts": extracts}, ensure_ascii=False), encoding="utf-8")

    info = build_info({qid: facts[qid] for qid in ids if qid in facts}, extracts)
    document = {
        "_note": "出来事 (戦いと戦争) の説明。scripts/build-event-info.py で作る。キーは Wikidata の ID。"
        "desc (短い説明)、places (場所)、parts (属する戦争など)、sides (参加した勢力) は Wikidata (CC0)。"
        "summary は日本語版 Wikipedia (CC BY-SA 4.0) の記事の冒頭を短くしたもの",
        "info": info,
    }
    out = args.out_dir / "event-info.json"
    out.write_text(json.dumps(document, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    with_summary = sum(1 for entry in info.values() if "summary" in entry)
    print(f"{len(info)} / {len(ids)} entries ({with_summary} with summary) -> {out} ({out.stat().st_size / 1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
