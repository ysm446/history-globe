# progress — 進捗と注意点

作成日時: 2026-12-16 12:20
更新日時: 2026-12-16 12:20

手順の番号は [plan.md](plan.md) に対応する。

## 完了

- 手順 1(2026-12-16): Git リポジトリにして初期状態をコミットした。パッケージ名、タイトル、MCP サーバー名、環境変数(`HISTORY_GLOBE_*`)、検証用フック(`window.__historyGlobeDebug`)、アイコンのファイル名を history-globe に改めた。goals / plan の下書きを書いた。

## 未完了

- 手順 2: 天気の機能の削除。
- 手順 3: 歴史データの選定。
- 手順 4: 最小の歴史表示。
- 手順 5: 攻防の表現。

## 注意点

- 中身はまだ weather-globe のままで、天気の機能はすべて残っている。
- `docs/changelog.md` の 2026-12-16 より前の項目は weather-globe の履歴。
- `docs/design/` の 2 つの文書は weather-globe のときに書いたもので、天気についての記述が残っている。
- アイコンの画像(`assets/icons/history-globe.png`)は、ファイル名を変えただけで絵は weather-globe のまま。
- MCP サーバーのポート(47815)は weather-globe と同じ。
- `scripts/wiki.mjs` の User-Agent にある連絡先 URL は元のリポジトリのまま。
