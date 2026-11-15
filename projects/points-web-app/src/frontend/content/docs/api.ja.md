このページでは、外部のアプリからPointsのAPIを使う方法を説明します。例のoriginは本番の`https://points.freeism.app`です。APIの実行は、あなたの開発環境で行ってください。このページから要求を送ることはできません。

## 概要

- APIの起点は`{origin}/api/v1`です。
- APIのOpenAPI 3.2の文書を`/openapi.json`から取得できます。要求・応答の型の生成に使えます。
- 操作の一覧は、このページの下に、OpenAPIの文書から自動で表示します。
- 外部のアプリは、自分のバックエンドからAPIを呼びます。アプリの画面は、そのバックエンドを通して結果を受け取ります。
- 認証には、利用者が認可したOAuthのAccess Tokenと、DPoPによる鍵の所持の証明を使います。

## 公開の取得と認可が必要な操作

APIの操作は、次の2種類に分かれます。各操作がどちらかは、OpenAPIの文書の`security`で確かめられます。

- 公開の取得：利用者・評価軸・パッケージの検索やプロフィールなど、公開された情報の取得です。認証なしで呼べます。`points:read`のAccess Tokenを付けると、その利用者が閲覧・管理できる非公開の情報も返します。付けたTokenやDPoP proofが無効な場合は、公開の取得でも`401 INVALID_ACCESS_TOKEN`になります。
- 利用者の認可が必要な操作：本人の残高・通知・設定の取得と、評価・譲渡・交換などの変更です。操作に必要なscopeのAccess TokenとDPoP proofが必要です。

次の操作は、Pointsの画面のログイン（Cookieのセッション）だけで受け付け、外部のアプリからは呼べません。

- OAuthクライアントの管理
- 退会と再開
- 同意画面の表示前の確認

認証なしで公開の検索を呼ぶ例です。

```sh
curl -X QUERY https://points.freeism.app/api/v1/search \
  -H "Content-Type: application/json" \
  -d '{"q":"OSS","types":["EVALUATION_CRITERION"]}'
```

## アプリの登録

Pointsにログインし、設定の「開発者向け」（`/settings/developer`）でアプリをOAuthクライアントとして登録します。登録するとClient IDが発行されます。

- アプリ名（1〜100文字）、リダイレクトURL（1〜10件）、公開鍵が必須です。紹介URLと説明文は任意です。
- リダイレクトURLはHTTPSにします。ローカルの開発用には、ホストが`localhost`・`127.0.0.1`・`[::1]`のHTTPのURLも登録できます。これらのホストのHTTPSのURLは登録できません。認可の要求の`redirect_uri`は、登録したURLと完全に一致させます。
- 公開鍵は`{"keys":[...]}`の形のJWKSで、1〜10件を登録します。各鍵は`kty: "OKP"`・`crv: "Ed25519"`の公開鍵で、`kid`を持ちます。`alg`を付ける場合は`EdDSA`、`use`を付ける場合は`sig`にします。秘密鍵（`d`）は含めません。
- 秘密鍵は、あなたのバックエンドだけで保管します。
- 一人が管理者になれるクライアントは5件までです。

公開鍵は、クライアント自身が`POST /api/auth/oauth2/client/rotate-keys`で更新します。JSONの本文に、現在の鍵で署名した`client_assertion`（`aud`はこのエンドポイントのURL）、`client_assertion_type`（`urn:ietf:params:oauth:client-assertion-type:jwt-bearer`）、新しいJWKSの全体の`jwks`を入れて送ります。送らなかった鍵はすぐに無効になるため、まず新旧の鍵を並べて送り、新しい鍵へ切り替えてから、新しい鍵だけを送ります。

## scope

各scopeは、ほかのscopeを含みません。必要なscopeをすべて要求してください。scopeへの同意だけで、利用者が持っていない管理権限や、他人の非公開情報は得られません。

