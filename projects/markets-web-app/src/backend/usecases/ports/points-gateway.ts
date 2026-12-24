import type { Page } from "./page.ts";

/** Pointsから情報を取得できなかった理由。 */
export type PointsFailure =
  /** 解除済みか確定失効で、本人の再認可が必要。 */
  | { outcome: "LINK_REQUIRED" }
  /** 一時的な障害。 */
  | {
      outcome: "UNAVAILABLE";
      /** Pointsが`Retry-After`で示した、秒数か日時。 */
      retryAfter?: string;
      /** 運用のログに残す例外。 */
      cause?: unknown;
    };

/** Pointsから取得した結果。 */
export type PointsResult<Data> = { outcome: "SUCCEEDED"; data: Data } | PointsFailure;

type PointsItemStatus = "ACTIVE" | "INACTIVE";

/** 本人が持つ、評価軸ごとの残高。 */
export interface PointBalance {
  evaluationCriterionId: string;
  name: string;
  status: PointsItemStatus;
  minimumUnit: string;
  /** 負にもなる実残高。 */
  balance: string;
}

/** 検索で見つけた、パッケージか評価軸。`null`の項目は、その種類が持たない。 */
export interface PointsSearchItem {
  type: "POINT_PACKAGE" | "EVALUATION_CRITERION";
  id: string;
  name: string;
  isPublic: boolean;
  status: PointsItemStatus;
  editable: boolean;
  description: string | null;
  createdAt: string;
  minimumUnit: string | null;
  transferEnabled: boolean | null;
  exchangeEnabled: boolean | null;
  buyNowEnabled: boolean | null;
  autoDistributionMode: "OWN_SHARE" | "ADDITIONAL_ISSUANCE" | null;
}

/** 計算に使う、展開後の評価軸。 */
export interface PointsCalculationComponent {
  evaluationCriterionId: string;
  weight: number;
  minimumUnit: string;
  status: PointsItemStatus;
  buyNowEnabled: boolean;
  isPublic: boolean;
  /** 本人に閲覧権限がなく、名前を匿名にした評価軸か。 */
  anonymized: boolean;
  name: string;
}

/** 出品に使う、パッケージか評価軸の現在の詳細。 */
export interface PointsItem {
  id: string;
  name: string;
  isPublic: boolean;
  status: PointsItemStatus;
  /** 評価軸では、その評価軸だけを持つ。 */
  calculation: PointsCalculationComponent[];
}

/** 取得するパッケージか評価軸。 */
export interface PointsItemKey {
  type: PointsSearchItem["type"];
  id: string;
}

/** パッケージか評価軸を1件取得した結果。 */
export type PointsItemLookup =
  | { outcome: "SUCCEEDED"; data: PointsItem }
  /** 存在しないか、連携した名義では閲覧できない。 */
  | { outcome: "ITEM_NOT_FOUND" }
  /** パッケージの展開が、Pointsの上限を超えた。 */
  | { outcome: "PACKAGE_LIMIT_EXCEEDED" };

/**
 * 連携したPoints名義で、Pointsの情報を取得する。
 * 連携が本人のものかは、呼び出し側が先に確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#pointsmarkets連携
 */
export interface PointsGateway {
  listBalances(pointsConnectionId: string): Promise<PointsResult<PointBalance[]>>;
  /** 有効なパッケージと評価軸を検索する。 */
  searchItems(
    pointsConnectionId: string,
    condition: { q?: string; page: number },
  ): Promise<PointsResult<Page<PointsSearchItem>>>;
  /**
   * パッケージと評価軸の現在の詳細を並列に取得し、`keys`の順に返す。
   * トークンの読み取りと更新は、件数によらず1回だけ行う。
   */
  getItems(
    pointsConnectionId: string,
    keys: readonly PointsItemKey[],
  ): Promise<PointsResult<PointsItemLookup[]>>;
}
