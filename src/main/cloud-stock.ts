// 雲のストック。雲マップと、それを流すのに使う同じ時刻の風を 1 セットにして、名前を付けて置いておく。
// アプリに同梱したセット (assets/clouds) と、ユーザーが取得したセット (data/cloud-stock) がある。
// 1 セットは 1 つのフォルダで、フォルダ名が id。中身は meta.json、cloud.bin.gz (1 画素 1 バイトの雲の濃さ。
// 1 行目が北端、左端が経度 -180 度)、wind.json.gz (GFS の風。取得できなかったセットにはない)。
// Electron に依存しないので、そのまま検証できる
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const CLOUD_SET_NAME_MAX = 40;

export interface CloudSetMeta {
  id: string;
  name: string;
  validTime: string; // 雲と風の時刻 (ISO 8601)
  nx: number;
  ny: number;
  createdAt: string; // 取得した時刻 (ISO 8601)
  bundled: boolean; // アプリに同梱したセット。名前の変更と削除はできない
  hasWind: boolean;
}

export interface CloudSet {
  meta: CloudSetMeta;
  data: Uint8Array;
  wind: unknown | null; // nomads.ts の GfsRecord[]
}

// 取得したセットの id。同じ時刻の雲を取り直すと、同じ id になって置き換わる
export function cloudSetId(validTime: Date): string {
  return `my-${validTime.toISOString().slice(0, 13).replace(/[-T]/g, '')}`;
}

// 取得したセットの初めの名前。雲の時刻 (UTC)
export function defaultCloudSetName(validTime: Date): string {
  return `${validTime.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').slice(0, CLOUD_SET_NAME_MAX);
}

// 書き込みの途中で落ちても、壊れたファイルを残さない
async function writeFileAtomic(filePath: string, data: string | Uint8Array): Promise<void> {
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  await fs.promises.writeFile(tempPath, data);
  await fs.promises.rename(tempPath, filePath);
}

export class CloudStock {
  private readonly bundledDir: string;
  private readonly userDir: string;

  constructor(bundledDir: string, userDir: string) {
    this.bundledDir = bundledDir;
    this.userDir = userDir;
  }

  private async readMeta(dir: string, id: string, bundled: boolean): Promise<CloudSetMeta | null> {
    if (!ID_PATTERN.test(id)) return null;
    try {
      const saved = JSON.parse(await fs.promises.readFile(path.join(dir, id, 'meta.json'), 'utf8')) as Partial<CloudSetMeta>;
      if (typeof saved.name !== 'string' || typeof saved.validTime !== 'string') return null;
      if (!Number.isInteger(saved.nx) || !Number.isInteger(saved.ny)) return null;
      if (!fs.existsSync(path.join(dir, id, 'cloud.bin.gz'))) return null;
      return {
        id,
        name: saved.name,
        validTime: saved.validTime,
        nx: saved.nx!,
        ny: saved.ny!,
        createdAt: typeof saved.createdAt === 'string' ? saved.createdAt : saved.validTime,
        bundled,
        hasWind: fs.existsSync(path.join(dir, id, 'wind.json.gz')),
      };
    } catch {
      return null; // 壊れたセットは一覧に出さない
    }
  }

  private async listDir(dir: string, bundled: boolean): Promise<CloudSetMeta[]> {
    const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
    const metas = await Promise.all(names.map((name) => this.readMeta(dir, name, bundled)));
    return metas.filter((meta): meta is CloudSetMeta => meta !== null);
  }

  // 同梱のセット (雲の時刻の順)、取得したセット (取得した順) の順に並べる。同梱と同じ id の取得したセットは出さない
  async list(): Promise<CloudSetMeta[]> {
    const bundled = (await this.listDir(this.bundledDir, true)).sort((a, b) => a.validTime.localeCompare(b.validTime));
    const taken = new Set(bundled.map((meta) => meta.id));
    const user = (await this.listDir(this.userDir, false))
      .filter((meta) => !taken.has(meta.id))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return [...bundled, ...user];
  }

  private async find(id: string): Promise<{ dir: string; meta: CloudSetMeta }> {
    for (const [dir, bundled] of [[this.bundledDir, true], [this.userDir, false]] as const) {
      const meta = await this.readMeta(dir, id, bundled);
      if (meta) return { dir: path.join(dir, id), meta };
    }
    throw new Error(`雲のセットが見つかりません: ${id}`);
  }

  async load(id: string): Promise<CloudSet> {
    const { dir, meta } = await this.find(id);
    const data = new Uint8Array(await gunzip(await fs.promises.readFile(path.join(dir, 'cloud.bin.gz'))));
    if (data.length !== meta.nx * meta.ny) throw new Error(`雲のセットが壊れています: ${id}`);
    let wind: unknown | null = null;
    if (meta.hasWind) {
      try {
        wind = JSON.parse((await gunzip(await fs.promises.readFile(path.join(dir, 'wind.json.gz')))).toString('utf8'));
      } catch (err) {
        console.error('cloud set wind is broken', id, err); // 風がなくても雲は出せる
      }
    }
    return { meta, data, wind };
  }

  // 取得した雲をセットにして置く。同じ時刻のセットがあれば置き換え、付けてあった名前は残す
  async save(input: { validTime: Date; nx: number; ny: number; data: Uint8Array; wind: unknown | null }): Promise<CloudSetMeta> {
    if (input.data.length !== input.nx * input.ny) throw new Error('雲のデータの大きさが合いません');
    const id = cloudSetId(input.validTime);
    const dir = path.join(this.userDir, id);
    const previous = await this.readMeta(this.userDir, id, false);
    await fs.promises.mkdir(dir, { recursive: true });
    await writeFileAtomic(path.join(dir, 'cloud.bin.gz'), await gzip(input.data));
    const windPath = path.join(dir, 'wind.json.gz');
    if (input.wind) await writeFileAtomic(windPath, await gzip(JSON.stringify(input.wind)));
    else await fs.promises.rm(windPath, { force: true });
    const saved = {
      name: previous?.name ?? defaultCloudSetName(input.validTime),
      validTime: input.validTime.toISOString(),
      nx: input.nx,
      ny: input.ny,
      createdAt: new Date().toISOString(),
    };
    await writeFileAtomic(path.join(dir, 'meta.json'), JSON.stringify(saved));
    return { id, ...saved, bundled: false, hasWind: input.wind !== null };
  }

  private async userSet(id: string): Promise<{ dir: string; meta: CloudSetMeta }> {
    const found = await this.find(id);
    if (found.meta.bundled) throw new Error('はじめから入っている雲は変えられません');
    return found;
  }

  // 変えたあとの一覧を返す
  async rename(id: string, name: string): Promise<CloudSetMeta[]> {
    const cleaned = cleanName(name);
    if (!cleaned) throw new Error('名前を入れてください');
    const { dir, meta } = await this.userSet(id);
    const saved = { name: cleaned, validTime: meta.validTime, nx: meta.nx, ny: meta.ny, createdAt: meta.createdAt };
    await writeFileAtomic(path.join(dir, 'meta.json'), JSON.stringify(saved));
    return this.list();
  }

  // 消したあとの一覧を返す
  async delete(id: string): Promise<CloudSetMeta[]> {
    const { dir } = await this.userSet(id);
    await fs.promises.rm(dir, { recursive: true, force: true });
    return this.list();
  }
}
