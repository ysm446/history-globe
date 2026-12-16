"""出来事 (戦いと戦争) の説明を Wikidata と日本語版 Wikipedia から取り、assets/history/event-info.json を作る。

使い方:
    python scripts/build-event-info.py assets/history [--cache path/to/event-info-cache.json] [--no-fetch] [--no-extracts]

events.json (scripts/build-events.py が作る) の戦いと戦争について、Wikidata (CC0) から、短い説明、場所 (P276)、
属する戦争など (P361)、参加した勢力 (P710)、日本語版 Wikipedia の記事名を取る。名前は日本語のラベルがあるものだけ。
記事があるものは、その冒頭を短くして summary に置き、情報欄 (Battlebox) の交戦勢力をどちらの側かで分けて groups に、
結果を result に置く (CC BY-SA 4.0)。キーは Wikidata の ID。国旗のテンプレートの国名は country-codes-ja.json で引く。
Wikipedia の API は続けて尋ねると断られることがある。断られたらそこでやめ、取れた分だけで作る。
--wait 秒数 を渡すと、断られたときにその秒数だけ待って続ける (--max-waits 回まで)。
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
import re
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
GROUP_MAX = 6  # 交戦勢力の 1 つの側に並べる数
NAME_MAX = 30  # 交戦勢力の名前の最大の文字数
RESULT_MAX = 60  # 結果の最大の文字数
COMMANDER_MAX = 4  # 1 つの側に並べる指揮官の数
STAT_LINES = 3  # 兵力と損害は、情報欄のはじめの 3 行まで
STAT_MAX = 70  # 兵力と損害の最大の文字数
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


def fetch_pages(titles: list[str], extracts: dict[str, str], leads: dict[str, str], wait: float = 0, max_waits: int = 0) -> None:
    """まだ取れていない記事の冒頭 (extracts) と、最初の節のウィキテキスト (leads。情報欄がある) を足す。
    断られたら、wait 秒待って続ける (max_waits 回まで)。待たないときはそこでやめる。"""
    missing = [title for title in titles if title not in extracts or title not in leads]
    waits = 0
    start = 0
    while start < len(missing):
        batch = missing[start : start + EXTRACT_BATCH]
        params = {
            "action": "query",
            "format": "json",
            "formatversion": "2",
            "redirects": "1",
            "prop": "pageprops|extracts|revisions",
            "ppprop": "disambiguation",
            "exintro": "1",
            "explaintext": "1",
            "exlimit": str(EXTRACT_BATCH),
            "rvprop": "content",
            "rvslots": "main",
            "rvsection": "0",
            "titles": "|".join(batch),
        }
        pages: dict[str, dict] = {}
        resolved = {title: title for title in batch}
        refused = None
        more: dict[str, str] = {}
        for _ in range(8):  # 答えが大きいと何回かに分かれる
            request = urllib.request.Request(
                f"{territory_info.API}?{urllib.parse.urlencode({**params, **more})}", headers={"User-Agent": territory_info.USER_AGENT}
            )
            try:
                with urllib.request.urlopen(request, timeout=60) as response:
                    answer = json.load(response)
            except urllib.error.HTTPError as error:
                refused = error.code
                break
            data = answer.get("query", {})
            for step in ("normalized", "redirects"):
                for entry in data.get(step, []):
                    for asked, current in resolved.items():
                        if current == entry["from"]:
                            resolved[asked] = entry["to"]
            for page in data.get("pages", []):
                kept = pages.setdefault(page["title"], {})
                for key, value in page.items():
                    kept.setdefault(key, value)
            more = {key: str(value) for key, value in answer.get("continue", {}).items()}
            if not more:
                break
            time.sleep(EXTRACT_PAUSE)
        if refused is not None:
            if waits >= max_waits or wait <= 0:
                print(f"Wikipedia に断られたので、ここでやめる (HTTP {refused})。残り {len(missing) - start} 件", flush=True)
                return
            waits += 1
            print(f"Wikipedia に断られた (HTTP {refused})。{wait:.0f} 秒待つ ({waits} / {max_waits})。残り {len(missing) - start} 件", flush=True)
            time.sleep(wait)
            continue
        for asked, title in resolved.items():
            page = pages.get(title)
            usable = page and not page.get("missing") and "disambiguation" not in page.get("pageprops", {})
            # 空は、尋ねたが使えなかった印
            extracts[asked] = (page.get("extract") or "") if usable else ""
            revisions = page.get("revisions") if usable else None
            leads[asked] = revisions[0].get("slots", {}).get("main", {}).get("content", "") if revisions else ""
        start += EXTRACT_BATCH
        print(f"pages {min(start, len(missing))} / {len(missing)}", flush=True)
        time.sleep(EXTRACT_PAUSE)


def template_value(text: str, name: str) -> str:
    """ウィキテキストのテンプレートの引数 name の値 (次の引数か、テンプレートの終わりまで)。なければ空。"""
    match = re.search(r"\|\s*" + re.escape(name) + r"\s*=", text)
    if not match:
        return ""
    depth = 0
    start = match.end()
    i = start
    while i < len(text):
        pair = text[i : i + 2]
        if pair in ("{{", "[["):
            depth += 1
            i += 2
        elif pair in ("}}", "]]"):
            if depth == 0:
                break
            depth -= 1
            i += 2
        elif text[i] == "|" and depth == 0:
            break
        else:
            i += 1
    return text[start:i].strip()


# 国旗と国名を出すテンプレート (国の符号)。年の付いたもの (JPN1889 など) は年を落として引く
COUNTRY_CODES = json.loads(Path(__file__).with_name("country-codes-ja.json").read_text(encoding="utf-8"))
_NOTHING = ("flagdeco", "flag icon", "旗アイコン", "kia", "†", "wia", "pow", "small", "sfn", "sfnp", "efn", "efn2", "notetag", "harv", "rp", "isbn", "bare url inline", "要出典", "誰", "いつ", "tree list", "tree list/end", "*")
_FIRST_ARG = ("仮リンク", "ill2", "ill", "flag", "flagcountry", "flagcountry2", "flagu", "flag2", "nowrap", "smaller", "ruby", "nobr", "center")
_LISTS = ("plainlist", "plain list", "ubl", "unbulleted list", "collapsible list", "flatlist", "hlist", "indent")
_UNKNOWN = "\x00"  # 何が出るか分からないテンプレートの印


def _expand(match: re.Match) -> str:
    parts = [part.strip() for part in match.group(1).split("|")]
    name = parts[0].lower().replace("_", " ")
    args = [part for part in parts[1:] if "=" not in part]
    if name in _LISTS:
        return "\n".join(args)
    if name == "lang":
        return args[1] if len(args) >= 2 else ""
    if name in _FIRST_ARG:
        return args[0] if args else ""
    if name in _NOTHING or name.startswith("flagicon") or name.startswith("ref") or name.startswith("cite"):
        return ""
    code = re.sub(r"[\s\-]*\d.*$", "", parts[0]).strip().upper()
    return COUNTRY_CODES.get(code, _UNKNOWN)


def clean_lines(value: str) -> list[str] | None:
    """情報欄の値を、行ごとの名前にする。何が出るか分からないテンプレートだけの行があれば None (読めていない)。"""
    text = re.sub(r"<!--.*?-->", "", value, flags=re.S)
    text = re.sub(r"<ref[^>]*/>", "", text)
    text = re.sub(r"<ref[^>]*>.*?</ref>", "", text, flags=re.S)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.I)
    # リンクを先に名前にする (テンプレートの引数の区切りと、リンクの中の | を取り違えないように)
    text = re.sub(r"\[\[(?:File|ファイル|画像|Image):[^\[\]]*\]\]", "", text, flags=re.I)
    text = re.sub(r"\[\[[^\[\]|]*\|([^\[\]]*)\]\]", r"\1", text)
    text = re.sub(r"\[\[([^\[\]]*)\]\]", r"\1", text)
    for _ in range(6):
        expanded = re.sub(r"\{\{([^{}]*)\}\}", _expand, text)
        if expanded == text:
            break
        text = expanded
    text = re.sub(r"\[https?://\S+\s*([^\]]*)\]", r"\1", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = text.replace("'" * 3, "").replace("'" * 2, "").replace("&nbsp;", " ")
    lines: list[str] = []
    for raw in text.split("\n"):
        line = re.sub(r"^[\s*:;#・]+", "", raw)
        marked = _UNKNOWN in line
        line = re.sub(r"\s+", " ", line.replace(_UNKNOWN, "")).strip(" 、,")
        line = re.sub(r"^[（(][^（）()]*[）)]$", "", line)  # 括弧書きだけの行 (注記)
        if not line:
            if marked:
                return None
            continue
        if re.fullmatch(r"[-–—―]+|支援[:：]?|援助[:：]?|協力[:：]?", line):
            continue
        if len(line) > NAME_MAX:
            line = line[: NAME_MAX - 1] + "…"
        if line not in lines:
            lines.append(line)
    return lines


def battle_box(lead: str) -> dict:
    """記事の最初の節の情報欄から、交戦勢力 (側ごと)、結果、側ごとの指揮官、兵力、損害を取る。

    2 つ以上の側が読めたときだけ groups を入れる。commanders、strength、casualties は側の番号の順 (書かれていない側は空)。
    """
    out: dict = {}
    groups = []
    for number in ("1", "2", "3"):
        value = template_value(lead, f"combatant{number}")
        if not value:
            continue
        lines = clean_lines(value)
        if lines is None:
            groups = []
            break
        if lines:
            groups.append(lines[:GROUP_MAX])
    if len(groups) >= 2:
        out["groups"] = groups
    result = clean_lines(template_value(lead, "result")) or []
    if result:
        out["result"] = result[0] if len(result[0]) <= RESULT_MAX else result[0][: RESULT_MAX - 1] + "…"
    # 指揮官、兵力、損害。側の番号の順に並べ、書かれていない側は空にする (後ろの空は落とす)
    per_side = {name: [clean_lines(template_value(lead, f"{name}{number}")) or [] for number in ("1", "2", "3")] for name in ("commander", "strength", "casualties")}
    commanders = [lines[:COMMANDER_MAX] for lines in per_side["commander"]]
    stats = {}
    for key, name in (("strength", "strength"), ("casualties", "casualties")):
        values = []
        for lines in per_side[name]:
            text = " / ".join(lines[:STAT_LINES])
            values.append(text if len(text) <= STAT_MAX else text[: STAT_MAX - 1] + "…")
        stats[key] = values
    for key, values in (("commanders", commanders), *stats.items()):
        while values and not values[-1]:
            values.pop()
        if values:
            out[key] = values
    return out


def build_info(facts: dict[str, dict], extracts: dict[str, str], leads: dict[str, str] | None = None) -> dict[str, dict]:
    info = {}
    for qid, entry in sorted(facts.items(), key=lambda item: int(item[0][1:])):
        out = {key: entry[key] for key in ("desc", "places", "parts", "sides") if entry.get(key)}
        summary = territory_info.summarize(extracts.get(entry.get("wiki", ""), ""), SUMMARY_MAX)
        if summary:
            out["summary"] = summary
            out["wiki"] = entry["wiki"]
        box = battle_box((leads or {}).get(entry.get("wiki", ""), ""))
        if box:
            out.update(box)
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
    parser.add_argument("--wait", type=float, default=0)
    parser.add_argument("--max-waits", type=int, default=0)
    args = parser.parse_args()

    ids = event_ids(json.loads((args.out_dir / "events.json").read_text(encoding="utf-8")))
    cached = json.loads(args.cache.read_text(encoding="utf-8")) if args.cache and args.cache.exists() else {}
    facts: dict[str, dict] = cached.get("facts", {})
    extracts: dict[str, str] = cached.get("extracts", {})
    leads: dict[str, str] = cached.get("leads", {})
    if args.no_fetch:
        if not cached:
            parser.error("--no-fetch には、取ってある --cache が要ります")
    else:
        if not all(qid in facts for qid in ids):
            fetched = fetch_facts(ids)
            facts = {qid: fetched.get(qid, {}) for qid in ids}
        if not args.no_extracts:
            try:
                fetch_pages(sorted({entry["wiki"] for entry in facts.values() if entry.get("wiki")}), extracts, leads, args.wait, args.max_waits)
            finally:
                # 途中で止めても、取れた分は置いておく
                if args.cache:
                    args.cache.write_text(json.dumps({"facts": facts, "extracts": extracts, "leads": leads}, ensure_ascii=False), encoding="utf-8")
        elif args.cache:
            args.cache.write_text(json.dumps({"facts": facts, "extracts": extracts, "leads": leads}, ensure_ascii=False), encoding="utf-8")

    info = build_info({qid: facts[qid] for qid in ids if qid in facts}, extracts, leads)
    document = {
        "_note": "出来事 (戦いと戦争) の説明。scripts/build-event-info.py で作る。キーは Wikidata の ID。"
        "desc (短い説明)、places (場所)、parts (属する戦争など)、sides (参加した勢力) は Wikidata (CC0)。"
        "summary は日本語版 Wikipedia (CC BY-SA 4.0) の記事の冒頭を短くしたもの。"
        "groups (交戦勢力を側ごとに分けたもの) と result (結果) は、その記事の情報欄から",
        "info": info,
    }
    out = args.out_dir / "event-info.json"
    out.write_text(json.dumps(document, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    with_summary = sum(1 for entry in info.values() if "summary" in entry)
    with_groups = sum(1 for entry in info.values() if "groups" in entry)
    print(f"{len(info)} / {len(ids)} entries ({with_summary} with summary, {with_groups} with groups) -> {out} ({out.stat().st_size / 1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
