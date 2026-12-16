// assets/bgm/ の曲の一覧。実行: node --test tests/bgm.test.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { bgmPath, listBgm, trackFromMetadata } from '../src/main/bgm.ts';

test('メタデータがあれば曲名などをそこから読む', () => {
  const track = trackFromMetadata('a.mp3', { title: ' 朝の曲 ', duration: 237.2, style: 'Space music' });
  assert.deepEqual(track, { file: 'a.mp3', title: '朝の曲', duration: 237.2, style: 'Space music' });
});

test('メタデータがないか読めない項目は、ファイル名と null にする', () => {
  assert.deepEqual(trackFromMetadata('Deep Space.mp3', null), {
    file: 'Deep Space.mp3',
    title: 'Deep Space',
    duration: null,
    style: null,
  });
  assert.deepEqual(trackFromMetadata('a.mp3', { title: '', duration: '3:57', style: 5 }), {
    file: 'a.mp3',
    title: 'a',
    duration: null,
    style: null,
  });
  assert.equal(trackFromMetadata('a.mp3', { duration: -1 }).duration, null);
});

test('フォルダの音声ファイルだけを曲名の順に並べる', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bgm-test-'));
  try {
    fs.writeFileSync(path.join(dir, 'b.mp3'), 'x');
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ title: 'あさ', duration: 10 }));
    fs.writeFileSync(path.join(dir, 'a.WAV'), 'x');
    fs.writeFileSync(path.join(dir, 'broken.ogg'), 'x');
    fs.writeFileSync(path.join(dir, 'broken.json'), '{');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
    const tracks = await listBgm(dir);
    assert.deepEqual(
      tracks.map((track) => [track.file, track.title, track.duration]),
      [
        ['a.WAV', 'a', null],
        ['broken.ogg', 'broken', null],
        ['b.mp3', 'あさ', 10],
      ],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('フォルダがなければ空の一覧', async () => {
  assert.deepEqual(await listBgm(path.join(os.tmpdir(), 'bgm-test-missing-folder')), []);
});

test('設定の値はファイル名だけを使い、フォルダの中を指す', () => {
  const dir = path.join('app', 'assets', 'bgm');
  assert.equal(bgmPath(dir, 'a.mp3'), path.join(dir, 'a.mp3'));
  assert.equal(bgmPath(dir, 'D:\\music\\a.mp3'), path.join(dir, 'a.mp3'));
  assert.equal(bgmPath(dir, '../../secret/a.mp3'), path.join(dir, 'a.mp3'));
});

test('音声ファイルでない設定の値は読まない', () => {
  assert.equal(bgmPath('bgm', null), null);
  assert.equal(bgmPath('bgm', ''), null);
  assert.equal(bgmPath('bgm', '..'), null);
  assert.equal(bgmPath('bgm', 'settings.json'), null);
});
