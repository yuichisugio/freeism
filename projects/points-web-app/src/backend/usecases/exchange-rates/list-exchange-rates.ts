import {
  type ExchangeRateDirection,
  type ExchangeRateStatus,
  type ExchangeUnavailableReason,
  findExchangeUnavailableReasons,
} from "../../domain/exchange-rates/exchange-rate";
import { formatAmount } from "../../domain/money/amount";
import type {
  ExchangeRateCriterion,
  ExchangeRateListing,
  ExchangeRateRepository,
} from "../ports/exchange-rate-repository";
import { UsecaseError } from "../usecase-error";

/**
 * 交換倍率の一覧の1ページの件数。
 */
const EXCHANGE_RATE_PAGE_SIZE = 20;

/**
 * 一覧の1件の交換倍率の表示。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidexchange-rates
 */
export interface ExchangeRateView {
  source: { evaluationCriterionId: string; name: string };
  target: { evaluationCriterionId: string; name: string };
  multiplier: string;
  status: ExchangeRateStatus;
  version: number;
  exchangeAvailable: boolean;
  unavailableReasons: ExchangeUnavailableReason[];
  editable: boolean;
}

/**
 * 閲覧者がその評価軸を閲覧できるか（公開の軸か、管理できる軸か）を判定する。
 * 停止中の軸も、評価軸の詳細の取得と同じく閲覧できる。
 */
export function canView(criterion: ExchangeRateCriterion): boolean {
  return criterion.isPublic || criterion.manageable;
}

/**
 * 指定した軸を交換元または交換先とする交換倍率のうち、両方の軸を閲覧できるものを1ページ分返す。
 * `direction`を指定すると、指定した軸が交換元（`SOURCE`）または交換先（`TARGET`）の設定に絞り込んでからページに分ける。
 * 指定した軸が存在しない、または閲覧できない場合は`RESOURCE_NOT_FOUND`とする。
 * 編集できるかは、交換先の軸を管理できるかで判定する。
 * 未ログインの閲覧者は`viewerId`を`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidexchange-rates
 * @see ../../http/routes/exchange-rate-routes.worker.test.ts
 */
export async function listExchangeRates(
  { exchangeRates }: { exchangeRates: ExchangeRateRepository },
  {
    id,
    viewerId,
    page,
    direction,
  }: { id: string; viewerId: string | null; page: number; direction?: ExchangeRateDirection },
) {
  const criterion = (await exchangeRates.findCriteria([id], viewerId)).get(id);
  if (criterion === undefined || !canView(criterion)) {
    throw new UsecaseError("RESOURCE_NOT_FOUND");
  }
  const listings = await exchangeRates.listByCriterion(id, viewerId, {
    direction,
    offset: (page - 1) * EXCHANGE_RATE_PAGE_SIZE,
    limit: EXCHANGE_RATE_PAGE_SIZE + 1,
  });
  return {
    views: listings.slice(0, EXCHANGE_RATE_PAGE_SIZE).map(describeExchangeRate),
    pageInfo: {
      page,
      pageSize: EXCHANGE_RATE_PAGE_SIZE,
      hasNext: listings.length > EXCHANGE_RATE_PAGE_SIZE,
    },
  };
}

// --------------------------------------------------

/**
 * 一覧の1件を、交換の可否と理由を付けた表示にする。
 */
function describeExchangeRate({
  source,
  target,
  multiplier,
  status,
  version,
}: ExchangeRateListing): ExchangeRateView {
  const unavailableReasons = findExchangeUnavailableReasons({
    status,
    sourceExchangeEnabled: source.exchangeEnabled,
    targetExchangeEnabled: target.exchangeEnabled,
  });
  return {
    source: { evaluationCriterionId: source.id, name: source.name },
    target: { evaluationCriterionId: target.id, name: target.name },
    multiplier: formatAmount(multiplier),
    status,
    version,
    exchangeAvailable: unavailableReasons.length === 0,
    unavailableReasons,
    editable: target.manageable,
  };
}