- `openid`：Pointsの利用者を識別します。Access Tokenの`sub`がPointsのユーザーIDです。
- `profile`：利用者の表示名を提供します。プロフィールが非公開でも提供します。
- `offline_access`：Refresh Tokenを発行し、利用者がいないときも連携を続けられるようにします。
- `points:read`：取得の操作です。管理者の権限で見る取得も含みます。公開の取得での非公開情報、本人の残高、通知、JSONエクスポート、評価結果、送信済みのお知らせなどが当たります。
- `points:edit`：管理者の権限を使わない変更です。プロフィールと公開設定、評価軸・パッケージの作成、公式パッケージと自動分配の設定、譲渡、交換、受領、通知の既読と削除、設定の復元、落札の精算での引き落としが当たります。
- `points:admin`：管理者の権限を使う変更です。評価軸・パッケージの更新と削除、交換倍率、管理者の追加と解除、直接評価の登録、月別の評価方式、お知らせの送信、接続先Accountsの管理が当たります。

確定の前に確認する`QUERY`には、確定と同じscopeが必要です。評価軸・パッケージのCSVと設定の復元は`points:edit`が必要で、既存の評価軸・パッケージの更新・削除や交換倍率を含む場合は`points:admin`も必要です。scopeが足りない場合は`403 INSUFFICIENT_SCOPE`になります。

## 認可コードとPKCEによる連携

連携は、利用者のブラウザを使う認可コードの流れだけで始めます。最初に、次のdiscoveryの文書を取得し、`issuer`が接続先のoriginと一致することと、各endpointが同じoriginにあることを確かめてください。

- `{origin}/.well-known/openid-configuration`
- `{origin}/.well-known/oauth-authorization-server`
- `{origin}/.well-known/oauth-protected-resource/api/v1`

### 認可の要求

利用者のブラウザを、discoveryの`authorization_endpoint`へ移します。`resource`にはAPIの起点、`code_challenge`にはPKCEのS256の値を指定します。

```text
https://points.freeism.app/api/auth/oauth2/authorize
  ?response_type=code
  &client_id=CLIENT_ID
  &redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback
  &scope=openid%20profile%20offline_access%20points%3Aread%20points%3Aedit
  &resource=https%3A%2F%2Fpoints.freeism.app%2Fapi%2Fv1
  &code_challenge=CODE_CHALLENGE
  &code_challenge_method=S256
  &state=STATE
  &nonce=NONCE
```

Pointsは、必要なら利用者にログインを求め、同意画面（`/oauth/consent`）でアプリの情報と委任する内容を表示します。利用者が承認すると、`redirect_uri`へ一回限りの`code`・`state`・`iss`が返ります。`state`が送った値と一致し、`iss`がdiscoveryの`issuer`と一致することを確かめてください。利用者が拒否すると、`error=access_denied`が返ります。

### コードとトークンの交換

バックエンドから、discoveryの`token_endpoint`へコードを送ります。クライアント認証の`client_assertion`と、DPoP proofを付けます。

```http
POST /api/auth/oauth2/token HTTP/1.1
Host: points.freeism.app
Content-Type: application/x-www-form-urlencoded
DPoP: eyJ0eXAiOiJkcG9wK2p3dCIsImFsZyI6IkVkRFNBIiwiandrIjp7Li4ufX0...

grant_type=authorization_code
&code=AUTHORIZATION_CODE
&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback
&code_verifier=CODE_VERIFIER
&resource=https%3A%2F%2Fpoints.freeism.app%2Fapi%2Fv1
&client_id=CLIENT_ID
&client_assertion_type=urn%3Aietf%3Aparams%3Aoauth%3Aclient-assertion-type%3Ajwt-bearer
&client_assertion=eyJhbGciOiJFZERTQSIsImtpZCI6ImtleS0xIn0...
```

```json
{
  "access_token": "eyJhbGciOiJFZERTQSIsInR5cCI6ImF0K2p3dCJ9...",
  "token_type": "DPoP",
  "expires_in": 900,
  "refresh_token": "REFRESH_TOKEN",
  "scope": "openid profile offline_access points:read points:edit",
  "id_token": "eyJhbGciOiJFZERTQSJ9..."
}
```

受け取ったscopeとRefresh Tokenの有無が、要求したものと合っているか確かめてください。Access Tokenは、Ed25519で署名したJWT（`typ: at+jwt`）で、有効期間は最長15分です。

### トークンの更新と失効

