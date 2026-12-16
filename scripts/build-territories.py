"""Cliopatria の領土データを、アプリが年ごとに引ける形 (assets/history/) に変換する。

使い方 (手元で 1 回だけ実行する。アプリの実行には要らない。標準ライブラリだけで動く):
  1. https://github.com/Seshat-Global-History-Databank/cliopatria から cliopatria.geojson.zip を落とす
  2. python scripts/build-territories.py <cliopatria.geojson.zip> assets/history --source-version v0.2.2

日本語の名前は Wikidata (CC0) のラベルから取る。--labels <file.json> を付けると、取った結果をそのファイルに
残し、次からはそこにあるものを取り直さない。--no-fetch を付けると Wikidata に問い合わせない。
手で決めた名前は scripts/territory-names-ja.json に書く (Wikidata より優先する)。

出力:
  territories.json    国の一覧 (entities) と、行の一覧 (records)
  territories.bin.gz  行の頂点。gzip を解くと 16 ビット整数 (リトルエンディアン) が経度、緯度の順に並ぶ

territories.json の中身:
  unitsPerDegree  頂点の整数は、度にこの数を掛けて丸めたもの
  entities[i]     name (元の英語名)、ja (日本語名。分からなければ null)、wikidata、wikipedia (英語版の記事名)、
                  jaWikipedia (日本語版の記事名。なければ null)、relation (国どうしの関係なら true)、
                  composite (複数の国をまとめた全体なら true。元の名前が括弧つきの国。形は構成する国の合計)
  records[i]      e (entities の番号)、from / to (その形だった最初と最後の年。紀元前は負)、area (km²)、
                  parts (多角形ごとの、輪ごとの頂点の数。輪の 1 つ目が外周で、残りは穴)、
                  components / memberOf (あれば。entities の番号の並び。
                  components は関係の当事国、memberOf はその行が属する関係)
records は from の順に並ぶ。頂点は records の順、parts の順に、間を空けずに並ぶ。
輪は閉じる点 (最初の点の繰り返し) を持たない。読む側は src/renderer の読み込みと揃える。
"""

import argparse
import gzip
import io
import json
import re
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import Counter
from pathlib import Path

UNITS_PER_DEGREE = 100  # 0.01 度 (約 1.1 km)。経度 ±180 度が 16 ビットに収まる
FORMAT_VERSION = 1
USER_AGENT = 'history-globe-build/0.1 (build script)'
WIKIDATA_API = 'https://www.wikidata.org/w/api.php'
WIKIDATA_BATCH = 50  # wbgetentities は 1 回に 50 件まで
OVERRIDES = Path(__file__).with_name('territory-names-ja.json')


def quantize_ring(ring: list) -> list[tuple[int, int]]:
    """輪を整数の頂点にする。丸めて重なった隣の点と、閉じる点は落とす。"""
    out: list[tuple[int, int]] = []
    for lon, lat in (point[:2] for point in ring):
        x = round(lon * UNITS_PER_DEGREE)
        y = round(lat * UNITS_PER_DEGREE)
        if not (-18000 <= x <= 18000 and -9000 <= y <= 9000):
            raise ValueError(f'経緯度が範囲の外: {lon}, {lat}')
        if not out or out[-1] != (x, y):
            out.append((x, y))
    while len(out) > 1 and out[0] == out[-1]:
        out.pop()
    return out


def quantize_geometry(geometry: dict) -> list[list[list[tuple[int, int]]]]:
    """GeoJSON の Polygon / MultiPolygon を、多角形 → 輪 → 頂点 の並びにする。

    丸めて 3 点に満たなくなった輪は落とす。外周が落ちた多角形は、穴ごと落とす。
    """
    kind = geometry['type']
    if kind == 'Polygon':
        polygons = [geometry['coordinates']]
    elif kind == 'MultiPolygon':
        polygons = geometry['coordinates']
    else:
        raise ValueError(f'扱えない図形: {kind}')
    out = []
    for polygon in polygons:
        rings = [quantize_ring(ring) for ring in polygon]
        if not rings or len(rings[0]) < 3:
            continue
        out.append([rings[0]] + [ring for ring in rings[1:] if len(ring) >= 3])
    return out


def is_relation(properties: dict) -> bool:
    return properties['Type'] != 'POLITY'


