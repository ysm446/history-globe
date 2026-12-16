import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Territories, type TerritoryDocument } from '../src/renderer/territory-data.ts';
import { lifeEvents, lifeEventsBetween, pointInShape } from '../src/renderer/territory-life.ts';

const square = (x: number, y: number, size: number): number[] => [x, y, x + size, y, x + size, y + size, x, y + size];
const entity = (name: string, extra = {}) => ({ name, ja: null, wikidata: null, wikipedia: null, jaWikipedia: null, ...extra });

// A: 最初からあり、100 年まで。同じ場所で B (時代の区切り) が 101 年に始まる。
// C: 50〜150 年、離れた場所。D: 200 年から最後まで。R は関係
function sample(): Territories {
  const document: TerritoryDocument = {
    version: 1,
    unitsPerDegree: 100,
    entities: [entity('A'), entity('B'), entity('C'), entity('D'), entity('(R)', { relation: true })],
    records: [
      { e: 0, from: -100, to: 100, area: 500_000, parts: [[4]] },
      { e: 4, from: 10, to: 20, area: 1, parts: [[4]] },
      { e: 2, from: 50, to: 99, area: 30_000, parts: [[4]] },
      { e: 2, from: 100, to: 150, area: 60_000, parts: [[4]] },
      { e: 1, from: 101, to: 300, area: 600_000, parts: [[4]] },
      { e: 3, from: 200, to: 300, area: 2_000_000, parts: [[4]] },
    ],
  };
  const points = [...square(0, 0, 1000), ...square(0, 0, 10), ...square(5000, 5000, 100), ...square(5000, 5000, 200), ...square(-100, -100, 1500), ...square(-5000, 0, 2000)];
  return new Territories(document, Int16Array.from(points));
}

test('点が形の内側にあるか。穴の中は外', () => {
  const shape = [[[0, 0, 10, 0, 10, 10, 0, 10], [4, 4, 6, 4, 6, 6, 4, 6]]];
  assert.ok(pointInShape(2, 2, shape));
  assert.ok(!pointInShape(5, 5, shape));
  assert.ok(!pointInShape(12, 5, shape));
});

test('成立と滅亡を年の順に返す。同じ場所で次の国が始まる滅亡は出さない', () => {
  const events = lifeEvents(sample());
  assert.deepEqual(
    events.map((event) => [event.year, event.kind, event.entity]),
    [
      [50, 'rise', 2],
      [101, 'rise', 1],
      [151, 'fall', 2],
      [200, 'rise', 3],
    ],
  );
  // 広さは、その国が一番広かったとき
  assert.equal(events[0].area, 60_000);
  assert.equal(events[2].record, 3);
});

test('年の範囲で取り出す (始まりは含めず、終わりは含める)', () => {
  const events = lifeEvents(sample());
  assert.deepEqual(lifeEventsBetween(events, 50, 101).map((event) => event.year), [101]);
  assert.deepEqual(lifeEventsBetween(events, 49, 50).map((event) => event.year), [50]);
  assert.deepEqual(lifeEventsBetween(events, 300, 400), []);
});
