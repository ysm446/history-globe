"""戦いごとに、どの国がどの国の領土へ攻め込んだかを求め、assets/history/invasions.json を作る。

使い方:
    python scripts/build-invasions.py assets/history

同じフォルダーの events.json (戦い)、event-info.json (交戦した勢力)、territories.json / territories.bin.gz (領土) を読む。
何も取りに行かない。標準ライブラリだけで動く。

求め方:
  1. 戦いの場所が、その年にどの国の領土の中にあるかを調べる (土地の持ち主)。どの国の中でもない戦い (海戦など) は扱わない。
  2. 交戦した勢力の名前を、その年のあたりにある領土のデータの国につなぐ (名前が同じ、または一方がもう一方を含む)。
  3. 側ごとに分かれているとき (groups) は、持ち主のいる側を守る側とし、ほかの側の国を攻め込んだ国とする。
     持ち主がどの側にもいないときは、国に 1 つもつながらなかった側が 1 つだけならそれを守る側とみなし、
     そうでなければ第三国の土地での戦いとして、つながった国すべてを攻め込んだ国とする。
     側が分からないとき (sides だけ) は、つながった国が持ち主ともう 1 つだけの場合に限り、そのもう 1 つを攻め込んだ国とする。
  4. 持ち主と同じまとまり (帝国とその構成国など) の国は、攻め込んだ国にしない。
  5. 矢印の根元は、攻め込んだ国の領土の縁のうち戦いの場所にいちばん近い点から、少し内側へ入った所に置く。
     土地の持ち主は、攻め込まれた年のうちに替わることがあるので、前の年の持ち主を先に見る。

出力の invasions は、戦いの Wikidata の ID → [攻め込んだ国 (entities の番号), 根元の緯度, 根元の経度, 土地の持ち主 (entities の番号)] の並び。
"""

from __future__ import annotations

import argparse
import array
import gzip
import json
import math
import re
import sys
from pathlib import Path

KM_PER_DEGREE = 111.195
YEAR_SLACK = 2  # 国の成立や滅亡の年と戦いの年が、これだけずれていてもつなぐ
MAX_ATTACKERS = 3  # 1 つの戦いで矢印を引く国の数 (広い順)
INSET_MIN_KM = 120  # 根元を領土の縁から内側へ入れる距離の下限
INSET_MAX_KM = 500  # 同じく上限
INSET_SHARE = 0.4  # 縁から戦いの場所までの距離の、この割合だけ内側へ入れる
INSET_CENTRE_SHARE = 0.8  # ただし、縁から領土の重心までの距離のこの割合まで
MIN_LENGTH_KM = 30  # これより短い矢印は作らない
MAX_LENGTH_KM = 8000  # これより長い矢印も作らない (地球の裏側の領土から伸びてしまうもの)
NOTE = (
    "戦いごとの、攻め込んだ国と矢印の根元。scripts/build-invasions.py で作る。キーは戦いの Wikidata の ID。"
    "値は [攻め込んだ国 (territories.json の entities の番号), 根元の緯度, 根元の経度, 土地の持ち主 (entities の番号)] の並び。"
    "戦いの場所と領土 (Cliopatria)、交戦した勢力 (日本語版 Wikipedia の情報欄と Wikidata) から求めた推定"
)
# 記事での呼び名 → 領土のデータの日本語名に含まれる言葉。名前がそのままではつながらないものだけ
ALIASES: dict[str, tuple[str, ...]] = {
    "イギリス": ("グレートブリテン", "イギリス", "イングランド王国", "大英帝国"),
    "イングランド": ("イングランド",),
    "アメリカ": ("アメリカ合衆国",),
    "オーストリア": ("ハプスブルク", "オーストリア"),
    "ハプスブルク帝国": ("ハプスブルク", "オーストリア"),
    "ハプスブルク君主国": ("ハプスブルク", "オーストリア"),
    "東ローマ帝国": ("ビザンツ", "ビザンティン", "東ローマ"),
    "ビザンツ帝国": ("ビザンツ", "ビザンティン", "東ローマ"),
    "ドイツ": ("ドイツ",),
    "ソ連": ("ソビエト",),
    "ソビエト連邦": ("ソビエト",),
    "フランス帝国": ("フランス",),
    "フランス共和国": ("フランス",),
    "共和政ローマ": ("ローマ",),
    "共和制ローマ": ("ローマ",),
    "ローマ": ("ローマ",),
    "オスマン": ("オスマン",),
    "トルコ": ("オスマン", "トルコ"),
    "ペルシア": ("アケメネス", "サーサーン", "サファヴィー", "ペルシア"),
    "アテナイ": ("アテナイ", "アテネ"),
    "中国": ("中華",),
}
# 名前の後ろに付く、国の名前ではない言葉
SUFFIX = re.compile(r"(軍|陸軍|海軍|艦隊|側|勢|方)$")


