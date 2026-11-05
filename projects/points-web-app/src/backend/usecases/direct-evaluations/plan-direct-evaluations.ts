import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import {
  type DirectEvaluationConfirmation,
  type DirectEvaluationInput,
  evaluationMonthOf,
  type PlannedDirectEvaluation,
  storedEvaluationAtOf,
} from "../../domain/direct-evaluations/direct-evaluation";
import { recipientKeyOf } from "../../domain/distribution/recipient-key";
import type { EvaluationCriterion } from "../../domain/evaluation-criteria/evaluation-criterion";
import { isMultipleOfUnit } from "../../domain/money/amount";
import { recipientOf } from "../../domain/recipients/recipient-input";
import { appliedModeAt } from "../../domain/substitution/monthly-evaluation-adoption";
import {
  type RecipientIdentityOutcome,
  resolveRecipientIdentities,
} from "../../domain/recipients/resolve-recipient-identities";
import { rethrowAccountsFailure } from "../accounts-connections/accounts-dependency-failure";
import {
  type EvaluationCriterionManagementDependencies,
  findManagedEvaluationCriterion,
} from "../evaluation-criteria/find-managed-evaluation-criterion";
import type { AccountsConnectionRepository } from "../ports/accounts-connection-repository";
import type { AccountsGateway } from "../ports/accounts-gateway";
import {
  accountsUserKeyOf,
  type DirectEvaluationRepository,
} from "../ports/direct-evaluation-repository";
import type { MonthlyEvaluationSettingRepository } from "../ports/monthly-evaluation-setting-repository";
import { UsecaseError, type UsecaseFieldError } from "../usecase-error";

/**
 * 確認と登録で共通の計画が使う、評価軸・管理権限・接続先・照合・月別設定・連携の読み出し先と時計。
 */
export interface DirectEvaluationPlanningDependencies extends EvaluationCriterionManagementDependencies {
  connections: Pick<AccountsConnectionRepository, "listActiveSecrets">;
  gateway: Pick<AccountsGateway, "openResolver">;
  directEvaluations: Pick<DirectEvaluationRepository, "findLinkedUserIds">;
  monthlySettings: Pick<MonthlyEvaluationSettingRepository, "findStates">;
  clock: () => number;
}

/**
 * 計画する要求の件と、要求の`entries`での0から始まる位置。
 */
export interface IndexedDirectEvaluationInput {
  index: number;
  input: DirectEvaluationInput;
}

/**
 * 確認と登録で共通の計画の、D1の呼び出し回数。
 * 評価軸・管理権限・月別設定・接続先・連携の読み出しを1回ずつとする。
 */
export const PLANNING_D1_CALLS = 5;

/**
 * 直接評価の各件を、権限・金額・評価方式を検証してから照合し、連携の有無で受領状態を決める。
 * 管理できない操作者は、非公開の軸なら`RESOURCE_NOT_FOUND`、公開の軸なら`PERMISSION_DENIED`とする。
 * 最小単位の倍数でない額と、直接評価を採用していない月は、全件を検査してまとめて`VALIDATION_FAILED`とし、Accountsへ問い合わせない。
 * 照合は有効な接続先を作成順に問い合わせ、見つかった本人がPointsと連携済みなら即時受領、それ以外は入力した宛先への未受領とする。
 * 照合の失敗は、`ACCOUNTS_CONNECTION_NOT_ACTIVE`・`VALIDATION_FAILED`（`RECIPIENT_IDENTIFIER_INVALID`）・Accountsとのやり取りの失敗とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価のapi
 * @see ../../http/routes/direct-evaluation-routes.worker.test.ts
 */
