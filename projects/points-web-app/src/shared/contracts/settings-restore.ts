/**
 * 設定の復元で反映する対象の種類。
 */
type SettingsRestoreTargetType =
  | "PROFILE"
  | "POINT_PACKAGE_REGISTRATION"
  | "EVALUATION_CRITERION"
  | "POINT_PACKAGE"
  | "EXCHANGE_RATE";

/**
 * 設定の復元の確認の結果。
 * `plan`は反映する順の計画、`sourcePath`はファイルの中の項目のドット区切りの位置（`settings.evaluationCriteria.0`など）とする。
 * `pointPackageRegistration`は復元後の公式パッケージの全登録とし、新しく作るパッケージは`pointPackageId`を`null`にして`sourcePath`で示す。
 * `skipped`は反映せずに飛ばす項目とし、口座のない評価軸の金額の公開設定を`POINT_ACCOUNT_NOT_FOUND`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1mesettings-restorespreview
 */
export interface SettingsRestorePreview {
  plan: {
    order: number;
    targetType: SettingsRestoreTargetType;
    action: "CREATE" | "UPDATE";
    sourcePath: string;
    currentVersion: number | null;
  }[];
  pointPackageRegistration: {
    enabled: boolean;
    distributionBasis: "PERCENT" | "FIXED_AMOUNT" | null;
    distributionValue: string | null;
    targets: { pointPackageId: string | null; sourcePath: string | null; weight: number }[];
  } | null;
  skipped: { sourcePath: string; code: "POINT_ACCOUNT_NOT_FOUND" }[];
  validationHash: string;
}

/**
 * 設定の復元の確定の結果。
 * 作成した評価軸・パッケージの`id`は、確定で発行した新しいIDとする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1mesettings-restores
 */
export interface SettingsRestoreResult {
  results: {
    targetType: SettingsRestoreTargetType;
    action: "CREATE" | "UPDATE";
    sourcePath: string;
    id: string | null;
    version: number | null;
  }[];
}
