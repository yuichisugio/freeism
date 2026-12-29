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
   ```

   ```shell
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

自動化風の名前の判定に使う語を増やす変更は、公開データだけでは計算できないことがあります。
判定の済んでいないアカウントが見つかると、名前を表示して計算が止まります。
表示された名前を、`config/overrides.json`の`automation`か`human`に足してから、計算し直します。
名前は1人ずつ表示されるので、止まらなくなるまで繰り返します。

## 運営者の計算から公開

いつ：新しい順位を出すときです。
誰が：運営者です。
何のために：取得、計算、確認をして、サイトとデータを公開します。

公開の前に、[仕様書の公開前の確認](../../docs/specification/v0.2/main.ja.md#公開前の確認)をすべて満たします。

### 1. 取得する

非表示にする人の一覧を、リポジトリの外に置きます。
1行に1つのGitHub名を書きます。
`#`で始まる行は読みません。
依頼がまだないときも、空の一覧を指定します。指定しないと、公開前の確認が不合格になります。
一覧のファイルは、最初の1回だけ作ります。

```shell
touch "$HOME/ranking-hidden.txt"
```

失うと、非表示にした人が再び公開されるので、控えを取ります。
`fetch`が表示する「非表示：一覧N件」が、控えの件数と同じことを確かめます。
一覧がないと言われたら、作り直さずに控えから戻します。

```shell
SNAPSHOT=2027-01-15
ID=$SNAPSHOT-f1
LIST="$HOME/ranking-hidden.txt"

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
`language`はエラーに出ません。「パッケージ {言語} N件」の行が出ていない言語を書きます。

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

言語か件数を絞った結果は、`check`で不合格になります。手元の表示だけに使います。

### 2. 計算して確認する

```shell
pnpm ranking calculate --snapshot $SNAPSHOT --formula f1
pnpm ranking check $ID
```

`check`は、不合格の理由を表示し、`$RANKING/results/rankings/$ID/review.md`を作ります。
`review.md`を開いて、次を目で確かめます。

- 確認4：水増しとして除外したもの、条件の境目で残った対象、スター数が多いのに総活動量が少ない対象、GitHubに対応付けられなかったもの
- 確認5：統合した組
- 確認6：上位の人

スター数が多いのに総活動量が少ない対象は、引っ越したOSSのことがあります。
引っ越し先が分かれば、`merge`で統合します。

`review.md`はReleasesに上げません。

誤りは`config/overrides.json`で直します。
`merge`のまとめ先は、その言語の候補にあるリポジトリにします。候補にないと、何も変わりません。

| 直す内容                         | 足す場所                                     |
| -------------------------------- | -------------------------------------------- |
| 自動化アカウントか人かの判定     | `automation`、`human`                        |
| パッケージのリポジトリの対応付け | `repositories`                               |
| OSSの除外と、除外の取り消し      | `excludeRepositories`、`includeRepositories` |
| 統合と、統合の取り消し           | `merge`、`separate`                          |

`repositories`には、取得元のURLが空か誤っているパッケージを足します。
`package`は、`review.md`に表示された名前と完全に一致させます。

```json
{ "language": "python", "package": "numba", "repository": "numba/numba", "reason": "取得元のURLが空のため" }
```

`repositories`は取得のときにだけ使うので、直したら、[取得する](#1-取得する)の`fetch`をもう一度実行します。
取得済みの分は使い回し、足りない貢献者データだけを取ります。

直したら、計算からやり直します。
`calculate`は結果を上書きしないので、公開していない結果のフォルダは先に消します。
公開した結果は消さず、`--revision 2`のように改訂番号を付けて計算します。
公開した版を計算し直すときは、その版の`manifest.json`の`overrides`から始めます。
非表示の対応で足した`merge`と`separate`は、そこにだけあります。

```shell
rm -r $RANKING/results/rankings/$ID
pnpm ranking calculate --snapshot $SNAPSHOT --formula f1
pnpm ranking check $ID
```

足りないOSSの一覧が出て計算が止まったら、`fetch`をもう一度実行します。

### 3. サイトのデータを作る

```shell
pnpm ranking export-site $ID
pnpm site:build
pnpm site:dev
```

`export-site`は、結果を`site/public/data/`に書き出します。
不合格の結果も書き出しますが、配信はできません。
合否は書き出したときの値です。
計算し直したら、必ず`export-site`からやり直します。

### 4. Releaseを作る

次の準備をします。

- `config/overrides.json`の変更を、コミットしてプッシュします。タグはそのコミットに付きます。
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

まず、`tar`を作り、上げる6つのファイルを`ASSETS`にまとめます。

```shell
# tarに、手元のPCの利用者名を入れない（tarの指定はmacOS用）。
COPYFILE_DISABLE=1 tar -czf $RANKING/results/ranking-$ID-snapshot.tar.gz \
  --uid 0 --gid 0 --uname root --gname root \
  -C $RANKING/results/snapshots $SNAPSHOT

RESULT=$PWD/$RANKING/results/rankings/$ID
ASSETS=(
  "$PWD/$RANKING/results/ranking-$ID-snapshot.tar.gz"
  "$RESULT/ranking-all.csv.gz" "$RESULT/ranking-by-language.csv.gz" "$RESULT/oss.csv.gz"
  "$RESULT/lists.json" "$RESULT/manifest.json"
)
```

次に、コミットした内容とこの6つから、同じ順位になることを別の作業フォルダで確かめます。

```shell
WORK=$PWD
git worktree add --detach "$HOME/ranking-check" HEAD
cd "$HOME/ranking-check"
pnpm install --frozen-lockfile
cd projects/find-contrib
RELEASE=$RANKING/results/release/$ID
mkdir -p $RELEASE
cp "${ASSETS[@]}" $RELEASE/
```

ここで、[第三者の再計算](#第三者の再計算)の手順2の`tar`の展開から、手順4までを実行します。
一致したら、作業フォルダを消して戻ります。

```shell
cd "$WORK"
git worktree remove --force "$HOME/ranking-check"
```

Releaseの公開は取り消さない前提なので、本番の配信が通ることを先に確かめます。
失敗したら、Releaseを作りません。

```shell
RANKING_SITE_DEPLOY=production pnpm site:build
```

最後に、Releaseを作ります。

```shell
gh release create find-contrib-ranking-$ID "${ASSETS[@]}" \
  --repo yuichisugio/freeism --target "$(git rev-parse HEAD)" --latest=false \
  --title "OSS貢献ランキング $ID" \
  --notes "データは ecosyste.ms (https://ecosyste.ms) のデータを加工したものです。ライセンスは CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/) です。"
```

### 5. 配信する

Cloudflareにログインします。
`--mode`は設定ファイルを読むための指定で、ログインはstagingと本番で共通です。
許可する画面で、Workersの権限が含まれていることを確かめます。

```shell
pnpm exec cf auth login --mode staging
```

stagingは、Basic認証を通した人だけが見られます。
初めて配信するときと、ユーザー名かパスワードを変えるときは、値をファイルに入れて渡します。

```shell
SECRETS=$(mktemp)
read -r "BASIC_AUTH_USERNAME?Basic auth username: "
read -rs "BASIC_AUTH_PASSWORD?Basic auth password: "
export BASIC_AUTH_USERNAME BASIC_AUTH_PASSWORD
jq -n '{BASIC_AUTH_USERNAME: env.BASIC_AUTH_USERNAME, BASIC_AUTH_PASSWORD: env.BASIC_AUTH_PASSWORD}' > "$SECRETS"
unset BASIC_AUTH_USERNAME BASIC_AUTH_PASSWORD
pnpm site:deploy:staging --secrets-file "$SECRETS"
rm "$SECRETS"
```

登録した値は次の配信でも保たれるので、普段は次のコマンドだけで配信します。

```shell
pnpm site:deploy:staging
# stagingの表示を確かめる。
pnpm site:deploy:production
```

配信のコマンドは、公開前の確認の自動の項目が不合格のデータがあれば、ビルドを止めます。
順位のデータがなければ、結果を除いたサイトを配信します。
目で確かめる項目は、コマンドでは止まりません。

`site/public/data/`に試しのデータがあるときに、結果を除いて配信するには、先に空のフォルダを指定します。
公開済みの順位があるときにこの方法で配信すると、サイトから順位が消えます。

```shell
export RANKING_SITE_PUBLIC_DIR=$(mktemp -d)
pnpm site:deploy:staging
# stagingの表示を確かめる。
pnpm site:deploy:production
unset RANKING_SITE_PUBLIC_DIR
```

## 非表示の依頼への対応

いつ：非表示の依頼が、[Issue](https://github.com/yuichisugio/freeism/issues)に届いたときです。
誰が：運営者です。
何のために：本人を、順位、検索、過去の版を含む公開データから除きます。

先に知っておくことは次のとおりです。

- `config/overrides.json`の内容は、gitの履歴と、Releaseに自動で付く「Source code」に残ります。上書きの一覧に人の名前を足すときは、後から履歴を消せないことを踏まえます。
- コミットやReleaseの説明には、依頼した人の名前と、非表示の依頼であることを書きません。
- 手順の順番は守ります。上書きの一覧から先に名前を消すと、ほかの人の点が動いたり、`redact`が止まったりします。

### 1. 本人を確かめて、一覧に足す

依頼の対象が、Issueを書いたGitHubアカウントと同じことを確かめ、その名前を一覧に足します。
ほかの人の結果についての依頼は、受け付けません。

以前に使っていたGitHub名も書かれていれば、本人のものか確かめます。
集計元には、改名前の名前が残ることがあります。
次の2つを満たす名前だけを、一覧に足します。

- 以前の名前で持っていたリポジトリが、今の名前へ転送される。1つめのコマンドで、今の名前が出ます。
- 以前の名前を、今はほかの人が使っていない。2つめのコマンドが、`HTTP 404`で終わります。

```shell
gh api repos/OLD_NAME/REPO --jq .owner.login
gh api users/OLD_NAME --jq .login
```

### 2. 手元のスナップショットから除く

`$RANKING/results/snapshots/`の公開済みのフォルダは消します。Releaseから取り直せます。
公開前のフォルダは、残すなら`redact`をかけます。

```shell
LIST="$HOME/ranking-hidden.txt"
pnpm ranking redact --snapshot 2027-02-15 --list "$LIST"
```

`redact`はフォルダを置き換えます。
件数を絞った試し実行には`--limit`を付けます。

続けて、`config/overrides.json`の`automation`と`human`に本人の名前があれば、消してコミットします。
次の回のための変更は、そのままで構いません。

### 3. 公開済みのReleaseを作り直す

公開済みのすべてのReleaseについて、次をします。
今の上書きや計算式を使うと、ほかの人の点が動くことがあります。
そのため、どの版も（今の版も）、その版のタグのコードと、その版の上書きで作り直します。

1. タグを別の作業フォルダに取り出します。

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

2. [第三者の再計算](#第三者の再計算)の手順2を、その版の`SNAPSHOT`と`ID`で実行します。続けて、上書きの一覧をその版のものに置き換えます。

   ```shell
   jq .overrides $RELEASE/manifest.json > $RANKING/config/overrides.json
   ```

3. 一覧の人を除きます。

   ```shell
   pnpm ranking redact --snapshot $SNAPSHOT --list "$LIST"
   ```

   「統合しなくなった組」か「新しく統合した組」と表示されたら、表示された組だけを、この作業フォルダの`merge`か`separate`に足して、元の統合に固定します。
   `automation`と`human`に本人の名前があれば、消します。
   名前を先に消すと、`redact`が止まります。

4. 同じ結果のIDで計算し、ほかの人の点が変わらないことを確かめます。
   `oss.csv.gz`は最後の列（非表示の点）だけが変わるので、その列を除いた2行のSHA-256が同じになります。

   ```shell
   pnpm ranking calculate --snapshot $SNAPSHOT --formula f1
   pnpm ranking check $ID
   for file in $RELEASE/oss.csv.gz $RANKING/results/rankings/$ID/oss.csv.gz; do
     gzip -dc $file | sed 's/,[^,]*$//' | shasum -a 256
   done
   ```

   `-r2`の版は、`calculate`に`--revision 2`を付けます。
   `f1`以外の版は、`redact`と`calculate`の両方に`--formula`でその版を指定します。

5. Releaseのファイルを差し替えます。
   [Releaseを作る](#4-releaseを作る)の`tar`と`ASSETS`のコマンドを実行してから、次を実行します。

   ```shell
   gh release upload find-contrib-ranking-$ID "${ASSETS[@]}" --repo yuichisugio/freeism --clobber
   ```

   `--clobber`は、古いファイルを消してから上げます。
   失敗したら、同じコマンドをもう一度実行します。

6. サイトに出している版は、続けて改訂番号を1つ上げた版を公開します。
   例は`-r2`にする場合です。

   ```shell
   ID=$SNAPSHOT-f1-r2
   pnpm ranking calculate --snapshot $SNAPSHOT --formula f1 --revision 2
   pnpm ranking check $ID
   pnpm ranking export-site $ID
   ```

   この`ID`で[Releaseを作り](#4-releaseを作る)、[配信します](#5-配信する)。
   コミットは要りません。タグは、取り出した版のコミットに付きます。
   配信されるサイトは、その版のコードです。後でサイトを直していた場合は、配信の前に、その直しを作業フォルダに`git cherry-pick`します。

   配信したら、元の作業ツリーのサイトのデータを置き換えます。
   古いデータが残ると、次の配信で、非表示にした人が再び公開されます。
   配信の歯止めでは止まりません。

   ```shell
   DATA="$REPOSITORY/projects/find-contrib/site/public/data"
   rm -rf "$DATA"
   mkdir -p "$(dirname "$DATA")"
   cp -R site/public/data "$DATA"
   ```

7. 次の版のために、作業フォルダを消します。

   ```shell
   cd "$REPOSITORY"
   git worktree remove --force "$PAST"
   cd projects/find-contrib
   RANKING=src/oss-contributor-ranking
   ```

### 4. 後片付け

- `$RANKING/results/`の`cache/`、`rankings/`、`release/`、`ranking-*-snapshot.tar.gz`と、`site/dist/`には、名前が残ります。公開前の回で使うものを除いて消します。
- これ以後の`fetch`でも、同じ一覧を`--list`に指定します。
- Issueに、非表示にしたことを書いて閉じます。以前の名前を足さなかったときは、その理由も書きます。

## 入れ替えが途中で止まったとき

`fetch`、`redact`、`export-site`などは、`{フォルダ}.tmp`に書き終えてから、元のフォルダと入れ替えます。
元のフォルダがなくなって`{フォルダ}.tmp`だけがある場合は、`.tmp`を外した名前に戻します。

```shell
mv $RANKING/results/snapshots/2027-01-15.tmp $RANKING/results/snapshots/2027-01-15
```
