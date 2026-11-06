import type {
  ExchangeRateDirection,
  ExchangeUnavailableReason,
} from "../../shared/contracts/exchange-rates";
import type { PointHistoryKind } from "../../shared/contracts/point-history";
import type { PointsErrorCode } from "../../shared/contracts/problem-details";
import type { SearchResultItem } from "../../shared/contracts/search";
import type { OAuthScope } from "../../shared/utils/oauth-scopes";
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
    /** 割合。`{fraction}`は分数、`{percent}`は百分率。 */
    share: string;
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
  /** 入力エラー（`errors[].code`）のコードごとの説明。辞書にないコードは、APIの英語の説明を表示する。 */
  fieldErrors: Record<FieldErrorCode, string>;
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
    autoDistribution: string;
    exchange: string;
    transfer: string;
    criterionManage: string;
    packageManage: string;
    loginMethods: string;
    oauthConsents: string;
    data: string;
    closure: string;
  };
  /** APIが日本語で返す名前の、表示言語での名前。`{label}`は匿名名の英字。 */
  displayNames: {
    provisionalUser: string;
    anonymousCriterion: string;
    anonymousPackage: string;
  };
  copy: {
    userId: string;
    criterionId: string;
    packageId: string;
    url: string;
    copied: string;
    failed: string;
  };
  pagination: {
    label: string;
    previous: string;
    next: string;
    /** `{page}`は現在のページ。 */
    page: string;
  };
  /** 利用者・評価軸・パッケージの公開画面に共通する表示。 */
  targets: {
    types: Record<SearchResultItem["type"], string>;
    /** `{id}`はID。 */
    id: string;
    userId: string;
    criterionId: string;
    packageId: string;
    description: string;
    relatedUrl: string;
    status: string;
    active: string;
    inactive: string;
    private: string;
    editable: string;
    privateUser: string;
    hidden: string;
    admins: string;
    /** `{addedAt}`は管理者へ追加した日時。 */
    addedAt: string;
    updatedBy: string;
    createdAt: string;
    updatedAt: string;
    version: string;
  };
  userProfile: {
    title: string;
    tabs: string;
    profileTab: string;
    historyTab: string;
    basicInfo: string;
    displayName: string;
    points: string;
    pointsEmpty: string;
    balance: string;
    evaluationTotal: string;
    pointPackages: string;
    pointPackagesEmpty: string;
    autoDistribution: string;
    autoDistributionUnset: string;
    enabled: string;
    disabled: string;
    /** `{state}`は有効・無効、`{value}`は割合。 */
    distributionPercent: string;
    /** `{state}`は有効・無効、`{value}`は固定額。 */
    distributionFixedAmount: string;
    effectiveAt: string;
    connections: string;
    connectionsEmpty: string;
    accountsService: string;
    accountsProfile: string;
    unknownService: string;
    verificationStatus: Record<"verified" | "unverified", string>;
    verificationMethods: Record<"oauth" | "bidirectional_link" | "dns_txt", string>;
    /** `{method}`は証明方法、`{verifiedAt}`は成功日時。 */
    verification: string;
    /** `{linkedAt}`は連携日時。 */
    linkedAt: string;
  };
  history: {
    kind: string;
    allKinds: string;
    kinds: Record<PointHistoryKind, string>;
    criterion: string;
    allCriteria: string;
    entryFiltered: string;
    clearEntry: string;
    empty: string;
    correction: string;
    /** `{month}`は評価対象月。 */
    evaluationMonth: string;
    /** `{at}`は評価日時。 */
    evaluationAt: string;
    /** `{name}`は精算したサービスの名前。 */
    settlementClient: string;
    /** `{previous}`は訂正前、`{current}`は訂正後の額。 */
    correctionAmounts: string;
    originalEntry: string;
    /** 本人の履歴が0件の案内。 */
    emptyOwn: string;
    /** `{at}`は本人が受領した日時。 */
    receivedAt: string;
    /** `{multiplier}`は交換の適用倍率。 */
    exchangeMultiplier: string;
    counterparty: string;
  };
  criterion: {
    title: string;
    basicInfo: string;
    inactiveNotice: string;
    allowed: string;
    notAllowed: string;
    transferEnabled: string;
    exchangeEnabled: string;
    buyNowEnabled: string;
    autoDistributionMode: string;
    autoDistributionModes: Record<"OWN_SHARE" | "ADDITIONAL_ISSUANCE", string>;
    minimumUnit: string;
    minimumUnitDescription: string;
    actions: string;
    transfer: string;
    transferDisabled: string;
    exchangeFrom: string;
    exchangeTo: string;
    exchangeDisabled: string;
    exchangeRates: string;
    exchangeRatesFrom: string;
    exchangeRatesTo: string;
    manage: string;
    people: string;
    statusChangedBy: string;
    noStatusChange: string;
    monthlySettings: string;
    monthlySettingsEmpty: string;
    month: string;
    monthInvalid: string;
    filter: string;
    evaluationModes: Record<"DIRECT" | "SUBSTITUTION", string>;
    source: string;
    sourceHidden: string;
    /** `{coefficient}`は係数。 */
    coefficient: string;
  };
  exchangeRates: {
    title: string;
    /** `{name}`は評価軸の名前。 */
    titleOf: string;
    backToCriterion: string;
    direction: string;
    bothDirections: string;
    directions: Record<ExchangeRateDirection, string>;
    to: string;
    /** `{multiplier}`は倍率。 */
    multiplier: string;
    statuses: Record<"ACTIVE" | "DISABLED", string>;
    available: string;
    unavailableReasons: Record<ExchangeUnavailableReason, string>;
    empty: string;
  };
  pointPackage: {
    title: string;
    basicInfo: string;
    inactiveNotice: string;
    actions: string;
    addToOfficial: string;
    alreadyRegistered: string;
    /** `{limit}`は登録できる最大件数。 */
    limitReached: string;
    manage: string;
    components: string;
    componentTypes: Record<"AXIS" | "PACKAGE", string>;
    calculation: string;
    calculationDescription: string;
  };
  search: {
    query: string;
    placeholder: string;
    submit: string;
    types: string;
    status: string;
    statuses: Record<"ALL" | "ACTIVE" | "INACTIVE", string>;
    visibility: string;
    visibilities: Record<"ALL" | "PUBLIC" | "PRIVATE", string>;
    permission: string;
    permissions: Record<"ALL" | "EDITABLE" | "NOT_EDITABLE", string>;
    sort: string;
    sorts: Record<"RELEVANCE" | "NAME" | "CREATED_AT_ASC" | "CREATED_AT_DESC", string>;
    empty: string;
    exchangeRates: string;
    manage: string;
  };
  commandDialog: {
    title: string;
    input: string;
    placeholder: string;
    guide: string;
    searching: string;
    empty: string;
    list: string;
    results: string;
    /** `{name}`は評価軸の名前。 */
    exchangeRatesOf: string;
    searchSection: string;
    /** `{q}`は検索語。 */
    allResults: string;
    destinations: string;
    home: string;
  };
  welcome: {
    title: string;
    description: string;
  };
  /** 入力・確認・確定のフォームに共通する操作と案内。 */
  form: {
    save: string;
    saved: string;
    confirm: string;
    commit: string;
    edit: string;
    confirmTitle: string;
    confirmationChanged: string;
  };
  settings: {
    navigation: string;
    profileTab: string;
    pointsTab: string;
    profileUrl: string;
    viewPublicProfile: string;
    publicProfileNotice: string;
    privateProfileNotice: string;
    visibility: string;
    profilePublic: string;
    basicInfoPublic: string;
    pointsPublic: string;
    pointPackagesPublic: string;
    connectionsPublic: string;
    historyPublic: string;
    sectionVisibilityNote: string;
    displayNameDescription: string;
    descriptionDescription: string;
  };
  settingsPoints: {
    empty: string;
    /** `{name}`は評価軸の名前。 */
    balancePublic: string;
    /** `{name}`は評価軸の名前。 */
    evaluationTotalPublic: string;
    spendableBalance: string;
    pointsHiddenNotice: string;
  };
  autoDistributionSettings: {
    status: string;
    enabled: string;
    enabledRequiresTarget: string;
    basis: string;
    bases: Record<"PERCENT" | "FIXED_AMOUNT", string>;
    valuePercent: string;
    valueFixedAmount: string;
    targets: string;
    targetsEmpty: string;
    /** `{name}`はパッケージの名前。 */
    weight: string;
    /** `{name}`はパッケージの名前。 */
    moveUp: string;
    moveDown: string;
    remove: string;
    /** `{name}`はパッケージの名前。 */
    added: string;
    alreadyRegistered: string;
    addNotFound: string;
    /** `{limit}`は登録できる最大件数。 */
    limitReached: string;
    normalizationNote: string;
  };
  exchange: {
    formTitle: string;
    source: string;
    target: string;
    basis: string;
    bases: Record<"SOURCE_AMOUNT" | "TARGET_AMOUNT", string>;
    sourceAmount: string;
    targetAmount: string;
    /** `{balance}`は残高、`{spendable}`は使える額、`{unit}`は最小単位。 */
    balanceHint: string;
    consumedAmount: string;
    receivedAmount: string;
    multiplier: string;
    minimumUnit: string;
    unusedSourceAmount: string;
    balanceAfter: string;
    completed: string;
    csvTitle: string;
    csvColumns: Record<
      | "sourceEvaluationCriterionId"
      | "sourceAmount"
      | "targetEvaluationCriterionId"
      | "targetAmount",
      string
    >;
  };
  transfer: {
    formTitle: string;
    criterion: string;
    amount: string;
    recipient: string;
    recipientDescription: string;
    recipientSearch: string;
    /** `{name}`は利用者の名前。 */
    chooseRecipient: string;
    recipientSearchEmpty: string;
    recipientNameHidden: string;
    minimumUnit: string;
    balanceAfter: string;
    completed: string;
    csvTitle: string;
    csvColumns: Record<"evaluationCriterionId" | "amount" | "recipientUserId", string>;
  };
  connections: {
    linkTitle: string;
    linkDescription: string;
    service: string;
    noServices: string;
    link: string;
    linked: string;
    /** callbackの`error`から決めた、連携の失敗の種類ごとの説明。 */
    linkErrors: Record<AccountsLinkErrorKind, string>;
    linkFailedTitle: string;
    listTitle: string;
    empty: string;
    origin: string;
    accountsUserId: string;
    status: string;
    statuses: Record<"PROVIDED" | "NOT_PROVIDED" | "NOT_FETCHED", string>;
    fetchedAt: string;
    externalAccounts: string;
    externalAccountsEmpty: string;
    accountLinks: string;
    profile: string;
    inactive: string;
    relink: string;
    unlink: string;
    unlinkTitle: string;
    unlinkDescription: string;
    unlinked: string;
    refreshDescription: string;
    refresh: string;
    claim: string;
    claimDescription: string;
    claimEmpty: string;
    kinds: Record<"EVALUATION" | "DISTRIBUTION", string>;
    criterion: string;
    evaluationMonth: string;
    amount: string;
    claimItemsTitle: string;
    claimSummaryTitle: string;
    claimAmount: string;
    countsTitle: string;
    /** `{positive}`・`{negative}`・`{total}`は正・負・合計の件数。 */
    counts: string;
    balanceBefore: string;
    balanceAfter: string;
    distributionNote: string;
    /** `{count}`は受け取った件数。 */
    claimed: string;
    claimedNone: string;
    claimResultTitle: string;
    claimedAmount: string;
    distributionDelta: string;
    completed: string;
    incomplete: string;
    fetchFailed: string;
    claimFailed: string;
    skipped: string;
  };
  loginMethods: {
    listTitle: string;
    provider: string;
    addedAt: string;
    noRemoval: string;
    addTitle: string;
    addDescription: string;
    /** `{provider}`は認証元の名前。 */
    add: string;
    added: string;
    addFailedTitle: string;
  };
  oauthConsents: {
    description: string;
    empty: string;
    clientId: string;
    scopes: string;
    grantedAt: string;
    updatedAt: string;
    revoke: string;
    revokeTitle: string;
    /** `{clientId}`はClient ID。 */
    revokeDescription: string;
    revoked: string;
  };
  dataSettings: {
    exportTitle: string;
    exportDescription: string;
    export: string;
    exported: string;
    restoreTitle: string;
    restoreDescription: string;
    chooseFile: string;
    /** `{name}`はファイル名。 */
    selectedFile: string;
    fileTooLarge: string;
    fileInvalid: string;
    formatUnsupported: string;
    plan: string;
    planEmpty: string;
    order: string;
    target: string;
    targetTypes: Record<
      | "PROFILE"
      | "POINT_PACKAGE_REGISTRATION"
      | "EVALUATION_CRITERION"
      | "POINT_PACKAGE"
      | "EXCHANGE_RATE",
      string
    >;
    action: string;
    actions: Record<"CREATE" | "UPDATE", string>;
    sourcePath: string;
    currentVersion: string;
    registration: string;
    registrationTargets: string;
    newPackage: string;
    weight: string;
    skipped: string;
    skipCodes: Record<"POINT_ACCOUNT_NOT_FOUND", string>;
    /** `{count}`はファイルのOAuthクライアントの件数。 */
    oauthClients: string;
    restored: string;
    newId: string;
  };
  closure: {
    description: string;
    deletedTitle: string;
    deletedItems: string[];
    keptTitle: string;
    keptItems: string[];
    effectsTitle: string;
    effectItems: string[];
    adminTitle: string;
    adminEmpty: string;
    adminTypes: Record<"APP" | "EVALUATION_CRITERION" | "POINT_PACKAGE" | "OAUTH_CLIENT", string>;
    lastAdmin: string;
    lastAdminDescription: string;
    close: string;
    confirmTitle: string;
    confirmDescription: string;
  };
  /** 取り消し・解除・退会のように、取り消せない操作の前の確認。 */
  confirmDialog: {
    cancel: string;
  };
  csv: {
    template: string;
    example: string;
    columns: string;
    column: string;
    columnDescription: string;
    chooseFile: string;
    chooseAgain: string;
    /** `{name}`はファイル名。 */
    selectedFile: string;
    /** `{count}`は行数。 */
    rowCount: string;
    row: string;
    amountTotals: string;
    positiveTotal: string;
    negativeTotal: string;
    duplicates: string;
    /** `{rows}`は行番号の一覧、`{total}`は合計額。 */
    duplicateGroup: string;
    /** `{rows}`は行番号の一覧。 */
    duplicateGroupWithoutAmount: string;
    commit: string;
    /** `{count}`は確定した行数、`{lastRow}`は確定した最後の行番号、`{rowCount}`は全行数。 */
    incomplete: string;
    /** `{lastRow}`は確定した最後の行番号、`{nextRow}`はその次の行番号。 */
    stoppedAfterChange: string;
    /** `{lastRow}`は確定した最後の行。 */
    partialFailure: string;
    retry: string;
    pendingTitle: string;
    /** `{rowCount}`は全行数。 */
    pendingDescription: string;
    discard: string;
    discardNotice: string;
    /** `{count}`は確定した行数。 */
    completed: string;
    /** `{seconds}`は待つ秒数。 */
    waitingRetry: string;
  };
}

