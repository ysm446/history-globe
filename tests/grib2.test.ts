// GRIB2 デコーダが壊れたデータで止まらなくならないことの検証。実行: node --test tests/grib2.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeGrib2 } from '../src/main/grib2.ts';

// 指示節 (16 バイト) だけを持つメッセージ。totalLength は全体の長さとして書く値
function indicator(totalLength: number, extra = 0): Uint8Array {
  const bytes = new Uint8Array(16 + extra);
  bytes.set([0x47, 0x52, 0x49, 0x42], 0); // GRIB
  bytes[7] = 2; // 第 2 版
  new DataView(bytes.buffer).setUint32(12, totalLength); // 8 バイトの長さの下位 4 バイト
  return bytes;
}

test('GRIB でないデータからは何も取り出さない', () => {
  assert.deepEqual(decodeGrib2(new Uint8Array(64)), []);
});

test('長さが 0 のメッセージは、読み続けずにエラーにする', () => {
  assert.throws(() => decodeGrib2(indicator(0)), /message length/);
});

test('長さが 0 の節は、読み続けずにエラーにする', () => {
  assert.throws(() => decodeGrib2(indicator(64, 48)), /section length/);
});

test('途中で切れたメッセージはエラーにする', () => {
  assert.throws(() => decodeGrib2(indicator(4096, 2)), /section length/);
});
