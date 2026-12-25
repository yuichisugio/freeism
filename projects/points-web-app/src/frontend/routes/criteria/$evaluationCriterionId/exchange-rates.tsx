import { useQuery } from "@tanstack/react-query";
import { createFileRoute, linkOptions } from "@tanstack/react-router";

import {
  EXCHANGE_RATE_DIRECTIONS,
  type ExchangeRateDirection,
} from "../../../../shared/contracts/exchange-rates";
import { isResourceNotFound } from "../../../api/api-client";
import { ChoiceButtons } from "../../../components/choice-buttons";
import {
  ExchangeRateList,
  exchangeRatesQueryOptions,
} from "../../../components/exchange-rate-list";
import { LoadState } from "../../../components/load-state";
import { NotFoundPage } from "../../../components/not-found-page";
import { PageLayout } from "../../../components/page-layout";
import { PageNavigation } from "../../../components/page-navigation";
import { EmptyNotice } from "../../../components/row-list";
import { formatMessage, useMessages } from "../../../i18n/messages";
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
  const rates = useQuery(exchangeRatesQueryOptions(evaluationCriterionId, { page, direction }));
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
      width="narrow"
      back={{
        link: linkOptions({
          to: "/criteria/$evaluationCriterionId",
          params: { evaluationCriterionId },
        }),
        label: criterionName ?? messages.criterion.title,
      }}
    >
      <div className="flex flex-col gap-3.5">
        <ChoiceButtons
          aria-label={messages.exchangeRates.direction}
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
          empty={<EmptyNotice>{messages.exchangeRates.empty}</EmptyNotice>}
        >
          {({ data, meta }) => (
            <>
              <ExchangeRateList rates={data} evaluationCriterionId={evaluationCriterionId} />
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
