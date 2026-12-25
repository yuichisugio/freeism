import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import {
  type DirectEvaluationConfirmation,
  type DirectEvaluationInput,
  evaluationMonthOf,
  type PlannedDirectEvaluation,
  storedEvaluationAtOf,
} from "../../domain/direct-evaluations/direct-evaluation";
import { recipientKeyOf } from "../../domain/distribution/recipient-key";
import { isMultipleOfUnit } from "../../domain/money/amount";
import { recipientOf } from "../../domain/recipients/recipient-input";
import { appliedModeAt } from "../../domain/substitution/monthly-evaluation-adoption";
import {
  type RecipientIdentityOutcome,
  resolveRecipientIdentities,
} from "../../domain/recipients/resolve-recipient-identities";
import { rethrowAccountsFailure } from "../accounts-connections/accounts-dependency-failure";
import type { AccountsConnectionRepository } from "../ports/accounts-connection-repository";
import type { AccountsGateway } from "../ports/accounts-gateway";
import {
  accountsUserKeyOf,
  type DirectEvaluationRepository,
} from "../ports/direct-evaluation-repository";
import type { EvaluationCriterionRepository } from "../ports/evaluation-criterion-repository";
import type {
  CriterionMonth,
  MonthlyEvaluationSettingRepository,
} from "../ports/monthly-evaluation-setting-repository";
import { UsecaseError, type UsecaseErrorCode, type UsecaseFieldError } from "../usecase-error";

/**
 * 確認と登録で共通の計画が使う、評価軸と管理権限・接続先・照合・月別設定・連携の読み出し先と時計。
 */
export interface DirectEvaluationPlanningDependencies {
  criteria: Pick<EvaluationCriterionRepository, "findManyForActor">;
  connections: Pick<AccountsConnectionRepository, "listActiveSecrets">;
  gateway: Pick<AccountsGateway, "openSession">;
  directEvaluations: Pick<DirectEvaluationRepository, "findLinkedUserIds">;
  monthlySettings: Pick<MonthlyEvaluationSettingRepository, "findStates">;
  clock: () => number;
}

/**
 * フォームの要求の件と、要求の`entries`での0から始まる位置。
 */
export interface IndexedDirectEvaluationInput {
  index: number;
  input: DirectEvaluationInput;
}

/**
 * 計画する1件。
 * `index`は、誤りの項目のパス（`entries.<index>.<項目>`）と照合の結果を引く鍵に使う位置とする。
 */
export interface DirectEvaluationPlanEntry extends IndexedDirectEvaluationInput {
  evaluationCriterionId: string;
}

/**
 * 確認と登録で共通の計画の、D1の呼び出し回数。
 * 評価軸と管理権限・月別設定・接続先・連携の読み出しを1回ずつとする。
 */
export const PLANNING_D1_CALLS = 4;

/**
 * 管理できない評価軸の誤りのコード。
 */
const PERMISSION_CODES: ReadonlySet<string> = new Set(["RESOURCE_NOT_FOUND", "PERMISSION_DENIED"]);

/**
 * 直接評価の各件を、件ごとの評価軸の権限・金額・評価方式を検証してから照合し、連携の有無で受領状態を決める。
 * 評価軸と管理権限は全件で1回、月の評価方式も全件で1回で読む。
 * 管理できない評価軸の件は、非公開・存在しない軸なら`RESOURCE_NOT_FOUND`、公開の軸なら`PERMISSION_DENIED`を、件の`evaluationCriterionId`の誤りにする。
 * 最小単位の倍数でない額と、直接評価を採用していない月も全件を検査し、権限の誤りと合わせて件の順にまとめて投げ、Accountsへ問い合わせない。
 * 最上位のコードは、権限以外の誤りがあれば`VALIDATION_FAILED`、権限の誤りだけなら最初の件のコードとする。
 * 照合は有効な接続先を作成順に問い合わせ、見つかった本人がPointsと連携済みなら即時受領、それ以外は入力した宛先への未受領とする。
 * 照合の失敗は、`ACCOUNTS_CONNECTION_NOT_ACTIVE`・`VALIDATION_FAILED`（`RECIPIENT_IDENTIFIER_INVALID`）・Accountsとのやり取りの失敗とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価のapi
 * @see ../../http/routes/direct-evaluation-routes.worker.test.ts
 * @see ../../http/routes/csv-import-direct-evaluations.worker.test.ts
 */
