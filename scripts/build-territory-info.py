"""領土の国の説明を日本語版 Wikipedia から取り、assets/history/territory-info.json を作る。

使い方:
    python scripts/build-territory-info.py assets/history [--cache path/to/extracts.json] [--no-fetch]

territories.json の国のうち、日本語版 Wikipedia の記事名 (jaWikipedia) があるものについて、記事の冒頭を取り、
短くして置く (CC BY-SA 4.0)。キーは国の元の名前 (entities の name)。曖昧さ回避のページは使わない。
--cache を渡すと、取った冒頭をそこに置き、次からは --no-fetch でそれを読む。標準ライブラリだけで動く。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

API = "https://ja.wikipedia.org/w/api.php"
USER_AGENT = "history-globe-build/0.1 (build script)"
BATCH = 20  # 冒頭の抜き出しは 1 回に 20 件まで
SUMMARY_MAX = 140  # 説明の最大の文字数。超えるときは文の切れ目で切る


def get_json(params: dict[str, str]) -> dict:
    url = f"{API}?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 4:
                raise
            time.sleep(float(error.headers.get("Retry-After") or 3 * (attempt + 1)))
    raise RuntimeError("unreachable")


def fetch_extracts(titles: list[str]) -> dict[str, str]:
    """記事名 → 冒頭の文章。転送はたどり、曖昧さ回避とないページは入れない。"""
    result: dict[str, str] = {}
    for start in range(0, len(titles), BATCH):
        batch = titles[start : start + BATCH]
        data = get_json(
            {
                "action": "query",
                "format": "json",
                "formatversion": "2",
                "redirects": "1",
                "prop": "pageprops|extracts",
                "ppprop": "disambiguation",
                "exintro": "1",
                "explaintext": "1",
                "exlimit": str(BATCH),
                "titles": "|".join(batch),
            }
        )["query"]
        resolved = {title: title for title in batch}
        for step in ("normalized", "redirects"):
            for entry in data.get(step, []):
                for asked, current in resolved.items():
                    if current == entry["from"]:
                        resolved[asked] = entry["to"]
        pages = {page["title"]: page for page in data.get("pages", [])}
        for asked, title in resolved.items():
            page = pages.get(title)
            if not page or page.get("missing") or "disambiguation" in page.get("pageprops", {}):
                continue
            if page.get("extract"):
                result[asked] = page["extract"]
        time.sleep(0.2)
    return result


def summarize(extract: str, limit: int = SUMMARY_MAX) -> str:
    """読みがなの括弧書きを落とし、limit 文字までの文で切る。"""
    text = re.sub(r"\s+", " ", extract).strip()
    for _ in range(3):  # 入れ子の括弧
        text = re.sub(r"[（(][^（）()]*[）)]", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    out = ""
    for sentence in re.findall(r"[^。]*。|[^。]+$", text):
        if out and len(out) + len(sentence) > limit:
            break
        out += sentence
    if len(out) > limit:
        out = out[: limit - 1] + "…"
    return out.strip()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("out_dir", type=Path)
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--no-fetch", action="store_true")
    args = parser.parse_args()

    entities = json.loads((args.out_dir / "territories.json").read_text(encoding="utf-8"))["entities"]
    wanted = {entity["name"]: entity["jaWikipedia"] for entity in entities if entity.get("jaWikipedia") and not entity.get("relation")}
    if args.no_fetch:
        if not args.cache or not args.cache.exists():
            parser.error("--no-fetch には、取ってある --cache が要ります")
        extracts = json.loads(args.cache.read_text(encoding="utf-8"))
    else:
        extracts = fetch_extracts(sorted(set(wanted.values())))
        if args.cache:
            args.cache.write_text(json.dumps(extracts, ensure_ascii=False), encoding="utf-8")

    info = {}
    for name, title in sorted(wanted.items()):
        summary = summarize(extracts.get(title, ""))
        if summary:
            info[name] = {"summary": summary, "wiki": title}
    document = {
        "_note": "領土の国の説明。scripts/build-territory-info.py で作る。キーは territories.json の entities の name。"
        "summary は日本語版 Wikipedia (CC BY-SA 4.0) の記事の冒頭を短くしたもの",
        "info": info,
    }
    out = args.out_dir / "territory-info.json"
    out.write_text(json.dumps(document, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(info)} / {len(wanted)} summaries -> {out} ({out.stat().st_size / 1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
