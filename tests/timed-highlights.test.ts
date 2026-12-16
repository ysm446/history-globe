import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HighlightSpec } from '../src/renderer/highlights.ts';
import { inYears, TimedHighlights } from '../src/renderer/timed-highlights.ts';

function fakeAdder() {
  const shown = new Set<string>();
  return {
    shown,
    add(spec: HighlightSpec) {
      const name = spec.label ?? '';
      shown.add(name);
      return Promise.resolve({ remove: () => void shown.delete(name) });
    },
  };
}
const arrow = (label: string, years: [number, number]): HighlightSpec => ({ type: 'arrow', points: [[35, 139], [34, 135]], label, years });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('年の範囲は両端を含み、逆順でもよい', () => {
  assert.ok(inYears([1206, 1227], 1206));
  assert.ok(inYears([1206, 1227], 1227));
  assert.ok(!inYears([1206, 1227], 1228));
  assert.ok(inYears([-200, -300], -250));
});

test('年が範囲に入ると出て、外れると消える', async () => {
  const adder = fakeAdder();
  const timed = new TimedHighlights(adder, 1200);
  assert.equal(timed.add(arrow('a', [1206, 1227])), false);
  assert.equal(timed.add(arrow('b', [1190, 1210])), true);
  await settle();
  assert.deepEqual([...adder.shown], ['b']);
  timed.setYear(1208);
  await settle();
  assert.deepEqual([...adder.shown].sort(), ['a', 'b']);
  timed.setYear(1220);
  await settle();
  assert.deepEqual([...adder.shown], ['a']);
});

test('消したあとは、読み込み中だったものも出さない', async () => {
  const adder = fakeAdder();
  const timed = new TimedHighlights(adder, 1210);
  timed.add(arrow('a', [1206, 1227]));
  timed.clear();
  await settle();
  assert.equal(adder.shown.size, 0);
  assert.equal(timed.count, 0);
});

test('まだ出していない矢印の地点を、カメラを寄せるために返す', async () => {
  const adder = fakeAdder();
  const timed = new TimedHighlights(adder, 1000);
  timed.add(arrow('a', [1206, 1227]));
  assert.deepEqual(timed.framePoints(), [{ lat: 35, lon: 139 }, { lat: 34, lon: 135 }]);
  timed.setYear(1210);
  await settle();
  assert.deepEqual(timed.framePoints(), []);
});

test('years のないものは受け取らない', () => {
  const timed = new TimedHighlights(fakeAdder(), 1000);
  assert.equal(timed.add({ type: 'river', name: 'Nile' }), false);
  assert.equal(timed.count, 0);
});
