/**
 * Pointsの利用状態。
 * 退会済みを`CLOSED`とし、管理者によるログイン停止とは区別する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
export type PointsStatus = "ACTIVE" | "CLOSED";

/**
 * 初回登録・退会・再開で戻す、本人の固定情報の初期値。
 * 表示名は仮名、説明は空、プロフィール全体と各区画は非公開とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会ボタン
 */
export const INITIAL_PROFILE = {
  name: "仮ユーザー",
  description: "",
  isProfilePublic: false,
  isBasicInfoPublic: false,
  isPointListPublic: false,
  isPointPackagesPublic: false,
  isConnectionsPublic: false,
  isHistoryPublic: false,
} as const;