export async function planDirectEvaluations(
  deps: DirectEvaluationPlanningDependencies,
  { actorId, entries }: { actorId: string; entries: readonly DirectEvaluationPlanEntry[] },
): Promise<PlannedDirectEvaluation[]> {
  await validateEntries(deps, actorId, entries);
  const outcomes = await resolveRecipients(deps, entries);
  const resolvedAt = deps.clock();
  const matched = [...outcomes.values()].filter((outcome) => outcome.status === "MATCHED");
  const linkedUserIds = await deps.directEvaluations.findLinkedUserIds(matched);
  return entries.map(({ index, evaluationCriterionId, input }): PlannedDirectEvaluation => {
    const outcome = outcomes.get(index)!;
    const userId =
      outcome.status === "MATCHED" ? linkedUserIds.get(accountsUserKeyOf(outcome)) : undefined;
    return {
      index,
      evaluationCriterionId,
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
}

/**
 * フォームの、1つの評価軸への直接評価を計画する。
 * 評価軸は本文の1項目のため、管理できない評価軸は件ごとの誤りを付けずに`RESOURCE_NOT_FOUND`か`PERMISSION_DENIED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価のapi
 * @see ../../http/routes/direct-evaluation-routes.worker.test.ts
 */
export async function planDirectEvaluationsOfCriterion(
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
): Promise<PlannedDirectEvaluation[]> {
  try {
    return await planDirectEvaluations(deps, {
      actorId,
      entries: entries.map((entry) => ({ ...entry, evaluationCriterionId })),
    });
  } catch (error) {
    if (error instanceof UsecaseError && PERMISSION_CODES.has(error.code)) {
      throw new UsecaseError(error.code);
    }
    throw error;
  }
}

/**
 * 利用者が確認した項目から、`validationHash`を求める。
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
 * 件ごとに、評価軸を管理できること、額が評価軸の現在の最小単位の倍数であること、評価対象月が直接評価を採用していることを検査する。
 * 誤りがあれば、件ごとの項目のパスで件の順にまとめて投げる。
 */
async function validateEntries(
  { criteria: criterionRepository, monthlySettings, clock }: DirectEvaluationPlanningDependencies,
  actorId: string,
  entries: readonly DirectEvaluationPlanEntry[],
): Promise<void> {
  const criteria = await criterionRepository.findManyForActor(
    [...new Set(entries.map(({ evaluationCriterionId }) => evaluationCriterionId))],
    actorId,
  );
  const managedOf = (entry: DirectEvaluationPlanEntry) => {
    const criterion = criteria.get(entry.evaluationCriterionId);
    return criterion?.manageable === true ? criterion : undefined;
  };
  const pairs = new Map(
    entries
      .filter((entry) => managedOf(entry) !== undefined)
      .map(({ evaluationCriterionId, input }) => {
        const pair = {
          evaluationCriterionId,
          evaluationMonth: evaluationMonthOf(input.evaluationAt),
        };
        return [criterionMonthKeyOf(pair), pair];
      }),
  );
  const states = await monthlySettings.findStates([...pairs.values()]);
  const at = clock();
  const modes = new Map(
    states.map((state) => [criterionMonthKeyOf(state), appliedModeAt(state.versions, at)]),
  );
  const errors = entries.flatMap((entry): UsecaseFieldError[] => {
    const { index, evaluationCriterionId, input } = entry;
    const criterion = managedOf(entry);
    if (criterion === undefined) {
      const isPublic = criteria.get(evaluationCriterionId)?.isPublic === true;
      return [
        isPublic
          ? {
              field: `entries.${index}.evaluationCriterionId`,
              code: "PERMISSION_DENIED",
              message: "Specify an evaluation criterion that you can manage.",
            }
          : {
              field: `entries.${index}.evaluationCriterionId`,
              code: "RESOURCE_NOT_FOUND",
              message: "Specify an existing evaluation criterion that you can view.",
            },
      ];
    }
    const evaluationMonth = evaluationMonthOf(input.evaluationAt);
    return [
      ...(isMultipleOfUnit(input.amount, criterion.minimumUnit)
        ? []
        : [
            {
              field: `entries.${index}.amount`,
              code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT",
              message: "Enter a multiple of the minimum unit.",
            },
          ]),
      ...(modes.get(criterionMonthKeyOf({ evaluationCriterionId, evaluationMonth })) === "DIRECT"
        ? []
        : [
            {
              field: `entries.${index}.evaluationAt`,
              code: "EVALUATION_MODE_NOT_DIRECT",
              message: "The evaluation month does not use direct evaluation.",
            },
          ]),
    ];
  });
  if (errors.length === 0) return;
  const onlyPermission = errors.every(({ code }) => PERMISSION_CODES.has(code));
  throw new UsecaseError(
    onlyPermission ? (errors[0]!.code as UsecaseErrorCode) : "VALIDATION_FAILED",
    { errors },
  );
}

/**
 * 評価軸と評価対象月の組の鍵を作る。
 */
function criterionMonthKeyOf({ evaluationCriterionId, evaluationMonth }: CriterionMonth): string {
  return JSON.stringify([evaluationCriterionId, evaluationMonth]);
}

/**
 * 宛先を、有効な接続先へ作成順に問い合わせて照合し、件の位置ごとの結果を返す。
 */
async function resolveRecipients(
  { connections, gateway }: DirectEvaluationPlanningDependencies,
  entries: readonly DirectEvaluationPlanEntry[],
): Promise<Map<number, RecipientIdentityOutcome>> {
  const resolution = await resolveRecipientIdentities(
    entries.map(({ index, input }) => ({ index, recipient: input.recipient })),
    await connections.listActiveSecrets(),
    (connection) => gateway.openSession(connection),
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
