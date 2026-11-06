import type { OAuthScope } from "../../shared/utils/oauth-scopes";
import type { PointsErrorCode } from "../../shared/contracts/problem-details";
import { en } from "./en";
import { ja } from "./ja";
import { useLanguage } from "./language";
import type { Language } from "./language";

/**
 * 画面の項目名・操作・案内の辞書の型。
 * 日英の辞書へ`satisfies`で付け、キーの不足や余分を型検査で見つける。
 * エラーコードの説明は、`shared/contracts`のエラーコードをキーとし、訳の漏れも型検査で見つける。
 * 空の文言と、日英で置き換える値の名前の食い違いは型で見つけられないため、`messages.test.ts`で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 * @see ./messages.test.ts
 */
export interface Messages {
  format: {
    /** 丸めた百分率の前に付ける語。 */
    approximately: string;
  };
  common: {
    /** 閉じるボタンの名前。 */
    close: string;
  };
  notFound: {
    title: string;
    description: string;
    backToHome: string;
  };
  staticPages: {
    terms: string;
    privacy: string;
    docs: string;
    docsConcept: string;
    docsUsage: string;
    docsApi: string;
    licenses: string;
  };
  /** Points独自APIのエラーコードごとの説明。 */
  errorCodes: Record<PointsErrorCode, string>;
  /** 失敗の表示。`{名前}`は`formatMessage()`で値に置き換える。 */
  problem: {
    /** エラーコードを持たない、`{status}`の状態コードの失敗の応答。 */
    unknown: string;
    /** 応答を受け取れなかった通信の失敗。 */
    network: string;
    /** `{seconds}`秒待ってからの再試行の案内。 */
    retryAfter: string;
    /** `{requestId}`の通信ID。 */
    requestId: string;
    /** 入力エラーの位置。`{row}`はCSVの行番号、`{field}`は項目名。 */
    rowAndField: string;
    row: string;
  };
  loadState: {
    loading: string;
    reload: string;
  };
  header: {
    skipToContent: string;
    /** ヘッダーの移動の区画の名前。 */
    navigation: string;
    home: string;
    search: string;
    notifications: string;
    /** 切替先の言語の名前。切替先の言語で書く。 */
    otherLanguage: string;
    login: string;
    accountMenu: string;
  };
  footer: {
    navigation: string;
  };
  login: {
    title: string;
    addAccountTitle: string;
    /** `{provider}`は認証元の名前。 */
    continueWith: string;
    /** 初回登録で規約に同意したことになる旨。 */
    consent: string;
    discardNotice: string;
    startFailed: string;
    required: string;
  };
  accounts: {
    /** アカウントのメニューの、ログイン中のアカウントの区画の名前。 */
    signedIn: string;
    current: string;
    /** `{userId}`のユーザーID。 */
    userId: string;
    add: string;
    limitReached: string;
    list: string;
    signOutCurrent: string;
    signOut: string;
    signOutAll: string;
    expired: string;
    /** 通信の失敗などで、切替・ログアウトができなかった案内。 */
    failed: string;
    selectTitle: string;
    selectDescription: string;
    continueAs: string;
    none: string;
  };
  unsavedChanges: {
    title: string;
    description: string;
    discard: string;
    cancel: string;
  };
  home: {
    introTitle: string;
    intro: string;
    search: string;
    docs: string;
    title: string;
    balances: string;
    balancesEmpty: string;
    inactive: string;
    notifications: string;
    notificationsDescription: string;
    notificationsLink: string;
    receipt: string;
    receiptDescription: string;
    receiptLink: string;
    managed: string;
    managedDescription: string;
    managedLink: string;
  };
  reopen: {
    title: string;
    description: string;
    criterion: string;
    balance: string;
    evaluationTotal: string;
    empty: string;
    profileReset: string;
    receiptAfterReopen: string;
    confirm: string;
  };
  authError: {
    title: string;
    /** 外部アプリからのOAuthの認可の失敗の見出し。 */
    oauthClientTitle: string;
    denied: string;
    restart: string;
    communication: string;
    linkedToOtherUser: string;
    oauthClient: string;
    banned: string;
    unknown: string;
    /** `{code}`は認証エラーのコード。 */
    code: string;
    retry: string;
  };
  oauthLogin: {
    title: string;
    description: string;
    /** 外部アプリがもう一度のログインを求めている案内。 */
    reauthentication: string;
    /** ログイン済みの本人の認可を続けている間の案内。 */
    resuming: string;
    startFailed: string;
    resumeFailed: string;
    /** 外部アプリがアカウントの選択を求めたときの見出し。 */
    selectAccountTitle: string;
    selectAccountDescription: string;
    /** ログイン中のアカウント以外で連携するときの、ログインのボタンの見出し。 */
    otherAccount: string;
  };
  oauthConsent: {
    title: string;
    /** `{name}`はアプリ名。 */
    request: string;
    /** `{name}`はログイン中の本人の表示名、`{userId}`はユーザーID。 */
    signedInAs: string;
    appUri: string;
    /** `{clientId}`はClient ID。 */
    clientId: string;
    /** `{origin}`は承認・拒否の後に戻る先のorigin。 */
    redirectOrigin: string;
    scopesTitle: string;
    /** scopeごとに委任する内容。`profile`は`displayName`で説明する。 */
    scopes: Record<Exclude<OAuthScope, "profile">, string>;
    displayName: string;
    revocable: string;
    approve: string;
    deny: string;
    decisionFailed: string;
  };
  pendingPage: {
    description: string;
  };
  pageTitles: {
    search: string;
    notifications: string;
    settings: string;
    connections: string;
    managed: string;
  };
  welcome: {
    title: string;
    description: string;
  };
}

/**
 * 表示言語ごとの辞書。
 */
export const MESSAGES: Record<Language, Messages> = { ja, en };

/**
 * 選択中の表示言語の辞書を返す。
 * 言語を切り替えると、使っている画面を描画し直す。
 */
export function useMessages(): Messages {
  return MESSAGES[useLanguage()];
}

/**
 * 文言の`{名前}`を、同じ名前の値に置き換える。
 * @see ./messages.test.ts
 */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replaceAll(/\{(\w+)\}/g, (placeholder, name: string) =>
    name in values ? String(values[name]) : placeholder,
  );
}