def load(directory: Path) -> tuple[dict, list[list[list[list[float]]]]]:
    """territories.json と、行ごとの形 (多角形 → 輪 → [経度, 緯度, ...]。度)。"""
    document = json.loads((directory / "territories.json").read_text(encoding="utf-8"))
    points = array.array("h")
    points.frombytes(gzip.decompress((directory / "territories.bin.gz").read_bytes()))
    if sys.byteorder != "little":
        points.byteswap()
    scale = 1 / document["unitsPerDegree"]
    shapes = []
    at = 0
    for record in document["records"]:
        shape = []
        for part in record["parts"]:
            rings = []
            for count in part:
                rings.append([value * scale for value in points[at : at + count * 2]])
                at += count * 2
            shape.append(rings)
        shapes.append(shape)
    return document, shapes


def bounds(shape: list[list[list[float]]]) -> tuple[float, float, float, float]:
    lons = [ring[i] for part in shape for ring in part[:1] for i in range(0, len(ring), 2)]
    lats = [ring[i] for part in shape for ring in part[:1] for i in range(1, len(ring), 2)]
    return min(lons), min(lats), max(lons), max(lats)


def in_ring(ring: list[float], lon: float, lat: float) -> bool:
    inside = False
    count = len(ring) // 2
    x0, y0 = ring[2 * count - 2], ring[2 * count - 1]
    for i in range(count):
        x1, y1 = ring[2 * i], ring[2 * i + 1]
        if (y0 > lat) != (y1 > lat) and lon < x0 + (lat - y0) * (x1 - x0) / (y1 - y0):
            inside = not inside
        x0, y0 = x1, y1
    return inside


def contains(shape: list[list[list[float]]], lon: float, lat: float) -> bool:
    """点が形の中にあるか (穴の中は外)。"""
    for part in shape:
        if in_ring(part[0], lon, lat) and not any(in_ring(hole, lon, lat) for hole in part[1:]):
            return True
    return False


def wrap(delta: float) -> float:
    return (delta + 180) % 360 - 180


def distance_km(lon0: float, lat0: float, lon1: float, lat1: float) -> float:
    k = math.cos(math.radians((lat0 + lat1) / 2))
    return math.hypot(wrap(lon1 - lon0) * k, lat1 - lat0) * KM_PER_DEGREE


def nearest(shapes: list[list[list[list[float]]]], lon: float, lat: float) -> tuple[float, float, float, list[float]]:
    """形の縁の頂点のうち (lon, lat) にいちばん近いもの。[距離 (km), 経度, 緯度, その頂点のある輪]。形が空なら距離は無限大。"""
    best: tuple[float, float, float, list[float]] = (math.inf, 0.0, 0.0, [])
    k = math.cos(math.radians(lat))
    for shape in shapes:
        for part in shape:
            ring = part[0]
            for i in range(0, len(ring), 2):
                d = math.hypot(wrap(ring[i] - lon) * k, ring[i + 1] - lat)
                if d < best[0]:
                    best = (d, ring[i], ring[i + 1], ring)
    return best[0] * KM_PER_DEGREE, best[1], best[2], best[3]


