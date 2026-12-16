import assert from 'node:assert/strict';
import { test } from 'node:test';
import { battleIntensity, battleScale, battleSoundParams } from '../src/renderer/battle-sound.ts';

test('合戦の規模が大きいほど印の倍率が大きくなる', () => {
  assert.equal(battleIntensity(5), 0);
  assert.equal(battleIntensity(100), 1);
  assert.equal(battleScale(5), 0.85);
  assert.equal(battleScale(150), 1.35);
  assert.ok(battleScale(40) > battleScale(10));
});

test('地球の表側で見えている合戦は明瞭に鳴り、画面の左右に定位する', () => {
  const left = battleSoundParams(20, 100, 1000, 0.5);
  const right = battleSoundParams(20, 900, 1000, 0.5);
  assert.ok(left.onScreen);
  assert.ok(left.pan < 0);
  assert.ok(right.pan > 0);
  assert.ok(!left.doubleClash);
});

test('画面の外の合戦は音量を下げて高域を抑え、大きな合戦は二太刀にする', () => {
  const visible = battleSoundParams(60, 500, 1000, 0.5);
  const hidden = battleSoundParams(60, null, 1000, 0.5);
  assert.ok(visible.doubleClash);
  assert.ok(!hidden.onScreen);
  assert.equal(hidden.pan, 0);
  assert.ok(hidden.gain < visible.gain * 0.4);
  assert.ok(hidden.cutoffHz < visible.cutoffHz);
});
