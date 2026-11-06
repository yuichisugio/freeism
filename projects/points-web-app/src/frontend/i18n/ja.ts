import type { Messages } from "./messages";

/**
 * 日本語の辞書。
 * @see ./messages.ts
 */
export const ja = {
  format: {
    approximately: "約",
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
} satisfies Messages;
