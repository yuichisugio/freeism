import type { VerifiedAccount } from "./accounts-gateway.ts";
import type { Page } from "./page.ts";

/** 本人が登録した、外部サービスのアカウント名。 */
export interface ExternalAccount {
  service: string;
  accountName: string;
}

/** 本人が編集できる、公開プロフィールの項目。 */
export interface ProfileContent {
  name: string;
  externalAccounts: ExternalAccount[];
}

/** 公開プロフィールの表示に使う、利用者の記録。 */
export interface UserProfileRecord extends ProfileContent {
  userId: string;
  /** Accountsで所有を確認した外部アカウント。 */
  verifiedAccounts: VerifiedAccount[];
  /** 受けた評価の星の合計。 */
  totalRating: number;
  reviewCount: number;
  /** 終了時の精算で、残高不足で落札者から除かれたオークションの数。 */
  blackCount: number;
}

/** 出品者か落札者として受けた評価。 */
export interface ReceivedReview {
  reviewer: { userId: string; name: string };
  auctionId: string;
  auctionTitle: string;
  rating: number;
  comment: string;
  updatedAt: Date;
}

/** 利用者の公開プロフィールの保存先。 */
export interface UserRepository {
  /** 退会済みの利用者と、存在しない利用者では`undefined`を返す。 */
  findProfile(userId: string): Promise<UserProfileRecord | undefined>;
  /**
   * 受けた評価を、更新日時の新しい順に返す。
   * 退会済みの利用者と、存在しない利用者では`undefined`を返す。
   */
  listReceivedReviews(userId: string, page: number): Promise<Page<ReceivedReview> | undefined>;
  /**
   * 渡した項目だけを上書きする。
   * 退会済みなら何も変えない。
   * 上書きしたかを返す。
   */
  updateProfile(userId: string, changes: Partial<ProfileContent>): Promise<boolean>;
}
