import type BigNumber from "bignumber.js";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import {
  type ExchangeRate,
  type ExchangeRatePair,
  pairKeyOf,
} from "../../domain/exchange-rates/exchange-rate";
import {
  type ExchangeAmountInput,
  type ExchangeQuote,
  quoteExchange,
} from "../../domain/exchanges/exchange";
import { formatAmount, isMultipleOfUnit } from "../../domain/money/amount";
import {
  accountKeyOf,
  type AccountWrite,
  planAccountChanges,
} from "../../domain/points/point-account-plan";
import type {
  ExchangeCriterion,
  ExchangeRepository,
  ExchangeState,
} from "../ports/exchange-repository";
import { UsecaseError, type UsecaseFieldError } from "../usecase-error";

/**
 * 交換の要求。
 * 交換元・交換先の評価軸と、消費上限か希望最低受取額のどちらか一方を持つ。
 */
export interface ExchangeRequest extends ExchangeRatePair {
  input: ExchangeAmountInput;
}

/**
 * 交換の確認・確定の応答の評価軸。
 */
export interface ExchangeCriterionView {
  evaluationCriterionId: string;
  name: string;
  minimumUnit: string;
  balanceAfter: string;
}

/**
 * 交換の確認・確定で共通の応答の計算項目。
 * 入力額は、指定した基準の項目（`sourceAmount`か`targetAmount`）で返し、上限の未使用額は上限指定のときだけ返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meexchangespreview
 */
export interface ExchangeView {
  source: ExchangeCriterionView;
  target: ExchangeCriterionView;
  sourceAmount?: string;
  targetAmount?: string;
  consumedAmount: string;
  receivedAmount: string;
  multiplier: string;
  unusedSourceAmount?: string;
}

/**
 * 状態から計算した交換。
 * 確定は、`criteria`と`rate`の`version`と口座の`version`を照らして、`accountWrites`を保存する。
 */
export interface EvaluatedExchange {
  criteria: { source: ExchangeCriterion; target: ExchangeCriterion };
  rate: ExchangeRate;
  quote: ExchangeQuote;
  accountWrites: AccountWrite[];
  view: ExchangeView;
}

/**
 * 計画した交換。
 */
export interface PlannedExchange extends EvaluatedExchange {
  validationHash: string;
}

/**
 * 本人の交換を、現在の両軸・倍率・口座から検証して計算する。
 * 何も書かない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換のapi
 * @see ../../http/routes/exchange-routes.worker.test.ts
 */
export async function planExchange(
  exchanges: Pick<ExchangeRepository, "readStateForRows">,
  { userId, request }: { userId: string; request: ExchangeRequest },
): Promise<PlannedExchange> {
  const state = await exchanges.readStateForRows({ userId, pairs: [request] });
  const evaluated = evaluateExchange(state, userId, request);
  return {
    ...evaluated,
    validationHash: await hashCanonicalJson(confirmationOf(request, evaluated.view)),
  };
}

/**
 * 読んだ状態から、本人の1件の交換を検証して計算する。
 * 検査は、閲覧できない軸と入力額の単位（422）、交換の許可（409 `EXCHANGE_DISABLED`）、倍率（409 `EXCHANGE_RATE_UNAVAILABLE`）、組数0（422）、残高（409 `INSUFFICIENT_BALANCE`）の順とする。
 * 閲覧できる軸は、公開の軸、本人が管理者か`appAdmin`の軸、本人が口座を持つ軸とし、存在しない軸と区別しない。
 * CSVは、先の行の`accountWrites`を`applyAccountWrites()`で反映した状態を渡し、先に受け取ったポイントを後の行で使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#行の処理順と重複
 */
