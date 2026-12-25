import type { RecipientAllocation } from "../../domain/distribution/calculate-distribution";
import {
  type ClosureAxis,
  comparePositions,
  expandCorrectionClosure,
  type LedgerPosition,
} from "../../domain/distribution/correction-closure";
import { COMMIT_UNIT_RECEIPT_STAGE_LIMIT } from "../../domain/distribution/distribution-limits";
import { recipientColumnsOf } from "../../domain/distribution/recipient-key";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { fromTicks, toTicks } from "../../domain/money/amount-ticks";
import { planAccountChanges } from "../../domain/points/point-account-plan";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";
import { isDirectEvaluationAdopted } from "../../domain/substitution/monthly-evaluation-adoption";
import { isSameMonthlyEvaluationSetting } from "../../domain/substitution/monthly-evaluation-proposal";
import { substitutionRootsOf } from "../../domain/substitution/substitution-roots";
import {
  type DistributionCompletion,
  ledgerReflectionOf,
} from "../distribution/advance-distribution";
import type { DepthLoaderDependencies } from "../distribution/distribution-depth-loader";
import {
  monthlyEvaluationSettingValueOf,
  substitutionInputQueryOf,
} from "../monthly-evaluation-settings/plan-monthly-evaluation-settings";
import type {
  CorrectionTriggerMonthInputs,
  CorrectionTriggerRepository,
  CorrectionTriggerState,
  MonthlyEvaluationOrigin,
  MonthlyEvaluationTriggerState,
  ReceiptTriggerState,
} from "../ports/correction-trigger-repository";
import type { D1CallBudget } from "../ports/d1-call-budget";
import { advanceOriginCorrection } from "./advance-origin-correction";

/**
 * 訂正の契機を進める処理が使う、契機の保存先と、新しい元取引を確定する時刻を取る時計。
 * `dependencies`は、段階1で元取引を計算し直すための、設定・重み・パッケージの読み出し先とする。
 */
export interface AdvanceCorrectionTriggerDependencies {
  dependencies: DepthLoaderDependencies;
  corrections: CorrectionTriggerRepository;
  clock: () => number;
}

/**
 * 契機の状態の読み出しと、付与先・代用元の月の読み出しの呼び出し回数。
 */
const TRIGGER_READ_CALLS = 1;
const MONTH_READ_CALLS = 1;

/**
 * 閉包の1回の読み出しと保存、掃き出しの候補の1回の読み出しの呼び出し回数。
 */
const CLOSURE_READ_CALLS = 1;
const CLOSURE_SAVE_CALLS = 1;
const SWEEP_READ_CALLS = 1;

/**
 * 1回の確定（口座の読み出しとbatch）の呼び出し回数。
 */
const COMMIT_CALLS = 2;

/**
 * 1回分の確定の、口座の競合と位置の逆転での試行の回数。
 */
const COMMIT_ATTEMPTS = 2;

/**
 * 1件の元評価から作る代用評価の組のうち、まだ確定していない根。
 * `originLedgerEntryId`は、回をまたいで作る組の確定済みの最初の根とし、まだ1つも確定していなければ`null`とする。
 * `roots`は、受取先キーの順に並べる。
 */
interface PlannedSubstitutionGroup {
  sourceLedgerEntryId: string;
  originLedgerEntryId: string | null;
  roots: RecipientAllocation[];
}

