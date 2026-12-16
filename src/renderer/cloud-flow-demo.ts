// 雲を風に沿って流す試作の操作パネル (右下、天気モードの間だけ出す)。
// 見え方を確かめるためのもので、値は保存しない。採用するときは設定へ移す
import { el } from './dom';
import type { GlobeController } from './globe-view';

const DEFAULT_SPEED = 1; // 1 秒に、風で何時間分流すか
const DEFAULT_SPAN = 6; // 1 周期でずらす時間 (時間)

export function initCloudFlowDemo(globe: Pick<GlobeController, 'setCloudFlow'>) {
  const panel = el('cloud-flow-demo');
  const toggle = el<HTMLInputElement>('cloud-flow-toggle');
  const speed = el<HTMLInputElement>('cloud-flow-speed');
  const span = el<HTMLInputElement>('cloud-flow-span');
  speed.value = String(DEFAULT_SPEED);
  span.value = String(DEFAULT_SPAN);

  function apply(): void {
    el('cloud-flow-speed-value').textContent = `${Number(speed.value).toFixed(1)} 時間/秒`;
    el('cloud-flow-span-value').textContent = `${Number(span.value).toFixed(1)} 時間`;
    speed.disabled = span.disabled = !toggle.checked;
    globe.setCloudFlow(toggle.checked ? Number(speed.value) : 0, Number(span.value));
  }

  for (const input of [toggle, speed, span]) {
    input.addEventListener('input', apply);
    // フォーカスが残ると W/A/S/D などが効かないことがある
    input.addEventListener('change', () => input.blur());
  }
  apply();

  return {
    // 雲の出る天気モードの間だけ出す
    setMode(mode: MapMode): void {
      panel.hidden = mode !== 'weather';
    },
  };
}