def build_entities(features: list[dict]) -> tuple[list[dict], dict[str, int]]:
    """名前ごとに 1 つの国にまとめる。Wikidata の ID が行で割れるときは、いちばん多いものを取る。"""
    order: list[str] = []
    wikidata: dict[str, Counter] = {}
    first: dict[str, dict] = {}
    for feature in features:
        properties = feature['properties']
        name = properties['Name']
        if name not in first:
            first[name] = properties
            wikidata[name] = Counter()
            order.append(name)
        if properties.get('Wikidata'):
            wikidata[name][properties['Wikidata']] += 1
    entities = []
    for name in order:
        properties = first[name]
        qid = wikidata[name].most_common(1)[0][0] if wikidata[name] else None
        entity = {
            'name': name,
            'ja': None,
            'wikidata': qid,
            'wikipedia': properties.get('Wikipedia') or None,
            'jaWikipedia': None,
        }
        if is_relation(properties):
            entity['relation'] = True
        elif name.startswith('('):
            entity['composite'] = True
        entities.append(entity)
    return entities, {name: index for index, name in enumerate(order)}


def strip_qualifier(label: str) -> str:
    """ラベルの末尾の、同名を区別するための括弧書き (「陳 (春秋)」の「(春秋)」) を落とす。"""
    return re.sub(r'\s*[(（][^()（）]*[)）]$', '', label).strip()


def apply_names(entities: list[dict], labels: dict[str, dict], overrides: dict[str, str]) -> None:
    """日本語の名前を入れる。

    Wikidata のラベルは、その ID を使う国が 1 つだけのときに使う。同じ ID を複数の国が使っているとき
    (時代で分けた国が 1 つの項目を指しているなど) は、どれも同じ名前になってしまうので使わない。
    国どうしの関係は、ID が当事国の片方を指しているので使わない。
    ラベルが地図の名前に向かないもの (「〜の歴史」など) は、手で決めた名前で上書きする。
    """
    # まとめた全体 (composite) は、構成する国と同じ ID を指すことが多いので、分けて数える
    users = Counter((bool(e.get('composite')), e['wikidata']) for e in entities if e['wikidata'] and not e.get('relation'))
    for entity in entities:
        label = labels.get(entity['wikidata'] or '', {})
        if not entity.get('relation') and users[(bool(entity.get('composite')), entity['wikidata'])] == 1:
            entity['ja'] = strip_qualifier(label.get('ja') or '') or None
            entity['jaWikipedia'] = label.get('jaWikipedia') or None
        if entity['name'] in overrides:
            entity['ja'] = overrides[entity['name']]


def build_records(features: list[dict], index: dict[str, int]) -> tuple[list[dict], bytes, list[str]]:
    """行の一覧と、頂点のバイト列を作る。3 つ目は、見つからなかった名前などの注意。"""
    warnings: list[str] = []
    rows = []
    for feature in features:
        properties = feature['properties']
        polygons = quantize_geometry(feature['geometry'])
        if not polygons:
            warnings.append(f"形がなくなった行を落とした: {properties['Name']} {properties['FromYear']}")
            continue
        rows.append((properties, polygons))
    rows.sort(key=lambda row: (row[0]['FromYear'], row[0]['ToYear'], row[0]['Name']))

    def lookup(name: str, owner: str) -> int | None:
        if name not in index:
            warnings.append(f'{owner} が指す名前が見つからない: {name}')
            return None
        return index[name]

    records = []
    buffer = io.BytesIO()
    for properties, polygons in rows:
        name = properties['Name']
        record = {
            'e': index[name],
            'from': properties['FromYear'],
            'to': properties['ToYear'],
            'area': round(properties.get('Area') or 0),
            'parts': [[len(ring) for ring in polygon] for polygon in polygons],
        }
        for key, source in (('components', 'Components'), ('memberOf', 'MemberOf')):
            found = [lookup(part, name) for part in (properties.get(source) or '').split(';') if part]
            found = [part for part in found if part is not None]
            if found:
                record[key] = found
        records.append(record)
        for polygon in polygons:
            for ring in polygon:
                flat = [value for point in ring for value in point]
                buffer.write(struct.pack(f'<{len(flat)}h', *flat))
    return records, buffer.getvalue(), warnings


def get_json(request: urllib.request.Request) -> dict:
    """混んでいる (429) か、サーバー側の失敗 (5xx) のときは、待ってからやり直す。"""
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if attempt == 4 or (error.code != 429 and error.code < 500):
                raise
            retry_after = error.headers.get('Retry-After', '')
            wait = int(retry_after) if retry_after.isdigit() else 10 * (attempt + 1)
            print(f'wikidata {error.code}。{wait} 秒待つ')
            time.sleep(min(wait, 120))
    raise AssertionError('ここには来ない')


