// 雲を風に沿って流すときの、2 枚の重ね方。
// 雲の画像を風の向きへずらし続けると模様が引き伸ばされて崩れるので、決まった時間の分だけずらしたら元へ戻す。
// 戻る瞬間が見えないよう、半周期ずらした 2 枚を重ね、戻る側の 1 枚が見えない間に戻す。
// ずらす量は 0 を中心に前後へ振るので、雲の配置は元の画像から大きくは離れない

export interface FlowLayers {
  hours: [number, number]; // それぞれの 1 枚を、風で何時間分ずらすか (負は風上へ)
  secondWeight: number; // 2 枚目の割合 (0〜1)。1 枚目は残り
}

// position は周期の中の位置 (何周目かを含んでよい)。span は 1 周期でずらす時間 (時間)
export function flowLayers(position: number, span: number): FlowLayers {
  const first = position - Math.floor(position);
  const second = (first + 0.5) % 1;
  return {
    hours: [(first - 0.5) * span, (second - 0.5) * span],
    // 1 枚目は周期の端 (ずれが最大で、元へ戻るところ) で見えなくなる
    secondWeight: Math.abs(2 * first - 1),
  };
}