/**
 * 説明を辞書に持つ、入力エラー（`errors[].code`）のコード。
 * APIの共通の入力エラー（Valibotの検証の種類を大文字にしたもの）と、本人の設定・交換・譲渡・CSVで使うコードとする。
 * Points独自APIのエラーコードと同じ名前の行の誤り（`INSUFFICIENT_BALANCE`など）は、エラーコードの説明を使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export type FieldErrorCode =
  | "REQUIRED"
  | "INVALID_TYPE"
  | "NON_EMPTY"
  | "MAX_LENGTH"
  | "MIN_LENGTH"
  | "MAX_CODE_POINTS"
  | "MAX_BYTES"
  | "MIN_VALUE"
  | "MAX_VALUE"
  | "INTEGER"
  | "SAFE_INTEGER"
  | "REGEX"
  | "URL"
  | "CHECK"
  | "CHECK_ITEMS"
  | "INVALID_AMOUNT"
  | "AMOUNT_NOT_POSITIVE"
  | "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT"
  | "AMOUNT_OUT_OF_RANGE"
  | "EVALUATION_CRITERION_UNAVAILABLE"
  | "EXCHANGE_SAME_EVALUATION_CRITERION"
  | "SOURCE_OR_TARGET_AMOUNT_REQUIRED"
  | "EXCHANGE_AMOUNT_TOO_SMALL"
  | "TRANSFER_RECIPIENT_SELF"
  | "TRANSFER_RECIPIENT_UNAVAILABLE"
  | "AUTO_DISTRIBUTION_TARGET_UNAVAILABLE"
  | "DISTRIBUTION_PERCENT_OUT_OF_RANGE"
  | "CSV_MALFORMED"
  | "CSV_ENCODING_INVALID"
  | "CSV_NO_DATA_ROWS"
  | "CSV_TOO_MANY_ROWS"
  | "CSV_HEADER_DUPLICATED"
  | "CSV_HEADER_MISSING"
  | "CSV_HEADER_UNKNOWN"
  | "CSV_COLUMN_COUNT_MISMATCH"
  | "CSV_DUPLICATE_TARGET";

/**
 * Accounts連携のcallbackの`error`から決める、連携の失敗の種類。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 */
export type AccountsLinkErrorKind =
  | "ACCOUNTS_LINK_ATTEMPT_INVALID"
  | "ACCOUNTS_USER_LINKED_TO_OTHER_POINTS_USER"
  | "ACCESS_DENIED"
  | "ACCOUNTS_UNAVAILABLE";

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
