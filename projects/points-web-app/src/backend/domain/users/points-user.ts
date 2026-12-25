/**
 * Pointsの利用状態。
 * 退会済みを`CLOSED`とし、管理者によるログイン停止とは区別する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
export type PointsStatus = "ACTIVE" | "CLOSED";

/**
 * 本人が設定する表示名・説明と、プロフィール全体・各区画の公開設定。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 */
export interface ProfileSettings {
  name: string;
  description: string;
  isProfilePublic: boolean;
  isBasicInfoPublic: boolean;
  isPointListPublic: boolean;
  isPointPackagesPublic: boolean;
  isConnectionsPublic: boolean;
  isHistoryPublic: boolean;
}

/**
 * Pointsの利用者の、利用状態とプロフィールの設定。
 */
export interface PointsUser extends ProfileSettings {
  id: string;
  pointsStatus: PointsStatus;
}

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
} as const satisfies ProfileSettings;

/**
 * 閲覧者が利用者のプロフィールを取得できるかを判定する。
 * 退会済みは誰も取得できず、非公開のプロフィールは本人だけが取得できる。
 * 未ログインの閲覧者は`viewerId`を`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 */
export function canViewProfile(user: PointsUser, viewerId: string | null): boolean {
  return user.pointsStatus === "ACTIVE" && (user.isProfilePublic || user.id === viewerId);
}

/**
 * 管理者・更新者などとして表示する人物の、表示名と公開の判定に使う状態。
 */
export interface PersonProfile {
  userId: string;
  name: string;
  pointsStatus: PointsStatus;
  isProfilePublic: boolean;
  isBasicInfoPublic: boolean;
}

/**
 * 応答で示す人物。
 * 表示できない人物は、名前とユーザーIDを隠す。
 */
export type PersonView = { hidden: false; userId: string; name: string } | { hidden: true };

/**
 * 人物を、閲覧者に表示できる形にする。
 * 利用中で、プロフィール全体と基本情報区画が公開の人物を表示する。
 * 対象の管理者・`appAdmin`が閲覧する管理用の範囲（`revealsPrivate`）では、非公開の人物も表示する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸のプロフィール画面
 */
export function describePerson(person: PersonProfile, revealsPrivate: boolean): PersonView {
  const visible =
    revealsPrivate ||
    (person.pointsStatus === "ACTIVE" && person.isProfilePublic && person.isBasicInfoPublic);
  return visible ? { hidden: false, userId: person.userId, name: person.name } : { hidden: true };
}
