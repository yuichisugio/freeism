import type { Messages } from "./messages";

/**
 * 日本語の辞書。
 * @see ./messages.ts
 */
export const ja = {
  format: {
    approximately: "約",
  },
  common: {
    close: "閉じる",
  },
  notFound: {
    title: "ページが見つかりません",
    description: "URLが正しいか確かめてください。",
    backToHome: "ホームへ戻る",
  },
  staticPages: {
    terms: "利用規約",
    privacy: "プライバシーポリシー",
    docs: "ドキュメント",
    docsConcept: "無料主義とPoints",
    docsUsage: "使い方",
    docsApi: "API",
    licenses: "OSSライセンス",
  },
  errorCodes: {
    MALFORMED_REQUEST: "要求の形式が正しくありません。画面を再読み込みしてやり直してください。",
    IDEMPOTENCY_KEY_REQUIRED:
      "確定の要求に必要な情報が足りません。画面を再読み込みしてやり直してください。",
    OAUTH_QUERY_INVALID:
      "連携の手続きが無効か、期限が切れています。連携先のアプリから最初からやり直してください。",
    AUTHENTICATION_REQUIRED: "ログインが必要です。ログインしてからやり直してください。",
    INVALID_ACCESS_TOKEN: "認証の情報が無効です。ログインし直してください。",
    INSUFFICIENT_SCOPE: "この操作は許可されていません。",
    ACCESS_TOKEN_CLIENT_MISMATCH: "認証の情報が、この操作を行うアプリのものではありません。",
    PERMISSION_DENIED: "この操作を行う権限がありません。",
    ACCOUNT_CLOSED: "退会済みのアカウントでは、この操作を行えません。",
    REQUEST_ORIGIN_REJECTED:
      "要求元を確認できませんでした。画面を再読み込みしてやり直してください。",
    RESOURCE_NOT_FOUND: "対象が見つかりません。削除されたか、非公開の可能性があります。",
    METHOD_NOT_ALLOWED: "この操作には対応していません。",
    VERSION_CONFLICT:
      "ほかの操作で内容が更新されました。最新の内容を読み込んでからやり直してください。",
    CONFIRMATION_CHANGED: "確認した後に内容が変わりました。もう一度確認してください。",
    EXCHANGE_DISABLED: "この評価軸では交換が許可されていません。",
    EXCHANGE_RATE_UNAVAILABLE: "利用できる交換倍率がありません。",
    TRANSFER_DISABLED: "この評価軸では譲渡が許可されていません。",
    INSUFFICIENT_BALANCE: "残高が足りません。",
    AUTHORIZATION_UNAVAILABLE: "この連携の認可を使えません。連携の状態を確かめてください。",
    EVALUATION_CRITERION_INACTIVE: "この評価軸は利用を停止しています。",
    SUBSTITUTION_SOURCE_NOT_CONFIRMED: "代用元の評価がまだ確定していません。",
    MONTHLY_EVALUATION_IN_PROGRESS:
      "月別の評価を処理中です。しばらく待ってからやり直してください。",
    IDEMPOTENCY_KEY_REUSED:
      "同じ確定の要求が、別の内容で送られています。もう一度確認からやり直してください。",
    ACCOUNT_CLOSE_LAST_ADMIN: "最後の全体管理者は退会できません。",
    EVALUATION_CRITERION_IN_USE: "この評価軸は使われているため、削除できません。",
    ADMIN_TARGET_UNAVAILABLE: "指定した利用者を管理者にできません。",
    ADMIN_LIMIT_REACHED: "管理者の数が上限に達しています。",
    OAUTH_CLIENT_LIMIT_REACHED: "登録できるOAuthクライアントの数が上限に達しています。",
    POINT_PACKAGE_IN_USE: "このパッケージは使われているため、削除できません。",
    POINT_PACKAGE_LIMIT_EXCEEDED: "パッケージの構成が上限を超えています。",
    ACCOUNTS_CONNECTION_NOT_FOUND: "接続先が見つかりません。",
    ACCOUNTS_CONNECTION_ORIGIN_DUPLICATED: "このoriginの接続先は登録済みです。",
    ACCOUNTS_CONNECTION_NOT_PENDING: "この接続先は登録を待っていません。",
    ACCOUNTS_CONNECTION_WITHDRAWN: "この接続先は取り下げられています。",
    ACCOUNTS_CONNECTION_NOT_ACTIVE: "この接続先は利用できません。",
    ACCOUNTS_LINK_NOT_FOUND: "連携が見つかりません。",
    ACCOUNTS_DISCOVERY_INVALID: "接続先の公開情報を確認できませんでした。",
    ACCOUNTS_CLIENT_VERIFICATION_FAILED: "接続先のクライアントを確認できませんでした。",
    REQUEST_BODY_TOO_LARGE: "送る内容が大きすぎます。",
    CONTENT_TYPE_UNSUPPORTED: "送る内容の形式に対応していません。",
    VALIDATION_FAILED: "入力内容を確かめてください。",
    DATA_EXPORT_TOO_LARGE: "エクスポートするデータが大きすぎます。",
    RATE_LIMITED: "操作の回数が多すぎます。",
    INTERNAL_ERROR: "サーバーでエラーが起きました。しばらく待ってからやり直してください。",
    DEPENDENCY_UNAVAILABLE:
      "連携先のサービスを利用できません。しばらく待ってからやり直してください。",
    ACCOUNTS_CLIENT_UNAUTHORIZED: "接続先との認証ができません。管理者に連絡してください。",
  },
  problem: {
    unknown: "エラーが起きました（状態コード{status}）。しばらく待ってからやり直してください。",
    network: "通信できませんでした。接続を確かめてからやり直してください。",
    retryAfter: "{seconds}秒後にやり直してください。",
    requestId: "通信ID：{requestId}",
    rowAndField: "{row}行目の{field}",
    row: "{row}行目",
  },
  loadState: {
    loading: "読み込み中",
    reload: "再読み込み",
  },
  header: {
    skipToContent: "本文へ移動",
    navigation: "サイト内の移動",
    home: "Freeism Points ホーム",
    search: "検索",
    notifications: "通知",
    otherLanguage: "English",
    login: "ログイン",
    accountMenu: "アカウントのメニュー",
  },
  footer: {
    navigation: "サイトの情報",
  },
  login: {
    title: "ログイン",
    addAccountTitle: "アカウントを追加",
    continueWith: "{provider}で続ける",
    consent:
      "初めての場合は、このボタンから登録すると、利用規約とプライバシーポリシーに同意したことになります。",
    discardNotice: "ログインを始めると、保存していない入力と確認中の内容は破棄されます。",
    startFailed: "ログインを始められませんでした。しばらく待ってからやり直してください。",
    required: "この画面を使うには、ログインしてください。",
  },
  accounts: {
    signedIn: "ログイン中のアカウント",
    current: "選択中",
    userId: "ユーザーID：{userId}",
    add: "アカウントを追加",
    limitReached:
      "追加できるのは10件までです。追加するには、いずれかのアカウントをログアウトしてください。",
    list: "アカウントの一覧",
    signOutCurrent: "このアカウントをログアウト",
    signOut: "ログアウト",
    signOutAll: "このブラウザの全アカウントをログアウト",
    expired:
      "このアカウントのログインは期限切れか無効になったため、一覧から外しました。もう一度ログインしてください。",
    failed: "操作できませんでした。しばらく待ってからやり直してください。",
    selectTitle: "アカウントを選ぶ",
    selectDescription: "続けるアカウントを選んでください。",
    continueAs: "このアカウントで続ける",
    none: "ログイン中のアカウントはありません。",
  },
  unsavedChanges: {
    title: "入力を破棄しますか",
    description: "保存していない入力と確認中の内容は破棄されます。",
    discard: "破棄して続ける",
    cancel: "戻る",
  },
  home: {
    introTitle: "Freeism Points",
    intro:
      "Pointsは、貢献への評価をポイントとして記録し、分配・交換・譲渡できるサービスです。評価軸やパッケージを検索したり、ログインして自分のポイントを管理したりできます。",
    search: "検索する",
    docs: "ドキュメントを読む",
    title: "ホーム",
    balances: "残高",
    balancesEmpty: "まだポイントはありません。",
    inactive: "停止中",
    notifications: "通知",
    notificationsDescription: "評価や管理の変更などの通知を確認できます。",
    notificationsLink: "通知を見る",
    receipt: "評価の受領",
    receiptDescription:
      "Accountsと連携すると、あなた宛ての評価や分配を受け取れます。連携を追加・確認してください。",
    receiptLink: "Accounts連携を開く",
    managed: "管理対象",
    managedDescription: "管理している評価軸・パッケージを確認できます。",
    managedLink: "管理対象を開く",
  },
  reopen: {
    title: "アカウントの再開",
    description:
      "このアカウントは退会済みです。再開すると、同じユーザーIDで次の残高と累計評価額を引き継ぎます。",
    criterion: "評価軸",
    balance: "残高",
    evaluationTotal: "累計評価額",
    empty: "引き継ぐポイントはありません。",
    profileReset:
      "再開後は、表示名が「仮ユーザー」、説明が空、プロフィールが非公開、自動分配が無効の状態になります。プロフィールと設定は登録し直してください。管理者の所属や外部サービスとの連携・認可も、通常の操作で取得し直します。",
    receiptAfterReopen:
      "退会中に届いた評価や分配は、再開した後にAccountsへ再び連携すると受け取れます。",
    confirm: "再開する",
  },
  authError: {
    title: "ログインできませんでした",
    oauthClientTitle: "認可できませんでした",
    denied: "認証元でログインが中止されました。続けるには、もう一度ログインしてください。",
    restart:
      "ログインの手続きが途中で切れました。時間が経った場合や別のタブで操作した場合に起きます。最初からやり直してください。",
    communication:
      "認証元との通信に失敗しました。しばらく待ってから、もう一度ログインしてください。",
    linkedToOtherUser: "このアカウントは、別のPointsのユーザーに連携されています。",
    oauthClient:
      "連携先のアプリの設定に問題があるため、認可できませんでした。アプリの提供者に問い合わせてください。",
    banned: "このアカウントはログインが停止されています。運営者に問い合わせてください。",
    unknown: "認証に失敗しました。もう一度ログインしてください。",
    code: "エラーコード：{code}",
    retry: "もう一度ログインする",
  },
  oauthLogin: {
    title: "ログインして連携を続ける",
    description:
      "外部アプリとの連携を続けるには、Pointsにログインしてください。ログインした後、必要に応じて連携の内容を確認する画面へ進みます。",
    reauthentication: "連携先のアプリが、もう一度のログインを求めています。",
    resuming: "連携を続けています。",
    startFailed:
      "ログインを始められませんでした。時間が経った場合は、連携先のアプリから最初からやり直してください。",
    resumeFailed:
      "連携を続けられませんでした。時間が経った場合は、連携先のアプリから最初からやり直してください。",
    selectAccountTitle: "連携するアカウントを選ぶ",
    selectAccountDescription: "外部アプリと連携するPointsアカウントを選んでください。",
    otherAccount: "別のアカウントでログイン",
  },
  oauthConsent: {
    title: "アプリとの連携",
    request: "「{name}」が、あなたのPointsアカウントの利用を求めています。",
    signedInAs: "ログイン中のアカウント：{name}（ユーザーID：{userId}）",
    appUri: "アプリの紹介ページ",
    clientId: "Client ID：{clientId}",
    redirectOrigin: "許可・拒否の後は、{origin} へ戻ります。",
    scopesTitle: "このアプリに許可する内容",
    scopes: {
      openid: "Pointsのユーザーとして、あなたを識別します（ユーザーIDを渡します）。",
      offline_access: "あなたがPointsを開いていない間も、このアプリが連携を更新して使い続けます。",
      "points:read":
        "ポイント・履歴・通知・設定などを読み取ります。非公開の情報と、管理者として見られる情報も含みます。",
      "points:edit":
        "管理者の権限を使わない変更を行います。プロフィールと公開設定、評価軸・パッケージの作成、公式パッケージと自動分配の設定、譲渡・交換・受領、通知の既読・未読の変更と削除、設定の復元のほか、落札の支払いでポイントを引き落とします。",
      "points:admin":
        "管理者の権限を使う変更を行います。評価軸・パッケージの更新と削除、交換倍率、管理者の追加と解除、直接評価、月別評価、お知らせの送信、Accounts接続先の管理を含みます。",
    },
    displayName:
      "あなたの表示名を、このアプリへ提供します。プロフィールを非公開にしていても提供します。",
    revocable: "許可した後も、設定からいつでも取り消せます。",
    approve: "許可する",
    deny: "拒否する",
    decisionFailed:
      "連携を確定できませんでした。時間が経った場合は、連携先のアプリから最初からやり直してください。",
  },
  pendingPage: {
    description: "この画面は準備中です。",
  },
  pageTitles: {
    search: "検索",
    notifications: "通知",
    settings: "設定",
    connections: "Accounts連携",
    managed: "管理対象",
  },
  welcome: {
    title: "登録が完了しました",
    description:
      "プロフィールの設定とAccountsとの連携ができます。設定を終える前も、そのまま利用できます。",
  },
} satisfies Messages;