export async function planDirectEvaluations(
  deps: DirectEvaluationPlanningDependencies,
  {
    actorId,
    evaluationCriterionId,
    entries,
  }: {
    actorId: string;
    evaluationCriterionId: string;
    entries: readonly IndexedDirectEvaluationInput[];
  },
): Promise<{ criterion: EvaluationCriterion; planned: PlannedDirectEvaluation[] }> {
  const { criterion } = await findManagedEvaluationCriterion(deps, {
    id: evaluationCriterionId,
    actorId,
  });
  await validateAmountsAndModes(deps, criterion, entries);
  const outcomes = await resolveRecipients(deps, entries);
  const resolvedAt = deps.clock();
  const matched = [...outcomes.values()].filter((outcome) => outcome.status === "MATCHED");
  const linkedUserIds = await deps.directEvaluations.findLinkedUserIds(matched);
  const planned = entries.map(({ index, input }): PlannedDirectEvaluation => {
    const outcome = outcomes.get(index)!;
    const userId =
      outcome.status === "MATCHED" ? linkedUserIds.get(accountsUserKeyOf(outcome)) : undefined;
    return {
      index,
      recipient: input.recipient,
      amount: input.amount,
      evaluationMonth: evaluationMonthOf(input.evaluationAt),
      evaluationAt: storedEvaluationAtOf(input.evaluationAt),
      memo: input.memo ?? null,
      resolution:
        outcome.status === "MATCHED"
          ? {
              result: "MATCHED",
              accountsOrigin: outcome.accountsOrigin,
              accountsUserId: outcome.accountsUserId,
            }
          : { result: "NO_MATCH" },
      receipt: userId === undefined ? { status: "UNCLAIMED" } : { status: "RECEIVED", userId },
      recipientKey: recipientKeyOf(
        userId === undefined ? recipientOf(input.recipient) : { type: "USER", userId },
      ),
      resolvedAt,
    };
  });
  return { criterion, planned };
}

/**
 * 利用者が確認した項目から、`validationHash`を求める。
 * 分配の見積もりは、確定までに変わり得るため含めない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価のapi
 */
export function validationHashOf(
  evaluationCriterionId: string,
  entries: readonly DirectEvaluationConfirmation[],
): Promise<string> {
  return hashCanonicalJson({ evaluationCriterionId, entries });
}

// --------------------------------------------------

/**
 * 額が評価軸の現在の最小単位の倍数であることと、評価対象月が直接評価を採用していることを、全件で検査する。
 * 誤りがあれば、件ごとの項目のパスでまとめて`VALIDATION_FAILED`とする。
 */
async function validateAmountsAndModes(
  { monthlySettings, clock }: DirectEvaluationPlanningDependencies,
  criterion: EvaluationCriterion,
  entries: readonly IndexedDirectEvaluationInput[],
): Promise<void> {
  const months = [...new Set(entries.map(({ input }) => evaluationMonthOf(input.evaluationAt)))];
  const states = await monthlySettings.findStates(
    months.map((evaluationMonth) => ({ evaluationCriterionId: criterion.id, evaluationMonth })),
  );
  const at = clock();
  const modes = new Map(
    states.map(({ evaluationMonth, versions }) => [evaluationMonth, appliedModeAt(versions, at)]),
  );
  const errors = entries.flatMap(({ index, input }): UsecaseFieldError[] => [
    ...(isMultipleOfUnit(input.amount, criterion.minimumUnit)
      ? []
      : [
          {
            field: `entries.${index}.amount`,
            code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT",
            message: "Enter a multiple of the minimum unit.",
          },
        ]),
    ...(modes.get(evaluationMonthOf(input.evaluationAt)) === "DIRECT"
      ? []
      : [
          {
            field: `entries.${index}.evaluationAt`,
            code: "EVALUATION_MODE_NOT_DIRECT",
            message: "The evaluation month does not use direct evaluation.",
          },
        ]),
  ]);
  if (errors.length > 0) throw new UsecaseError("VALIDATION_FAILED", { errors });
}

/**
 * 宛先を、有効な接続先へ作成順に問い合わせて照合し、件の位置ごとの結果を返す。
 */
async function resolveRecipients(
  { connections, gateway }: DirectEvaluationPlanningDependencies,
  entries: readonly IndexedDirectEvaluationInput[],
): Promise<Map<number, RecipientIdentityOutcome>> {
  const resolution = await resolveRecipientIdentities(
    entries.map(({ index, input }) => ({ index, recipient: input.recipient })),
    await connections.listActiveSecrets(),
    (connection) => gateway.openResolver(connection),
  ).catch(rethrowAccountsFailure);
  switch (resolution.status) {
    case "RESOLVED":
      return resolution.outcomes;
    case "CONNECTION_NOT_ACTIVE":
      throw new UsecaseError("ACCOUNTS_CONNECTION_NOT_ACTIVE", {
        itemIndexes: resolution.entryIndexes,
      });
    case "INVALID_INPUT":
      throw new UsecaseError("VALIDATION_FAILED", {
        errors: resolution.fields.map(({ entryIndex, field }) => ({
          field: `entries.${entryIndex}.recipient.${field}`,
          code: "RECIPIENT_IDENTIFIER_INVALID",
          message: "Accounts does not accept this identifier.",
        })),
      });
  }
}
