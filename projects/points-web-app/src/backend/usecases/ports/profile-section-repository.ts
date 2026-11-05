import type {
  ExternalAccountView,
  ProvisionStatus,
} from "../../domain/accounts-links/external-account";

/**
 * プロフィールの区画を読む対象の利用者と、閲覧者。
 * 未ログインの閲覧者は`viewerId`を`null`とする。
 * 閲覧者が本人か、非公開の評価軸・パッケージを閲覧できるかで、返す項目を変える。
 */
export interface ProfileSectionScope {
  userId: string;
  viewerId: string | null;
}

/**
 * ポイント一覧の評価軸の1件。
 * 金額は、公開した金額と本人の取得でだけ返す。
 */
export interface ProfilePointItem {
  evaluationCriterionId: string;
  name: string;
  status: "ACTIVE" | "INACTIVE";
  isBalancePublic: boolean;
  isEvaluationTotalPublic: boolean;
  balance?: string;
  evaluationTotal?: string;
  minimumUnit: string;
  spendableBalance?: string;
}

/**
 * 公式パッケージの1件。
 * 閲覧者が閲覧できない非公開パッケージは、匿名名で返す。
 */
export interface ProfilePointPackageItem {
  pointPackageId: string | null;
  anonymized: boolean;
  name: string;
  weight: number;
}

/**
 * 公式パッケージ区画の内容。
 * 自動分配を設定していない利用者は、自動分配の項目を`null`とする。
 */
export interface ProfilePointPackages {
  autoDistributionEnabled: boolean | null;
  distributionBasis: "PERCENT" | "FIXED_AMOUNT" | null;
  distributionValue: string | null;
  effectiveAt: string | null;
  items: ProfilePointPackageItem[];
}

/**
 * 連携情報の1件。
 * 連携行のID・情報提供状態・取得日時は、本人にだけ返す。
 */
export interface ProfileConnectionItem {
  id?: string;
  accountsOrigin: string;
  accountsServiceName: string;
  accountsUserId: string;
  accountsProfileUrl: string;
  provisionStatus?: ProvisionStatus | null;
  externalAccounts: ExternalAccountView[] | null;
  externalAccountsFetchedAt?: string | null;
}

/**
 * プロフィールのうち、利用者の表の外に保存する区画の読み出し。
 * 区画を公開している場合と本人の取得でだけ呼び、閲覧者に見せてよい項目だけを返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 */
export interface ProfileSectionRepository {
  /**
   * ポイント一覧を返す。
   */
  listPoints(scope: ProfileSectionScope): Promise<ProfilePointItem[]>;

  /**
   * 公式パッケージを設定した表示順に返し、自動分配の設定も返す。
   */
  findPointPackages(scope: ProfileSectionScope): Promise<ProfilePointPackages>;

  /**
   * 連携情報を、連携の作成順に返す。
   * 他人には、情報提供中の連携だけを返す。
   */
  listConnections(scope: ProfileSectionScope): Promise<ProfileConnectionItem[]>;

  /**
   * 利用者が、指定したすべての評価軸のポイントを持つかを判定する。
   */
  holdsPoints(userId: string, evaluationCriterionIds: readonly string[]): Promise<boolean>;
}