/**
 * 訂正の契機を、1回のWorkerの実行の予算の中で進める。
 * 受領の契機は段階1だけを持ち、`advanceReceiptTrigger`で進める。
 * 段階1（既存の位置の訂正）を先に終え、代用評価のバージョンの契機では段階2として、組のない元評価の代用評価の組を作る。
 * 段階1は、設定を変える契機に訂正の対象があるときだけ持ち、対象がなければ最初の確定で段階1を終えたことにする。
 * 段階1は、最初の実行で閉包を計算して保存し、位置が前の契機の段階1が残る間は待ち、残らなければ掃き出しで位置の順に元取引を訂正する。
 * 掃き出しで候補がなくなったら、段階2の最初の確定で段階1を終えた時刻を付ける。
 * 段階2の元評価は、契機の基準時刻に代用元の月で採用中のものを`(createdAt, id)`の順に使い、組の根は付与先の今の最小単位で計算する。
 * 組の行は、0・負の根も含めて最初の根を元取引にし、新しい組には続きの行と代用元の軸の記録を同じbatchで作る。
 * 新しい組の位置は確定の時点のどの契機よりも後になるため、位置を問わずほかの契機の段階1が代用元の軸を変え得る間と、代用元の月の契機が未完了の間は新しい組を作らない。
 * 元評価の初回の分配が残れば、その元評価の前の組まで作って待つ。
 * 1回の確定は最大1,000根とし、根の多い組は回をまたいで作り、作り途中の組の元取引を契機に保存して組の分配を待たせる。
 * 作り途中の組は待たずに作り終え、作り途中でない組がある元評価には根を足さない。
 * 全部の組を作った回に契機を完了にし、結果に続きも未完了の契機もなければ結果も完了にする。
 * 予算が足りないとき、待つとき、確定できなかったときは、確定済みの回までで`INCOMPLETE`を返し、完了した契機は`COMPLETED`を返す。
 * 単位を読む時点は`now`、組を確定する時刻は確定の直前に取った時刻と契機の基準時刻の遅い方とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./advance-correction-trigger.worker.test.ts
 * @see ./advance-origin-correction.worker.test.ts
 */
export async function advanceCorrectionTrigger(
  deps: AdvanceCorrectionTriggerDependencies,
  triggerId: string,
  budget: D1CallBudget,
  now: number,
): Promise<DistributionCompletion> {
  if (budget.remainingCalls() < TRIGGER_READ_CALLS + MONTH_READ_CALLS + COMMIT_CALLS) {
    return "INCOMPLETE";
  }
  const trigger = await deps.corrections.findTrigger(triggerId, now);
  if (trigger === null) return "COMPLETED";
  if (trigger.kind === "RECEIPT") return advanceReceiptTrigger(deps, trigger, budget, now);
  const { version } = trigger;
  const input =
    version.evaluationMode === "SUBSTITUTION"
      ? substitutionInputQueryOf(
          {
            evaluationCriterionId: version.sourceEvaluationCriterionId!,
            evaluationMonth: version.evaluationMonth,
          },
          trigger.sourceVersions,
          trigger.referenceAt,
        )
      : null;
  const inputs = await deps.corrections.findMonthInputs(trigger, input);
  const committer = new TriggerCommitter(deps, trigger, budget);
  if (!trigger.correctionsCompleted) {
    const targets = correctionTargetsOf(trigger, inputs.origins);
    // 種は、付与先の軸を最初の訂正の対象の位置から変わり得るものとする。
    if (
      targets.length > 0 &&
      (await advanceCorrections(
        deps,
        trigger,
        [{ evaluationCriterionId: version.evaluationCriterionId, from: positionOf(targets[0]!) }],
        targets,
        budget,
        now,
      )) === "INCOMPLETE"
    ) {
      return "INCOMPLETE";
    }
  }

  const { groups, waiting } =
    input === null ? { groups: [], waiting: false } : plannedGroupsOf(trigger, inputs);
  let queue = groups;
  for (;;) {
    const { unit, rest } = takeRootUnit(queue);
    const completes = rest.length === 0 && !waiting;
    // 待つ回でも、段階1を終えたことは記録し、後の契機を待たせない。
    if (unit.length === 0 && !completes && committer.correctionsFinished) return "INCOMPLETE";
    // 最後の組の残りの根を次の回へ回すなら、その組は作り途中として残る。
    const splitGroup =
      rest[0] !== undefined && rest[0].sourceLedgerEntryId === unit.at(-1)?.sourceLedgerEntryId;
    const origins = await committer.commit(unit, completes, splitGroup);
    if (origins === null) return "INCOMPLETE";
    if (completes) return "COMPLETED";
    if (rest.length === 0) return "INCOMPLETE";
    queue = rest.map((group) => ({
      ...group,
      originLedgerEntryId:
        group.originLedgerEntryId ?? origins.get(group.sourceLedgerEntryId) ?? null,
    }));
  }
}

