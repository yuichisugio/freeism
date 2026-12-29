# dependencies-oss-contribution

## 概要

- 「指定 OSS が使用している（依存している）GitHub OSS」による「指定 OSS の発展」への貢献度を分析
- 実装をシンプルにするために、各依存ライブラリごとに恣意的な数値を入力して評価する
  - 今後は静的解析や他の指標を指標して評価できるようにしたい

## 必要な道具

- `jq`

## 使い方

1. `dependencies.json`に、評価するOSSを書く。`software-dependencies`の結果も使える。
2. 点を付ける項目があれば、OSSごとの`evaluation.evaluationCriteria`に書く。
3. 計算する。

   ```shell
   ./main.sh -d dependencies.json -c config.json
   ```

- `-d`、`--dependencies`：評価するOSSの一覧
- `-c`、`--config`：評価する項目と、初めの点

結果は`results/{owner}_{repo}/result-{実行日時}.json`に入る。

## 入力と出力の形式

入力の`dependencies.json`は、`data`に評価するOSSを並べる。

```json
{
  "meta": { "specified-oss": { "owner": "ryoppippi", "Repository": "ccusage" } },
  "data": [
    {
      "host": "github",
      "repo": "actions/checkout",
      "evaluation": { "evaluationCriteria": { "timeResources": 3 } }
    }
  ]
}
```

出力は、すべてのOSSの`evaluation`に、有効な全項目の点と、その平均の`result`が入る。
次は、上の入力から出る`evaluation`の先頭の部分。

```json
{
  "result": 4.882352941176471,
  "evaluationCriteria": { "timeResources": 3, "financialResources": 5 }
}
```

## 仕様

1. `dependencies_json` に、`config_json` の key と value の値が入っていない data 配列の要素には、config_json の key と value の値を、key-value オブジェクトとして出力形式を参考に入れる
2. 入れた config_json の key と value の値をもとに、平均値を算出して、evaluation.result に記載する
3. すでに config_json の key と value の値が入っている場合は、平均値を再計算する
   後から key と value の値を修正して再計算したいため
4. config.json で、"enabled"が true 以外の文言の場合は、そのキーは、dependencies_json に入れない。すでにある場合は削除する