def origin(shapes: list[list[list[list[float]]]], lon: float, lat: float) -> tuple[float, float, float] | None:
    """形の縁のうち (lon, lat) にいちばん近い点から、その多角形の重心へ向かって少し入った点 [経度, 緯度] と、そこからの距離 (km)。"""
    distance, near_lon, near_lat, ring = nearest(shapes, lon, lat)
    if not ring:
        return None
    count = len(ring) // 2
    centre_lon = near_lon + sum(wrap(ring[i] - near_lon) for i in range(0, len(ring), 2)) / count
    centre_lat = sum(ring[i] for i in range(1, len(ring), 2)) / count
    to_site = distance_km(near_lon, near_lat, lon, lat)
    to_centre = distance_km(near_lon, near_lat, centre_lon, centre_lat)
    inset = min(to_centre * INSET_CENTRE_SHARE, max(INSET_MIN_KM, min(INSET_MAX_KM, to_site * INSET_SHARE)))
    share = inset / to_centre if to_centre > 1e-6 else 0
    from_lon = near_lon + wrap(centre_lon - near_lon) * share
    from_lat = near_lat + (centre_lat - near_lat) * share
    return wrap(from_lon), from_lat, distance_km(from_lon, from_lat, lon, lat)


def clean(name: str) -> str:
    """勢力の名前から、括弧の中と「軍」などを除く。"""
    name = re.sub(r"[（(].*?[）)]", "", name).strip()
    return SUFFIX.sub("", name).strip()


def match(name: str, candidates: list[tuple[int, str, str, float]], distance=None) -> int | None:
    """勢力の名前を国につなぐ。candidates は [entities の番号, 日本語名, 英語名, 面積]。つながらなければ None。

    名前を含むだけの国がいくつもあるときは、distance (entities の番号 → 戦いの場所までの距離) の近い国、同じなら広い国を選ぶ
    (「フランス」が、北アメリカの戦いではヌーベルフランスに、ヨーロッパの戦いではフランス王国につながる)。
    """
    short = clean(name)
    if len(short) < 1:
        return None
    for entity, ja, en, _ in candidates:
        if short == ja or name == ja or short == en:
            return entity
    found: list[tuple[float, float, int]] = []
    words = ALIASES.get(short)
    for entity, ja, en, area in candidates:
        if words is not None:
            if ja and any(word in ja for word in words):
                found.append((-distance(entity) if distance else 0.0, area, entity))
            continue
        if ja and len(short) >= 2 and (short in ja or (len(ja) >= 2 and ja in short) or short.startswith(ja)):
            found.append((-distance(entity) if distance else 0.0, area, entity))
        elif en and len(en) >= 5 and en in name:
            found.append((-distance(entity) if distance else 0.0, area, entity))
    return max(found)[2] if found else None


class Index:
    """領土のデータを、年で引く。"""

    def __init__(self, document: dict, shapes: list) -> None:
        self.entities = document["entities"]
        self.records = document["records"]
        self.shapes = shapes
        self.boxes = [bounds(shape) if shape else (0.0, 0.0, 0.0, 0.0) for shape in shapes]

    def active(self, year: int, slack: int = 0) -> list[int]:
        out = []
        for index, record in enumerate(self.records):
            if record["from"] > year + slack:
                break  # from の順に並んでいる
            if record["to"] >= year - slack and not self.entities[record["e"]].get("relation"):
                out.append(index)
        return out

    def owner(self, rows: list[int], lon: float, lat: float) -> int | None:
        """点を含む行のうち、いちばん狭いもの (まとめた全体は除く)。"""
        best = None
        for index in rows:
            if self.entities[self.records[index]["e"]].get("composite"):
                continue
            west, south, east, north = self.boxes[index]
            if not (west <= lon <= east and south <= lat <= north):
                continue
            if contains(self.shapes[index], lon, lat) and (best is None or self.records[index]["area"] < self.records[best]["area"]):
                best = index
        return best

    def family(self, rows: list[int], entity: int) -> set[int]:
        """その国と、それが属するまとまり (帝国の全体など)。同じまとまりの国どうしは、攻め込んだことにしない。"""
        out = {entity}
        for index in rows:
            record = self.records[index]
            if record["e"] == entity:
                out.update(member for member in record.get("memberOf", []) if not self.entities[member].get("relation"))
        return out


