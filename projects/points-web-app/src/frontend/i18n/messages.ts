import type {
  ExchangeRateDirection,
  ExchangeUnavailableReason,
} from "../../shared/contracts/exchange-rates";
import type {
  AnnouncementAudience,
  PointResultOperation,
} from "../../shared/contracts/notifications";
import type { PointHistoryKind } from "../../shared/contracts/point-history";
import type { PointsErrorCode } from "../../shared/contracts/problem-details";
import type { SearchResultItem } from "../../shared/contracts/search";
import type {
  NOTIFICATION_READ_FILTERS,
  NOTIFICATION_TARGET_TYPES,
  NOTIFICATION_TYPES,
} from "../../shared/schemas/notifications";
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
    /** 名前とIDの表示。`{name}`は名前、`{id}`はIDか、IDの表示。 */
    nameWithId: string;
    /** 値と括弧の補足の表示。`{text}`は値、`{note}`は補足。 */
    withNote: string;
    /** 見出しと値の表示。`{label}`は見出し、`{value}`は値。 */
    labeledValue: string;
    /** 1行に並べる項目の区切り。 */
    listSeparator: string;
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
  /** OSSライセンスの画面。 */
  licenses: {
    pointsTitle: string;
    pointsDescription: string;
    sourceCode: string;
    dependenciesTitle: string;
    dependenciesDescription: string;
    /** ライセンス名が不明な依存の表示。 */
    unknownLicense: string;
    /** `{package}`はパッケージ名とバージョン。 */
    npmPage: string;
    licenseText: string;
    empty: string;
    loadFailed: string;
  };
  /** 規約・ポリシー・ドキュメントの画面。 */
  documents: {
    /** `{date}`はUTCの`YYYY-MM-DD`。 */
    lastUpdated: string;
    contents: string;
    sections: string;
    backToHome: string;
    searchLabel: string;
    searchPlaceholder: string;
    searchSubmit: string;
    searchResults: string;
    /** 検索結果の見出し。`{page}`はページ名、`{section}`は章名。 */
    searchResultTitle: string;
    /** `{count}`は見つかった章の数。 */
    searchFound: string;
    searchEmpty: string;
    /** 本文の遅延読み込みの失敗。 */
    searchFailed: string;
    apiOperationsTitle: string;
    /** `/openapi.json`へのリンクの前に置く説明。 */
    apiOperationsDescription: string;
    apiOperationsFailed: string;
    /** 操作の認証の区別。 */
    apiAccess: {
      /** AuthorizationヘッダーとCookieを使わない操作。 */
      none: string;
      /** 認証を任意とする公開の取得。 */
      optional: string;
      /** Points画面のCookieセッションだけを受け付ける操作。 */
      cookieSession: string;
      /** `{scope}`はOAuthのscope。 */
      scope: string;
    };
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
    /** `{items}`は1から数えた、まとめて送った要素の位置の一覧。 */
    itemIndexes: string;
    /** `{months}`は評価対象月の一覧。 */
    evaluationMonths: string;
    /** `{month}`は確定した最後の評価対象月。 */
    lastCompletedMonth: string;
    /** `{count}`は登録した最後の件の、1から数えた番号。 */
    lastCompletedEntry: string;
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
    /** 未読がある通知の入口の名前。`{count}`は未読の総数。 */
    notificationsWithUnread: string;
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
    /** `{count}`は未読の通知の総数。 */
    unreadNotifications: string;
    introTitle: string;
    /** 未ログインのホームの紹介の段落。 */
    intro: string[];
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
    criterionCreate: string;
    packageCreate: string;
    notification: string;
    developer: string;
    adminAnnouncements: string;
    adminAccountsConnections: string;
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
  /** 管理対象の一覧。 */
  managed: {
    types: Record<
      "EVALUATION_CRITERION" | "POINT_PACKAGE",
      { title: string; create: string; empty: string }
    >;
    profile: string;
    deleted: Record<"EVALUATION_CRITERION" | "POINT_PACKAGE", string>;
    oauthClients: { title: string; empty: string; manage: string };
    appAdmin: { title: string; announcements: string; accountsConnections: string };
  };
  /** 評価軸の作成と管理画面の設定のフォーム。 */
  criterionForm: {
    formTitle: string;
    csvTitle: string;
    name: string;
    descriptionDescription: string;
    relatedUrlDescription: string;
    statuses: Record<"ACTIVE" | "INACTIVE", string>;
    isPublic: string;
    visibility: string;
    public: string;
    private: string;
    transferEnabled: string;
    exchangeEnabled: string;
    buyNowEnabled: string;
    none: string;
    created: string;
    csvColumns: Record<
      | "operation"
      | "evaluationCriterionId"
      | "expectedVersion"
      | "status"
      | "isPublic"
      | "name"
      | "description"
      | "minimumUnit"
      | "transferEnabled"
      | "exchangeEnabled"
      | "buyNowEnabled"
      | "autoDistributionMode"
      | "relatedUrl",
      string
    >;
  };
  /** 評価軸・パッケージの管理画面に共通する表示。 */
  manage: {
    before: string;
    after: string;
    action: string;
    actions: Record<"CREATE" | "UPDATE" | "DELETE", string>;
    /** `{name}`は評価軸・パッケージの名前。 */
    titleOf: string;
    tabs: string;
    record: string;
    settings: string;
    viewProfile: string;
    saved: string;
    noChanges: string;
  };
  /** パッケージの作成と管理画面の設定のフォーム。 */
  packageForm: {
    descriptionDescription: string;
    componentsDescription: string;
    /** `{index}`は何件目の構成要素か。 */
    componentType: string;
    /** `{index}`は何件目の構成要素か。 */
    componentId: string;
    /** `{index}`は何件目の構成要素か。 */
    componentWeight: string;
    /** `{index}`は何件目の構成要素か。 */
    moveUp: string;
    /** `{index}`は何件目の構成要素か。 */
    moveDown: string;
    /** `{index}`は何件目の構成要素か。 */
    remove: string;
    addComponent: string;
    componentsBefore: string;
    componentsAfter: string;
    created: string;
    /** `{row}`はCSVの行番号。 */
    showComponents: string;
    csvColumns: Record<
      | "operation"
      | "pointPackageId"
      | "expectedVersion"
      | "status"
      | "isPublic"
      | "name"
      | "description"
      | "relatedUrl"
      | "components",
      string
    >;
  };
  /** 評価軸の管理画面。 */
  criterionManage: {
    tabs: Record<
      | "settings"
      | "direct-evaluations"
      | "evaluations"
      | "monthly"
      | "exchange-rates"
      | "admins"
      | "announcements",
      string
    >;
  };
  /** 評価軸の管理画面の設定の確認の案内。 */
  criterionSettings: {
    inactiveNotice: string;
    privateNotice: string;
    minimumUnitNotice: string;
  };
  /** 評価軸・パッケージの完全削除。 */
  targetDeletion: {
    title: string;
    delete: string;
    titles: Record<"EVALUATION_CRITERION" | "POINT_PACKAGE", string>;
    descriptions: Record<"EVALUATION_CRITERION" | "POINT_PACKAGE", string>;
    confirm: string;
    inUseHint: string;
  };
  /** 評価軸・パッケージの管理者。 */
  adminSettings: {
    /** `{count}`は今の人数、`{limit}`は上限の人数。 */
    count: string;
    userId: string;
    userIdDescription: string;
    add: string;
    leave: string;
    leaveTitle: string;
    leaveDescription: string;
    lastAdminNotice: string;
    /** `{name}`は解除する管理者の名前。 */
    remove: string;
    removeTitle: string;
    /** `{name}`は解除する管理者の名前。 */
    removeDescription: string;
    /** `{name}`は対象の利用者の名前。 */
    notices: Record<"added" | "alreadyAdmin" | "removed", string>;
  };
  /** 評価軸の管理画面の直接評価の登録。 */
  directEvaluations: {
    description: string;
    formTitle: string;
    csvTitle: string;
    /** `{index}`は何件目か。 */
    fields: Record<
      | "recipientType"
      | "profileUrls"
      | "accountsOrigin"
      | "accountsUserId"
      | "provider"
      | "providerAccountId"
      | "providerUsername"
      | "amount"
      | "evaluationAt"
      | "memo",
      string
    >;
    recipientTypes: Record<
      "URL" | "ACCOUNTS_USER" | "PROVIDER_ACCOUNT" | "PROVIDER_USERNAME",
      string
    >;
    profileUrlsDescription: string;
    amountDescription: string;
    evaluationAtDescription: string;
    /** `{index}`は何件目か。 */
    remove: string;
    addEntry: string;
    entry: string;
    entries: string;
    recipient: string;
    resolution: string;
    matched: string;
    noMatch: string;
    receipt: string;
    receiptStatuses: Record<"RECEIVED" | "UNCLAIMED", string>;
    amount: string;
    evaluationMonth: string;
    evaluationAt: string;
    matchingUnavailable: string;
    /** `{count}`は登録した件数。 */
    incomplete: string;
    /** `{count}`は登録した件数。 */
    completed: string;
    csvColumns: Record<
      | "recipientProfileUrl"
      | "recipientAccountsOrigin"
      | "recipientAccountsUserId"
      | "recipientProvider"
      | "recipientProviderAccountId"
      | "recipientProviderUsername"
      | "evaluationCriterionId"
      | "amount"
      | "evaluationAt"
      | "memo",
      string
    >;
    resuming: string;
    stoppedKeptRemaining: string;
    /** `{next}`は入力し直す最初の件の、1から数えた番号。 */
    stoppedReenter: string;
  };
  /** 評価軸の管理画面の評価結果の一覧。 */
  evaluationResults: {
    empty: string;
    filters: Record<"month" | "entry" | "actor" | "requestId", string>;
    firstLedgerEntryId: string;
    kind: string;
    initialAmount: string;
    currentAmount: string;
    recipientUserId: string;
    receivedAt: string;
    memo: string;
    actorUserId: string;
    requestId: string;
    createdAt: string;
  };
  /** 評価軸の管理画面の月別評価方式。 */
  monthlySettings: {
    description: string;
    currentTitle: string;
    formTitle: string;
    csvTitle: string;
    /** `{month}`は評価対象月。 */
    edit: string;
    /** `{index}`は何件目か。 */
    item: string;
    /** `{index}`は何件目か。 */
    fields: Record<
      "evaluationMonth" | "evaluationMode" | "sourceEvaluationCriterionId" | "coefficient",
      string
    >;
    sourceDescription: string;
    coefficientDescription: string;
    /** `{index}`は何件目か。 */
    remove: string;
    addMonth: string;
    preview: string;
    newMonth: string;
    /** `{recipientCount}`は受取先の数、`{unclaimedCount}`は未受領の数、`{positiveTotal}`・`{negativeTotal}`は増減の正負別の合計。 */
    summary: string;
    summaryHeading: string;
    changes: string;
    changesDescription: string;
    amounts: string;
    delta: string;
    incomplete: string;
    /** `{month}`は確定した最後の評価対象月。 */
    completedThrough: string;
    completed: string;
    inProgressHint: string;
    sourceNotConfirmedHint: string;
    csvColumns: Record<
      | "targetEvaluationCriterionId"
      | "evaluationMonth"
      | "evaluationMode"
      | "sourceEvaluationCriterionId"
      | "coefficient"
      | "expectedVersion",
      string
    >;
    resuming: string;
    stoppedKeptRemaining: string;
    /** `{month}`は確定した最後の評価対象月。 */
    stoppedReenter: string;
  };
  /** 評価軸の管理画面の交換倍率。 */
  exchangeRateSettings: {
    description: string;
    formTitle: string;
    csvTitle: string;
    /** `{pair}`は交換元と交換先の名前。 */
    multiplierOf: string;
    /** `{pair}`は交換元と交換先の名前。 */
    statusOf: string;
    /** `{pair}`は交換元と交換先の名前。 */
    removeOf: string;
    deleteOnly: string;
    add: string;
    directions: Record<"TO_THIS" | "FROM_THIS", string>;
    /** `{index}`は何件目の追加か。 */
    /** 確認の何件目かで示す、まとめて送った要素の項目。`{index}`は1から数えた番号。 */
    items: Record<"item" | "targetEvaluationCriterionId" | "multiplier", string>;
    addition: Record<"direction" | "otherId" | "multiplier" | "status" | "remove", string>;
    actions: Record<"CREATE" | "UPDATE" | "DISABLE" | "ENABLE" | "DELETE", string>;
    confirmNotice: string;
    saved: string;
    source: string;
    target: string;
    multiplier: string;
    csvColumns: Record<
      | "operation"
      | "sourceEvaluationCriterionId"
      | "targetEvaluationCriterionId"
      | "multiplier"
      | "status"
      | "expectedVersion",
      string
    >;
  };
  /** パッケージの管理画面。 */
  packageManage: {
    tabs: Record<"settings" | "admins" | "announcements", string>;
  };
  /** パッケージの管理画面の設定の確認の案内。 */
  packageSettings: {
    inactiveNotice: string;
  };
  /** 本人の通知の一覧と詳細。 */
  notifications: {
    list: string;
    readFilter: string;
    readFilters: Record<(typeof NOTIFICATION_READ_FILTERS)[number], string>;
    types: string;
    typeLabels: Record<(typeof NOTIFICATION_TYPES)[number], string>;
    query: string;
    placeholder: string;
    submit: string;
    empty: string;
    /** `{count}`は未読の総数。 */
    unreadCount: string;
    markAllRead: string;
    allRead: string;
    unread: string;
    read: string;
    markUnread: string;
    /** `{title}`は通知のタイトル。 */
    markUnreadOf: string;
    markedUnread: string;
    delete: string;
    deleteTitle: string;
    deleteDescription: string;
    deleted: string;
    type: string;
    source: string;
    receivedAt: string;
    related: string;
    amounts: string;
    managedTargets: string;
    backToList: string;
    /** `{operation}`は元の操作の名前。 */
    pointResultTitle: string;
    operations: Record<PointResultOperation, string>;
    /** `{target}`は対象の名前。 */
    adminRoleTitles: Record<"ADDED" | "REMOVED", string>;
    /** `{target}`は対象の名前。 */
    targetStatusTitles: Record<"ACTIVE" | "INACTIVE" | "DELETED", string>;
    app: string;
    targetTypes: Record<Exclude<(typeof NOTIFICATION_TARGET_TYPES)[number], "APP">, string>;
    hiddenTargets: Record<Exclude<(typeof NOTIFICATION_TARGET_TYPES)[number], "APP">, string>;
  };
  /** 管理者のお知らせの送信と送信済みの一覧。 */
  announcements: {
    formTitle: string;
    description: string;
    audience: string;
    audiences: Record<AnnouncementAudience, string>;
    appAudiences: Record<AnnouncementAudience, string>;
    languages: Record<"ja" | "en", string>;
    /** `{language}`は言語の名前。 */
    title: string;
    /** `{language}`は言語の名前。 */
    body: string;
    bodyDescription: string;
    target: string;
    recipientCount: string;
    /** `{count}`は人数。 */
    people: string;
    shareNotice: string;
    send: string;
    /** `{count}`は送信先の人数。 */
    sent: string;
    sentTitle: string;
    sentEmpty: string;
    sentAt: string;
    sender: string;
  };
  /** 開発者向けのOAuthクライアントの管理。 */
  developer: {
    description: string;
    registerTitle: string;
    /** `{limit}`は1人が管理できる件数。 */
    limitNotice: string;
    name: string;
    uri: string;
    uriDescription: string;
    appDescription: string;
    descriptionDescription: string;
    redirectUris: string;
    redirectUrisDescription: string;
    jwks: string;
    jwksDescription: string;
    register: string;
    registered: string;
    clientIdNotice: string;
    listTitle: string;
    empty: string;
    clientId: string;
    copyClientId: string;
    statuses: Record<"ACTIVE" | "INACTIVE", string>;
    keyIds: string;
    /** `{name}`はアプリ名。 */
    manage: string;
    /** `{name}`はアプリ名。 */
    settingsOf: string;
    tabs: Record<"settings" | "admins" | "announcements", string>;
    jwksNotice: string;
    pause: string;
    pauseTitle: string;
    pauseDescription: string;
    resume: string;
    paused: string;
    resumed: string;
    delete: string;
    deleteTitle: string;
    deleteDescription: string;
    deleted: string;
    /** 自分がOAuthクライアントの管理者から抜けた完了。 */
    left: string;
  };
  /** 全体管理者の接続先Accountsの管理。 */
  accountsConnectionsAdmin: {
    description: string;
    createTitle: string;
    origin: string;
    originDescription: string;
    displayName: string;
    displayNameDescription: string;
    create: string;
    created: string;
    listTitle: string;
    empty: string;
    statuses: Record<"PENDING_CLIENT_REGISTRATION" | "ACTIVE" | "WITHDRAWN", string>;
    clientId: string;
    clientIdDescription: string;
    registration: string;
    registrationDescription: string;
    applicationName: string;
    applicationUrl: string;
    redirectUri: string;
    jwks: string;
    copyJwks: string;
    activate: string;
    activated: string;
    withdraw: string;
    withdrawTitle: string;
    withdrawDescription: string;
    withdrawn: string;
  };
  /** 全体管理者のお知らせの画面。 */
  adminAnnouncements: {
    description: string;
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
    rows: string;
    amountTotals: string;
    positiveTotal: string;
    negativeTotal: string;
    duplicates: string;
    /** `{rows}`は行番号の一覧、`{total}`は合計額。 */
    duplicateGroup: string;
    /** `{rows}`は行番号の一覧。 */
    duplicateGroupWithoutAmount: string;
    /** `{createCount}`・`{updateCount}`・`{deleteCount}`は作成・更新・削除の件数。 */
    changeSummary: string;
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
    /** `{rowCount}`は全行数。 */
    bulkPendingDescription: string;
    discard: string;
    discardNotice: string;
    bulkDiscardNotice: string;
    /** 確定済みの行・反映済みかを確かめる先の案内。CSVの操作（経路の`{operation}`）ごとに持つ。 */
    verifyNotices: Record<
      | "evaluation-criteria"
      | "point-packages"
      | "direct-evaluations"
      | "monthly-evaluation-settings"
      | "exchange-rates"
      | "transfers"
      | "exchanges",
      string
    >;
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
  | "CSV_DUPLICATE_TARGET"
  | "RELATED_URL_TOO_MANY"
  | "RELATED_URL_INVALID"
  | "COMPONENT_WEIGHT_INVALID"
  | "POINT_PACKAGE_COMPONENT_DUPLICATED"
  | "POINT_PACKAGE_COMPONENT_UNAVAILABLE"
  | "POINT_PACKAGE_CYCLE_DETECTED"
  | "EVALUATION_AT_INVALID"
  | "PROFILE_URL_TOO_MANY"
  | "EVALUATION_MODE_NOT_DIRECT"
  | "RECIPIENT_IDENTIFIER_REQUIRED"
  | "RECIPIENT_IDENTIFIER_AMBIGUOUS"
  | "RECIPIENT_IDENTIFIER_INVALID"
  | "EVALUATION_MONTH_INVALID"
  | "EVALUATION_MONTH_DUPLICATED"
  | "SUBSTITUTION_SOURCE_REQUIRED"
  | "SUBSTITUTION_SOURCE_NOT_ALLOWED"
  | "SUBSTITUTION_CYCLE"
  | "ANNOUNCEMENT_LANGUAGE_REQUIRED"
  | "OAUTH_REDIRECT_URIS_INVALID"
  | "OAUTH_JWKS_INVALID"
  | "ACCOUNTS_CONNECTION_ORIGIN_INVALID"
  | "ACCOUNTS_CONNECTION_DISPLAY_NAME_INVALID"
  | "ACCOUNTS_CLIENT_ID_INVALID";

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
