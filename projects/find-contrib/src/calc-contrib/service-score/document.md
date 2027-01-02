# service-score

## 概要

- 世界のサービスを利用者の多い順に100万位まで並べ、利用者数と、利用者数による点を出す
- 利用者数が公表されているのは33件だけ。残りは、順位からの推定で、大きくずれることがある。33件を推定だけで出すと、公表された数は推定の約6倍（中央値）、最大で約180倍になる
- 人の点とは足さない。サービスそのものに付ける点のため

## 必要なもの

- Node.js 22.23以上、メモリ4GB
- `src/infra/service-ranking`で取り込んだ`service-ranking.db`

元データには非商用に限るものがあるため、結果も非商用でだけ使う。人に配るときは、出典（Cloudflare Radar、CrUX、DuckDuckGo Tracker Radar）を書き、CC BY-NC-SA 4.0と同じ条件にする。

## 使い方

コマンドは、`projects/find-contrib`で動かす。

1. 元データを、1つのフォルダにそろえる。

   | ファイル                     | 入手先                                                                                                                                                           |
   | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `radar/ranking_top_{数}.csv` | Cloudflare Radarの200から1,000,000までの12の区切り。ログインした`cf`で、`cf radar datasets get ranking_top_1000`のように1つずつ取る。見出しは`domain`の1列とする |
   | `crux_{YYYYMM}.csv.gz`       | [crux-top-lists](https://github.com/zakird/crux-top-lists)の`data/global/{YYYYMM}.csv.gz`                                                                        |
   | `public_suffix_list.dat`     | [Public Suffix List](https://publicsuffix.org/list/public_suffix_list.dat)                                                                                       |
   | `domain_owner.json`          | `{"google.com": "Google LLC"}`のような、ドメインと所有会社の対応。[Tracker Radar](https://github.com/duckduckgo/tracker-radar)から会社の名前を抜き出す           |

2. 取り込む。約7秒かかる。

   ```shell
   node src/infra/service-ranking/import.ts --month 2026-11 --input {元データのフォルダ}
   ```

3. 点を付ける。約5秒かかる。

   ```shell
   node src/calc-contrib/service-score/main.ts --month 2026-11
   ```

`--month`は、CrUXの月とする。

## 式

```text
点           = 100 × 利用者数 ÷ (利用者数 + 10,000,000)
推定利用者数 = 3,000,000,000 × 順位^-0.8
```

- 利用者数は、公表された数があればその数、なければ推定とする。順位は幅でしか分からないため、幅の中の推定を平均する。
- `basis`が`radar`で、公表された数もない行は、サービスか確かめられないため0点とする。

| `config.json`            | 内容                                                       |
| ------------------------ | ---------------------------------------------------------- |
| `points.max`             | 満点                                                       |
| `points.half`            | 点が満点の半分になる利用者数                               |
| `estimate.top`           | 1位の推定利用者数                                          |
| `estimate.exponent`      | 順位が下がるときの、利用者数の減り方                       |
| `ranking.limit`          | 残す件数                                                   |
| `ranking.outsideRadar`   | Radarの100万位に入らないサイトに当てる区切り               |
| `ranking.radarOnlyFrom`  | Radarだけにあるドメインのうち、一覧に入れる最初の区切り    |
| `ranking.raises`         | 公表された利用者数と、引き上げる並べ替えの値。多い順に書く |
| `ranking.hostingDomains` | 一覧に入れない、配信基盤のドメイン                         |

順位の付け方は、[仕様書](../../../docs/specification/v0.3/main.ja.md#サービスの点)に書く。

## 手作業の表

| ファイル              | 内容                                                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `published-users.csv` | 公表された利用者数。種類と時期、出典も書く。足すと、上位の利用者数が正しくなる。1つのドメインに1行とし、数にカンマを入れない |
| `aliases.txt`         | 同じサービスの別のドメイン。行の先頭が主なドメイン                                                                           |
| `infra-domains.txt`   | 広告や配信などの、一覧に入れないドメイン                                                                                     |

`aliases.txt`と`infra-domains.txt`は、`#`から後ろを注釈とする。1つのドメインを、`aliases.txt`の2つの行に書かない。

## 出力

このフォルダの`results/{実行日時}/services.csv`に、1行に1つのサービスを、順位の順に出す。

| 列                           | 内容                                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| `rank_from`、`rank_to`       | 順位の幅。幅の中の並びに意味はない                                                                   |
| `domain`、`name`             | 主なドメインと、サービスの名前。名前は、公表された数のある行だけ                                     |
| `points`                     | 点                                                                                                   |
| `users`、`users_basis`       | 利用者数と、公表（`published`）か推定（`estimated`）か                                               |
| `basis`                      | 順位の根拠。`both`（RadarとCrUX）、`crux`、`crux_suffix`（Radarではサフィックスにまとまる）、`radar` |
| `radar`、`crux`              | 元データの「上位何位以内」の数                                                                       |
| `is_raised`                  | 公表された数で、順位を引き上げたか                                                                   |
| `other_domains`              | まとめた別のドメイン                                                                                 |
| `users_type`、`users_source` | 公表された数の種類と出典                                                                             |
