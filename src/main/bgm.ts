// assets/bgm/ の曲の一覧。曲の隣に同じ名前の .json があれば、曲名などをそこから読む (なくても選べる)
import fs from 'node:fs';
import path from 'node:path';

const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac'];

export interface BgmTrack {
  file: string; // フォルダの中のファイル名。設定の audio_file にはこれを保存する
  title: string;
  duration: number | null; // 秒
  style: string | null; // 曲調の説明
}

function isAudioFile(name: string): boolean {
  return AUDIO_EXTENSIONS.includes(path.extname(name).slice(1).toLowerCase());
}

function baseName(name: string): string {
  return name.slice(0, name.length - path.extname(name).length);
}

// メタデータの読めない項目は、ないものとして扱う
export function trackFromMetadata(file: string, metadata: unknown): BgmTrack {
  const data = (metadata && typeof metadata === 'object' ? metadata : {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  const duration = typeof data.duration === 'number' && Number.isFinite(data.duration) && data.duration > 0 ? data.duration : null;
  return { file, title: text(data.title) ?? baseName(file), duration, style: text(data.style) };
}

// フォルダがなければ空の一覧
export async function listBgm(dir: string): Promise<BgmTrack[]> {
  const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
  const tracks = await Promise.all(
    names.filter(isAudioFile).map(async (file) => {
      const metadata = await fs.promises
        .readFile(path.join(dir, `${baseName(file)}.json`), 'utf8')
        .then((text) => JSON.parse(text) as unknown)
        .catch(() => null);
      return trackFromMetadata(file, metadata);
    }),
  );
  return tracks.sort((a, b) => a.title.localeCompare(b.title, 'ja') || a.file.localeCompare(b.file));
}

// 設定の値から読むファイルを決める。フォルダの外は読まない。
// 以前の設定は絶対パスなので、ファイル名だけを取り出してフォルダの中を探す
export function bgmPath(dir: string, setting: string | null | undefined): string | null {
  const name = setting?.split(/[\\/]/).pop();
  if (!name || !isAudioFile(name)) return null;
  return path.join(dir, name);
}
