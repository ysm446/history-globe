import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignHues, assignShades, displayHue, findNeighbours, hueGap, MIN_HUE_GAP } from '../src/renderer/territory-colors.ts';

const box = (x: number, y: number, w: number, h: number): number[][][] => [[[x, y, x + w, y, x + w, y + h, x, y + h]]];

test('縁が接する国どうしを隣り合う国とする', () => {
  const shapes = new Map([
    [1, box(0, 0, 10, 10)],
    [2, box(10, 0, 10, 10)], // 1 の東隣
    [3, box(40, 0, 10, 10)], // 離れている
    [4, box(170, 0, 10, 10)],
    [5, box(-180, 0, 10, 10)], // 日付変更線をはさんで 4 の東隣
  ]);
  const neighbours = findNeighbours(shapes);
  assert.deepEqual([...neighbours.get(1)!], [2]);
  assert.deepEqual([...neighbours.get(2)!], [1]);
  assert.equal(neighbours.get(3)!.size, 0);
  assert.deepEqual([...neighbours.get(4)!], [5]);
});

test('色相の差は 180 度まで', () => {
  assert.equal(hueGap(10, 350), 20);
  assert.equal(hueGap(0, 180), 180);
});

test('隣の国とは色相を離し、覚えている色はぶつからない限り変えない', () => {
  const neighbours = new Map([
    [1, new Set([2, 3])],
    [2, new Set([1, 3])],
    [3, new Set([1, 2])],
    [4, new Set<number>()],
  ]);
  const remembered = new Map([[1, 100], [2, 105], [4, 100]]);
  const hues = assignHues([1, 2, 3, 4], neighbours, (key) => key, remembered);
  assert.equal(hues.get(1), 100);
  assert.equal(hues.get(4), 100); // 隣り合っていなければ同じ色でもよい
  for (const [a, b] of [[1, 2], [1, 3], [2, 3]]) assert.ok(hueGap(hues.get(a)!, hues.get(b)!) >= MIN_HUE_GAP);
  assert.equal(remembered.get(2), hues.get(2));
  // 同じ並びなら、次の年も同じ色
  assert.deepEqual(assignHues([1, 2, 3, 4], neighbours, (key) => key, remembered), hues);
});

test('隣り合う構成国は、濃淡の番号を変える', () => {
  const neighbours = new Map([
    [1, new Set([2, 3])],
    [2, new Set([1, 3])],
    [3, new Set([1, 2])],
  ]);
  const shades = assignShades([1, 2, 3], neighbours, 3);
  assert.equal(new Set(shades.values()).size, 3);
  const two = assignShades([1, 2, 3], neighbours, 2); // 足りなくても止まらない
  assert.equal(two.size, 3);
});

test('画面の色相は一回りして元に戻り、逆戻りしない', () => {
  assert.equal(displayHue(0), 0);
  assert.equal(displayHue(360), 0);
  assert.equal(displayHue(-10), displayHue(350));
  let previous = -1;
  for (let hue = 0; hue < 360; hue += 5) {
    const shown = displayHue(hue);
    assert.ok(shown > previous && shown < 360);
    previous = shown;
  }
  // 紫のあたりは狭く取る
  assert.ok(displayHue(345) - displayHue(285) > 60);
});
