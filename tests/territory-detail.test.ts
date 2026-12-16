import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DETAIL_MAX_ALTITUDE, detailWindow, sameWindow } from '../src/renderer/territory-detail.ts';

test('引いているときは使わない', () => {
  assert.equal(detailWindow(135, 35, DETAIL_MAX_ALTITUDE), null);
  assert.equal(detailWindow(135, 35, 3), null);
});

test('窓はカメラの中心を含み、寄るほど狭い', () => {
  const far = detailWindow(136.5, 35.4, 0.6)!;
  const near = detailWindow(136.5, 35.4, 0.05)!;
  for (const window of [far, near]) {
    assert.ok(window.lat0 < 35.4 && 35.4 < window.lat0 + window.latSpan);
    assert.ok(window.lon0 < 136.5 && 136.5 < window.lon0 + window.lonSpan);
    // 中心は窓の端に寄りすぎない
    assert.ok(Math.abs(window.lat0 + window.latSpan / 2 - 35.4) <= window.latSpan / 16 + 1e-9);
  }
  assert.ok(near.latSpan < far.latSpan);
  assert.equal(near.latSpan, 4.242640687119286); // 0.05 × 83 = 4.15 度を、3 度から √2 倍刻みで切り上げ
});

test('カメラが少し動いても同じ窓のまま', () => {
  const a = detailWindow(136.5, 35.4, 0.19);
  assert.ok(sameWindow(a, detailWindow(136.6, 35.45, 0.195)));
  assert.ok(!sameWindow(a, detailWindow(150, 35.4, 0.19)));
  assert.ok(!sameWindow(a, null));
  assert.ok(sameWindow(null, null));
});

test('日付変更線の近くでは、西の端を -180〜180 に収め、東へはみ出す', () => {
  const window = detailWindow(179, 0, 0.2)!;
  assert.ok(window.lon0 >= -180 && window.lon0 < 180);
  assert.ok(window.lon0 + window.lonSpan > 180);
});

test('緯度が高いと幅を広げ、極の近くでは一周する', () => {
  const equator = detailWindow(0, 0, 0.3)!;
  const north = detailWindow(0, 60, 0.3)!;
  assert.ok(north.lonSpan > equator.lonSpan * 1.9);
  const pole = detailWindow(0, 88, 0.9)!;
  assert.equal(pole.lonSpan, 360);
  assert.equal(pole.lon0, -180);
});
