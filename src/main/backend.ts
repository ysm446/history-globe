// Python バックエンド (.venv の uvicorn) の起動と呼び出し。
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const HEALTH_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 12_000;

const RESTART_INTERVAL_MS = 5_000;

let child: ChildProcess | null = null;
let baseUrl = '';
let starting: Promise<void> | null = null;
let launchSettled = false; // starting の結果が出たか
let launchedAt = 0;
let launchCount = 0;
let launchArgs: { root: string; dataDir: string } | null = null;
let stopping = false;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

async function launch(root: string, dataDir: string): Promise<void> {
  const python = path.join(root, '.venv', 'Scripts', 'python.exe');
  if (!fs.existsSync(python)) {
    throw new Error('.venv が見つかりません。start.bat から起動してください');
  }
  const port = await freePort();
  const logDir = path.join(dataDir, 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  // 起動し直したときは、落ちた理由が残るよう続きに書く
  const log = fs.openSync(path.join(logDir, 'backend.log'), launchCount++ === 0 ? 'w' : 'a');
  // stdin は親の生存確認に使う。Electron が落ちると閉じ、バックエンドが終了する
  const proc = spawn(
    python,
    ['-m', 'uvicorn', 'server.api:app', '--host', '127.0.0.1', '--port', String(port)],
    {
      cwd: root,
      stdio: ['pipe', log, log],
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        HISTORY_GLOBE_WATCH_STDIN: '1',
        HISTORY_GLOBE_DATA_DIR: dataDir,
      },
    },
  );
  child = proc;
  fs.closeSync(log);
  // 起動し直したあとに前のプロセスの終了が届いても、新しいプロセスを忘れない
  proc.on('exit', () => {
    if (child === proc) child = null;
  });
  proc.on('error', (err) => {
    console.error('backend process error', err);
    if (child === proc) child = null;
  });
  baseUrl = `http://127.0.0.1:${port}`;

  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child !== proc) throw new Error('バックエンドが起動直後に終了しました。data/logs/backend.log を確認してください');
    try {
      if ((await fetch(`${baseUrl}/health`)).ok) return;
    } catch {
      // 起動待ち
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('バックエンドの起動がタイムアウトしました');
}

function begin(): Promise<void> {
  const { root, dataDir } = launchArgs as { root: string; dataDir: string };
  launchedAt = Date.now();
  launchSettled = false;
  const attempt = launch(root, dataDir).finally(() => {
    launchSettled = true;
  });
  starting = attempt;
  return attempt;
}

export function startBackend(root: string, dataDir: string): Promise<void> {
  launchArgs = { root, dataDir };
  return starting ?? begin();
}

export async function backendRequest(pathname: string, init?: RequestInit): Promise<unknown> {
  if (!starting) throw new Error('バックエンドが起動していません');
  // 動いている途中で落ちていたら起動し直す。起動できない状態で繰り返さないよう、間を空ける
  if (launchSettled && !child && !stopping && Date.now() - launchedAt > RESTART_INTERVAL_MS) {
    console.error('backend is not running; restarting');
    void begin().catch(() => {}); // 失敗は下の await で呼び出し元へ伝える
  }
  await starting;
  const res = await fetch(`${baseUrl}${pathname}`, init);
  const body = (await res.json().catch(() => null)) as { detail?: unknown } | null;
  if (!res.ok) {
    throw new Error(typeof body?.detail === 'string' ? body.detail : `HTTP ${res.status}`);
  }
  return body;
}

// stdin を閉じて正常終了を待つ。応答がなければプロセスツリーごと止める
export function stopBackend(): Promise<void> {
  stopping = true;
  const target = child;
  if (!target) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (target.pid) spawnSync('taskkill', ['/PID', String(target.pid), '/T', '/F']);
      resolve();
    }, STOP_TIMEOUT_MS);
    target.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    target.stdin?.end();
  });
}
