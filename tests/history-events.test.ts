import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { eventWindow, HistoryEvents, minLinksAt, type EventDocument } from '../src/renderer/history-events.ts';

const sample: EventDocument = {
  events: [
    [-480, 38.8, 22.5, 83, 'テルモピュライの戦い', 'Q1'],
    [-480, 38.0, 23.6, 67, 'サラミスの海戦', 'Q2'],
    [-216, 41.3, 16.1, 68, 'カンナエの戦い', 'Q3'],
    [1600, 35.4, 136.5, 47, '関ヶ原の戦い', 'Q4'],
    [1603, 50.0, 10.0, 9, '小さな戦い', 'Q5'],
    [1615, 34.7, 135.5, 30, '大坂夏の陣', 'Q6'],
  ],
};

test('古い時代ほど、前後の広い年の出来事を出す', () => {
  assert.equal(eventWindow(1900), 1);
  assert.equal(eventWindow(1600), 2);
  assert.equal(eventWindow(500), 7);
  assert.equal(eventWindow(-2000), 36);
});

test('年の前後の出来事を、記事の多い順に返す', () => {
  const events = new HistoryEvents(sample);
  assert.deepEqual(events.near(-480, 10).map((e) => e.name), ['テルモピュライの戦い', 'サラミスの海戦']);
  assert.deepEqual(events.near(1601, 10).map((e) => e.name), ['関ヶ原の戦い', '小さな戦い']);
  assert.deepEqual(events.near(1601, 1).map((e) => e.name), ['関ヶ原の戦い']);
  assert.deepEqual(events.near(1608, 10), []);
  assert.deepEqual(events.near(1610, 10, 10).map((e) => e.name), ['関ヶ原の戦い', '大坂夏の陣', '小さな戦い']);
  // すでに起きたものだけ
  assert.deepEqual(events.near(1610, 10, 10, 0).map((e) => e.name), ['関ヶ原の戦い', '小さな戦い']);
  assert.deepEqual(events.near(1601, 10, 0, 0), []);
});

test('引いているときは、記事の多い出来事だけ', () => {
  assert.ok(minLinksAt(2) > minLinksAt(0.8));
  assert.equal(minLinksAt(0.1), 0);
});

test('同梱のデータは年の順で、座標と名前がそろっている', () => {
  const document = JSON.parse(readFileSync(new URL('../assets/history/events.json', import.meta.url), 'utf8')) as EventDocument;
  assert.ok(document.events.length > 1000);
  let previous = -Infinity;
  for (const [year, lat, lon, links, name, id] of document.events) {
    assert.ok(year >= previous && year >= -3400 && year <= 2100);
    previous = year;
    assert.ok(Math.abs(lat) <= 90 && Math.abs(lon) <= 180);
    assert.ok(links >= 1 && name.length > 0 && /^Q\d+$/.test(id));
  }
  const events = new HistoryEvents(document);
  assert.ok(events.near(1600, 40).some((e) => e.name === '関ヶ原の戦い'));
});

test('戦争中の国と、始まった戦争、終わった戦争', async () => {
  const { HistoryWars } = await import('../src/renderer/history-events.ts');
  const entities = [{ wikidata: 'Q1' }, { wikidata: 'Q2' }, { wikidata: 'Q1' }, { wikidata: 'Q3', relation: true }, { wikidata: null }];
  const wars = new HistoryWars(
    {
      events: [],
      wars: [
        [1337, 1453, 128, '百年戦争', 'Q10', ['Q1', 'Q2']],
        [1400, 1410, 20, '小さな戦争', 'Q11', ['Q2', 'Q3']],
        [722, 1492, 91, '長すぎる一連の戦い', 'Q12', ['Q1', 'Q2']],
        [1500, 1500, 30, '終わりの分からない戦争', 'Q13', ['Q1', 'Q2']],
      ],
    },
    entities,
  );
  assert.equal(wars.count, 3);
  assert.deepEqual([...wars.atWar(1405)].sort(), [[0, '百年戦争'], [1, '百年戦争'], [2, '百年戦争']]);
  assert.deepEqual([...wars.atWar(1460)], []);
  assert.equal(wars.warsAt(1405).get(1)?.id, 'Q10');
  assert.deepEqual(wars.byId('Q11')?.entities, [1]);
  assert.equal(wars.byId('Q12'), null);
  assert.deepEqual(wars.started(1336, 1337).map((war) => war.name), ['百年戦争']);
  assert.deepEqual(wars.ended(1452, 1500).map((war) => war.name), ['百年戦争']);
});

test('開戦した国の領土の行を、広い順に同じ国をまとめて選ぶ', async () => {
  const { warRecordsAt } = await import('../src/renderer/history-events.ts');
  const entities = [{}, {}, { relation: true }, {}];
  const records = [
    { e: 0, from: 1700, to: 1800, area: 300 },
    { e: 0, from: 1750, to: 1800, area: 500 },
    { e: 1, from: 1750, to: 1790, area: 1200 },
    { e: 2, from: 1750, to: 1790, area: 9000 },
    { e: 3, from: 1776, to: 1800, area: 800 }, // 開戦の 1 年後に成立した国
  ];
  assert.deepEqual(warRecordsAt(records, entities, [0, 1, 2, 3], 1775), [2, 4, 1]);
  assert.deepEqual(warRecordsAt(records, entities, [0, 1, 3], 1775, 2), [2, 4]);
});

test('交戦した勢力は、側ごとに分かれていれば陣営ごとに並べる', async () => {
  const { sideFacts } = await import('../src/renderer/history-events.ts');
  assert.deepEqual(sideFacts({ groups: [['東軍', '徳川家康'], ['西軍']], sides: ['東軍', '西軍'], result: '東軍の勝利' }, '交戦'), [
    ['陣営 1', '東軍、徳川家康'],
    ['陣営 2', '西軍'],
    ['結果', '東軍の勝利'],
  ]);
  assert.deepEqual(sideFacts({ sides: ['ロシア帝国', '大日本帝国'] }, '交戦'), [['交戦', 'ロシア帝国、大日本帝国']]);
  assert.deepEqual(sideFacts(undefined, '交戦'), []);
  // 指揮官、兵力、損害は、側ごとに陣営のすぐ下。書かれていない側の行は出さない
  assert.deepEqual(
    sideFacts({ groups: [['フランス'], ['オーストリア', 'ロシア']], commanders: [['ナポレオン'], []], strength: ['73,000人', '84,500人'], casualties: ['', '死傷者15,000人'], result: 'フランスの勝利' }, '交戦'),
    [
      ['陣営 1', 'フランス'],
      ['指揮官 1', 'ナポレオン'],
      ['兵力 1', '73,000人'],
      ['陣営 2', 'オーストリア、ロシア'],
      ['兵力 2', '84,500人'],
      ['損害 2', '死傷者15,000人'],
      ['結果', 'フランスの勝利'],
    ],
  );
  // 側に分けられなかった記事でも、兵力は出す
  assert.deepEqual(sideFacts({ sides: ['東軍', '西軍'], strength: ['7万', '8万'] }, '交戦'), [
    ['交戦', '東軍、西軍'],
    ['兵力 1', '7万'],
    ['兵力 2', '8万'],
  ]);
});
