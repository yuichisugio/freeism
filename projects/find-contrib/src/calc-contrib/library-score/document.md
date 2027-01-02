# library-score

## 概要

- ライブラリそのものに、月のダウンロード数とスター数で点を付ける
- 人の点とは足さない。同じ活動を、`code-github`と二重に数えるため
- 点を依存先へ分けるのは、`src/calc-contrib/library-distribution`

## 必要なもの

- Node.js 22.23以上
- `src/infra/github-dependencies`で取得した`github-dependencies.db`（スター数）
- `src/infra/package-registry`で取得した`package-registry.db`（ダウンロード数）
- スター数の取得には、環境変数の`GITHUB_TOKEN`

## 使い方

コマンドは、`projects/find-contrib`で動かす。

1. 対象のファイル（`target.json`）を書く。

   ```json
   { "name": "hono", "repositories": ["honojs/hono"], "packages": ["npm:hono"] }
   ```

2. スター数とダウンロード数を取得する。

   ```shell
   node src/infra/github-dependencies/fetch.ts --target target.json
   node src/infra/package-registry/fetch.ts --month 2026-11 --target target.json
   ```

3. 点を付ける。

   ```shell
   node src/calc-contrib/library-score/main.ts --month 2026-11 --target target.json
   ```

- `--month YYYY-MM`：評価する月。UTCで区切り、終わった月だけを指定できる。
- `--target {ファイル}`：対象のOSS。必須。
- `--refresh {日付}`（`package-registry`の取得）：この日付より前に読んだものを読み直す。

## パッケージの書き方

`packages`は、`{管理ツール}:{名前}`と書く。
通信は、管理ツールごとに毎秒1回まで。

| 管理ツール  | 名前の例                   | 数え方            | `basis`   |
| ----------- | -------------------------- | ----------------- | --------- |
| `npm`       | `@hono/node-server`        | 指定した月の合計  | `month`   |
| `jsr`       | `@hono/hono`               | 指定した月の合計  | `month`   |
| `pypi`      | `requests`                 | 指定した月の合計  | `month`   |
| `crates`    | `serde`                    | 指定した月の合計  | `month`   |
| `packagist` | `monolog/monolog`          | 指定した月の合計  | `month`   |
| `cran`      | `ggplot2`（大文字を区別）  | 指定した月の合計  | `month`   |
| `homebrew`  | `jq`、`cask/firefox`       | 直近30日          | `recent`  |
| `pub`       | `http`                     | 直近30日          | `recent`  |
| `hex`       | `jason`                    | 直近90日 ÷ 3      | `recent`  |
| `rubygems`  | `rails`                    | 累計の1か月の平均 | `average` |
| `nuget`     | `Newtonsoft.Json`          | 累計の1か月の平均 | `average` |
| `docker`    | `nginx`、`grafana/grafana` | 累計の1か月の平均 | `average` |
| `conda`     | `numpy`（conda-forge）     | 累計の1か月の平均 | `average` |

- `recent`と`average`は、取得した時点の値を、指定した月の値とみなす。
- 累計の1か月の平均は、累計を、最初に公開してから取得するまでの月数で割る。公開から1か月に満たなければ、1か月とする。
- 指定した月の合計を読む管理ツールは、月が終わって1日たってから読める。最後の日の数が、翌日に公開されるため。CRANは、さらに遅れることがある。
- PyPIは180日、crates.ioとJSRは90日より前を読めない。指定した月の全体を読めなければ、エラーで終わる。
- 同じパッケージは、2回書いても1回だけ数える。
- 見つからないパッケージがあれば、名前を表示してエラーで終わる。

## 式

```text
使われ方 = パッケージごとの、月のダウンロード数 ÷ その管理ツールの基準値 の合計
点       = 100 × 使われ方 ÷ (使われ方 + 1) + 30 × スター数 ÷ (スター数 + 10,000)
```

- 満点と基準値は、`config.json`。`downloads`の`max`と`baselines`、`stars`の`max`と`half`。
- スター数は、`repositories`の中でいちばん多いものとする。評価する月が終わってから取得したものだけを使う。
- `packages`が空なら、スター数だけで点を付ける。

## 出力

このフォルダの`results/{実行日時}/result.json`に出す。

```json
{
  "name": "hono",
  "month": "2026-11",
  "repositories": ["honojs/hono"],
  "points": 122.931082,
  "usage": 461.953725,
  "stars": 33777,
  "packages": [
    { "package": "npm:hono", "downloads": 461953725, "basis": "month", "baseline": 1000000 }
  ]
}
```

`repositories`は、GitHubの今の名前。
