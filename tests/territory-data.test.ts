import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Territories, type TerritoryDocument } from '../src/renderer/territory-data.ts';

const square = (x: number, y: number, size: number): number[] => [x, y, x + size, y, x + size, y + size, x, y + size];

function sample(): Territories {
  const document: TerritoryDocument = {
    version: 1,
    unitsPerDegree: 100,
    entities: [
      { name: 'A', ja: 'エー', wikidata: null, wikipedia: null, jaWikipedia: null },
      { name: 'B', ja: null, wikidata: null, wikipedia: null, jaWikipedia: null },
      { name: '(A and B)', ja: null, wikidata: null, wikipedia: null, jaWikipedia: null, relation: true },
      { name: '(A whole)', ja: null, wikidata: null, wikipedia: null, jaWikipedia: null, composite: true },
    ],
    records: [
      { e: 0, from: -100, to: 50, area: 10, parts: [[4]] },
      { e: 1, from: -100, to: 200, area: 500, parts: [[4, 4], [4]] },
      { e: 2, from: 0, to: 100, area: 900, parts: [[4]] },
      { e: 0, from: 51, to: 300, area: 800, parts: [[4]] },
      { e: 3, from: 60, to: 300, area: 9000, parts: [[4]] },
    ],
  };
  const points = [
    ...square(100, 200, 100),
    ...square(-18000, -9000, 1000), ...square(-17900, -8900, 100), ...square(5000, 5000, 100),
    ...square(0, 0, 100),
    ...square(1000, 2000, 300),
    ...square(1000, 2000, 400),
  ];
  return new Territories(document, Int16Array.from(points));
}

test('その年の国を、広い順に返す。関係と、まとめた全体は含めない', () => {
  const data = sample();
  assert.deepEqual(data.activeAt(-200), []);
  assert.deepEqual(data.activeAt(0), [1, 0]);
  assert.deepEqual(data.activeAt(50), [1, 0]);
  assert.deepEqual(data.activeAt(51), [3, 1]);
  assert.deepEqual(data.activeAt(250), [3]);
  assert.deepEqual(data.activeAt(301), []);
});

test('形を度に直して返す', () => {
  const data = sample();
  assert.deepEqual(data.shape(0), [[[1, 2, 2, 2, 2, 3, 1, 3]]]);
  const b = data.shape(1);
  assert.equal(b.length, 2);
  assert.equal(b[0].length, 2);
  assert.deepEqual(b[0][0].slice(0, 2), [-180, -90]);
  assert.deepEqual(b[1][0].slice(0, 2), [50, 50]);
  assert.deepEqual(data.shape(3)[0][0].slice(0, 4), [10, 20, 13, 20]);
});

test('年の範囲と名前', () => {
  const data = sample();
  assert.equal(data.firstYear, -100);
  assert.equal(data.lastYear, 300);
  assert.equal(data.name(0), 'エー');
  assert.equal(data.name(1), 'B');
});

test('頂点の数が合わなければ読み込まない', () => {
  assert.throws(() => new Territories({ version: 1, unitsPerDegree: 100, entities: [], records: [] }, new Int16Array(2)));
});

test('まとめた表示と分けた表示に分ける', () => {
  const entity = (name: string, composite = false) => ({ name, ja: null, wikidata: null, wikipedia: null, jaWikipedia: null, ...(composite ? { composite } : {}) });
  const document: TerritoryDocument = {
    version: 1,
    unitsPerDegree: 100,
    entities: [entity('Home'), entity('Colony'), entity('(Empire)', true), entity('Other'), entity('(Inner)', true), entity('Town'), entity('(Empty)', true)],
    records: [
      { e: 0, from: 0, to: 10, area: 5, parts: [[3]], memberOf: [2] },
      { e: 1, from: 0, to: 10, area: 9, parts: [[3]], memberOf: [2] },
      { e: 2, from: 0, to: 5, area: 20, parts: [[3]] },
      { e: 3, from: 0, to: 10, area: 7, parts: [[3]] },
      { e: 4, from: 0, to: 5, area: 2, parts: [[3]], memberOf: [2] },
      { e: 5, from: 0, to: 10, area: 1, parts: [[3]], memberOf: [4] },
      { e: 6, from: 0, to: 10, area: 3, parts: [[3]] },
    ],
  };
  const data = new Territories(document, new Int16Array(7 * 3 * 2));
  const early = data.groupsAt(3);
  assert.deepEqual(early.merged, [2, 3, 6]);
  assert.deepEqual(early.split, [1, 3, 0, 6, 5]); // (Empty) は構成する国がないので、全体のまま
  assert.deepEqual([...early.owner], [[0, 2], [1, 2], [5, 2]]); // Town は (Inner) を通じて (Empire) に属する
  // 全体がなくなった年は、構成していた国がそれぞれ独り立ちする
  const late = data.groupsAt(8);
  assert.deepEqual(late.merged, [1, 3, 0, 6, 5]);
  assert.deepEqual(late.split, [1, 3, 0, 6, 5]);
  assert.equal(late.owner.size, 0);
});
