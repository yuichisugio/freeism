import { compareRecipientKeys } from "../distribution/recipient-key";
import { isWithinAmountDigits } from "../money/amount";
import { fromTicks } from "../money/amount-ticks";
import type { MonthlyEvaluationMode } from "../monthly-evaluation-settings/monthly-evaluation-setting";
import {
  isDirectEvaluationAdopted,
  type MonthlyEvaluationVersionTiming,
} from "./monthly-evaluation-adoption";
import { type SubstitutionContribution, substitutionRootsOf } from "./substitution-roots";

/**
 * 月別設定の方式・代用元・係数。
 * 係数は、金額と同じく0.0001を1とするticksとする。
 */
export interface MonthlyEvaluationSettingValue {
  evaluationMode: MonthlyEvaluationMode;
  sourceEvaluationCriterionId: string | null;
  coefficientTicks: bigint | null;
}

/**
 * 付与先の軸・評価対象月の、評価結果（根）の増減対象の1件。
 * `recipientKey`は、本人が決まっていれば`USER:{userId}`、決まっていなければ受取先キーとする。
 * `currentTicks`は、初回額と訂正差額の合計とする。
 * 代用評価の根は、元評価`substitutionSourceLedgerEntryId`とその軸`substitutionSourceCriterionId`を持つ。
 * `unitTicks`は、根の元取引の基準時刻で適用する付与先の最小単位とする。
 */
export interface MonthlyEvaluationRoot {
  entryType: "DIRECT_EVALUATION" | "SUBSTITUTION_EVALUATION";
  createdAt: number;
  recipientKey: string;
  currentTicks: bigint;
  substitutionSourceLedgerEntryId: string | null;
  substitutionSourceCriterionId: string | null;
  unitTicks: bigint;
}

/**
 * 代用元の月で採用中の元評価1件と、その元評価から各受取先が受けた額。
 */
export interface SubstitutionSourceEvaluation {
  ledgerEntryId: string;
  contributions: readonly SubstitutionContribution[];
}

/**
 * 1つの月の試算の入力。
 * `current`は最新の月別設定のバージョン（なければ`null`）、`versions`はその月の全バージョンの適用開始時刻とする。
 * `inputs`は、提案が代用評価のとき、代用元の月で採用中の元評価を`(createdAt, id)`の順に並べたものとする。
 * `currentUnitTicks`は、新しい組に使う付与先の今の最小単位とする。
 * `at`は、直接評価の採用を判定する時点とする。
 */
export interface MonthlyEvaluationProposalInput {
  current: MonthlyEvaluationSettingValue | null;
  versions: readonly MonthlyEvaluationVersionTiming[];
  proposal: MonthlyEvaluationSettingValue;
  roots: readonly MonthlyEvaluationRoot[];
  inputs: readonly SubstitutionSourceEvaluation[];
  currentUnitTicks: bigint;
  at: number;
}

/**
 * 1つの受取先の、評価結果の現在額と試算後の額。
 */
export interface MonthlyEvaluationResultChange {
  recipientKey: string;
  currentTicks: bigint;
  newTicks: bigint;
}

/**
 * 1つの月の評価結果（根）を、受取先ごとに現在額と試算後の額で返す。
 * 現在額は今の設定で採用中の根とし、直接評価は代用評価への切替より後に登録したもの、代用評価は今の代用元の組とする。
 * 提案が直接評価なら、今が直接評価のときは変えず、代用評価のときは全員0とする。
 * 提案が代用評価なら、設定を変えない再計算では既存の組を変えずに組のない元評価だけを今の単位で計算する。
 * 設定を変える場合は、代用元の元評価ごとに、既存の組があれば組の単位、なければ今の単位で計算し、今の代用元の組は0とする。
 * 受取先は受取先キーの順に並べ、`withinAmountDigits`は根と受取先ごとの額・増減額が金額の桁に収まるかとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ./monthly-evaluation-proposal.test.ts
 */
