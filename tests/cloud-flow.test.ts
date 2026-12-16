import assert from 'node:assert/strict';
import test from 'node:test';
import { flowLayers } from '../src/renderer/cloud-flow.ts';

test('ずらす量は 0 を中心に、前後へ span の半分まで', () => {
  for (let position = 0; position < 3; position += 0.01) {
    const { hours } = flowLayers(position, 6);
    for (const h of hours) assert.ok(h >= -3 && h < 3, `position ${position}: ${h}`);
  }
  assert.deepEqual(flowLayers(0.5, 6).hours[0], 0);
});

test('元へ戻る瞬間の 1 枚は見えない', () => {
  // 1 枚目は周期の端で戻る
  assert.equal(flowLayers(0, 6).secondWeight, 1);
  assert.ok(flowLayers(0.999, 6).secondWeight > 0.99);
  // 2 枚目は周期の真ん中で戻る
  assert.equal(flowLayers(0.5, 6).secondWeight, 0);
});

test('見えている間は、どちらの 1 枚も時間とともに風下へ進む', () => {
  const step = 0.01;
  for (let position = 0; position < 2; position += step) {
    const now = flowLayers(position, 6);
    const next = flowLayers(position + step, 6);
    const weights = [1 - now.secondWeight, now.secondWeight];
    for (const i of [0, 1]) {
      if (weights[i] < 0.05) continue; // 戻るところ
      assert.ok(next.hours[i] > now.hours[i], `position ${position} layer ${i}`);
    }
  }
});

test('重ね方は途切れずに変わる', () => {
  const step = 0.001;
  for (let position = 0; position < 2; position += step) {
    const change = Math.abs(flowLayers(position + step, 6).secondWeight - flowLayers(position, 6).secondWeight);
    assert.ok(change < 0.01, `position ${position}: ${change}`);
  }
});