def invasions_of(index: Index, event: list, info: dict) -> list[list]:
    """1 つの戦いの、[攻め込んだ国, 根元の緯度, 根元の経度, 土地の持ち主] の並び。"""
    year, lat, lon = event[0], event[1], event[2]
    groups = info.get("groups")
    sides = info.get("sides")
    if not groups and not sides:
        return []
    # 攻め込まれた年のうちに持ち主が替わることがあるので、前の年の持ち主を先に見る
    owner_row = index.owner(index.active(year - 1), lon, lat)
    if owner_row is None:
        owner_row = index.owner(index.active(year), lon, lat)
    if owner_row is None:
        return []
    owner = index.records[owner_row]["e"]
    near = index.active(year, YEAR_SLACK)
    area: dict[int, float] = {}
    for row in near:
        entity = index.records[row]["e"]
        area[entity] = max(area.get(entity, 0), index.records[row]["area"])
    candidates = [(entity, index.entities[entity].get("ja") or "", index.entities[entity]["name"], size) for entity, size in area.items()]
    owner_family = index.family(near, owner)
    owner_name = index.entities[owner].get("ja") or index.entities[owner]["name"]
    rows_of: dict[int, list[int]] = {}
    for row in near:
        rows_of.setdefault(index.records[row]["e"], []).append(row)
    distances: dict[int, float] = {}

    def distance(entity: int) -> float:
        if entity not in distances:
            if any(contains(index.shapes[row], lon, lat) for row in rows_of[entity]):
                distances[entity] = 0.0
            else:
                distances[entity] = nearest([index.shapes[row] for row in rows_of[entity]], lon, lat)[0]
        return distances[entity]

    def related(entity: int) -> bool:
        """持ち主と同じまとまりの国か、名前が持ち主の名前を含む (含まれる) 国。"""
        if index.family(near, entity) & owner_family:
            return True
        name = index.entities[entity].get("ja") or index.entities[entity]["name"]
        return name in owner_name or owner_name in name

    def matched(names: list[str]) -> list[int]:
        out = []
        for name in names:
            entity = match(name, candidates, distance)
            if entity is not None and entity not in out:
                out.append(entity)
        return out

    if groups:
        sets = [matched(group) for group in groups]
        defending = [i for i, entities in enumerate(sets) if any(related(entity) for entity in entities)]
        if not defending:
            empty = [i for i, entities in enumerate(sets) if not entities]
            # どの側にも持ち主がいない。国につながらなかった側が 1 つだけなら、そこが持ち主の側だったとみなす
            if len(empty) == 1:
                defending = empty
            elif empty:
                return []
        attackers = [entity for i, entities in enumerate(sets) if i not in defending for entity in entities]
    else:
        entities = matched(sides)
        others = [entity for entity in entities if not related(entity)]
        attackers = others if len(entities) == 2 and len(others) == 1 else []
    attackers = sorted({entity for entity in attackers if not related(entity)}, key=lambda entity: -area[entity])
    rows = []
    for entity in attackers[:MAX_ATTACKERS]:
        if distance(entity) == 0:
            continue  # 自分の領土の中 (持ち主と重なっている)
        start = origin([index.shapes[row] for row in rows_of[entity]], lon, lat)
        if start is None or not MIN_LENGTH_KM <= start[2] <= MAX_LENGTH_KM:
            continue
        rows.append([entity, round(start[1], 2), round(start[0], 2), owner])
    return rows


def build(document: dict, shapes: list, events: dict, info: dict) -> dict[str, list]:
    index = Index(document, shapes)
    result: dict[str, list] = {}
    for event in events.get("events", []):
        rows = invasions_of(index, event, info.get(event[5]) or {})
        if rows:
            result[event[5]] = rows
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    document, shapes = load(args.directory)
    events = json.loads((args.directory / "events.json").read_text(encoding="utf-8"))
    info = json.loads((args.directory / "event-info.json").read_text(encoding="utf-8"))["info"]
    result = build(document, shapes, events, info)
    text = json.dumps({"_note": NOTE, "invasions": result}, ensure_ascii=False, separators=(",", ":"))
    (args.directory / "invasions.json").write_text(text + "\n", encoding="utf-8", newline="\n")
    arrows = sum(len(rows) for rows in result.values())
    print(f"戦い {len(events.get('events', []))} 件のうち {len(result)} 件に、矢印 {arrows} 本")


if __name__ == "__main__":
    main()