// --------------------------------------------------

/**
 * 受領の契機を、段階1だけで進める。
 * 閉包の種は、受領した対象の軸ごとの最初の元取引の位置とする。
 * 掃き出しは、閉包の汚れた元取引に加え、受領した対象の元取引などの受領の候補を、契機の文脈（受領した宛先は本人）で訂正する。
 * 候補がなくなったら、段階1と契機の完了の時刻を付け、結果に続きも未完了の契機もなければ結果も完了にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#帰属統合と訂正対象
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ./advance-receipt-trigger.worker.test.ts
 */
async function advanceReceiptTrigger(
  deps: AdvanceCorrectionTriggerDependencies,
  trigger: ReceiptTriggerState,
  budget: D1CallBudget,
  now: number,
): Promise<DistributionCompletion> {
  if ((await advanceCorrections(deps, trigger, trigger.seeds, [], budget, now)) === "INCOMPLETE") {
    return "INCOMPLETE";
  }
  if (budget.remainingCalls() < 1) return "INCOMPLETE";
  const outcome = await deps.corrections.commit({
    trigger,
    committedAt: Math.max(deps.clock(), trigger.referenceAt),
    entries: [],
    accountWrites: [],
    newOriginLedgerEntryIds: [],
    sourceEvaluationCriterionId: null,
    pendingGroupOriginLedgerEntryId: null,
    finishesCorrections: true,
    completes: true,
  });
  return outcome === "COMMITTED" ? "COMPLETED" : "INCOMPLETE";
}

/**
 * 契機の段階1の訂正の対象を、位置の順に返す。
 * 設定を変えない再計算は既存の結果を変えないため、対象を持たない。
 * 設定を変える契機は、位置が契機より前の元取引のうち、前の設定で採用中の直接評価と、代用元の軸が前の代用元か新しい代用元と同じ組を対象とする。
 * 新しい代用元と同じ組は、代用元を戻したときに旧い組を計算し直すために含める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
function correctionTargetsOf(
  { id, version, targetVersions, referenceAt }: MonthlyEvaluationTriggerState,
  origins: readonly MonthlyEvaluationOrigin[],
): MonthlyEvaluationOrigin[] {
  const previousVersions = targetVersions.filter(
    ({ effectiveAt }) => effectiveAt < version.effectiveAt,
  );
  const previous = previousVersions.at(-1) ?? null;
  if (
    isSameMonthlyEvaluationSetting(
      previous === null ? null : monthlyEvaluationSettingValueOf(previous),
      monthlyEvaluationSettingValueOf(version),
    )
  ) {
    return [];
  }
  const sources = new Set([
    previous?.sourceEvaluationCriterionId,
    version.sourceEvaluationCriterionId,
  ]);
  const position = { at: referenceAt, id };
  return origins.filter(
    (origin) =>
      comparePositions(positionOf(origin), position) < 0 &&
      (origin.entryType === "DIRECT_EVALUATION"
        ? isDirectEvaluationAdopted(origin.createdAt, previousVersions, referenceAt)
        : origin.substitutionSourceCriterionId !== null &&
          sources.has(origin.substitutionSourceCriterionId)),
  );
}

/**
 * 契機の段階1を、閉包の計算と掃き出しで進める。
 * 閉包は種`seeds`から広げ、位置が前の契機の段階1が残る間も計算して保存し、後の初回の分配が閉包の外の軸で待たずに進めるようにする。
 * 掃き出しは、カーソルより後で契機より前の候補（訂正の対象・未完了の初回の分配・汚れた元取引、受領の契機では受領の候補）を位置の順に1つずつ取る。
 * 未完了の初回の分配に来たら待ち、訂正の対象か汚れた元取引なら`advanceOriginCorrection`で訂正し、元取引の最後の回でカーソルを進める。
 * 候補がなくなったら`COMPLETED`、待つ・予算が足りない・確定できないときは`INCOMPLETE`を返す。
 * 訂正の対象は位置の順に並んでいるため、次の対象の位置までだけを候補の読み出しで探す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ./advance-origin-correction.worker.test.ts
 */
