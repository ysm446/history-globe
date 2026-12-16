import gzip
import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('build_territories', ROOT / 'scripts' / 'build-territories.py')
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


def feature(name, start, end, coordinates, kind='POLITY', wikidata='Q1', **extra):
    properties = {'Name': name, 'FromYear': start, 'ToYear': end, 'Area': 12.4, 'Type': kind,
                  'Wikipedia': name, 'Wikidata': wikidata, 'Components': '', 'MemberOf': ''}
    properties.update(extra)
    return {'properties': properties, 'geometry': {'type': 'Polygon', 'coordinates': coordinates}}


SQUARE = [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]


class QuantizeTest(unittest.TestCase):
    def test_ring_drops_closing_point_and_duplicates(self):
        ring = [[10.001, 20.0], [10.002, 20.0], [11, 20], [11, 21], [10.001, 20.0]]
        self.assertEqual(build.quantize_ring(ring), [(1000, 2000), (1100, 2000), (1100, 2100)])

    def test_ring_rejects_out_of_range(self):
        with self.assertRaises(ValueError):
            build.quantize_ring([[181, 0], [0, 0], [0, 1]])

    def test_geometry_drops_degenerate_rings(self):
        tiny = [[0, 0], [0.001, 0], [0, 0.001], [0, 0]]
        geometry = {'type': 'MultiPolygon', 'coordinates': [[SQUARE[0], tiny], [tiny, SQUARE[0]]]}
        polygons = build.quantize_geometry(geometry)
        self.assertEqual([[len(ring) for ring in polygon] for polygon in polygons], [[4]])


class BuildTest(unittest.TestCase):
    def setUp(self):
        self.features = [
            feature('B', 100, 200, SQUARE, wikidata='Q2', MemberOf='(A and B);(Other)'),
            feature('A', -50, 99, SQUARE),
            feature('A', -50, 10, SQUARE),
            feature('(A and B)', 100, 150, SQUARE, kind='RELATION', Components='A;B'),
        ]
        self.entities, self.index = build.build_entities(self.features)

    def test_entities_are_one_per_name(self):
        self.assertEqual([e['name'] for e in self.entities], ['B', 'A', '(A and B)'])
        self.assertTrue(self.entities[2]['relation'])
        self.assertNotIn('relation', self.entities[0])

    def test_records_are_sorted_and_point_to_entities(self):
        records, points, warnings = build.build_records(self.features, self.index)
        self.assertEqual([(r['from'], r['to']) for r in records], [(-50, 10), (-50, 99), (100, 150), (100, 200)])
        self.assertEqual(records[2]['components'], [self.index['A'], self.index['B']])
        self.assertEqual(records[3]['memberOf'], [self.index['(A and B)']])
        self.assertEqual(len(warnings), 1)  # (Other) は元データにない
        self.assertEqual(len(points), 4 * 4 * 4)  # 4 行 × 4 点 × (経度と緯度の 2 バイトずつ)
        self.assertEqual(records[0]['area'], 12)

    def test_names_skip_shared_ids_and_relations(self):
        entities, _ = build.build_entities([
            feature('Early X', 0, 1, SQUARE, wikidata='Q5'),
            feature('Late X', 2, 3, SQUARE, wikidata='Q5'),
            feature('Y', 0, 1, SQUARE, wikidata='Q6'),
            feature('(Y league)', 0, 1, SQUARE, kind='RELATION', wikidata='Q6'),
            feature('Z', 0, 1, SQUARE, wikidata='Q7'),
            feature('(Z)', 0, 1, SQUARE, wikidata='Q7'),
        ])
        labels = {'Q5': {'ja': 'エックス'}, 'Q6': {'ja': 'ワイ (古代)', 'jaWikipedia': 'ワイ'}, 'Q7': {'ja': 'ゼットの歴史'}}
        build.apply_names(entities, labels, {'Z': 'ゼット'})
        self.assertEqual([e['ja'] for e in entities], [None, None, 'ワイ', None, 'ゼット', 'ゼットの歴史'])
        self.assertTrue(entities[5]['composite'])
        self.assertEqual(entities[2]['jaWikipedia'], 'ワイ')


class BundledDataTest(unittest.TestCase):
    """同梱した assets/history が、説明どおりの形になっているか。"""

    def test_points_match_parts(self):
        document = json.loads((ROOT / 'assets' / 'history' / 'territories.json').read_text(encoding='utf-8'))
        raw = gzip.decompress((ROOT / 'assets' / 'history' / 'territories.bin.gz').read_bytes())
        count = sum(n for record in document['records'] for part in record['parts'] for n in part)
        self.assertEqual(count * 4, len(raw))
        self.assertEqual(document['unitsPerDegree'], build.UNITS_PER_DEGREE)
        entities = document['entities']
        starts = [record['from'] for record in document['records']]
        self.assertEqual(starts, sorted(starts))
        for record in document['records']:
            self.assertLess(record['e'], len(entities))
            self.assertLessEqual(record['from'], record['to'])
            for index in record.get('components', []) + record.get('memberOf', []):
                self.assertLess(index, len(entities))
        japan = next(e for e in entities if e['name'] == 'Japan')
        self.assertEqual(japan['ja'], '日本')


if __name__ == '__main__':
    unittest.main()
