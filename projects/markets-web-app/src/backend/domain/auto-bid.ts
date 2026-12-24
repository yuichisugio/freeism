import BigNumber from "bignumber.js";

import { allocateQuantities } from "../../shared/utils/bid-ranking.ts";
import { type Bid, compareBids, rankBidders } from "./bid-standings.ts";

/** 自動入札の設定。 */
export interface AutoBid {
  userId: string;
  /** 自動入札の上限が、価格刻み何個分に当たるか。 */
  autoBidMaxTickCount: BigNumber;
  /** 上限を設定した日時。 */
  updatedAt: Date;
}

/** 新しく記録する入札。 */
export interface NewBid extends Bid {
  bidType: "MANUAL" | "AUTO";
}

/** 上限だけで新しく入札した人の、最初の額と希望数量。 */
type OpeningBid = Omit<Bid, "reachedSequence">;

/** 到達額を決める計算での、入札者1人の状態。 */
interface Contender {
  userId: string;
  quantity: number;
  /** 額を上げる対象の自動入札。対象でなければ`null`とする。 */
  autoBid: AutoBid | null;
  /** 現在の入札。上限だけで新しく入札した人は、まだ到達していないため`null`とする。 */
  currentBid: Bid | null;
  /** 上限だけで新しく入札した人の最初の額。ほかの人は0とする。 */
  openingTickCount: BigNumber;
}

interface AutoBidInput {
  /** オークションの入札。`reachedSequence`の昇順に並べて渡す。 */
  bids: readonly Bid[];
  /** 今回の設定と取消を反映した後の、自動入札の設定。 */
  autoBids: readonly AutoBid[];
  /** 上限だけで新しく入札した人がいなければ`null`とする。 */
  openingBid: OpeningBid | null;
}

/**
 * 自動入札の到達額をまとめて計算し、増える入札を記録する順に返す。
 * 上限だけで新しく入札した人の入札は、最初の額から上がらなくても返す。
 *
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md 自動入札
 */
export function calculateAutoBids({
  remainingQuantity,
  ...input
}: AutoBidInput & {
  /** 即時購入の分を除いた販売数量。 */
  remainingQuantity: number;
}): NewBid[] {
  const nextSequence = (input.bids.at(-1)?.reachedSequence ?? 0) + 1;
  // 同じ額へは割り当ての順位が高い人から到達するため、順位の順に仮の到達順序を付けて前後を比べる。
  const contenders = rankContenders(input).map((contender, index) => ({
    ...contender,
    raisedSequence: nextSequence + index,
  }));

  // 希望数量の全部は受け取れない人のうち、一番高い額へ先に到達する人の入札を基準にする。
  let marginalBid: Bid | null = null;
  const reachedBids = allocateQuantities(contenders, remainingQuantity)
    .toReversed()
    .map(({ bid: contender, allocatedQuantity }) => {
      const reachedBid = calculateReachedBid(contender, allocatedQuantity, marginalBid);
      if (
        allocatedQuantity < contender.quantity &&
        (!marginalBid || compareBids(reachedBid, marginalBid) < 0)
      ) {
        marginalBid = reachedBid;
      }
      return reachedBid;
    });

  return reachedBids
    .filter(({ reachedSequence }) => reachedSequence >= nextSequence)
    .toSorted(
      (a, b) =>
        a.priceTickCount.comparedTo(b.priceTickCount)! || a.reachedSequence - b.reachedSequence,
    )
    .map((bid, index) => ({ ...bid, reachedSequence: nextSequence + index, bidType: "AUTO" }));
}

/**
 * 対象の自動入札は上限、ほかの入札は現在の入札額で比べ、希望数量を割り当てる順に並べる。
 * 同じ額なら、対象の自動入札よりほかの入札を先とし、自動入札どうしでは上限を先に設定した人を先とする。
 */
function rankContenders({ bids, autoBids, openingBid }: AutoBidInput): Contender[] {
  const autoBidByUserId = new Map(autoBids.map((autoBid) => [autoBid.userId, autoBid]));
  const contenders = rankBidders(bids)
    .filter(({ userId }) => userId !== openingBid?.userId)
    .map((currentBid): Contender => {
      const { userId, quantity, priceTickCount } = currentBid;
      const autoBid = autoBidByUserId.get(userId);
      return {
        userId,
        quantity,
        autoBid: autoBid?.autoBidMaxTickCount.gt(priceTickCount) ? autoBid : null,
        currentBid,
        openingTickCount: new BigNumber(0),
      };
    });
  if (openingBid) {
    const { userId, quantity, priceTickCount } = openingBid;
    contenders.push({
      userId,
      quantity,
      autoBid: autoBidByUserId.get(userId)!,
      currentBid: null,
      openingTickCount: priceTickCount,
    });
  }

  const comparedTickCount = ({ autoBid, currentBid }: Contender) =>
    autoBid?.autoBidMaxTickCount ?? currentBid!.priceTickCount;
  // 対象でない入札どうしは、並べ替える前の順位を保つ。
  const setAt = ({ autoBid }: Contender) => autoBid?.updatedAt.getTime() ?? 0;
  return contenders.toSorted(
    (a, b) => comparedTickCount(b).comparedTo(comparedTickCount(a))! || setAt(a) - setAt(b),
  );
}

/**
 * 1人の到達額を決め、額を上げた後の入札を返す。
 * 額を上げなければ、現在の入札をそのまま返す。
 */
function calculateReachedBid(
  {
    userId,
    quantity,
    autoBid,
    currentBid,
    openingTickCount,
    raisedSequence,
  }: Contender & { raisedSequence: number },
  allocatedQuantity: number,
  marginalBid: Bid | null,
): Bid {
  const raisedBid = { userId, quantity, reachedSequence: raisedSequence };
  if (autoBid && allocatedQuantity === 0) {
    return { ...raisedBid, priceTickCount: autoBid.autoBidMaxTickCount };
  }

  const isAheadOfMarginalBid =
    currentBid && (!marginalBid || compareBids(currentBid, marginalBid) < 0);
  if (currentBid && (!autoBid || isAheadOfMarginalBid)) return currentBid;

  const isReachedLater = marginalBid && marginalBid.reachedSequence < raisedSequence;
  const winningTickCount = marginalBid?.priceTickCount.plus(isReachedLater ? 1 : 0) ?? 0;
  return { ...raisedBid, priceTickCount: BigNumber.max(winningTickCount, openingTickCount) };
}