async function advanceCorrections(
  deps: AdvanceCorrectionTriggerDependencies,
  trigger: CorrectionTriggerState,
  seeds: readonly ClosureAxis[],
  targets: readonly MonthlyEvaluationOrigin[],
  budget: D1CallBudget,
  now: number,
): Promise<DistributionCompletion> {
  const position = { at: trigger.referenceAt, id: trigger.id };
  const closure = trigger.closure ?? (await closureOf(deps, trigger, seeds, budget));
  const receipt =
    trigger.kind === "RECEIPT"
      ? { receiptLedgerEntryId: trigger.receiptLedgerEntryId, seeds: trigger.seeds }
      : null;
  // 段階1は契機の位置の順に直列に進めるため、位置が前の契機の段階1が残る間は待つ。
  if (trigger.waits.earlierCorrections || closure === null) return "INCOMPLETE";
  let cursor = trigger.sweepCursor;
  for (;;) {
    const nextTarget = targets
      .map(positionOf)
      .find((target) => cursor === null || comparePositions(target, cursor) > 0);
    if (budget.remainingCalls() < SWEEP_READ_CALLS) return "INCOMPLETE";
    const candidate =
      (await deps.corrections.findSweepCandidate({
        triggerId: trigger.id,
        cursor,
        until: nextTarget ?? position,
        closure,
        receipt,
      })) ?? (nextTarget === undefined ? null : { position: nextTarget, waits: false });
    if (candidate === null) return "COMPLETED";
    if (candidate.waits) return "INCOMPLETE";
    const completion = await advanceOriginCorrection(
      { ...deps.dependencies, corrections: deps.corrections },
      { originLedgerEntryId: candidate.position.id, trigger: position },
      budget,
      now,
    );
    if (completion === "INCOMPLETE") return "INCOMPLETE";
    cursor = candidate.position;
  }
}

/**
 * 契機の閉包を、`ledger_origin_axis`と未完了の初回の分配から、変わらなくなるまで広げて保存する。
 * 種`seeds`に、位置が前で段階1が未完了の契機の閉包を足して広げる。
 * その契機の閉包が未計算なら、和が決まらないため計算せずに`null`を返す。
 * 予算が足りなくなったときも保存せずに`null`を返し、次の実行で計算し直す。
 * 軸が1つもなければ（累計評価額へ反映しない対象だけの受領）、広げずに空の閉包を保存する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
async function closureOf(
  { corrections }: AdvanceCorrectionTriggerDependencies,
  trigger: CorrectionTriggerState,
  seeds: readonly ClosureAxis[],
  budget: D1CallBudget,
): Promise<ClosureAxis[] | null> {
  if (trigger.earlierClosures.some((closure) => closure === null)) return null;
  const position = { at: trigger.referenceAt, id: trigger.id };
  let closure = expandCorrectionClosure(
    [...seeds, ...trigger.earlierClosures.flatMap((earlier) => earlier!)],
    [],
  );
  while (closure.length > 0) {
    if (budget.remainingCalls() < CLOSURE_READ_CALLS + CLOSURE_SAVE_CALLS) return null;
    const expanded = expandCorrectionClosure(
      closure,
      await corrections.findClosureDependencies(position, closure),
    );
    if (JSON.stringify(expanded) === JSON.stringify(closure)) break;
    closure = expanded;
  }
  await corrections.saveClosure(trigger.id, closure);
  return closure;
}

/**
 * 元取引の位置を返す。
 */
function positionOf({ createdAt, ledgerEntryId }: MonthlyEvaluationOrigin): LedgerPosition {
  return { at: createdAt, id: ledgerEntryId };
}

