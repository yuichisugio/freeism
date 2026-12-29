# software-dependencies

## 概要

- 指定したOSSが依存するOSSを見つけ、1つの一覧にまとめる。
- 結果は、`dependencies-oss-contrib`の`dependencies.json`として使える。

## 必要な道具

- `gh`（`gh auth login`で認証しておく）、`jq`、`curl`

## 使い方

```shell
./main.sh --owner ryoppippi --repo ccusage
```

- `-o`、`--owner`：対象のリポジトリの持ち主
- `-r`、`--repo`：対象のリポジトリの名前

## 集める方法

`main.sh`は、`scripts/`の方法を順に実行し、それぞれの`result.json`を合わせて、`host`と`repo`の重なりを除く。

| 方法                  | 状態   | 説明                                                         |
| --------------------- | ------ | ------------------------------------------------------------ |
| `github-sbom`         | 対応   | [GitHub SBOM](document/github-sbom.md)                       |
| `package-file`        | 未実装 | [パッケージファイル](document/package-file.md)               |
| `package-manager-api` | 未実装 | [パッケージマネージャーのAPI](document/package-manager-api.md) |

`archive/`には、試したほかの方法と出力の例を置く。

## 出力

`results/{実行日時}/result.json`に入る。

```json
{
  "meta": {
    "createdAt": "2025-08-20T00:00:00Z",
    "specified-oss": { "owner": "ryoppippi", "Repository": "ccusage" }
  },
  "data": [{ "host": "cargo", "repo": "adler2", "purl": "pkg:cargo/adler2@2.0.1" }]
}
```
