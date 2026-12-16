# BGM の作り方と置き方

作成日時: 2026-12-16 17:38
更新日時: 2026-12-16 17:55

history-globe で流す音楽の方針と、Suno で作るときの指定、アプリへの置き方。仕組みは weather-globe の 2026-12-16 の変更(曲を `assets/bgm/` の一覧から選ぶ)をそのまま取り込んだ。

## 方針

- 歴史大河ドラマのような、優雅で品のあるオーケストラ。国の興亡を長い時間で眺めるアプリなので、勇ましさよりも、ゆったりした広がりと少しの哀愁を軸にする。
- 歌は入れない(インストゥルメンタル)。字幕と速報欄を読む邪魔にならないようにする。
- アプリは選んだ 1 曲をループで鳴らす。始まりと終わりが静かな曲のほうが、継ぎ目が目立たない。
- 特定の作品や作曲家の名前は指定に入れない。曲調を言葉で書く。

## Suno の指定

「Instrumental」をオンにし、Style に下のどれかを入れる。曲名は例。

1. 主題(まずこれを作る)。曲名の例: `River of Dynasties`

   ```
   Epic historical orchestral, instrumental; elegant sweeping strings with a noble solo cello melody, warm French horns, harp arpeggios, soft timpani swells; stately slow tempo, graceful and nostalgic, cinematic; quiet opening and gentle ending.
   ```

2. 東アジアの色合い。曲名の例: `Silk and Empire`

   ```
   Historical drama orchestral, instrumental; lyrical strings and woodwinds with koto, shakuhachi and erhu accents, harp, distant taiko; elegant, dignified, bittersweet; slow flowing tempo; quiet opening and gentle ending.
   ```

3. 地図を静かに眺める用。曲名の例: `Maps of Time`

   ```
   Chamber orchestra, instrumental; soft string pad, solo oboe and harp, sparse piano; calm, contemplative, flowing like a river of time; very slow, minimal percussion; loop-friendly, quiet opening and ending.
   ```

勇ましい場面(ツアーで戦いを見せるとき)用に作るなら、1 の `stately slow tempo, graceful and nostalgic` を `marching mid tempo, heroic and resolute, snare drum and brass fanfare` に替える。

## アプリへの置き方

1. Suno から MP3 を落とし、`assets/bgm/` に置く。ファイル名は曲名(`River of Dynasties.mp3`)。同じ曲名のテイクを並べるときは、Suno の ID の先頭 8 文字を付ける(`River of Dynasties-40256e73.mp3`)。
2. 隣に同じ名前の `.json` を置く(なくても選べ、そのときはファイル名が曲名になる)。アプリが読むのは `title`、`duration`(秒)、`style`。Suno で作った曲は、作り直すときの手がかりとして `source`、`suno_id`、`url`、`workspace`、`instrumental`、`lyrics`、`prompt`、`model`、`controls`、`created_at` も書く。書き方は `assets/bgm/Ambition of Realms.json` を見本にする。
3. 設定の「音楽」タブを開くと一覧に出るので、選ぶ。

## いまある曲

- `Ambition of Realms.mp3`(2 分 46 秒): 歴史の曲として採用した(2026-12-16)。地図を前に君主が天下取りを構想している感じの、フルオーケストラの曲。指定は隣の `.json` の `style`。Suno のワークスペースは「history-globe」。
- weather-globe から引き継いだ宇宙の曲 `Deep Space Quiet` は、2026-12-16 に外した。

## 作って採用しなかった曲

Suno のワークスペース「history-globe」に残してある(2026-12-16)。

- `River of Dynasties`(上の 1 の指定): 優雅すぎた。
- `Age of Borders`(金管と行進のスネア、戦の太鼓): テンポが速く、合戦向き。ツアーで戦いを見せる場面に使える。
- `Seasons of the Realm`(リュート、ハープ、オーボエ): 農村のような雰囲気になった。
- `Ambition of Realms` のテイク 1: 採用したのはテイク 2。