/**
 * 段階2で作る組を、元評価の`(createdAt, id)`の順に返す。
 * 組がある元評価は、この契機の作り途中の組だけを、確定済みの根を除いて続ける。
 * 作り終えた組は、元評価の受取先が後で増えても、その差を直す契機の掃き出しに任せて根を足さない。
 * ほかの契機の段階1が代用元の軸を変え得る間と、代用元の月の契機が未完了の間は、作り途中の組までを返し、`waiting`を`true`にする。
 * 初回の分配が残る元評価に来たら、その前の組までを返し、`waiting`を`true`にする。
 */
function plannedGroupsOf(
  {
    version,
    targetUnitTicks,
    waits,
    pendingGroupOriginLedgerEntryId,
  }: MonthlyEvaluationTriggerState,
  { origins, ownGroupRootKeys, evaluations, pendingSourceOriginIds }: CorrectionTriggerMonthInputs,
): { groups: PlannedSubstitutionGroup[]; waiting: boolean } {
  const sourceSettled = !waits.sourceCorrections && !waits.sourceTrigger;
  const groupOrigins = new Map(
    origins.flatMap((origin) =>
      origin.substitutionSourceLedgerEntryId === null
        ? []
        : [[origin.substitutionSourceLedgerEntryId, origin] as const],
    ),
  );
  const coefficientTicks = toTicks(version.coefficient!);
  const groups: PlannedSubstitutionGroup[] = [];
  for (const { ledgerEntryId, contributions } of evaluations) {
    const origin = groupOrigins.get(ledgerEntryId);
    if (origin !== undefined && origin.ledgerEntryId !== pendingGroupOriginLedgerEntryId) continue;
    if (origin === undefined && !sourceSettled) return { groups, waiting: true };
    const committedKeys = ownGroupRootKeys.get(ledgerEntryId);
    const roots = substitutionRootsOf(contributions, coefficientTicks, targetUnitTicks).filter(
      ({ recipientKey }) => committedKeys?.has(recipientKey) !== true,
    );
    if (roots.length === 0) continue;
    if (pendingSourceOriginIds.has(ledgerEntryId)) return { groups, waiting: true };
    groups.push({
      sourceLedgerEntryId: ledgerEntryId,
      originLedgerEntryId: origin?.ledgerEntryId ?? null,
      roots,
    });
  }
  return { groups, waiting: false };
}

/**
 * 組の並びから、1回で確定する根を先頭から最大1,000根まで切り出す。
 * 上限を超える組は、上限までの根を今回に入れ、残りの根を次の回の先頭にする。
 */
function takeRootUnit(groups: readonly PlannedSubstitutionGroup[]): {
  unit: PlannedSubstitutionGroup[];
  rest: PlannedSubstitutionGroup[];
} {
  const unit: PlannedSubstitutionGroup[] = [];
  let rootCount = 0;
  for (const [index, group] of groups.entries()) {
    const room = COMMIT_UNIT_RECEIPT_STAGE_LIMIT - rootCount;
    if (group.roots.length <= room) {
      unit.push(group);
      rootCount += group.roots.length;
      continue;
    }
    if (room === 0) return { unit, rest: groups.slice(index) };
    return {
      unit: [...unit, { ...group, roots: group.roots.slice(0, room) }],
      rest: [{ ...group, roots: group.roots.slice(room) }, ...groups.slice(index + 1)],
    };
  }
  return { unit, rest: [] };
}

/**
 * 契機の1回分の根を、ポイント増減履歴・口座・続き・軸と契機の進み具合の1回のbatchで確定する。
 */
class TriggerCommitter {
  /**
   * 段階1を終えたことを記録済みか。
   * 段階1の対象がない契機は、最初の確定で記録する。
   */
  correctionsFinished: boolean;

  constructor(
    private readonly deps: AdvanceCorrectionTriggerDependencies,
    private readonly trigger: MonthlyEvaluationTriggerState,
    private readonly budget: D1CallBudget,
  ) {
    this.correctionsFinished = trigger.correctionsCompleted;
  }

