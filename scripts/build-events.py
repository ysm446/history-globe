"""出来事 (戦い) のデータを Wikidata から取り、assets/history/events.json を作る。

使い方:
    python scripts/build-events.py assets/history [--cache path/to/events.csv] [--no-fetch] [--min-links 5]

Wikidata (CC0) の「戦い」(Q178561 とその下位の種類) のうち、日付 (年まで分かるもの)、座標、日本語の名前があり、
Wikipedia などの記事の数 (sitelinks) が --min-links 以上のものを取る。記事の数は、画面に出す優先順位に使う。
--cache を渡すと、取った結果の CSV をそこに置き、次からは --no-fetch でそれを読む。
標準ライブラリだけで動く。
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

ENDPOINT = "https://query.wikidata.org/sparql"
USER_AGENT = "history-globe-build/0.1 (build script)"
YEAR_PRECISION = 9  # Wikidata の日付の細かさ。9 が年、10 が月、11 が日

QUERY = """
SELECT ?item ?ja ?date ?prec ?coord ?links WHERE {
  ?item wdt:P31/wdt:P279* wd:Q178561 ;
        wdt:P625 ?coord ;
        wikibase:sitelinks ?links .
  { ?item p:P585/psv:P585 ?dv . } UNION { ?item p:P580/psv:P580 ?dv . }
  ?dv wikibase:timeValue ?date ; wikibase:timePrecision ?prec .
  FILTER(?links >= %d)
  ?item rdfs:label ?ja . FILTER(LANG(?ja) = "ja")
}
"""


def fetch_csv(min_links: int) -> str:
    data = urllib.parse.urlencode({"query": QUERY % min_links}).encode()
    request = urllib.request.Request(ENDPOINT, data=data, headers={"User-Agent": USER_AGENT, "Accept": "text/csv"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=180) as response:
                return response.read().decode("utf-8")
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise
            time.sleep(float(error.headers.get("Retry-After") or 10 * (attempt + 1)))
    raise RuntimeError("unreachable")


def parse_year(value: str) -> int:
    """Wikidata の RDF の日付から年を取る。紀元前は 0000 が紀元前 1 年なので、1 つずらす (-0479 は紀元前 480 年)。"""
    match = re.match(r"(-?)(\d+)-", value)
    if not match:
        raise ValueError(value)
    year = int(match.group(2))
    return -(year + 1) if match.group(1) else year


def parse_point(value: str) -> tuple[float, float] | None:
    """'Point(経度 緯度)' を (緯度, 経度) にする。"""
    match = re.fullmatch(r"Point\((-?[\d.eE+-]+) (-?[\d.eE+-]+)\)", value.strip())
    if not match:
        return None
    lon, lat = float(match.group(1)), float(match.group(2))
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return None
    return round(lat, 3), round(lon, 3)


def clean_name(name: str) -> str:
    """同じ名前を区別するための括弧書きを落とす (「テルモピュライの戦い (紀元前191年)」など)。"""
    return re.sub(r"\s*[（(][^()（）]*[)）]\s*$", "", name).strip()


def build_events(rows: list[dict[str, str]]) -> list[list]:
    """1 つの出来事に日付や座標が複数あるときは、細かい日付のうち早いものを取る。年の順に並べる。"""
    best: dict[str, tuple] = {}
    for row in rows:
        try:
            precision = int(row["prec"])
            year = parse_year(row["date"])
            links = int(row["links"])
        except (KeyError, ValueError):
            continue
        point = parse_point(row.get("coord", ""))
        name = clean_name(row.get("ja", ""))
        # 名前がまだ ID のまま (Q123) のものは、日本語の名前がない
        if precision < YEAR_PRECISION or point is None or not name or re.fullmatch(r"Q\d+", name):
            continue
        qid = row["item"].rsplit("/", 1)[-1]
        key = (-precision, year)
        if qid not in best or key < best[qid][0]:
            best[qid] = (key, [year, point[0], point[1], links, name, qid])
    return sorted((entry for _key, entry in best.values()), key=lambda e: (e[0], -e[3], e[5]))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("out_dir", type=Path)
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--no-fetch", action="store_true")
    parser.add_argument("--min-links", type=int, default=5)
    args = parser.parse_args()

    if args.no_fetch:
        if not args.cache or not args.cache.exists():
            parser.error("--no-fetch には、取ってある --cache が要ります")
        text = args.cache.read_text(encoding="utf-8")
    else:
        text = fetch_csv(args.min_links)
        if args.cache:
            args.cache.write_text(text, encoding="utf-8")

    events = build_events(list(csv.DictReader(io.StringIO(text))))
    document = {
        "source": "Wikidata (battle, Q178561)",
        "license": "CC0 1.0",
        "built": date.today().isoformat(),
        "minLinks": args.min_links,
        # [年, 緯度, 経度, 記事の数, 名前, Wikidata の ID]
        "events": events,
    }
    out = args.out_dir / "events.json"
    out.write_text(json.dumps(document, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(events)} events -> {out} ({out.stat().st_size / 1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