def fetch_labels(qids: list[str], known: dict[str, dict]) -> dict[str, dict]:
    """Wikidata から日本語のラベルと、日本語版 Wikipedia の記事名を取る。known にあるものは取り直さない。"""
    labels = dict(known)
    missing = [qid for qid in qids if qid not in labels]
    for start in range(0, len(missing), WIKIDATA_BATCH):
        batch = missing[start:start + WIKIDATA_BATCH]
        query = urllib.parse.urlencode({
            'action': 'wbgetentities',
            'format': 'json',
            'ids': '|'.join(batch),
            'props': 'labels|sitelinks',
            'languages': 'ja',
            'sitefilter': 'jawiki',
        })
        request = urllib.request.Request(f'{WIKIDATA_API}?{query}', headers={'User-Agent': USER_AGENT})
        found = get_json(request).get('entities', {})
        for qid in batch:
            item = found.get(qid, {})
            labels[qid] = {
                'ja': item.get('labels', {}).get('ja', {}).get('value'),
                'jaWikipedia': item.get('sitelinks', {}).get('jawiki', {}).get('title'),
            }
        print(f'wikidata {min(start + WIKIDATA_BATCH, len(missing))}/{len(missing)}')
        time.sleep(0.5)
    return labels


def read_features(path: str) -> list[dict]:
    if path.endswith('.zip'):
        with zipfile.ZipFile(path) as archive:
            name = next(n for n in archive.namelist() if n.endswith('.geojson'))
            return json.loads(archive.read(name))['features']
    with open(path, encoding='utf-8') as file:
        return json.load(file)['features']


def main() -> None:
    parser = argparse.ArgumentParser(description='Cliopatria をアプリ用の領土データに変換する')
    parser.add_argument('source', help='cliopatria.geojson か、その zip')
    parser.add_argument('out_dir', help='出力先 (assets/history)')
    parser.add_argument('--source-version', default='', help='元データの版 (例: v0.2.2)')
    parser.add_argument('--labels', help='Wikidata から取った名前を残すファイル')
    parser.add_argument('--no-fetch', action='store_true', help='Wikidata に問い合わせない')
    args = parser.parse_args()

    features = read_features(args.source)
    entities, index = build_entities(features)
    records, points, warnings = build_records(features, index)

    labels: dict[str, dict] = {}
    if args.labels and Path(args.labels).exists():
        labels = json.loads(Path(args.labels).read_text(encoding='utf-8'))
    if not args.no_fetch:
        labels = fetch_labels(sorted({e['wikidata'] for e in entities if e['wikidata']}), labels)
        if args.labels:
            Path(args.labels).write_text(json.dumps(labels, ensure_ascii=False, indent=0), encoding='utf-8')
    overrides = json.loads(OVERRIDES.read_text(encoding='utf-8')) if OVERRIDES.exists() else {}
    for name in overrides:
        if name not in index:
            warnings.append(f'{OVERRIDES.name} の名前が元データにない: {name}')
    apply_names(entities, labels, overrides)

    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    document = {
        'version': FORMAT_VERSION,
        'source': 'Cliopatria ' + args.source_version if args.source_version else 'Cliopatria',
        'license': 'CC BY 4.0',
        'unitsPerDegree': UNITS_PER_DEGREE,
        'entities': entities,
        'records': records,
    }
    (out / 'territories.json').write_text(
        json.dumps(document, ensure_ascii=False, separators=(',', ':')), encoding='utf-8', newline='\n')
    # mtime を 0 にして、同じ入力なら同じバイト列になるようにする
    with open(out / 'territories.bin.gz', 'wb') as raw:
        with gzip.GzipFile(filename='', mode='wb', fileobj=raw, compresslevel=9, mtime=0) as packed:
            packed.write(points)

    polities = [e for e in entities if not e.get('relation') and not e.get('composite')]
    named = sum(1 for e in polities if e['ja'])
    print(f'entities {len(entities)} (国 {len(polities)}、うち日本語名あり {named})')
    print(f'records {len(records)}, points {len(points) // 4}')
    for warning in warnings:
        print('注意:', warning, file=sys.stderr)


if __name__ == '__main__':
    main()
