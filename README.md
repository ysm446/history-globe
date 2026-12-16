# history-globe

手元で回せる地球儀の上で、文明や国の興亡を過去から現在までたどるデスクトップアプリ(Electron + Three.js)。

weather-globe のコピーから作り替えている途中で、今はまだ天気の機能が残っている。目的と予定は次の文書を参照。

- [docs/plan/goals.md](docs/plan/goals.md) — 目的、完成形、重視する価値
- [docs/plan/plan.md](docs/plan/plan.md) — 実装方針、手順、未決定のこと
- [docs/plan/progress.md](docs/plan/progress.md) — 進捗と注意点
- [docs/changelog.md](docs/changelog.md) — 変更履歴

## 起動

`start.bat` を実行する。初回は Python の仮想環境と Node のパッケージを用意し、ビルドしてから起動する。

## 開発

```
npm run build   型検査とビルド
npm start       起動
npm test        テスト
```

エージェント向けのルールは [AGENTS.md](AGENTS.md) にある。
