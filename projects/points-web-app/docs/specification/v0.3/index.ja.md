# Freeism Points Web App v0.3 仕様

- [Freeism Points Web App v0.3 仕様](#freeism-points-web-app-v03-仕様)
  - [言語](#言語)
  - [実装する理由](#実装する理由)
  - [方針](#方針)
  - [新しい仕様](#新しい仕様)
    - [Cloudflare Workflows or Cloudflare Queueを使った再計算と精算の非同期化](#cloudflare-workflows-or-cloudflare-queueを使った再計算と精算の非同期化)
    - [データ取得APIの統合](#データ取得apiの統合)
    - [Marketsに非公開情報を返さない](#marketsに非公開情報を返さない)
    - [非公開の評価軸・パッケージ・OAuthクライアントへの招待機能](#非公開の評価軸パッケージoauthクライアントへの招待機能)
    - [Accounts連携の回数制限](#accounts連携の回数制限)
    - [公開API](#公開api)
    - [Fediverse化する](#fediverse化する)
    - [他の無料主義アプリと評価軸ポイントの互換性を持たせる方法](#他の無料主義アプリと評価軸ポイントの互換性を持たせる方法)
    - [MCPとCLIに向けたOAuthの変更](#mcpとcliに向けたoauthの変更)
    - [ユーザーの認証＆認可付きMCPサーバーに対応](#ユーザーの認証認可付きmcpサーバーに対応)
    - [CLIに対応](#cliに対応)
    - [Web MCPに対応](#web-mcpに対応)
    - [譲渡時に、自動分配するか選べるようにする](#譲渡時に自動分配するか選べるようにする)
  - [廃止する機能](#廃止する機能)
  - [後で考える機能](#後で考える機能)

## 言語

日本語（本ページ）| [English](./index.en.md)

## 実装する理由

1. v0.2だけでは、必要な機能が足りない部分があるため

## 方針

1. v0.2で実装できていない範囲を実装

## 新しい仕様

### Cloudflare Workflows or Cloudflare Queueを使った再計算と精算の非同期化

- 説明
  - 再計算の処理を、Cloudflare Workflows or Cloudflare Queueを使って非同期化する。
  - 精算の一括引き落とし（`POST /api/v1/settlement-debits`）の、1要求の落札者の人数の上限をなくす。
    - v0.2.1では、要求本文の上限（1MiB）とWorkers FreeのCPU時間に収めるため、Marketsが1要求を500人までにしている。Marketsの販売数量も1〜500にしている。
    - 落札者ごとのトークンとDPoP proofの検証は、人数に比例してCPU時間を使う。v0.2.1のstagingの計測では、100人で約50ms、700人で約680msだった。
    - 落札者の検証と引き落としを、Cloudflare Workflows・Cloudflare Queueなどの制限時間の長いバックグラウンドの処理へ移すか、Workers Paidにするかを検討する。

- その設計にする理由
  - 再計算が何度も起こってしまうUXが悪い。
  - サーバーの負荷がかかるし、他ユーザーの残高も上下が多くなるため
  - Workers FreeのCPU時間（1回10ms）では、人数の多い精算を1回の要求で処理できないため

- 確認すること
  - バックグラウンドへ移す場合に、1つの競売の落札者全員をまとめて確定する（一部だけ引き落とさない）性質を保つ方法と、Marketsへ結果を返す方法。

### データ取得APIの統合

- 説明
  - 現在はパッケージと評価軸で分かれている
    - パッケージ：`QUERY /api/v1/point-packages/{pointPackageId}`
    - 評価軸：`QUERY /api/v1/evaluation-criteria/{evaluationCriterionId}`
  - それを、`QUERY /api/v1/details/`みたいな名前でボディで取得したい評価軸やパッケージのIDを複数指定して一括で取得できるようにしたい

- その設計にする理由
  - Marketsからデータを取得する際に複数回のHTTPリクエストが必要になるため。

### Marketsに非公開情報を返さない

- 説明
  - 本人の認可として表示できるとしても、Marketsに非公開の評価軸やパッケージの情報を返さない。

- その設計にする理由
  - 返しただけでMarketsが非公開情報を保存して他の人に公開する可能性があるため

### 非公開の評価軸・パッケージ・OAuthクライアントへの招待機能

- 説明
  - 操作権限は付与しないけど、閲覧権限のみ付与する。
  - 閲覧権限があるパッケージは、非公開パッケージでも自分の公式パッケージとして設定できる。

### Accounts連携の回数制限

- 説明
  - 無料主義アプリのアカウント連携を、1日5回など制限を加える
  - または、連携と受領による再計算は別の処理にして、「再計算」のボタンを用意する

- 必要な理由
  - 再計算が何度も起こってしまうと、サーバーの負荷がかかるし、他ユーザーの残高も上下が多くなる。

### 公開API

- 説明
  - AIなどを通じて、他のサービスから無料主義アプリの情報にアクセスする手段（API）を増やしたい

- APIの種類
  1. ポイント付与
     - 説明
       - 無料主義アプリに入って、GUIからCSVアップロードが面倒なので、APIで操作する。
       - `curl`コマンドで操作したり、外部サービスとの連携でも使用する
     - 使用場面
       1. 付与の取り消し
       2. 新しくポイント付与
       3. 既存のポイント付与額の更新
  1. 同じ評価軸が、複数の`points`サービスへ評価をアップロードする

### Fediverse化する

- 説明
  - 自分自身の意思決定に関係なく移行できる設計にする
  - ポイントが、そのサービス内だけではなく、他のPoints系サービスと共有になる
  - Pointsを改竄できないように、Pointsの秘密鍵で署名する

- ポイントを加算できない方法
  - 貢献アップロードとアカウント情報を照合するので、Pointsを勝手に加算することはできない
  - 貢献度アップロードを勝手に権限がないのに行う人が出てくる
  - AT Protocolだったら、RelayやAppViewで権限がないのにアップロードしている人を除外できる
  - 評価軸の権限情報を、権限がないのに追加する人がいるのは、作成したユーザーが登録した

### 他の無料主義アプリと評価軸ポイントの互換性を持たせる方法

- 説明
  - 無料主義アプリ間で互換性を持たせる方法

- 互換性をもたせる実現方法
  1. 基本は、評価軸ポイントの互換性の仕組みと同じで、互換性を持たせる無料主義アプリのドメインを指定して、交換比率を指定しておく
     - 懸念
       1. 評価を代用する方法だと、二重付与なので、アプリを作るほど貢献度が貰えるハックが出てくる可能性がある。
          - 解決策
            - でも、評価を代用する仕組みでも、付与対象の無料主義アプリを指定する必要があるから、アプリを作るだけで二重付与になるハックは生まれないはず
            - または、無料主義アプリ間は、二重付与を認めない無料主義アプリが出てくるかも。

### MCPとCLIに向けたOAuthの変更

- 説明
  - scopeと、本人の認可が必要なAPIのCookieセッション・OAuth認証の両対応は、[v0.2.1の仕様](../v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理)で定める。
  - v0.3では、MCPクライアントとCLIを受け付けるために、トークンの宛先とDPoPの扱いを変える。

- 宛先とDPoP
  - トークンの宛先（RFC 8707のresource）は一つにし、識別子はPointsのorigin（`https://points.freeism.app`）とする。REST APIとMCPは、同じトークンで呼べる。
    - MCPはREST APIと同じ操作を同じscopeで提供するため、宛先を分けても、盗まれたトークンでできることは変わらない。
  - DPoPは、OAuthクライアントごとに必須か任意かを決める。Better Auth OAuth Providerのクライアントの`dpop_bound_access_tokens`を使う。

    | OAuthクライアント                                          | DPoP | 理由                                         |
    | ---------------------------------------------------------- | ---- | -------------------------------------------- |
    | Markets、管理画面で登録する外部アプリ（`private_key_jwt`） | 必須 | 盗まれたトークンを鍵なしで使えないようにする |
    | CLI                                                        | 必須 | CLIは自分で鍵を作って保管できる              |
    | MCPクライアント                                            | 任意 | 多くのMCPクライアントがDPoPに対応していない  |

  - `cnf.jkt`を持つトークンには必ずDPoP proofを求め、Bearerとしての利用を拒否する。
  - DPoP必須のクライアントには、DPoPに結合したトークンだけを発行する。

- 確認すること
  - 操作したOAuthクライアントのClient IDを、ポイント増減履歴と管理操作の記録に残すか。
  - OAuthクライアントごとの回数制限を設けるか。Workers Freeの1日100,000リクエストの上限も考慮する。

### ユーザーの認証＆認可付きMCPサーバーに対応

- 説明
  - PointsのOAuth Providerで認可して、AIから操作できるようにする。
  - PointsのWorkerにMCPサーバー（`https://points.freeism.app/mcp`）を設ける。
  - MCPのツールは、REST APIと同じユースケースを呼ぶ。確認と確定は別のツールにし、確定のツールは確認のツールが返した`validationHash`を必須にする。

- 認可
  - MCPクライアントは、公開クライアント（`token_endpoint_auth_method: "none"`、PKCE）として受け付ける。
  - クライアントは自動で登録する。
    - Better Auth OAuth Providerの動的クライアント登録（RFC 7591）の`allowDynamicClientRegistration`・`allowUnauthenticatedClientRegistration`を使う。
    - MCPが推奨するClient ID Metadata Documentsは、`@better-auth/cimd`プラグインで扱える。
  - DPoPは任意とし、scopeは絞らない。本人が同意した`points:read`・`points:edit`・`points:admin`を使える。
  - トークンのない要求には`401`と、保護されたリソースのメタデータ（RFC 9728）の場所を返す。
  - 同意画面には、クライアント名と許可するscopeを明示する。

- 参考
  - [MCPの認可](https://modelcontextprotocol.io/specification/latest/basic/authorization)
  - [RFC 7591](https://www.rfc-editor.org/rfc/rfc7591)・[RFC 9728](https://www.rfc-editor.org/rfc/rfc9728)

- 確認すること
  - 動的クライアント登録とClient ID Metadata Documentsのどちらを使うか。
  - 主要なMCPクライアントが、宛先にPointsのoriginを使えるか。
  - 誰でも登録できるクライアントの登録の回数制限と、使われていないクライアントの削除。
  - Cloudflare Workers上でのMCPサーバーの実装方法。

### CLIに対応

- 説明
  - CLIから、本人の認可を受けてPointsを操作できるようにする。
  - SSH先などブラウザのない環境でも使えるように、OAuth 2.0のデバイス認可（RFC 8628）で認可を受ける。

- 認可
  - Better Auth本体の`deviceAuthorization()`と、`@better-auth/oauth-provider`の`oauthDeviceAuthorization()`を使う。どちらも1.7.6に含まれる。
  - CLIは公開クライアント（`token_endpoint_auth_method: "none"`）として、運営が一つ登録する。
  - 流れ
    1. CLIが`POST /device/code`でdevice codeとuser codeを受け取り、確認用のURLとuser codeを表示する。
    2. 利用者がブラウザで`/device`を開き、ログインしてuser codeを入力し、承認する。承認と拒否はCookieセッションで行う。
    3. CLIは`/oauth2/token`へ、device codeのgrant（`urn:ietf:params:oauth:grant-type:device_code`）で問い合わせ、承認後にトークンを受け取る。
  - 発行するトークンは、scopeと宛先を検証したOAuthのJWTとする。`offline_access`を許可した場合はRefresh Tokenも発行し、CLIはOSのキーチェーンに保存する。
  - 単独の`/device/token`は、OAuthのトークンではなくBetter Authのセッショントークンを返すため使わない。
  - DPoPは必須とし、CLIが鍵を作って保管する。
  - 承認画面には、クライアント名と許可するscopeを表示し、user codeを使ったフィッシングを防ぐ。
  - 既定値は、有効期限30分、問い合わせの間隔5秒以上、`/device`の確認は有効期限内に5回までとする。
  - `deviceCode`テーブルを追加する。

- 参考
  - [Better Auth Device Authorization](https://www.better-auth.com/docs/plugins/device-authorization)
  - [RFC 8628](https://www.rfc-editor.org/rfc/rfc8628)

- 確認すること
  - device codeのgrantで、DPoPに結合したトークンを発行できるか。ソースではトークンの発行処理がDPoPの結合情報を受け渡している。

### Web MCPに対応

- 参考
  - [https://zenn.dev/chot/articles/268804cd6694ab](https://zenn.dev/chot/articles/268804cd6694ab)

- 説明
  - 普通のMCPはサーバー側でAPIが返したデータを扱う。バックエンドのデータを直接操作する
  - Web MCPは、フロントエンドが側でAIが扱える仕組みを提供する。フロントエンドをComputer Useを使わず操作する
  - 普通のバックエンドのMCPの方が優先度が高い

### 譲渡時に、自動分配するか選べるようにする

- 説明
  - 評価軸ポイントを譲渡する際に、自動分配するか選べるようにする
  - 現在は、譲渡する際に、自動分配するか選べないので、強制的に自動分配される

## 廃止する機能

- 計画なし

## 後で考える機能

1. 即決価格の可否をPoints側で持つことは責務なのか
   - そもそも設定として保つ必要がないのでは？
   - 持つとしてもMarketsの責務では？
     - Markets側で持つ場合は、Pointsの評価軸データをAPIで取得して、Markets側で評価軸の設定をするのか
