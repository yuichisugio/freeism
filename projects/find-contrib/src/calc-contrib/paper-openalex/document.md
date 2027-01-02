# paper-openalex

## 概要

- 世界中の論文の影響度を、論文どうしの引用から出す
- 著者ごとの合計も出す。名前は読まず、OpenAlexの著者のIDだけを出す
- ほかの評価の点とは足さない。共通の式を使わず、尺度が違うため

## 必要なもの

- Node.js 22.23以上と、`pnpm install`で入れる依存パッケージ
- `src/infra/openalex`で取得した文献と引用
- メモリ16GB、空き容量40GB

## 使い方

コマンドは、`projects/find-contrib`で動かす。

```shell
pnpm install
node src/infra/openalex/fetch.ts --all            # 約40分
node src/calc-contrib/paper-openalex/main.ts --all   # 約55分
```

- 取得は、いつ止めても、同じコマンドで続きから読む。
- 一部だけで試すときは、取得に`--files 20`、評価に`--partial`を付ける。引用の網が欠けるため、点は全件のときと変わる。

## 式

```text
影響度 = √(PageRank × 新しさを付けた引用の件数)

PageRank               = 0.15 + 0.85 × Σ(引用元のPageRank ÷ 引用元の参考文献の数)
新しさを付けた引用の件数 = Σ 0.7722^(スナップショットの年 − 引用元の出版年)
```

- 影響度の大きさは、分野と年で変わる。論文どうしは、分野、年、種類が同じ論文の中の`times_mean`か`top_percent`で比べる。
- 著者の点は、論文の`times_mean`を著者の順に1 ÷ kの割合で分けて足す。経済学と数学では等しく分ける。出版から3年たっていない論文は入れない。

| `config.json`                | 内容                                           |
| ---------------------------- | ---------------------------------------------- |
| `damping`                    | PageRankの、引用先へ渡す割合                   |
| `yearlyDecay`                | 引用元が1年古いごとに、引用に掛ける倍率        |
| `tolerance`                  | PageRankの計算を終える、1件あたりの渡した量    |
| `firstYear`                  | 引用の網に入れる、いちばん古い出版年           |
| `citingTypes`                | 引用の網に入れる文献の種類                     |
| `scoredTypes`                | 点を付ける文献の種類                           |
| `authors.minAge`             | 著者の点に入れる論文の、出版からの年数         |
| `authors.alphabeticalFields` | 著者に等しく分ける分野（OpenAlexの分野の番号） |

式を選んだ理由と、数えない文献は、[仕様書](../../../docs/specification/v0.3/main.ja.md#論文の影響度)に書く。

## 出力

このフォルダの`results/{実行日時}/`に出す。

`papers/{年}.csv.gz`：論文1件を1行。細分野、種類、影響度の順に並ぶ。

| 列                 | 内容                                                                      |
| ------------------ | ------------------------------------------------------------------------- |
| `id`               | OpenAlexのID。`https://openalex.org/{id}`で開ける                         |
| `year`             | 出版年                                                                    |
| `subfield`         | 細分野の番号。`https://openalex.org/subfields/{subfield}`で開ける         |
| `type`             | 種類（`article`、`conference-paper`、`review`）                           |
| `citations`        | 引用の件数                                                                |
| `pagerank`         | PageRank。引用されなければ0.15                                            |
| `recent_citations` | 新しさを付けた引用の件数                                                  |
| `influence`        | 影響度。引用されなければ0                                                 |
| `times_mean`       | 影響度が、同じ組（細分野、年、種類）の平均の何倍か                        |
| `top_percent`      | 同じ組の中で、上位何%か                                                   |
| `peers`            | 同じ組の論文の数。少ないときは、`times_mean`と`top_percent`を当てにしない |

`authors.csv.gz`：著者1人を1行。点の高い順に並ぶ。

| 列       | 内容                                 |
| -------- | ------------------------------------ |
| `id`     | OpenAlexの著者のID                   |
| `points` | 論文の`times_mean`を分けて足したもの |
| `papers` | 点の付いた論文の数                   |

`result.json`：スナップショットの日付、件数、PageRankの計算を繰り返した数、`config.json`の内容。

## 気を付けること

- 著者の点で、人の採用や評価を決めない。同じ人のIDが分かれていたり、別の人が1つのIDにまとまっていたりするため。
- 年の新しい論文は、引用が集まる前なので、順位が大きく動く。
- 自己引用は除いていない。
- 引用の件数が、内容の割に多すぎる論文がある。例えば、2017年の小さな臨床試験（`W2607031541`）に29,507件の引用が付いている。OpenAlexが参考文献を別の論文に結び付けた誤りと思われる。上位の論文は、中身も見て確かめる
