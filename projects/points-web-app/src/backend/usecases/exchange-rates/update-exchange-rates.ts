import type {
  ExchangeRate,
  ExchangeRateChange,
  ExchangeRatePair,
  ExchangeRateStatus,
} from "../../domain/exchange-rates/exchange-rate";
import { formatAmount } from "../../domain/money/amount";
import type {
  ExchangeRateCriterion,
  ExchangeRateRepository,
} from "../ports/exchange-rate-repository";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { UsecaseError, type UsecaseErrorCode } from "../usecase-error";
import { canView } from "./list-exchange-rates";

/**
 * 要素ごとの失敗のうち、応答に使うものの優先の順。
 * 検査の順（対象の存在と閲覧権限・管理権限・`version`）と同じにする。
 */
const FAILURE_PRIORITY = [
  "RESOURCE_NOT_FOUND",
  "PERMISSION_DENIED",
  "VERSION_CONFLICT",
] as const satisfies readonly UsecaseErrorCode[];

type ItemFailure = (typeof FAILURE_PRIORITY)[number];

/**
 * 要素ごとの変更の結果。
 * 削除では、倍率・状態・`version`を`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1exchange-rates
 */
export interface ExchangeRateChangeResult extends ExchangeRatePair {
  action: "CREATE" | "UPDATE" | "DELETE";
  multiplier: string | null;
  status: ExchangeRateStatus | null;
  version: number | null;
}

/**
 * 複数の方向の交換倍率を、全要素を検証してから1つの原子処理でまとめて確定する。
 * `SAVE`は交換先の軸の管理者か`appAdmin`、`DELETE`はそれに加えて交換元の軸の管理者も行える。
 * 交換元には、操作者が閲覧できる軸だけを指定できる。
 * 1件でも失敗したら何も保存せず、最も優先の高い失敗のコードと、そのコードで失敗した要素の位置を返す。
 * 検証の後に別の要求が同じ方向を変えた場合は、位置を付けずに`VERSION_CONFLICT`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1exchange-rates
 * @see ../../http/routes/exchange-rate-routes.worker.test.ts
 */
export async function updateExchangeRates(
  { exchangeRates, logWriter }: { exchangeRates: ExchangeRateRepository; logWriter: LogWriter },
  {
    actorId,
    items,
    audit,
  }: { actorId: string; items: readonly ExchangeRateChange[]; audit: AuditContext },
): Promise<ExchangeRateChangeResult[]> {
  return runAudited(
    logWriter,
    { ...audit, operation: "updateExchangeRates", resourceType: "EXCHANGE_RATE" },
    async () => {
      const criteria = await exchangeRates.findCriteria(
        items.flatMap((item) => [
          item.sourceEvaluationCriterionId,
          item.targetEvaluationCriterionId,
        ]),
        actorId,
      );
      const rates = new Map(
        (await exchangeRates.findRates(items)).map((rate) => [pairKeyOf(rate), rate]),
      );
      const failures = items.map((item) =>
        findItemFailure(item, criteria, rates.get(pairKeyOf(item))),
      );
      const code = FAILURE_PRIORITY.find((failure) => failures.includes(failure));
      if (code !== undefined) {
        throw new UsecaseError(code, {
          itemIndexes: failures.flatMap((failure, index) => (failure === code ? [index] : [])),
        });
      }
      if (!(await exchangeRates.apply(items, Date.now()))) {
        throw new UsecaseError("VERSION_CONFLICT");
      }
      return items.map(describeResult);
    },
  );
}

// --------------------------------------------------

/**
 * 方向を、`Map`の鍵の文字列にする。
 * IDは`|`を含まない。
 */
function pairKeyOf(pair: ExchangeRatePair): string {
  return `${pair.sourceEvaluationCriterionId}|${pair.targetEvaluationCriterionId}`;
}

/**
 * 1つの要素の失敗を、存在と閲覧権限・管理権限・`version`の順に検査する。
 * 失敗しなければ`null`を返す。
 */
function findItemFailure(
  item: ExchangeRateChange,
  criteria: Map<string, ExchangeRateCriterion>,
  current: ExchangeRate | undefined,
): ItemFailure | null {
  const target = criteria.get(item.targetEvaluationCriterionId);
  if (target === undefined) return "RESOURCE_NOT_FOUND";
  const source = criteria.get(item.sourceEvaluationCriterionId);
  const permitted =
    target.manageable || (item.operation === "DELETE" && source?.manageable === true);
  if (!permitted) return target.isPublic ? "PERMISSION_DENIED" : "RESOURCE_NOT_FOUND";
  if (source === undefined || !canView(source)) return "RESOURCE_NOT_FOUND";
  if (item.operation === "DELETE" && current === undefined) return "RESOURCE_NOT_FOUND";
  return (current?.version ?? null) === item.expectedVersion ? null : "VERSION_CONFLICT";
}

/**
 * 確定した1つの要素の結果を作る。
 */
function describeResult(item: ExchangeRateChange): ExchangeRateChangeResult {
  const pair = {
    sourceEvaluationCriterionId: item.sourceEvaluationCriterionId,
    targetEvaluationCriterionId: item.targetEvaluationCriterionId,
  };
  if (item.operation === "DELETE") {
    return { action: "DELETE", ...pair, multiplier: null, status: null, version: null };
  }
  return {
    action: item.expectedVersion === null ? "CREATE" : "UPDATE",
    ...pair,
    multiplier: formatAmount(item.multiplier),
    status: item.status,
    version: (item.expectedVersion ?? 0) + 1,
  };
}
