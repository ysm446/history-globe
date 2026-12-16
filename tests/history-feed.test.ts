import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaScore, FEED_INTERVAL_MS, FeedQueue, steppedForward, type FeedItem } from '../src/renderer/history-feed.ts';

const battle = (key: string, score: number): FeedItem => ({ key, kind: 'battle', year: 1600, name: key, score });

test('年が少し先へ進んだときだけ知らせる', () => {
  assert.ok(steppedForward(1599, 1600));
  assert.ok(steppedForward(-500, -470));
  assert.ok(!steppedForward(1600, 1600));
  assert.ok(!steppedForward(1600, 1599));
  assert.ok(!steppedForward(1000, 1500));
  assert.ok(!steppedForward(null, 1600));
  assert.ok(!steppedForward(1600, null));
});

test('広い国ほど点数が高く、小さな国は知らせない', () => {
  assert.ok(areaScore(5_000_000) > areaScore(500_000));
  assert.ok(areaScore(500_000) > areaScore(50_000));
  assert.equal(areaScore(5_000), 0);
});

test('間を空けて、溜まったうちで一番大きなものから知らせる', () => {
  const queue = new FeedQueue();
  queue.push([battle('small', 6), battle('big', 80), battle('middle', 30)], 0);
  assert.equal(queue.pop(0)?.key, 'big');
  assert.equal(queue.pop(100), null);
  assert.equal(queue.pop(FEED_INTERVAL_MS)?.key, 'middle');
  assert.equal(queue.pop(FEED_INTERVAL_MS * 2)?.key, 'small');
  assert.equal(queue.pop(FEED_INTERVAL_MS * 3), null);
});

test('古くなった候補は捨て、同じ出来事は二度知らせない', () => {
  const queue = new FeedQueue();
  queue.push([battle('a', 50), battle('b', 10)], 0);
  assert.equal(queue.pop(0)?.key, 'a');
  assert.equal(queue.pop(5000), null); // b は古くなった
  queue.push([battle('a', 50), battle('zero', 0)], 6000);
  assert.equal(queue.pop(6000), null);
  queue.clear();
  queue.push([battle('a', 50)], 7000);
  assert.equal(queue.pop(7000)?.key, 'a');
});
