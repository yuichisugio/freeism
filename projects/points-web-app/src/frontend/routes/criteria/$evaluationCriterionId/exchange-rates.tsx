import { Card, Chip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import {
  EXCHANGE_RATE_DIRECTIONS,
  type ExchangeRate,
  type ExchangeRateDirection,
  type ExchangeRatesBody,
} from "../../../../shared/contracts/exchange-rates";
import { formatAmountForDisplay } from "../../../../shared/utils/amount-display";
import { isResourceNotFound } from "../../../api/api-client";
import { FilterSelect } from "../../../components/filter-select";
import { LoadState } from "../../../components/load-state";
import { NotFoundPage } from "../../../components/not-found-page";
import { PageLayout } from "../../../components/page-layout";
import { PageNavigation } from "../../../components/page-navigation";
import { CriterionLink } from "../../../components/target-display";
import { formatMessage, useMessages } from "../../../i18n/messages";
import { apiQueryOptions } from "../../../query/api-query";
import { evaluationCriterionQueryOptions } from "../../../query/public-queries";
import { searchChoiceOf, searchPageOf } from "../../../search-params";

/**
 * 交換の方向を指定しない選択肢の値。
 */
const BOTH = "BOTH";

export const Route = createFileRoute("/criteria/$evaluationCriterionId/exchange-rates")({
  validateSearch: (search): { direction?: ExchangeRateDirection; page?: number } => ({
    direction: searchChoiceOf(search.direction, EXCHANGE_RATE_DIRECTIONS),
    page: searchPageOf(search.page),
  }),
  component: ExchangeRatesPage,
});

/**
 * 評価軸の交換倍率の一覧の画面。
 * その軸を交換元または交換先とする設定の方向・両軸・倍率・有効状態・現在の交換可否を、交換できない理由とともに表示する。
 * 方向で絞り込め、相手の評価軸の名前順に20件ずつ表示する。
 * 一覧と評価軸の名前は、Cookieを送らない公開の取得で描く。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸のプロフィール画面
 * @see ./exchange-rates.test.tsx
 */
function ExchangeRatesPage() {
  const messages = useMessages();
  const { evaluationCriterionId } = Route.useParams();
  const { direction, page } = Route.useSearch();
  const navigate = Route.useNavigate();
  // 評価軸のプロフィールの1ページ目と同じ取得とし、プロフィールから移った場合は取得し直さない。
  const criterion = useQuery(evaluationCriterionQueryOptions(evaluationCriterionId));
  const rates = useQuery(
    apiQueryOptions<ExchangeRatesBody>({
      path: `/evaluation-criteria/${encodeURIComponent(evaluationCriterionId)}/exchange-rates`,
      body: { page: page ?? 1, direction },
      access: "public",
    }),
  );
  if (isResourceNotFound(criterion.error) || isResourceNotFound(rates.error)) {
    return <NotFoundPage />;
  }
  const criterionName = criterion.data?.data.name;
  return (
    <PageLayout
      title={
        criterionName === undefined
          ? messages.exchangeRates.title
          : formatMessage(messages.exchangeRates.titleOf, { name: criterionName })
      }
    >
      <div className="mt-4 flex flex-col gap-4">
        <Link
          to="/criteria/$evaluationCriterionId"
          params={{ evaluationCriterionId }}
          className="text-sm underline"
        >
          {messages.exchangeRates.backToCriterion}
        </Link>
        <FilterSelect
          label={messages.exchangeRates.direction}
          value={direction ?? BOTH}
          options={[
            { value: BOTH, label: messages.exchangeRates.bothDirections },
            ...EXCHANGE_RATE_DIRECTIONS.map((value) => ({
              value,
              label: messages.exchangeRates.directions[value],
            })),
          ]}
          onChange={(value) =>
            void navigate({ search: { direction: value === BOTH ? undefined : value } })
          }
        />
        <LoadState
          query={rates}
          isEmpty={({ data }) => data.length === 0}
          empty={<p className="text-sm">{messages.exchangeRates.empty}</p>}
        >
          {({ data, meta }) => (
            <>
              <ul aria-label={messages.exchangeRates.title} className="flex flex-col gap-2">
                {data.map((rate) => (
                  <li
                    key={`${rate.source.evaluationCriterionId} ${rate.target.evaluationCriterionId}`}
                  >
                    <ExchangeRateCard rate={rate} evaluationCriterionId={evaluationCriterionId} />
                  </li>
                ))}
              </ul>
              <PageNavigation
                meta={meta}
                onChange={(nextPage) =>
                  void navigate({
                    search: (previous) => ({
                      ...previous,
                      page: nextPage === 1 ? undefined : nextPage,
                    }),
                  })
                }
              />
            </>
          )}
        </LoadState>
      </div>
    </PageLayout>
  );
}

/**
 * 交換倍率の1件。
 * 指定した軸から見た方向と、交換元・交換先の名前・ID・倍率・状態・交換できない理由を表示する。
 */
function ExchangeRateCard({
  rate,
  evaluationCriterionId,
}: Readonly<{ rate: ExchangeRate; evaluationCriterionId: string }>) {
  const messages = useMessages();
  const direction: ExchangeRateDirection =
    rate.source.evaluationCriterionId === evaluationCriterionId ? "SOURCE" : "TARGET";
  return (
    <Card>
      <Card.Content className="flex flex-col gap-2 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Chip size="sm">{messages.exchangeRates.directions[direction]}</Chip>
          <CriterionLink id={rate.source.evaluationCriterionId} name={rate.source.name} />
          <span aria-hidden="true">→</span>
          <span className="sr-only">{messages.exchangeRates.to}</span>
          <CriterionLink id={rate.target.evaluationCriterionId} name={rate.target.name} />
        </div>
        <p>
          {formatMessage(messages.exchangeRates.multiplier, {
            multiplier: formatAmountForDisplay(rate.multiplier),
          })}
          {" / "}
          {messages.exchangeRates.statuses[rate.status]}
        </p>
        {rate.exchangeAvailable ? (
          <p>{messages.exchangeRates.available}</p>
        ) : (
          <ul className="list-disc pl-5">
            {rate.unavailableReasons.map((reason) => (
              <li key={reason}>{messages.exchangeRates.unavailableReasons[reason]}</li>
            ))}
          </ul>
        )}
      </Card.Content>
    </Card>
  );
}