- Access Tokenの期限が切れたら、`grant_type=refresh_token`と`refresh_token`を、同じクライアント認証と同じDPoPの鍵で送ります。
- Refresh Tokenは更新のたびに新しくなります。90日間更新しなかった連携は、もう一度認可が必要です。
- 新しいTokenの応答を受け取れなかった場合は、30秒以内なら同じ内容で再送できます。それ以外の古いRefresh Tokenの再利用は不正な再利用とみなされ、そのアプリと利用者のRefresh Tokenがすべて失効します。
- 連携をやめるときは、`POST /api/auth/oauth2/revoke`でRefresh Tokenを失効させます。
- 利用者は、設定の「許可したアプリ」で同意を取り消せます。取り消すと、Refresh Tokenは失効し、発行済みのAccess Tokenも使えなくなります。
- 利用者が退会した場合とログインを停止された場合は、Tokenの交換と更新が`invalid_grant`で拒否されます。

## クライアント認証（private_key_jwt）

Tokenの取得・更新・失効では、登録した公開鍵に対応する秘密鍵で署名したJWTを`client_assertion`として送ります。

```json
{
  "header": { "alg": "EdDSA", "kid": "key-1", "typ": "JWT" },
  "payload": {
    "iss": "CLIENT_ID",
    "sub": "CLIENT_ID",
    "aud": "https://points.freeism.app/api/auth/oauth2/token",
    "iat": 1788253200,
    "exp": 1788253260,
    "jti": "5f0c2a6e-8d43-4c47-9b0e-0a8d3c1f9e21"
  }
}
```

- `iss`と`sub`はClient ID、`aud`は送り先のエンドポイントの絶対URLです。
- `exp`は`iat`の約60秒後にし、`jti`は毎回ランダムな値にします。
- 署名の方式は`EdDSA`、`kid`は登録した鍵のものにします。

## DPoP

Access Tokenは、Tokenの取得に使ったDPoPの鍵に結び付きます。Tokenの取得、APIの呼び出し、利用者情報の取得、Tokenの更新には、同じDPoPの鍵を使ってください。DPoPの鍵は、`private_key_jwt`の鍵とは別のEd25519の鍵にできます。

### DPoP proofの作り方

DPoP proofは、要求ごとに作るJWTです。

- ヘッダー：`typ`は`dpop+jwt`、`alg`は`EdDSA`、`jwk`はDPoPの公開鍵です。
- `htm`：要求のHTTPメソッドです。`QUERY`の要求では`QUERY`にします。
- `htu`：要求のURLです。クエリと`#`以降は含めません。
- `iat`：作った時刻です。
- `jti`：毎回ランダムな値です。同じproofの再利用は拒否されます。
- `ath`：Access Tokenを送る要求（PointsのAPIと利用者情報の取得）では、Access TokenのSHA-256をbase64urlにした値を入れます。Tokenの取得と更新では入れません。

次の例は、Node.jsと`jose`ライブラリでproofを作ります。

```ts
import { exportJWK, SignJWT } from "jose";

const dpopKeys = await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
const dpopPublicJwk = await exportJWK(dpopKeys.publicKey);

async function createDpopProof(method: string, url: string, accessToken?: string) {
  const ath = accessToken
    ? Buffer.from(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken)),
      ).toString("base64url")
    : undefined;
  return new SignJWT({ htm: method, htu: url, jti: crypto.randomUUID(), ath })
    .setProtectedHeader({ typ: "dpop+jwt", alg: "EdDSA", jwk: dpopPublicJwk })
    .setIssuedAt()
    .sign(dpopKeys.privateKey);
}
```

### APIの呼び出し例

`Authorization: DPoP {Access Token}`と`DPoP: {proof}`を送ります。本人の残高を取得する例です。

```ts
const url = "https://points.freeism.app/api/v1/me/point-balances";
const response = await fetch(url, {
  method: "QUERY",
  headers: {
    Authorization: `DPoP ${accessToken}`,
    DPoP: await createDpopProof("QUERY", url, accessToken),
    "Content-Type": "application/json",
    Accept: "application/json, application/problem+json",
  },
  body: "{}",
});
```

