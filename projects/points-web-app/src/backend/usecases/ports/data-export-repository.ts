import type { AutoDistributionSettings } from "../../domain/auto-distribution/auto-distribution-setting";
import type { EvaluationCriterion } from "../../domain/evaluation-criteria/evaluation-criterion";
import type { ExchangeRate } from "../../domain/exchange-rates/exchange-rate";
import type { OAuthClient } from "../../domain/oauth-clients/oauth-client";
import type { PointPackage } from "../../domain/point-packages/point-package";
import type { PointsUser } from "../../domain/users/points-user";
import type { MonthlyEvaluationSettingListRow } from "./monthly-evaluation-setting-repository";
import type { ReceivedNotification } from "./notification-repository";
import type { ProfileConnectionItem, ProfilePointItem } from "./profile-section-repository";
import type { AdminMembership } from "./user-repository";

/**
 * 本人のログイン手段（Accounts連携を除く標準Account）の1件。
 * トークンとパスワードは持たない。
 * 時刻はUnixミリ秒とする。
 */
export interface LoginAccount {
  id: string;
  providerId: string;
  accountId: string;
  scopes: string[];
  createdAt: number;
  updatedAt: number;
}

/**
 * 本人の外部アプリへのOAuthの同意の1件。
 * 項目は、Better Authの標準の`getOAuthConsents`が返す項目とする。
 * 時刻はUnixミリ秒とする。
 */
export interface OAuthAuthorization {
  id: string;
  clientId: string;
  userId: string | null;
  referenceId: string | null;
  resources: string[] | null;
  requestedUserInfoClaims: string[] | null;
  scopes: string[];
  createdAt: number;
  updatedAt: number;
}

/**
 * JSONエクスポートで、履歴を除いて1回で読む本人の設定と参照データ。
 * 評価軸・パッケージ・OAuthクライアントは本人が管理者として登録されているもの、交換倍率は交換先を本人が管理し交換元を閲覧できる方向、月別設定は本人が管理する付与先の軸の全月とする。
 * 口座は、本人に返すポイント一覧の項目で持つ。
 * `appAdmin`のロールは対象を広げない。
 */
export interface DataExportSnapshot {
  user: PointsUser & { createdAt: number; isAppAdmin: boolean };
  pointAccounts: ProfilePointItem[];
  autoDistributionSetting: AutoDistributionSettings | null;
  evaluationCriteria: EvaluationCriterion[];
  pointPackages: PointPackage[];
  exchangeRates: ExchangeRate[];
  monthlyEvaluationSettings: (MonthlyEvaluationSettingListRow & {
    evaluationCriterionId: string;
  })[];
  adminMemberships: AdminMembership[];
  loginAccounts: LoginAccount[];
  accountsLinks: ProfileConnectionItem[];
  notifications: ReceivedNotification[];
  oauthClients: OAuthClient[];
  oauthAuthorizations: OAuthAuthorization[];
}

/**
 * JSONエクスポートの、履歴を除く本人のデータの読み出し。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
export interface DataExportRepository {
  /**
   * 本人の設定と参照データを、1回のD1の呼び出しで読む。
   * 本人は存在するものとする。
   */
  loadSnapshot(userId: string): Promise<DataExportSnapshot>;
}