export function proposeMonthlyEvaluationResults(input: MonthlyEvaluationProposalInput): {
  changes: MonthlyEvaluationResultChange[];
  withinAmountDigits: boolean;
} {
  const adopted = adoptedRootsOf(input);
  const proposedRoots = proposedRootsOf(input, adopted);
  const totals = new Map<string, { currentTicks: bigint; newTicks: bigint }>();
  const totalOf = (recipientKey: string) => {
    const total = totals.get(recipientKey) ?? { currentTicks: 0n, newTicks: 0n };
    totals.set(recipientKey, total);
    return total;
  };
  for (const { recipientKey, currentTicks } of adopted) {
    totalOf(recipientKey).currentTicks += currentTicks;
  }
  for (const { recipientKey, ticks } of proposedRoots) totalOf(recipientKey).newTicks += ticks;
  const changes = [...totals]
    .toSorted(([left], [right]) => compareRecipientKeys(left, right))
    .map(([recipientKey, total]) => ({ recipientKey, ...total }));
  const amounts = [
    ...proposedRoots.map(({ ticks }) => ticks),
    ...changes.flatMap(({ currentTicks, newTicks }) => [newTicks, newTicks - currentTicks]),
  ];
  return {
    changes,
    withinAmountDigits: amounts.every((ticks) => isWithinAmountDigits(fromTicks(ticks))),
  };
}

/**
 * 2つの設定が、方式・代用元・係数とも同じかを判定する。
 * 同じなら、その確定は設定を変えない再計算とする。
 */
export function isSameMonthlyEvaluationSetting(
  left: MonthlyEvaluationSettingValue | null,
  right: MonthlyEvaluationSettingValue,
): boolean {
  const base = left ?? {
    evaluationMode: "DIRECT",
    sourceEvaluationCriterionId: null,
    coefficientTicks: null,
  };
  return (
    base.evaluationMode === right.evaluationMode &&
    base.sourceEvaluationCriterionId === right.sourceEvaluationCriterionId &&
    base.coefficientTicks === right.coefficientTicks
  );
}

// --------------------------------------------------

/**
 * 今の設定で採用中の根を返す。
 */
function adoptedRootsOf({
  current,
  versions,
  roots,
  at,
}: MonthlyEvaluationProposalInput): MonthlyEvaluationRoot[] {
  if (current?.evaluationMode === "SUBSTITUTION") {
    return roots.filter(
      (root) =>
        root.entryType === "SUBSTITUTION_EVALUATION" &&
        root.substitutionSourceCriterionId === current.sourceEvaluationCriterionId,
    );
  }
  return roots.filter(
    (root) =>
      root.entryType === "DIRECT_EVALUATION" &&
      isDirectEvaluationAdopted(root.createdAt, versions, at),
  );
}

/**
 * 提案の設定で確定する根を返す。
 */
function proposedRootsOf(
  input: MonthlyEvaluationProposalInput,
  adopted: readonly MonthlyEvaluationRoot[],
): { recipientKey: string; ticks: bigint }[] {
  const { current, proposal, roots, inputs, currentUnitTicks } = input;
  const keep = adopted.map(({ recipientKey, currentTicks }) => ({
    recipientKey,
    ticks: currentTicks,
  }));
  if (proposal.evaluationMode === "DIRECT") {
    return current?.evaluationMode === "SUBSTITUTION" ? [] : keep;
  }
  const unitOfGroup = new Map(
    roots.flatMap(({ entryType, substitutionSourceLedgerEntryId, unitTicks }) =>
      entryType === "SUBSTITUTION_EVALUATION" && substitutionSourceLedgerEntryId !== null
        ? [[substitutionSourceLedgerEntryId, unitTicks] as const]
        : [],
    ),
  );
  const coefficientTicks = proposal.coefficientTicks!;
  if (isSameMonthlyEvaluationSetting(current, proposal)) {
    const keptGroups = new Set(adopted.map((root) => root.substitutionSourceLedgerEntryId));
    return [
      ...keep,
      ...inputs
        .filter(({ ledgerEntryId }) => !keptGroups.has(ledgerEntryId))
        .flatMap(({ contributions }) =>
          substitutionRootsOf(contributions, coefficientTicks, currentUnitTicks),
        ),
    ];
  }
  return inputs.flatMap(({ ledgerEntryId, contributions }) =>
    substitutionRootsOf(
      contributions,
      coefficientTicks,
      unitOfGroup.get(ledgerEntryId) ?? currentUnitTicks,
    ),
  );
}