```json
{
  "data": [
    {
      "evaluationCriterionId": "V1StGXR8_Z5jdHi6B-myT",
      "name": "OSSの発展",
      "status": "ACTIVE",
      "minimumUnit": "1",
      "balance": "1234.5"
    }
  ],
  "meta": { "requestId": "req_550e8400-e29b-41d4-a716-446655440000" }
}
```

### 利用者情報の取得

discoveryの`userinfo_endpoint`へ、同じ`Authorization: DPoP`と、そのURLに対するDPoP proofを付けて`GET`を送ります。`openid`が必要です。`profile`に同意している場合は、表示名が`name`に入ります。利用者は、Access Tokenの`sub`で識別してください。メールアドレスや表示名で利用者を対応付けないでください。

## 要求と応答の形式

### QUERYメソッド

PointsのAPIの取得と、確定の前の確認・試算は、HTTPの`QUERY`メソッドで、条件をJSONの本文に入れて送ります。条件がない場合も`{}`を送ります。`QUERY`は安全で冪等な問い合わせで、業務の変更を確定しません。変更は`POST`・`PUT`・`PATCH`・`DELETE`で行います。ただし、バッジ（`.../badge`）は、Shields.ioから読めるよう`GET`で取得します。

- JSONの本文には`Content-Type: application/json`が必要です。ないか構文が誤っている場合は`400`、ほかの形式は`415`、値の誤りは`422`です。
- 金額は、JSONの数値でなく十進数の文字列で送受信します（例：`"1.25"`）。整数部は30桁まで、小数部は4桁までです。
- 本文の上限は、通常256KiB、設定の復元が5MiB、精算と直接評価が1MiBです。超えると`413`です。
- CSVの操作は`multipart/form-data`の`file`でファイルを送ります。CSVは最大5MiBです。
- 一覧は、本文の`page`（1から）でページを指定します。

### 成功の応答

成功の本文は`application/json`で、`data`に結果、`meta`に補足を入れます。`meta.requestId`は通信IDで、`X-Request-Id`ヘッダーにも同じ値が入ります。一覧の`meta`には`page`・`pageSize`・`hasPrevious`・`hasNext`が入ります。バッジだけは、Shields.ioのエンドポイントの形の本文を`data`・`meta`で包まずに返します。

### エラーの応答

失敗の本文は`application/problem+json`のProblem Detailsです。`type`・`title`・`status`・`code`・`requestId`が必ず入ります。処理の分岐には、安定した値の`code`を使ってください。入力の誤りは`errors`配列にまとめて返ります。

```json
{
  "type": "https://points.freeism.app/problems/validation-failed",
  "title": "Validation failed",
  "status": 422,
  "code": "VALIDATION_FAILED",
  "requestId": "req_550e8400-e29b-41d4-a716-446655440000",
  "errors": [
    {
      "row": 2,
      "field": "amount",
      "code": "INVALID_AMOUNT",
      "message": "Enter a value in the documented format."
    }
  ]
}
```

主な`code`は次のとおりです。

- `401 AUTHENTICATION_REQUIRED`・`401 INVALID_ACCESS_TOKEN`：認証がないか無効です。`WWW-Authenticate`ヘッダーに、使える認証方式が入ります。ログインを停止された利用者と、同意が取り消された利用者のTokenも`INVALID_ACCESS_TOKEN`です。
- `403 INSUFFICIENT_SCOPE`：scopeが足りません。
- `403 PERMISSION_DENIED`：対象を操作する権限がありません。
- `403 ACCOUNT_CLOSED`：利用者が退会済みです。
- `404 RESOURCE_NOT_FOUND`：対象がないか、閲覧できない非公開の対象です。
- `409 VERSION_CONFLICT`：送った`expectedVersion`が現在の`version`と違います。
- `409 CONFIRMATION_CHANGED`：確認の後に内容が変わりました。確認からやり直します。
- `409 IDEMPOTENCY_KEY_REUSED`：同じ`Idempotency-Key`で違う内容を送りました。
- `409 INSUFFICIENT_BALANCE`：残高が足りません。
- `429 RATE_LIMITED`：回数の制限を超えました。
- `502`・`503`・`504 DEPENDENCY_UNAVAILABLE`：外部のサービスに問い合わせられませんでした。

## 二重処理の防止と再送

### Idempotency-Key

