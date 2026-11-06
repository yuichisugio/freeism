/**
 * 経路の認証の種類。
 * `points:*`は、そのscopeのOAuth認証かCookieセッションを求める。
 * `OPTIONAL_READ`は任意の本人認証で、OAuthでは`points:read`があれば本人として扱う。
 * `COOKIE_SESSION`はCookieセッションだけを受け付け、`PUBLIC`は本人認証を使わない。
 * `BODY_TOKENS`は共通の本人認証を使わず、本文の各落札者のAccess Tokenで`points:edit`を確かめる。
 */
export type RouteAuthorization =
  | "points:read"
  | "points:edit"
  | "points:admin"
  | "OPTIONAL_READ"
  | "COOKIE_SESSION"
  | "PUBLIC"
  | "BODY_TOKENS";

/**
 * Points独自APIの全経路の、メソッド・パス・認証の分類・仕様のoperationIdの表。
 * 経路を足したら、ここにも足す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ../../http/auth/route-scopes.worker.test.ts
 * @see ../../http/openapi.test.ts
 */
export const ROUTE_AUTHORIZATIONS: readonly (readonly [
  method: string,
  path: string,
  authorization: RouteAuthorization,
  operationId: string,
])[] = [
  ["QUERY", "/api/v1/me/closure/preview", "COOKIE_SESSION", "previewAccountClosure"],
  ["POST", "/api/v1/me/closure", "COOKIE_SESSION", "closeAccount"],
  ["QUERY", "/api/v1/me/reopening/preview", "COOKIE_SESSION", "previewAccountReopening"],
  ["POST", "/api/v1/me/reopening", "COOKIE_SESSION", "reopenAccount"],
  ["QUERY", "/api/v1/me/oauth-consent/preview", "COOKIE_SESSION", "previewOAuthConsent"],
  ["QUERY", "/api/v1/oauth-clients", "COOKIE_SESSION", "listOAuthClients"],
  ["POST", "/api/v1/oauth-clients", "COOKIE_SESSION", "createOAuthClient"],
  ["PATCH", "/api/v1/oauth-clients/:clientId", "COOKIE_SESSION", "updateOAuthClient"],
  ["DELETE", "/api/v1/oauth-clients/:clientId", "COOKIE_SESSION", "deleteOAuthClient"],
  ["POST", "/api/v1/oauth-clients/:clientId/admins", "COOKIE_SESSION", "addOAuthClientAdmin"],
  [
    "DELETE",
    "/api/v1/oauth-clients/:clientId/admins/:userId",
    "COOKIE_SESSION",
    "removeOAuthClientAdmin",
  ],
  ["QUERY", "/api/v1/search", "OPTIONAL_READ", "search"],
  ["QUERY", "/api/v1/users/:userId", "OPTIONAL_READ", "getPointsUser"],
  ["QUERY", "/api/v1/users/:userId/history", "OPTIONAL_READ", "listPointHistory"],
  [
    "QUERY",
    "/api/v1/evaluation-criteria/:evaluationCriterionId",
    "OPTIONAL_READ",
    "getEvaluationCriterion",
  ],
  [
    "QUERY",
    "/api/v1/evaluation-criteria/:evaluationCriterionId/exchange-rates",
    "OPTIONAL_READ",
    "listExchangeRates",
  ],
  ["QUERY", "/api/v1/point-packages/:pointPackageId", "OPTIONAL_READ", "getPointPackage"],
  [
    "GET",
    "/api/v1/users/:userId/points/:evaluationCriterionId/badge",
    "PUBLIC",
    "getPublicPointBadge",
  ],
  ["POST", "/api/v1/settlement-debits", "BODY_TOKENS", "debitPointSettlement"],
  ["QUERY", "/api/v1/me/point-balances", "points:read", "listPointBalances"],
  ["QUERY", "/api/v1/accounts-connections", "points:read", "listAccountsConnections"],
  [
    "QUERY",
    "/api/v1/evaluation-criteria/:evaluationCriterionId/evaluations",
    "points:read",
    "listEvaluations",
  ],
  ["QUERY", "/api/v1/me/notifications", "points:read", "listMyNotifications"],
  ["QUERY", "/api/v1/me/notifications/:notificationId", "points:read", "getMyNotification"],
  ["QUERY", "/api/v1/announcements", "points:read", "listAnnouncements"],
  ["QUERY", "/api/v1/me/data-export", "points:read", "exportMyData"],
  ["PATCH", "/api/v1/users/:userId", "points:edit", "updatePointsUser"],
  ["POST", "/api/v1/evaluation-criteria", "points:edit", "createEvaluationCriterion"],
  ["POST", "/api/v1/point-packages", "points:edit", "createPointPackage"],
  ["QUERY", "/api/v1/me/exchanges/preview", "points:edit", "previewExchange"],
  ["POST", "/api/v1/me/exchanges", "points:edit", "createExchange"],
  ["QUERY", "/api/v1/me/transfers/preview", "points:edit", "previewTransfer"],
  ["POST", "/api/v1/me/transfers", "points:edit", "createTransfer"],
  ["PUT", "/api/v1/me/auto-distribution-setting", "points:edit", "replaceAutoDistributionSetting"],
  ["POST", "/api/v1/me/notifications/read-all", "points:edit", "markAllMyNotificationsRead"],
  ["PATCH", "/api/v1/me/notifications/:notificationId", "points:edit", "updateMyNotification"],
  ["DELETE", "/api/v1/me/notifications/:notificationId", "points:edit", "deleteMyNotification"],
  ["QUERY", "/api/v1/me/settings-restores/preview", "points:edit", "previewSettingsRestore"],
  ["POST", "/api/v1/me/settings-restores", "points:edit", "commitSettingsRestore"],
  ["QUERY", "/api/v1/me/claims/preview", "points:edit", "previewMyClaim"],
  ["POST", "/api/v1/me/claims", "points:edit", "confirmMyClaim"],
  [
    "QUERY",
    "/api/v1/csv-imports/evaluation-criteria/preview",
    "points:edit",
    "previewEvaluationCriteriaCsv",
  ],
  ["POST", "/api/v1/csv-imports/evaluation-criteria", "points:edit", "commitEvaluationCriteriaCsv"],
  ["QUERY", "/api/v1/csv-imports/point-packages/preview", "points:edit", "previewPointPackagesCsv"],
  ["POST", "/api/v1/csv-imports/point-packages", "points:edit", "commitPointPackagesCsv"],
  ["QUERY", "/api/v1/csv-imports/transfers/preview", "points:edit", "previewTransfersCsv"],
  ["POST", "/api/v1/csv-imports/transfers", "points:edit", "commitTransfersCsv"],
  ["QUERY", "/api/v1/csv-imports/exchanges/preview", "points:edit", "previewExchangesCsv"],
  ["POST", "/api/v1/csv-imports/exchanges", "points:edit", "commitExchangesCsv"],
  [
    "PATCH",
    "/api/v1/evaluation-criteria/:evaluationCriterionId",
    "points:admin",
    "updateEvaluationCriterion",
  ],
  [
    "DELETE",
    "/api/v1/evaluation-criteria/:evaluationCriterionId",
    "points:admin",
    "deleteEvaluationCriterion",
  ],
  [
    "POST",
    "/api/v1/evaluation-criteria/:evaluationCriterionId/admins",
    "points:admin",
    "addEvaluationCriterionAdmin",
  ],
  [
    "DELETE",
    "/api/v1/evaluation-criteria/:evaluationCriterionId/admins/:userId",
    "points:admin",
    "removeEvaluationCriterionAdmin",
  ],
  [
    "QUERY",
    "/api/v1/evaluation-criteria/:evaluationCriterionId/monthly-evaluation-settings/preview",
    "points:admin",
    "previewMonthlyEvaluationSettings",
  ],
  [
    "PATCH",
    "/api/v1/evaluation-criteria/:evaluationCriterionId/monthly-evaluation-settings",
    "points:admin",
    "updateMonthlyEvaluationSettings",
  ],
  ["PATCH", "/api/v1/exchange-rates", "points:admin", "updateExchangeRates"],
  ["QUERY", "/api/v1/direct-evaluations/preview", "points:admin", "previewDirectEvaluation"],
  ["POST", "/api/v1/direct-evaluations", "points:admin", "createDirectEvaluation"],
  ["POST", "/api/v1/admin/accounts-connections", "points:admin", "createAccountsConnection"],
  [
    "PATCH",
    "/api/v1/admin/accounts-connections/:accountsConnectionId",
    "points:admin",
    "updateAccountsConnection",
  ],
  ["PATCH", "/api/v1/point-packages/:pointPackageId", "points:admin", "updatePointPackage"],
  ["DELETE", "/api/v1/point-packages/:pointPackageId", "points:admin", "deletePointPackage"],
  ["POST", "/api/v1/point-packages/:pointPackageId/admins", "points:admin", "addPointPackageAdmin"],
  [
    "DELETE",
    "/api/v1/point-packages/:pointPackageId/admins/:userId",
    "points:admin",
    "removePointPackageAdmin",
  ],
  ["QUERY", "/api/v1/announcements/preview", "points:admin", "previewAnnouncement"],
  ["POST", "/api/v1/announcements", "points:admin", "sendAnnouncement"],
  [
    "QUERY",
    "/api/v1/csv-imports/direct-evaluations/preview",
    "points:admin",
    "previewDirectEvaluationsCsv",
  ],
  ["POST", "/api/v1/csv-imports/direct-evaluations", "points:admin", "commitDirectEvaluationsCsv"],
  [
    "QUERY",
    "/api/v1/csv-imports/monthly-evaluation-settings/preview",
    "points:admin",
    "previewMonthlyEvaluationSettingsCsv",
  ],
  [
    "POST",
    "/api/v1/csv-imports/monthly-evaluation-settings",
    "points:admin",
    "commitMonthlyEvaluationSettingsCsv",
  ],
  [
    "QUERY",
    "/api/v1/csv-imports/exchange-rates/preview",
    "points:admin",
    "previewExchangeRatesCsv",
  ],
  ["POST", "/api/v1/csv-imports/exchange-rates", "points:admin", "commitExchangeRatesCsv"],
];
