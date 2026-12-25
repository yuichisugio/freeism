import type {
  ExchangeRate,
  ExchangeRateDirection,
  ExchangeRatesBody,
} from "../../shared/contracts/exchange-rates";
import { useMessages } from "../i18n/messages";
import { apiQueryOptions } from "../query/api-query";
import { Amount } from "./amount";
import { Row, RowList } from "./row-list";
import { CriterionLink } from "./target-display";

/**
 * 評価軸の交換倍率の一覧の、Cookieを送らない公開の取得。
 * 評価軸のプロフィールと交換倍率の一覧の画面で、1ページ目の取得結果を共有する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidexchange-rates
 */
export function exchangeRatesQueryOptions(
  evaluationCriterionId: string,
  { page = 1, direction }: { page?: number; direction?: ExchangeRateDirection } = {},
) {
  return apiQueryOptions<ExchangeRatesBody>({
    path: `/evaluation-criteria/${encodeURIComponent(evaluationCriterionId)}/exchange-rates`,
    body: { page, direction },
    access: "public",
  });
}

/**
 * 交換倍率の一覧。
 * 交換元・交換先の名前とID・倍率と、指定した軸から見た方向・有効状態・交換できない理由を表示する。
 * @see ../routes/criteria/$evaluationCriterionId/index.tsx
 * @see ../routes/criteria/$evaluationCriterionId/exchange-rates.tsx
 */
export function ExchangeRateList({
  rates,
  evaluationCriterionId,
}: Readonly<{ rates: readonly ExchangeRate[]; evaluationCriterionId: string }>) {
  const messages = useMessages();
  return (
    <RowList label={messages.exchangeRates.title}>
      {rates.map((rate) => (
        <Row
          key={`${rate.source.evaluationCriterionId} ${rate.target.evaluationCriterionId}`}
          detail={<RateDetail rate={rate} evaluationCriterionId={evaluationCriterionId} />}
          end={
            <strong>
              × <Amount value={rate.multiplier} />
            </strong>
          }
        >
          <CriterionLink id={rate.source.evaluationCriterionId} name={rate.source.name} />
          <span aria-hidden="true" className="text-muted">
            →
          </span>
          <span className="sr-only">{messages.exchangeRates.to}</span>
          <CriterionLink id={rate.target.evaluationCriterionId} name={rate.target.name} />
        </Row>
      ))}
    </RowList>
  );
}

/**
 * 交換倍率の1件の、方向・有効状態と、今交換できるか・できない理由。
 */
function RateDetail({
  rate,
  evaluationCriterionId,
}: Readonly<{ rate: ExchangeRate; evaluationCriterionId: string }>) {
  const messages = useMessages();
  const direction: ExchangeRateDirection =
    rate.source.evaluationCriterionId === evaluationCriterionId ? "SOURCE" : "TARGET";
  return (
    <>
      <p>
        {[
          messages.exchangeRates.directions[direction],
          messages.exchangeRates.statuses[rate.status],
          ...(rate.exchangeAvailable ? [messages.exchangeRates.available] : []),
        ].join(messages.common.listSeparator)}
      </p>
      {rate.unavailableReasons.map((reason) => (
        <p key={reason}>{messages.exchangeRates.unavailableReasons[reason]}</p>
      ))}
    </>
  );
}
