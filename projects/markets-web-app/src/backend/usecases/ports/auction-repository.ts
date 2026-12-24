import type BigNumber from "bignumber.js";

import type { AuctionStatus } from "../../domain/auction-status.ts";
import type { PointPackageComponent } from "../../domain/point-package-components.ts";
import type { IdempotencyRecord } from "./idempotency-result-repository.ts";

/** 出品者が開始前に変えられる、商材の情報と計算条件。 */
export interface AuctionContent {
  title: string;
  description: string | null;
  externalUrls: string[];
  providerId: string;
  /** 公開パッケージの名前。 */
  packageNames: string[];
  pointPackageComponents: PointPackageComponent[];
  quantity: number;
  startsAt: Date;
  endsAt: Date;
  buyNowPriceTickCount: BigNumber | null;
  extensionThresholdSeconds: number | null;
  extensionDurationSeconds: number | null;
  maxExtensions: number | null;
}

/** 新しく作るオークション。 */
export interface NewAuction extends AuctionContent {
  id: string;
  sellerUserId: string;
}

/** 保存済みのオークション。 */
export interface StoredAuction extends NewAuction {
  status: AuctionStatus;
  version: number;
}

/** 出品者と管理者による、オークションの書き込み。 */
export interface AuctionRepository {
  find(auctionId: string): Promise<StoredAuction | undefined>;
  /** 開始前のオークションとして、全件と操作の結果を1つの原子処理で保存する。 */
  createAll(auctions: readonly NewAuction[], record: IdempotencyRecord): Promise<void>;
  /**
   * 読んだときから変わらず、`now`の時点で開始前なら、渡した項目を変えて`version`を1増やす。
   * 変えたかを返す。
   */
  update(
    current: Pick<StoredAuction, "id" | "version">,
    changes: Partial<AuctionContent>,
    now: Date,
  ): Promise<boolean>;
  /**
   * 読んだときから変わらず、`SCHEDULED`なら取り消して、`version`を1増やす。
   * `notifiesSeller`なら、同じ原子処理で出品者への通知を作る。
   * 取り消したかを返す。
   */
  cancelScheduled(
    current: Pick<StoredAuction, "id" | "version">,
    options: { notifiesSeller: boolean },
  ): Promise<boolean>;
}
