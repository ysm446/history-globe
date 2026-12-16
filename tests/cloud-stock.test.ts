import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CloudStock, cloudSetId, defaultCloudSetName } from '../src/main/cloud-stock.ts';

function tempStock(): { stock: CloudStock; bundled: string; user: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-stock-'));
  const bundled = path.join(root, 'bundled');
  const user = path.join(root, 'user');
  return { stock: new CloudStock(bundled, user), bundled, user };
}

const TIME = new Date('2026-12-15T16:00:00Z');
const cloud = (fill: number): Uint8Array => new Uint8Array(8 * 4).fill(fill);
const input = (fill = 7, wind: unknown | null = [{ header: {}, data: [1, 2] }]) => ({ validTime: TIME, nx: 8, ny: 4, data: cloud(fill), wind });

test('id と初めの名前は雲の時刻から決まる', () => {
  assert.equal(cloudSetId(TIME), 'my-2026121516');
  assert.equal(defaultCloudSetName(TIME), '2026-12-15 16:00 UTC');
});

test('保存したセットは、雲と風をそのまま読み戻せる', async () => {
  const { stock } = tempStock();
  const meta = await stock.save(input());
  assert.equal(meta.id, 'my-2026121516');
  assert.equal(meta.bundled, false);
  const set = await stock.load(meta.id);
  assert.deepEqual(set.data, cloud(7));
  assert.deepEqual(set.wind, [{ header: {}, data: [1, 2] }]);
  assert.equal(set.meta.validTime, TIME.toISOString());
});

test('風を取れなかったセットも保存でき、風は null になる', async () => {
  const { stock } = tempStock();
  const meta = await stock.save(input(7, null));
  assert.equal(meta.hasWind, false);
  assert.equal((await stock.load(meta.id)).wind, null);
});

test('同じ時刻を取り直すと置き換わり、付けた名前は残る', async () => {
  const { stock } = tempStock();
  const first = await stock.save(input(1));
  await stock.rename(first.id, '太平洋が晴れ');
  await stock.save(input(2, null));
  const list = await stock.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].name, '太平洋が晴れ');
  assert.equal(list[0].hasWind, false); // 前の風を残さない
  assert.deepEqual((await stock.load(first.id)).data, cloud(2));
});

test('同梱のセットは先に並び、名前の変更も削除もできない', async () => {
  const { stock, bundled, user } = tempStock();
  const mine = await stock.save(input());
  // 取得したセットを同梱の場所へ移すと、同梱のセットになる
  fs.mkdirSync(bundled, { recursive: true });
  fs.cpSync(path.join(user, mine.id), path.join(bundled, 'sat-a'), { recursive: true });
  const list = await stock.list();
  assert.deepEqual(list.map((meta) => [meta.id, meta.bundled]), [['sat-a', true], [mine.id, false]]);
  await assert.rejects(stock.rename('sat-a', 'x'), /変えられません/);
  await assert.rejects(stock.delete('sat-a'), /変えられません/);
  assert.deepEqual((await stock.load('sat-a')).data, cloud(7));
});

test('名前は前後の空白を除き、空なら断る', async () => {
  const { stock } = tempStock();
  const meta = await stock.save(input());
  assert.equal((await stock.rename(meta.id, '  冬の  雲 '))[0].name, '冬の 雲');
  await assert.rejects(stock.rename(meta.id, '   '), /名前/);
});

test('削除すると一覧から消える', async () => {
  const { stock } = tempStock();
  const meta = await stock.save(input());
  assert.deepEqual(await stock.delete(meta.id), []);
  await assert.rejects(stock.load(meta.id), /見つかりません/);
});

test('フォルダの外を指す id や壊れたセットは受け付けない', async () => {
  const { stock, user } = tempStock();
  await stock.save(input());
  await assert.rejects(stock.load('../user/my-2026121516'), /見つかりません/);
  fs.mkdirSync(path.join(user, 'my-broken'), { recursive: true });
  fs.writeFileSync(path.join(user, 'my-broken', 'meta.json'), '{');
  assert.equal((await stock.list()).length, 1);
});

test('大きさの合わない雲は保存しない', async () => {
  const { stock } = tempStock();
  await assert.rejects(stock.save({ ...input(), nx: 9 }), /大きさ/);
});
