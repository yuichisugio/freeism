/**
 * Points独自の業務scope。
 * 各scopeはほかのscopeを含まない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
export const POINTS_SCOPES = ["points:read", "points:edit", "points:admin"] as const;

/**
 * Points独自の業務scopeの1つ。
 */
export type PointsScope = (typeof POINTS_SCOPES)[number];

/**
 * OAuth Providerが受け付けるscope。
 * 標準の`email`は、本人識別に使わない代用メールを外部アプリへ渡さないよう含めない。
 * 同意画面は、このscopeごとに委任する内容を説明する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#同意と連携の開始
 */
export const OAUTH_SCOPES = ["openid", "profile", "offline_access", ...POINTS_SCOPES] as const;

/**
 * OAuth Providerが受け付けるscopeの1つ。
 */
export type OAuthScope = (typeof OAUTH_SCOPES)[number];