  /**
   * 組の根の行IDを根の順に決め、まだ根のない組は最初の根を元取引にして確定する。
   * `splitGroup`の回は、最後の組の残りの根を次の回へ回すため、その組の元取引を作り途中の組として保存する。
   * 確定した回の、新しい組の元評価から最初の根の行IDへの対応を返す。
   * 口座の`version`の競合と位置の逆転では、時刻とIDを取り直して1回だけ確定し直す。
   * 予算が足りない、競合や逆転が続く、代用元の軸を変え得る契機ができていた、同じ組の根が先に確定していた場合は、確定せずに`null`を返す。
   */
  async commit(
    unit: readonly PlannedSubstitutionGroup[],
    completes: boolean,
    splitGroup: boolean,
  ): Promise<Map<string, string> | null> {
    const { corrections, clock } = this.deps;
    for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt += 1) {
      const committedAt = Math.max(clock(), this.trigger.referenceAt);
      const origins = new Map<string, string>();
      const entries = unit.flatMap((group) =>
        group.roots.map((root) => {
          const id = createPrefixedId("ledger");
          const originLedgerEntryId =
            group.originLedgerEntryId ?? origins.get(group.sourceLedgerEntryId) ?? id;
          origins.set(group.sourceLedgerEntryId, originLedgerEntryId);
          return this.entryOf(
            id,
            originLedgerEntryId,
            group.sourceLedgerEntryId,
            root,
            committedAt,
          );
        }),
      );
      const reflections = entries.flatMap(ledgerReflectionOf);
      if (this.budget.remainingCalls() < (reflections.length > 0 ? COMMIT_CALLS : 1)) return null;
      const states =
        reflections.length > 0 ? await corrections.findAccountStates(reflections) : new Map();
      const plan = planAccountChanges(states, reflections);
      // 代用評価は残高で拒否しないため、金額の桁の上限を超えた場合だけになる。
      if (!plan.ok) throw new Error(`Substitution cannot be reflected: ${plan.reason}`);
      const outcome = await corrections.commit({
        trigger: this.trigger,
        committedAt,
        entries,
        accountWrites: plan.writes,
        newOriginLedgerEntryIds: unit.flatMap((group) =>
          group.originLedgerEntryId === null ? [origins.get(group.sourceLedgerEntryId)!] : [],
        ),
        sourceEvaluationCriterionId: this.trigger.version.sourceEvaluationCriterionId,
        pendingGroupOriginLedgerEntryId: splitGroup
          ? origins.get(unit.at(-1)!.sourceLedgerEntryId)!
          : null,
        finishesCorrections: !this.correctionsFinished,
        completes,
      });
      if (outcome === "COMMITTED") {
        this.correctionsFinished = true;
        return origins;
      }
      if (outcome === "DUPLICATE_ROWS" || outcome === "SOURCE_CHANGING") return null;
    }
    return null;
  }

  /**
   * 代用評価の根の1行を作る。
   * 操作者・通信ID・評価日時は持たず、適用したバージョンから読む。
   * 本人への根は確定の時刻で受領済みにし、本人が未確定の宛先への根は受取先キーから宛先の列を作る。
   */
  private entryOf(
    id: string,
    originLedgerEntryId: string,
    substitutionSourceLedgerEntryId: string,
    { recipientKey, ticks }: RecipientAllocation,
    committedAt: number,
  ): NewLedgerEntry {
    const { version } = this.trigger;
    return {
      id,
      entryType: "SUBSTITUTION_EVALUATION",
      evaluationCriterionId: version.evaluationCriterionId,
      deltaAmount: fromTicks(ticks),
      affectsEvaluationTotal: true,
      evaluationMonth: version.evaluationMonth,
      originLedgerEntryId,
      targetLedgerEntryId: id,
      substitutionSourceLedgerEntryId,
      monthlyEvaluationSettingVersionId: version.id,
      recipientKey,
      ...recipientColumnsOf(recipientKey, committedAt),
    };
  }
}