評価軸・パッケージの作成、直接評価、月別の評価方式、譲渡、交換、受領、CSVの確定、お知らせの送信、設定の復元、精算では、`Idempotency-Key`ヘッダーが必要です。ないと`400 IDEMPOTENCY_KEY_REQUIRED`になります。

- 新しい操作ごとに、UUIDなどの新しい値を使います。
- 通信の失敗などで結果が分からない場合は、同じ内容と同じキーで再送します。完了から24時間以内の再送には、最初の結果が返り、二重に処理されません。
- 内容を変えるときは、新しいキーを使います。
- `version`を持つ対象の更新・削除は、キーの代わりに`expectedVersion`で二重の反映を防ぎます。

### 確認と確定

直接評価・譲渡・交換・受領など、確認の`QUERY`（`.../preview`）がある操作では、先に確認を送り、応答の`validationHash`を確定の要求に入れて送ります。確定の時に結果が確認と変わっていれば、`409 CONFIRMATION_CHANGED`になります。確認からやり直してください。

### 未完了の再送

分配や訂正を伴う確定は、処理量の上限の手前で止まることがあります。このとき、操作の本体は確定済みで、応答は通常の成功（`200`か`201`）のまま、`data.completion`が`INCOMPLETE`になります。

- `COMPLETED`になるまで、同じ要求を同じ`Idempotency-Key`で再送してください。再送ごとに続きが進みます。
- 再送の間隔は3秒を目安にし、進み具合（応答の`data`）が変わらない間は間隔を延ばしてください。`429`のときは`Retry-After`の秒数を待ちます。
- 分配と訂正の続きは、サーバーも1日1回の処理で進めます。要求の本文にだけある残り（CSVの残りの行など）は、再送でしか進みません。
- CSVの途中で止まった場合は、確定した最後の行が`lastCompletedRow`で返ります。

## 落札の精算

Marketsなどの競売のアプリは、`POST /api/v1/settlement-debits`で、一つの競売の全落札者の引き落としをまとめて送ります。各落札者の`points:edit`のAccess Tokenと、そのTokenで作ったこの要求のDPoP proof（`htm`は`POST`、`ath`はその落札者のTokenの値）を本文に入れます。CookieとAuthorizationヘッダーは使いません。

```json
{
  "winners": [
    {
      "accessToken": "落札者1のAccess Token",
      "dpopProof": "落札者1のDPoP proof",
      "components": [{ "evaluationCriterionId": "V1StGXR8_Z5jdHi6B-myT", "requiredAmount": "60" }]
    },
    {
      "accessToken": "落札者2のAccess Token",
      "dpopProof": "落札者2のDPoP proof",
      "components": [{ "evaluationCriterionId": "V1StGXR8_Z5jdHi6B-myT", "requiredAmount": "30" }]
    }
  ]
}
```

- `Idempotency-Key`が必要です。結果が分からない場合は、同じ`winners`の並びと金額、同じキーで再送します。
- 全員のTokenは同じClient IDのものにします。違うと`403 ACCESS_TOKEN_CLIENT_MISMATCH`になります。
- 一人でも認可が使えない場合や、同じ利用者の必要額の合計が残高を超える場合は、誰からも引き落としません。拒否した落札者の位置と理由は`rejectedWinners`に入ります。
- 指定した評価軸が一つでも停止中なら`409 EVALUATION_CRITERION_INACTIVE`、存在しなければ`404 RESOURCE_NOT_FOUND`です。
- 成功すると`data.status`が`DEBITED`になります。引き落としたポイントは消費され、出品者には加算されません。受領証の番号は、競売のアプリが発行します。

## 回数の制限

認証以外のAPIは、同じ操作主体ごとに60秒間に合計600回までです。取得・確認・確定を合わせて数えます。

- 外部のアプリからの要求は、利用者とClient IDの組で数えます。
- 精算は、呼び出し元のClient IDで1要求を1回と数えます。落札者の人数は数えません。
- 認証なしの公開の取得は、接続元のIPアドレスで数えます。

超えると`429 RATE_LIMITED`と`Retry-After: 60`が返ります。待ってから再試行してください。ログインやTokenの発行などの認証の処理には、別の制限があります。
