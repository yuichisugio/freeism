import type BigNumber from "bignumber.js";

import {
  type ExchangeRateChange,
  type ExchangeRatePair,
  type ExchangeRateStatus,
  pairKeyOf,
} from "../../domain/exchange-rates/exchange-rate";
import {
  describeResult,
  type ExchangeRateChangeResult,
  findItemFailure,
} from "../exchange-rates/update-exchange-rates";
import type { IdempotentRequest } from "../idempotency/execute-idempotently";
import type { ExchangeRateRepository } from "../ports/exchange-rate-repository";
import type { AuditContext } from "../ports/log-writer";
import type { UsecaseFieldError } from "../usecase-error";
import {
  type CsvChangeCommitDependencies,
  type CsvChangePlan,
  type CsvChangePreview,
  commitCsvChanges,
  previewCsvChanges,
} from "./commit-csv-changes";
import { type CsvRow, csvRowFailureOf, rowErrorOf } from "./csv-import";

/**
 * 交換倍率のCSVの1行の変更。
 * `SAVE`の更新で倍率を空欄にした行は、`multiplier`を`null`とし、確定の時点の倍率を維持する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
export type ExchangeRateCsvChange = ExchangeRatePair &
  (
    | {
        operation: "SAVE";
        multiplier: BigNumber | null;
        status: ExchangeRateStatus;
        expectedVersion: number | null;
      }
    | { operation: "DELETE"; expectedVersion: number }
  );

/**
 * 交換倍率のCSVの、確認画面に表示する行。
 * 項目は、まとめての更新の結果と同じとし、`version`は確定後の値とする。
 */
export interface ExchangeRateCsvView extends ExchangeRateChangeResult {
  row: number;
}

/**
 * 交換倍率のCSVの全行を検証し、確認画面の結果を返す。
 * 何も保存しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 * @see ../../http/routes/csv-import-exchange-rates.worker.test.ts
 */
export async function previewExchangeRatesCsv(
  { exchangeRates }: { exchangeRates: ExchangeRateRepository },
  { actorId, rows }: { actorId: string; rows: readonly CsvRow<ExchangeRateCsvChange>[] },
): Promise<CsvChangePreview<ExchangeRateCsvView>> {
  return previewCsvChanges(
    await planExchangeRateRows(exchangeRates, { actorId, rows, phase: "PREVIEW", now: Date.now() }),
  );
}

/**
 * 交換倍率のCSVの全行を今の条件で検証し直し、全行と冪等性の結果を1つの原子処理で確定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ../../http/routes/csv-import-exchange-rates.worker.test.ts
 */
export function commitExchangeRatesCsv(
  {
    exchangeRates,
    ...dependencies
  }: CsvChangeCommitDependencies & { exchangeRates: ExchangeRateRepository },
  {
    actorId,
    rows,
    validationHash,
    request,
    audit,
  }: {
    actorId: string;
    rows: readonly CsvRow<ExchangeRateCsvChange>[];
    validationHash: string;
    request: IdempotentRequest;
    audit: AuditContext;
  },
) {
  return commitCsvChanges(dependencies, {
    plan: () =>
      planExchangeRateRows(exchangeRates, { actorId, rows, phase: "COMMIT", now: request.now }),
    validationHash,
    request,
    audit: { ...audit, operation: "commitExchangeRatesCsv", resourceType: "EXCHANGE_RATE" },
  });
}

// --------------------------------------------------

/**
 * 全行の交換倍率を、評価軸と倍率をそれぞれ1回で読んで検証し、確定する変更を計画する。
 * 同じ方向の2行目以降は`CSV_DUPLICATE_TARGET`とし、倍率を空欄にした更新は今の倍率を維持する。
 * `now`は、保存の時刻とする。
 */
async function planExchangeRateRows(
  exchangeRates: ExchangeRateRepository,
  {
    actorId,
    rows,
    phase,
    now,
  }: {
    actorId: string;
    rows: readonly CsvRow<ExchangeRateCsvChange>[];
    phase: "PREVIEW" | "COMMIT";
    now: number;
  },
): Promise<CsvChangePlan<ExchangeRateCsvView>> {
  const inputs = rows.map(({ input }) => input);
  const criteria = await exchangeRates.findCriteria(
    inputs.flatMap((item) => [item.sourceEvaluationCriterionId, item.targetEvaluationCriterionId]),
    actorId,
  );
  const rates = new Map(
    (await exchangeRates.findRates(inputs)).map((rate) => [pairKeyOf(rate), rate]),
  );
  const seen = new Set<string>();
  const errors: UsecaseFieldError[] = [];
  const planned: { row: number; change: ExchangeRateChange }[] = [];
  for (const { row, input } of rows) {
    const key = pairKeyOf(input);
    if (seen.has(key)) {
      errors.push(rowErrorOf(row, "targetEvaluationCriterionId", "CSV_DUPLICATE_TARGET"));
      continue;
    }
    seen.add(key);
    const current = rates.get(key);
    const failure = findItemFailure(input, criteria, current);
    if (failure !== null) {
      errors.push(rowErrorOf(row, failure.field, failure.code));
      continue;
    }
    // 倍率の空欄は更新の行だけが持ち、`version`が一致した今の倍率がある。
    planned.push({
      row,
      change:
        input.operation === "SAVE"
          ? { ...input, multiplier: input.multiplier ?? current!.multiplier }
          : input,
    });
  }
  if (errors.length > 0) throw csvRowFailureOf(errors, phase);
  return {
    rows: planned.map(({ row, change }) => {
      const result = describeResult(change);
      return {
        view: { row, ...result },
        result: { row, action: result.action, id: null, version: result.version },
      };
    }),
    commit: (result) =>
      exchangeRates.apply(
        planned.map(({ change }) => change),
        now,
        result,
      ),
  };
}
