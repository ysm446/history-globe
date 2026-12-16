import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cityLightsAt, FIRST_YEAR, LAST_YEAR, positionOf, tickLabel, yearAt, yearLabel } from '../src/renderer/year-scale.ts';

test('両端はデータの最初と最後の年', () => {
  assert.equal(yearAt(0), FIRST_YEAR);
  assert.equal(yearAt(1), LAST_YEAR);
  assert.equal(yearAt(-1), FIRST_YEAR);
  assert.equal(yearAt(2), LAST_YEAR);
});

test('位置と年は行き来できる', () => {
  for (const year of [-3400, -2500, -1000, -1, 0, 1, 476, 1000, 1492, 1600, 1868, 1945, 2024]) {
    assert.equal(yearAt(positionOf(year)), year);
  }
});

test('現代に近いほど、同じ幅で進む年が少ない', () => {
  const ancient = yearAt(0.1) - yearAt(0.05);
  const modern = yearAt(0.95) - yearAt(0.9);
  assert.ok(ancient > modern * 10);
  let previous = -Infinity;
  for (let p = 0; p <= 1.0001; p += 0.01) {
    const year = yearAt(p);
    assert.ok(year >= previous);
    previous = year;
  }
});

test('年の書き方', () => {
  assert.equal(yearLabel(-500), '紀元前500年');
  assert.equal(yearLabel(1600), '1600年');
  assert.equal(tickLabel(-1000), '前1000');
  assert.equal(tickLabel(1500), '1500');
});

test('街明かりは電灯が広まる前は出さず、現代で元の明るさ', () => {
  assert.equal(cityLightsAt(1600), 0);
  assert.equal(cityLightsAt(1880), 0);
  assert.ok(cityLightsAt(1940) > 0 && cityLightsAt(1940) < 0.5);
  assert.equal(cityLightsAt(2000), 1);
  assert.equal(cityLightsAt(2024), 1);
});

test('再生は速さに比例して進み、右端で止まる', async () => {
  const { PLAY_SECONDS, playedPosition } = await import('../src/renderer/year-scale.ts');
  assert.ok(Math.abs(playedPosition(0, PLAY_SECONDS / 2, 1) - 0.5) < 1e-9);
  assert.ok(Math.abs(playedPosition(0.2, PLAY_SECONDS / 10, 2) - 0.4) < 1e-9);
  assert.equal(playedPosition(0.99, 60, 4), 1);
});
