# OSS貢献ランキングの手順

主要なOSSの貢献者を、1つの計算式で順位にするツールです。
計算の決まりは[仕様書](../../docs/specification/v0.2/main.ja.md)にあります。

この文書には、次の3つの手順を書きます。

1. [第三者の再計算](#第三者の再計算)
2. [運営者の計算から公開](#運営者の計算から公開)
3. [非表示の依頼への対応](#非表示の依頼への対応)

## 準備

Node.js 26.13.0、pnpm 10.33.3、git、`jq`を使います。
依存パッケージは、リポジトリの一番上で入れます。

```shell
pnpm install --frozen-lockfile
```

これより後のコマンドは、`projects/find-contrib/`で実行します。

```shell
cd projects/find-contrib
RANKING=src/oss-contributor-ranking
```

## 名前の決まり

| 名前                 | 例                                   | 意味                                                     |
| -------------------- | ------------------------------------ | -------------------------------------------------------- |
| スナップショットのID | `2027-01-15`                         | 取得した入力。取得を始めた日                             |
| 結果のID             | `2027-01-15-f1`、`2027-01-15-f1-r2`  | スナップショットと計算式の版。`-r2`は計算し直した改訂番号 |
| タグ                 | `find-contrib-ranking-2027-01-15-f1` | 結果を公開したGitHub ReleaseとそのコードのGitのタグ      |

この文書の日付と版は例です。
使う値に置き換えてください。

## 第三者の再計算

いつ：結果がGitHub Releasesに公開された後です。
誰が：誰でもできます。
何のために：公開データだけで、公開された順位と同じになることを確かめます。

メモリを約5GB使います（1万3千件の作り物のデータで5.2GB）。

1. 公開した版のコードを取り出し、[準備](#準備)をします。

   ```shell
   git clone https://github.com/yuichisugio/freeism.git
   cd freeism
   git checkout find-contrib-ranking-2027-01-15-f1
   ```

2. Releaseのファイルを取り、スナップショットを展開します。
   `gh`がなければ、[Releases](https://github.com/yuichisugio/freeism/releases)の画面から同じ場所へ保存します。

   ```shell
   SNAPSHOT=2027-01-15
   ID=2027-01-15-f1
   RELEASE=$RANKING/results/release/$ID

   gh release download find-contrib-ranking-$ID --repo yuichisugio/freeism --dir $RELEASE
   mkdir -p $RANKING/results/snapshots
   tar -xzf $RELEASE/ranking-$ID-snapshot.tar.gz -C $RANKING/results/snapshots
   ```

3. 公開に使った上書きの一覧に置き換えて、計算します。

   ```shell
   jq .overrides $RELEASE/manifest.json > $RANKING/config/overrides.json
   pnpm ranking calculate --snapshot $SNAPSHOT --formula f1
   ```

   結果のIDが`-r2`で終わる版は、`--revision 2`を付けます。
   結果は`$RANKING/results/rankings/$ID/`に入ります。

4. 公開された順位と照合します。
   ファイルごとに、2行のSHA-256が同じなら一致です。

   ```shell
   for name in ranking-all ranking-by-language oss; do
     echo $name
     gzip -dc $RELEASE/$name.csv.gz | shasum -a 256
     gzip -dc $RANKING/results/rankings/$ID/$name.csv.gz | shasum -a 256
   done
   ```

### 計算式を変えて比べる

計算式の改善案を出すときに使います。
公開した版の設定は書き換えず、新しい版を作ります。

```shell
cp $RANKING/config/formulas/f1.json $RANKING/config/formulas/f2.json
# f2.jsonの"version"を"f2"にしてから、数値を変える。
pnpm ranking calculate --snapshot $SNAPSHOT --formula f2
pnpm --silent ranking compare $ID $SNAPSHOT-f2 > compare.md
```

対象を広げる変更では、貢献者データのないOSSが入ることがあります。
その場合は、足りないOSSの一覧を出して計算が止まります。

## 運営者の計算から公開

いつ：新しい順位を出すときです。
誰が：運営者です。
何のために：取得、計算、確認をして、サイトとデータを公開します。

公開の前に、[仕様書の公開前の確認](../../docs/specification/v0.2/main.ja.md#公開前の確認)をすべて満たします。

### 1. 取得する

非表示にする人の一覧を、リポジトリの外に置きます。
1行に1つのGitHub名を書きます。
`#`で始まる行は読みません。
依頼がまだないときも、空のファイルを作って指定します。
指定しないと、公開前の確認が不合格になります。

```shell
SNAPSHOT=2027-01-15
ID=$SNAPSHOT-f1
LIST="$HOME/ranking-hidden.txt"
touch "$LIST"

export GITHUB_TOKEN="$(gh auth token)"
caffeinate -i pnpm ranking fetch --id $SNAPSHOT --list "$LIST"
```

- 10言語で約2〜5時間かかる見込みです（未確認）。
- PCをスリープさせないでください。`caffeinate -i`はmacOS用です。
- 途中で止まったら、同じコマンドをもう一度実行します。取得済みの分は使い回します。日をまたいでも`SNAPSHOT`は変えません。
- 取得に失敗したOSSがあると、件数を表示します。同じコマンドをもう一度実行すると、失敗した分だけを取り直します。

GitHubが1つのリポジトリを拒んで止まることがあります。
その場合は、エラーに表示された名前を`config/overrides.json`に理由を付けて足し、同じコマンドを実行します。
対象から外すなら`excludeRepositories`、スター数などを調べずに残すなら`includeRepositories`です。

```json
{ "language": "php", "repository": "owner/repo", "reason": "GitHubがスター数の問い合わせを拒むため" }
```

人の名前が表示された場合は、`automation`か`human`に`{ "login": "...", "reason": "..." }`を足します。

少ない件数で試すときは、別のIDを使います。
同じIDを使うと、全件のスナップショットを置き換えます。

```shell
pnpm ranking fetch --id trial --languages elixir --limit 20 --list "$LIST"
pnpm ranking calculate --snapshot trial --formula f1 --limit 20
```

### 2. 計算して確認する

```shell
pnpm ranking calculate --snapshot $SNAPSHOT --formula f1
pnpm ranking check $ID
```

`check`は、不合格の理由を表示し、`$RANKING/results/rankings/$ID/review.md`を作ります。
`review.md`を開いて、水増しの除外、統合した組、上位の人を目で確かめます。
`review.md`はReleasesに上げません。

誤りは`config/overrides.json`で直します。

| 直す内容                     | 足す場所                                   |
| ---------------------------- | ------------------------------------------ |
| 自動化アカウントか人かの判定 | `automation`、`human`                      |
| OSSの除外と、除外の取り消し  | `excludeRepositories`、`includeRepositories` |
| 統合と、統合の取り消し       | `merge`、`separate`                        |

直したら、計算からやり直します。
`calculate`は結果を上書きしないので、公開していない結果のフォルダは先に消します。
公開した結果は消さず、`--revision 2`のように改訂番号を付けて計算します。

```shell
rm -r $RANKING/results/rankings/$ID
pnpm ranking calculate --snapshot $SNAPSHOT --formula f1
pnpm ranking check $ID
```

足りないOSSの一覧が出て計算が止まったら、`fetch`をもう一度実行します。

公開する前に、別の作業フォルダで[第三者の再計算](#第三者の再計算)と同じ計算をして、順位が一致することも確かめます。

### 3. サイトのデータを作る

```shell
pnpm ranking export-site $ID
pnpm site:build
pnpm site:dev
```

`export-site`は、結果を`$RANKING/site/public/data/`に書き出します。
不合格の結果も書き出しますが、配信はできません。
合否は書き出したときの値です。
計算し直したら、必ず`export-site`からやり直します。

### 4. Releaseを作る

次の準備をします。

- `config/overrides.json`の変更と、下の[配信の歯止め](#5-配信する)で置き換える値を、コミットしてプッシュします。タグはそのコミットに付きます。
- GitHubのリポジトリの設定で、Release immutability（公開したReleaseを変えられなくする設定）が無効であることを確かめます。有効だと、非表示の依頼が来てもファイルを差し替えられません。

Releasesに上げるのは、次の6つだけです。

| ファイル                         | 内容                                     |
| -------------------------------- | ---------------------------------------- |
| `ranking-{結果のID}-snapshot.tar.gz` | 入力スナップショットのフォルダ           |
| `ranking-all.csv.gz`             | 全体の順位                               |
| `ranking-by-language.csv.gz`     | 言語別の順位                             |
| `oss.csv.gz`                     | OSSごとの点                              |
| `lists.json`                     | 除外、統合、自動化アカウントなどの一覧   |
| `manifest.json`                  | 結果のID、計算式、上書きの一覧           |

```shell
# tarに、手元のPCの利用者名を入れない（tarの指定はmacOS用）。
COPYFILE_DISABLE=1 tar -czf $RANKING/results/ranking-$ID-snapshot.tar.gz \
  --uid 0 --gid 0 --uname root --gname root \
  -C $RANKING/results/snapshots $SNAPSHOT

RESULT=$RANKING/results/rankings/$ID
gh release create find-contrib-ranking-$ID \
  $RANKING/results/ranking-$ID-snapshot.tar.gz \
  $RESULT/ranking-all.csv.gz $RESULT/ranking-by-language.csv.gz $RESULT/oss.csv.gz \
  $RESULT/lists.json $RESULT/manifest.json \
  --repo yuichisugio/freeism --target "$(git rev-parse HEAD)" --latest=false \
  --title "OSS貢献ランキング $ID" \
  --notes "データは ecosyste.ms (https://ecosyste.ms) のデータを加工したものです。ライセンスは CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/) です。"
```

### 5. 配信する

Cloudflareへのログイン（`pnpm exec wrangler login`）を済ませます。
stagingも誰でも見られるので、公開と同じに扱います。

```shell
pnpm site:deploy:staging
# stagingの表示を確かめる。
pnpm site:deploy:production
```

配信のコマンドは、次の場合にビルドを止めます。

| 条件                                                                      | staging | 本番   |
| ------------------------------------------------------------------------- | ------- | ------ |
| 公開前の確認の自動の項目が不合格のデータ                                  | 止める  | 止める |
| プライバシーポリシーのメールアドレスが仮の値（`privacy@example.invalid`） | 止める  | 止める |
| プライバシーポリシーの施行日が仮の値（`YYYY-MM-DD`）                      | -       | 止める |

仮の値は、`$RANKING/site/src/content/privacy.ja.md`と`privacy.en.md`で置き換えます。
メールアドレスは、受信できることを確かめたものにします。
目で確かめる項目は、コマンドでは止まりません。

## 非表示の依頼への対応

いつ：非公開のメール窓口に依頼が届いたときです。
誰が：運営者です。
何のために：本人を、順位、検索、過去の版を含む公開データから除きます。

先に知っておくことは次のとおりです。

- `config/overrides.json`の内容は、gitの履歴に残ります。上書きの一覧に人の名前を足すときは、後から履歴を消せないことを踏まえます。
- コミットやReleaseの説明には、依頼した人の名前と、非表示の依頼であることを書きません。
- 手順の順番は守ります。上書きの一覧から先に名前を消すと、ほかの人の点が動いたり、`redact`が止まったりします。

### 1. 本人を確かめて、一覧に足す

指定した文字列を、GitHubのプロフィールに一時的に設定してもらいます。
確かめたら、一覧にGitHub名を足します。

### 2. 手元のスナップショットから除く

`$RANKING/results/snapshots/`にある、公開に使ったスナップショットのすべてに実行します。
試し実行のスナップショットにも名前が残るので、実行するか、消します。

```shell
LIST="$HOME/ranking-hidden.txt"
pnpm ranking redact --snapshot 2027-01-15 --list "$LIST"
```

`redact`はフォルダを置き換えます。
`f1`以外の版は`--formula`を、件数を絞った試し実行は`--limit`を付けます。

「統合しなくなった組」か「新しく統合した組」と表示されたら、案内のとおり`merge`か`separate`に足し、元の統合に固定します。

### 3. 今の版を計算し直して、公開する

`config/overrides.json`の`automation`と`human`に本人の名前があれば、消します。
改訂番号を1つ上げて計算し、確認します。

```shell
SNAPSHOT=2027-01-15
ID=$SNAPSHOT-f1-r2
pnpm ranking calculate --snapshot $SNAPSHOT --formula f1 --revision 2
pnpm ranking check $ID
pnpm ranking export-site $ID
```

続けて、この`ID`で[Releaseを作り](#4-releaseを作る)、[配信します](#5-配信する)。

### 4. 公開済みのReleaseを差し替える

3で作ったものを除く、公開済みのすべてのReleaseについて、次をします。
過去の版は、今の上書きで計算すると、ほかの人の順位が変わります。
そのため、その版のコード、計算式、上書きで作り直します。

1. その版のタグを、別の作業フォルダに取り出します。

   ```shell
   REPOSITORY=$(git rev-parse --show-toplevel)
   PAST="$HOME/ranking-past"
   git fetch --tags origin
   git worktree add "$PAST" find-contrib-ranking-2027-01-15-f1
   cd "$PAST"
   pnpm install --frozen-lockfile
   cd projects/find-contrib
   RANKING=src/oss-contributor-ranking
   LIST="$HOME/ranking-hidden.txt"
   ```

2. [第三者の再計算](#第三者の再計算)の手順2を、その版の`SNAPSHOT`と`ID`で実行します。続けて、上書きの一覧を置き換えます。

   ```shell
   jq .overrides $RELEASE/manifest.json > $RANKING/config/overrides.json
   ```

3. 一覧の人を除き、上書きの一覧からも名前を消してから、同じ結果のIDで計算します。
   `-r2`の版は`--revision 2`を付けます。

   ```shell
   pnpm ranking redact --snapshot $SNAPSHOT --list "$LIST"
   # ここでconfig/overrides.jsonを直す。
   pnpm ranking calculate --snapshot $SNAPSHOT --formula f1
   pnpm ranking check $ID
   ```

4. Releaseのファイルを差し替えます。

   ```shell
   COPYFILE_DISABLE=1 tar -czf $RANKING/results/ranking-$ID-snapshot.tar.gz \
     --uid 0 --gid 0 --uname root --gname root \
     -C $RANKING/results/snapshots $SNAPSHOT

   RESULT=$RANKING/results/rankings/$ID
   gh release upload find-contrib-ranking-$ID \
     $RANKING/results/ranking-$ID-snapshot.tar.gz \
     $RESULT/ranking-all.csv.gz $RESULT/ranking-by-language.csv.gz $RESULT/oss.csv.gz \
     $RESULT/lists.json $RESULT/manifest.json \
     --repo yuichisugio/freeism --clobber
   ```

   `--clobber`は、古いファイルを消してから上げます。
   失敗したら、同じコマンドをもう一度実行します。

5. 次の版のために、作業フォルダを消します。

   ```shell
   cd "$REPOSITORY"
   git worktree remove --force "$PAST"
   cd projects/find-contrib
   ```

### 5. 後片付け

- 手元の`$RANKING/results/cache/`にも名前が残ります。取得し直さないスナップショットのフォルダは消します。
- 古い`$RANKING/results/rankings/`のフォルダと、`$RANKING/results/release/`も消します。
- これ以後の`fetch`でも、同じ一覧を`--list`に指定します。

## 入れ替えが途中で止まったとき

`fetch`、`redact`、`export-site`などは、`{フォルダ}.tmp`に書き終えてから、元のフォルダと入れ替えます。
元のフォルダがなくなって`{フォルダ}.tmp`だけがある場合は、`.tmp`を外した名前に戻します。

```shell
mv $RANKING/results/snapshots/2027-01-15.tmp $RANKING/results/snapshots/2027-01-15
```
