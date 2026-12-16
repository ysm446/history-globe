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
  assert.deepEqual(all.map((arrow) => arrow.key), ['Q1:3', 'Q2:4', 'Q2:5']);
  assert.deepEqual(all[0].points[0], [48.3, 15]);
  assert.deepEqual(all[0].points[all[0].points.length - 1], [49.1, 16.8]);
  assert.deepEqual(invasionArrows(events, DATA, 30).map((arrow) => arrow.key), ['Q1:3']);
  assert.deepEqual(invasionArrows(events, DATA, 0, 2).map((arrow) => arrow.key), ['Q1:3', 'Q2:4']);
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
  arrows.set(invasionArrows(events, DATA, 30));
  assert.deepEqual(removed, ['[50,20]', '[52,10]']);
  assert.equal(arrows.count, 1);
  // まとめて消されたあとは、覚えている分を忘れて出し直す
  arrows.forget();
  arrows.set(invasionArrows(events, DATA, 30));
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
