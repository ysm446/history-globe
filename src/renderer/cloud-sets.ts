// 雲のストック。設定の「雲」タブの一覧から雲の配置を選び、いまの雲を取得して加える。
// 選んだセットの雲と風は、「雲あり」に初めてしたときに読み込む
import { el, errorMessage } from './dom';
import type { GlobeController } from './globe-view';
import { WindField } from './wind';

const DELETE_CONFIRM_MS = 3000; // ゴミ箱を 1 回押してから、もう 1 回押せば消える間
const NAME_MAX = 40; // src/main/cloud-stock.ts の CLOUD_SET_NAME_MAX と合わせる

const EDIT_ICON =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4"/></svg>';
const TRASH_ICON =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

// 雲の時刻を、パソコンの時刻で出す
function formatValidTime(iso: string): string {
  return new Date(iso).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function initCloudSets(globe: Pick<GlobeController, 'setClouds' | 'setWind'>) {
  const list = el<HTMLUListElement>('cloud-set-list');
  const capture = el<HTMLButtonElement>('cloud-set-capture');
  const status = el('cloud-set-status');

  let sets: CloudSetMeta[] = [];
  let selected: string | null = null; // 設定で選んだセット。一覧にないときは最初のセットを使う
  let cloudsWanted = false; // 雲を出す表示モードか
  let loadedId: string | null = null;
  let loadRequest = 0;
  let renaming: string | null = null;
  let pendingDelete: { id: string; timer: number } | null = null;
  let busy: Promise<unknown> = Promise.resolve(); // 名前の変更と削除は順番に行う

  function showStatus(text: string, warn = false): void {
    status.textContent = text;
    status.classList.toggle('warn', warn);
  }

  function current(): CloudSetMeta | null {
    return sets.find((set) => set.id === selected) ?? sets[0] ?? null;
  }

  // 選んでいるセットを地球に出す。読み込んでいる間に別のセットを選んだら、古い結果は捨てる
  async function showCurrent(): Promise<void> {
    const set = current();
    if (!cloudsWanted || !set || set.id === loadedId) return;
    const request = ++loadRequest;
    try {
      const loaded = await window.weatherApi.loadCloudSet(set.id);
      if (request !== loadRequest) return;
      globe.setClouds(loaded.meta.nx, loaded.meta.ny, loaded.data);
      globe.setWind(loaded.wind ? WindField.fromGfsJson(loaded.wind) : null);
      loadedId = set.id;
      el('credit-clouds').textContent = `${set.name}(${formatValidTime(set.validTime)} の衛星画像)`;
    } catch (err) {
      console.error('cloud set load failed', set.id, err);
      if (request === loadRequest) showStatus(`「${set.name}」を読み込めませんでした: ${errorMessage(err)}`, true);
    }
  }

  function select(id: string): void {
    if (current()?.id === id && selected === id) return;
    selected = id;
    render();
    void showCurrent();
    window.weatherApi.selectCloudSet(id).catch((err) => console.error('cloud set save failed', err));
  }

  function iconButton(icon: string, title: string, label: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tour-delete';
    button.title = title;
    button.setAttribute('aria-label', label);
    button.innerHTML = icon;
    return button;
  }

  function renameInput(set: CloudSetMeta): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'cloud-set-rename';
    input.maxLength = NAME_MAX;
    input.value = set.name;
    input.setAttribute('aria-label', `${set.name}の新しい名前`);
    let done = false;
    const finish = (save: boolean): void => {
      if (done) return;
      done = true;
      renaming = null;
      const name = input.value.trim();
      if (save && name && name !== set.name) run(() => window.weatherApi.renameCloudSet(set.id, name), '名前を変えられませんでした');
      else render();
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation(); // 設定画面を Esc で閉じない
      if (event.key === 'Enter') finish(true);
      else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
    return input;
  }

  function render(): void {
    const shown = current();
    list.replaceChildren(
      ...sets.map((set) => {
        const item = document.createElement('li');
        item.className = 'tour-item';
        if (set.id === shown?.id) item.setAttribute('aria-current', 'true');
        if (renaming === set.id) {
          const input = renameInput(set);
          item.append(input);
          queueMicrotask(() => {
            input.focus();
            input.select();
          });
          return item;
        }

        const choose = document.createElement('button');
        choose.type = 'button';
        choose.className = 'tour-play';
        choose.title = set.hasWind ? 'この雲を表示' : 'この雲を表示(風のデータがないので流れません)';
        choose.setAttribute('aria-pressed', String(set.id === shown?.id));
        const name = document.createElement('span');
        name.className = 'tour-name';
        name.textContent = set.name;
        const time = document.createElement('span');
        time.className = 'tour-count';
        time.textContent = formatValidTime(set.validTime);
        choose.append(name, time);
        choose.addEventListener('click', () => select(set.id));
        item.append(choose);
        if (set.bundled) return item;

        const rename = iconButton(EDIT_ICON, '名前を変える', `${set.name}の名前を変える`);
        rename.addEventListener('click', () => {
          renaming = set.id;
          render();
        });
        const confirming = pendingDelete?.id === set.id;
        const remove = iconButton(TRASH_ICON, confirming ? 'もう一度押すと削除します' : '削除', `${set.name}を削除`);
        remove.classList.toggle('confirm', confirming);
        remove.addEventListener('click', () => onDelete(set));
        item.append(rename, remove);
        return item;
      }),
    );
  }

  // 一覧を変える操作。終わったら、返ってきた一覧に入れ替える
  function run(action: () => Promise<CloudSetMeta[]>, failure: string): void {
    busy = busy
      .then(action)
      .then((next) => {
        sets = next;
        showStatus('');
      })
      .catch((err) => {
        console.error(failure, err);
        showStatus(`${failure}: ${errorMessage(err)}`, true);
      })
      .then(() => {
        render();
        return showCurrent(); // 見せていたセットを消したときは、最初のセットに替わる
      });
  }

  // 誤って消さないよう、1 回目は印を変えるだけにして、続けてもう 1 回押したら消す
  function onDelete(set: CloudSetMeta): void {
    if (pendingDelete?.id !== set.id) {
      if (pendingDelete) window.clearTimeout(pendingDelete.timer);
      pendingDelete = {
        id: set.id,
        timer: window.setTimeout(() => {
          pendingDelete = null;
          render();
        }, DELETE_CONFIRM_MS),
      };
      render();
      return;
    }
    window.clearTimeout(pendingDelete.timer);
    pendingDelete = null;
    run(() => window.weatherApi.deleteCloudSet(set.id), '削除できませんでした');
  }

  capture.addEventListener('click', () => {
    capture.disabled = true;
    showStatus('衛星の画像から雲を作っています… (1 分ほどかかることがあります)');
    window.weatherApi
      .captureCloudSet()
      .then(async (meta) => {
        sets = await window.weatherApi.listCloudSets();
        loadedId = loadedId === meta.id ? null : loadedId; // 同じ時刻を取り直したときは読み直す
        showStatus(meta.hasWind ? `「${meta.name}」を加えました` : `「${meta.name}」を加えました(風を取得できなかったので流れません)`, !meta.hasWind);
        select(meta.id);
        render();
        void showCurrent();
      })
      .catch((err) => {
        console.error('cloud capture failed', err);
        showStatus(errorMessage(err), true);
      })
      .finally(() => {
        capture.disabled = false;
      });
  });

  return {
    // 起動時に、設定で選んであったセットを渡す
    async start(savedId: string | null): Promise<void> {
      selected = savedId;
      try {
        sets = await window.weatherApi.listCloudSets();
      } catch (err) {
        console.error('cloud set list failed', err);
        showStatus(`雲の一覧を読み込めませんでした: ${errorMessage(err)}`, true);
      }
      render();
      await showCurrent();
    },
    // 表示モードが変わったとき。雲を出すモードに初めて入ったときに読み込む
    show(mode: MapMode): void {
      cloudsWanted = mode === 'weather';
      void showCurrent();
    },
  };
}
