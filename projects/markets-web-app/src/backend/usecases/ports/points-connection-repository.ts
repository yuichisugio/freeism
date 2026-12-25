/** 本人が連携したPoints名義。 */
export interface PointsConnection {
  id: string;
  /** Better Authの認証元のID。 */
  providerId: string;
  pointsUserId: string;
  /** Refresh Tokenがあり、再認可なしで使えるか。 */
  isActive: boolean;
}

/** Points連携の保存先。 */
export interface PointsConnectionRepository {
  /** 本人の連携を、解除済みと確定失効も含めて、連携した順に返す。 */
  listByUser(userId: string): Promise<PointsConnection[]>;
  /** 本人の連携を返す。ほかの人の連携と、存在しない連携では`undefined`を返す。 */
  findByUser(userId: string, pointsConnectionId: string): Promise<PointsConnection | undefined>;
  /**
   * トークンを削除して、連携を解除する。
   * 解除を妨げるオークションがあれば、解除せずにそのIDを返す。
   */
  unlink(pointsConnectionId: string): Promise<{ blockingAuctionIds: string[] }>;
}