export function evaluateExchange(
  state: ExchangeState,
  userId: string,
  request: ExchangeRequest,
): EvaluatedExchange {
  const criteria = viewableCriteriaOf(state, userId, request);
  const inputField = inputFieldOf(request.input);
  const inputUnit = (request.input.basis === "SOURCE_AMOUNT" ? criteria.source : criteria.target)
    .minimumUnit;
  if (!isMultipleOfUnit(request.input.amount, inputUnit)) {
    throw fieldError(
      inputField,
      "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT",
      "Enter a multiple of the minimum unit.",
    );
  }
  if (!criteria.source.exchangeEnabled || !criteria.target.exchangeEnabled) {
    throw new UsecaseError("EXCHANGE_DISABLED");
  }
  const rate = state.rates.get(pairKeyOf(request));
  if (rate === undefined || rate.status === "DISABLED") {
    throw new UsecaseError("EXCHANGE_RATE_UNAVAILABLE");
  }
  const quote = quoteExchange({
    multiplier: rate.multiplier,
    sourceMinimumUnit: criteria.source.minimumUnit,
    targetMinimumUnit: criteria.target.minimumUnit,
    input: request.input,
  });
  if (quote === null) {
    throw fieldError(
      inputField,
      "EXCHANGE_AMOUNT_TOO_SMALL",
      "The amount is less than one exchange unit.",
    );
  }
  const accountPlan = planAccountChanges(state.accounts, [
    {
      userId,
      evaluationCriterionId: request.sourceEvaluationCriterionId,
      deltaAmount: quote.consumedAmount.negated(),
      affectsEvaluationTotal: false,
      requiresSufficientBalance: true,
    },
    {
      userId,
      evaluationCriterionId: request.targetEvaluationCriterionId,
      deltaAmount: quote.receivedAmount,
      affectsEvaluationTotal: false,
      requiresSufficientBalance: false,
    },
  ]);
  if (!accountPlan.ok) {
    if (accountPlan.reason === "INSUFFICIENT_BALANCE") {
      throw new UsecaseError("INSUFFICIENT_BALANCE");
    }
    throw fieldError(inputField, "AMOUNT_OUT_OF_RANGE", "The amount exceeds the amount limit.");
  }
  const balanceAfterOf = (criterion: ExchangeCriterion) =>
    accountPlan.writes.find(({ evaluationCriterionId }) => evaluationCriterionId === criterion.id)!
      .balance;
  const view: ExchangeView = {
    source: criterionViewOf(criteria.source, balanceAfterOf(criteria.source)),
    target: criterionViewOf(criteria.target, balanceAfterOf(criteria.target)),
    [inputField]: formatAmount(request.input.amount),
    consumedAmount: formatAmount(quote.consumedAmount),
    receivedAmount: formatAmount(quote.receivedAmount),
    multiplier: formatAmount(rate.multiplier),
    ...(quote.unusedSourceAmount === null
      ? {}
      : { unusedSourceAmount: formatAmount(quote.unusedSourceAmount) }),
  };
  return { criteria, rate, quote, accountWrites: accountPlan.writes, view };
}

/**
 * 利用者が確認した項目を返す。
 * 対象は両軸、入力の基準と入力額、実消費額・実受取額・適用倍率・両軸の最小単位、上限指定のときの上限の未使用額とする。
 * 交換後の残高は、確定までに変わり得るため含めない。
 * フォームの`validationHash`と、CSVの行の確認値の元にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 */
export function confirmationOf(request: ExchangeRequest, view: ExchangeView) {
  return {
    sourceEvaluationCriterionId: request.sourceEvaluationCriterionId,
    targetEvaluationCriterionId: request.targetEvaluationCriterionId,
    basis: request.input.basis,
    inputAmount: formatAmount(request.input.amount),
    consumedAmount: view.consumedAmount,
    receivedAmount: view.receivedAmount,
    multiplier: view.multiplier,
    sourceMinimumUnit: view.source.minimumUnit,
    targetMinimumUnit: view.target.minimumUnit,
    unusedSourceAmount: view.unusedSourceAmount ?? null,
  };
}

// --------------------------------------------------

/**
 * 両軸を、本人が閲覧できることを確かめて返す。
 * 閲覧できない軸は、存在しない軸と同じく項目ごとの`EVALUATION_CRITERION_UNAVAILABLE`とする。
 */
function viewableCriteriaOf(
  { criteria, accounts }: ExchangeState,
  userId: string,
  pair: ExchangeRatePair,
): { source: ExchangeCriterion; target: ExchangeCriterion } {
  const viewable = (id: string) => {
    const criterion = criteria.get(id);
    if (criterion === undefined) return null;
    const isHolder = accounts.has(accountKeyOf(userId, id));
    return criterion.isPublic || criterion.manageable || isHolder ? criterion : null;
  };
  const source = viewable(pair.sourceEvaluationCriterionId);
  const target = viewable(pair.targetEvaluationCriterionId);
  if (source !== null && target !== null) return { source, target };
  const errors: UsecaseFieldError[] = (
    [
      ["sourceEvaluationCriterionId", source],
      ["targetEvaluationCriterionId", target],
    ] as const
  )
    .filter(([, criterion]) => criterion === null)
    .map(([field]) => ({
      field,
      code: "EVALUATION_CRITERION_UNAVAILABLE",
      message: "Choose an evaluation criterion you can view.",
    }));
  throw new UsecaseError("VALIDATION_FAILED", { errors });
}

/**
 * 入力額の基準に対応する、要求の項目名を返す。
 */
function inputFieldOf({ basis }: ExchangeAmountInput): "sourceAmount" | "targetAmount" {
  return basis === "SOURCE_AMOUNT" ? "sourceAmount" : "targetAmount";
}

/**
 * 1項目の入力エラーを作る。
 */
function fieldError(field: string, code: string, message: string): UsecaseError {
  return new UsecaseError("VALIDATION_FAILED", { errors: [{ field, code, message }] });
}

/**
 * 評価軸を、応答の表示にする。
 */
function criterionViewOf(
  criterion: ExchangeCriterion,
  balanceAfter: BigNumber,
): ExchangeCriterionView {
  return {
    evaluationCriterionId: criterion.id,
    name: criterion.name,
    minimumUnit: formatAmount(criterion.minimumUnit),
    balanceAfter: formatAmount(balanceAfter),
  };
}
