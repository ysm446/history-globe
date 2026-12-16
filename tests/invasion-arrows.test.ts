// 攻め込んだ国から戦いの場所へ伸ばす矢印 (src/renderer/invasion-arrows.ts)
import assert from 'node:assert/strict';
import test from 'node:test';
import { greatCircle, InvasionArrows, invasionArrows, invasionFact, type InvasionData } from '../src/renderer/invasion-arrows.ts';
import type { HistoryEvent } from '../src/renderer/history-events.ts';

const battle = (id: string, links: number): HistoryEvent => ({ id, name: id, year: 1805, lat: 49.1, lon: 16.8, links });
const DATA: InvasionData = { Q1: [[3, 48.3, 15, 7]], Q2: [[4, 50, 20, 7], [5, 52, 10, 8]] };

test('近い 2 点はそのまま結び、遠い 2 点は大円に沿って点を足す', () => {
  assert.deepEqual(greatCircle([48, 15], [49, 16]), [[48, 15], [49, 16]]);
  const far = greatCircle([0, 0], [0, 90]);
  assert.ok(far.length > 5);
  assert.deepEqual(far[0], [0, 0]);
  assert.deepEqual(far[far.length - 1], [0, 90]);
  for (const [lat, lon] of far) assert.ok(Math.abs(lat) < 1e-9 && lon >= 0 && lon <= 90);
  // 高緯度では、同じ緯度をたどらずに極の側へふくらむ
  const high = greatCircle([60, 0], [60, 90]);
  assert.ok(high[Math.floor(high.length / 2)][0] > 65);
});

test('出ている戦いの矢印を、優先する順に限りまで並べる', () => {
  const events = [battle('Q1', 40), battle('Q2', 10), battle('Q9', 50)];
  const all = invasionArrows(events, DATA);
  assert.deepEqual(all.map((arrow) => arrow.id), ['Q1:3', 'Q2:4', 'Q2:5']);
  assert.deepEqual(all[0].points[all[0].points.length - 1], [49.1, 16.8]);
  assert.deepEqual(invasionArrows(events, DATA, { minLinks: 30 }).map((arrow) => arrow.id), ['Q1:3']);
  assert.deepEqual(invasionArrows(events, DATA, { limit: 2 }).map((arrow) => arrow.id), ['Q1:3', 'Q2:4']);
});

test('札の文は、持ち主ごとにまとめる', () => {
  const name = (entity: number): string => `国${entity}`;
  assert.equal(invasionFact(undefined, name), null);
  assert.equal(invasionFact(DATA.Q1, name), '国3 → 国7');
  assert.equal(invasionFact([[4, 0, 0, 7], [5, 0, 0, 7]], name), '国4、国5 → 国7');
  assert.equal(invasionFact(DATA.Q2, name), '国4 → 国7 / 国5 → 国8');
});

test('同じ矢印は出したままにし、要らなくなったものだけを消す', async () => {
  const added: string[] = [];
  const removed: string[] = [];
  const arrows = new InvasionArrows({
    add: async (spec) => {
      const id = JSON.stringify(spec.type === 'arrow' ? spec.points[0] : null);
      added.push(id);
      return { remove: () => void removed.push(id) };
    },
  });
  const events = [battle('Q1', 40), battle('Q2', 10)];
  arrows.set(invasionArrows(events, DATA));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(added.length, 3);
  arrows.set(invasionArrows(events, DATA));
  assert.equal(added.length, 3);
  arrows.set(invasionArrows(events, DATA, { minLinks: 30 }));
  assert.deepEqual(removed, ['[50,20]', '[52,10]']);
  assert.equal(arrows.count, 1);
  // まとめて消されたあとは、覚えている分を忘れて出し直す
  arrows.forget();
  arrows.set(invasionArrows(events, DATA, { minLinks: 30 }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(added.length, 4);
  // 作るのを待つ間に要らなくなったものは、できたらすぐに消す
  arrows.set(invasionArrows(events, DATA));
  arrows.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(arrows.count, 0);
  assert.equal(removed.length, added.length - 1); // 忘れた 1 本は、すでに消されているので消し直さない
});

test('矢印の伸びる時間は、年送りが速いほど短い', async () => {
  const { revealSeconds } = await import('../src/renderer/invasion-arrows.ts');
  assert.equal(revealSeconds(0, 2), 2);
  assert.equal(revealSeconds(2, 2), 0.5);
  assert.ok(revealSeconds(4, 2) < revealSeconds(2, 2));
  assert.equal(revealSeconds(1000, 2), 0.25);
  assert.equal(revealSeconds(0.1, 2), 2);
});

test('カメラを引くと矢印は太くなり、短い矢印は根元を後ろへ延ばす', async () => {
  const { arrowShape, distanceKm, widthStep } = await import('../src/renderer/invasion-arrows.ts');
  const from: [number, number] = [48.3, 15];
  const to: [number, number] = [49.1, 16.8];
  const length = distanceKm(from, to);
  assert.ok(length > 140 && length < 170);
  // 寄っているときは、長さから決めた太さで、根元はそのまま
  const near = arrowShape(from, to, 0);
  assert.deepEqual(near.from, from);
  assert.equal(near.width, 10);
  // 引いているときは下限の太さになり、長さが太さの 6 倍になるまで、同じ向きの後ろへ延びる
  const far = arrowShape(from, to, 100);
  assert.equal(far.width, 100);
  assert.ok(Math.abs(distanceKm(far.from, to) - 600) < 1);
  assert.ok(Math.abs(distanceKm(far.from, from) + length - 600) < 1);
  // 太さの下限は √2 倍刻み
  assert.equal(widthStep(100), widthStep(105));
  assert.notEqual(widthStep(100), widthStep(140));
  assert.equal(widthStep(0), 0);
});

test('矢印は攻め込んだ国の色にし、太さや色が変わったら作り直す', () => {
  const events = [battle('Q1', 40)];
  const plain = invasionArrows(events, DATA);
  const coloured = invasionArrows(events, DATA, { colorOf: (entity) => (entity === 3 ? '#3366ff' : null) });
  assert.equal(coloured[0].color, '#3366ff');
  assert.equal(coloured[0].id, plain[0].id);
  assert.notEqual(coloured[0].key, plain[0].key);
  assert.notEqual(invasionArrows(events, DATA, { minWidthKm: 100 })[0].key, plain[0].key);
  assert.equal(invasionArrows([battle('Q2', 40)], DATA, { colorOf: () => null })[0].color, plain[0].color);
});
