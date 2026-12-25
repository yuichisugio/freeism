import { takeCommitUnit } from "../../domain/distribution/commit-units";
import type { LedgerPosition } from "../../domain/distribution/correction-closure";
import {
  type CommittedOriginRow,
  planCorrectionRows,
  type PlannedCorrectionRow,
  type PlannedRootCorrection,
} from "../../domain/distribution/correction-plan";
import { traverseDistributionForest } from "../../domain/distribution/distribution-forest";
import { COMMIT_UNIT_RECEIPT_STAGE_LIMIT } from "../../domain/distribution/distribution-limits";
import {
  type DistributionNode,
  type DistributionStage,
  rootNodeOf,
} from "../../domain/distribution/distribution-tree";
import { identityAt } from "../../domain/distribution/attribution";
import {
  compareRecipientKeys,
  parseRecipientKey,
  recipientColumnsOf,
} from "../../domain/distribution/recipient-key";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { fromTicks, toTicks } from "../../domain/money/amount-ticks";
import { planAccountChanges } from "../../domain/points/point-account-plan";
import {
  isDistributionEntryType,
  type LedgerEntryType,
  type NewLedgerEntry,
} from "../../domain/points/point-ledger-entry";
import {
  appliedVersionAt,
  isDirectEvaluationAdopted,
} from "../../domain/substitution/monthly-evaluation-adoption";
import { substitutionRootsOf } from "../../domain/substitution/substitution-roots";
import {
  type DistributionCompletion,
  ledgerReflectionOf,
} from "../distribution/advance-distribution";
import {
  DepthLoader,
  type DepthLoaderDependencies,
} from "../distribution/distribution-depth-loader";
import type {
  CorrectedOrigin,
  CorrectedOriginRow,
  CorrectionTriggerRepository,
} from "../ports/correction-trigger-repository";
import type { D1CallBudget } from "../ports/d1-call-budget";

/**
 * 1つの元取引の訂正が使う、契機の保存先と、設定・重み・パッケージの読み出し先。
 */
export interface AdvanceOriginCorrectionDependencies extends DepthLoaderDependencies {
  corrections: Pick<
    CorrectionTriggerRepository,
    "findCorrectedOrigin" | "findAccountStates" | "commitCorrection"
  >;
}

/**
 * 元取引の全行の読み出し（1回のbatch）の呼び出し回数。
 */
const ORIGIN_READ_CALLS = 1;

/**
 * 1回の確定（口座の読み出しとbatch）の呼び出し回数。
 */
const COMMIT_CALLS = 2;

/**
 * 1回分の確定の、口座の競合での試行の回数。
 */
const COMMIT_ATTEMPTS = 2;

/**
 * 1つの元取引を、訂正の契機の条件で計算し直し、旧結果との差額の行を1回のWorkerの実行の予算の中で確定する。
 * 根の新しい額は、直接評価なら契機の基準時刻までのバージョンで採用中の登録額（採用しなければ0）とする。
 * 代用評価の組なら、契機の基準時刻に適用するバージョンが組の元評価の軸を代用元にする代用評価のとき、元評価の今の額から組の単位で計算し、そうでなければ全員0とする。
 * それ以外の元取引は、根の額を変えない。
 * 森の全体を、元取引の基準時刻の本人設定・パッケージ・分配方式・最小単位と、契機の位置を文脈にした重みと帰属で、毎回最初から計算し直す。
 * 元取引の根はどれも位置が同じため、本人設定と軸ごとの重みは1回だけ読み、深さと根の木をまたいで使い回す。
 * 旧結果との対応は`planCorrectionRows`に任せ、今の契機の行がない対象だけを、根を先に、受取段階が1,000以下の回ごとに確定する。
 * 行は訂正の行（`is_correction = 1`、今の契機）とし、既存の対象には初回行と末尾の行へつなぐ差額、新しい対象には自分を初回行とする行を、差額が0でも書く。
 * 口座へは残高で拒否せずに反映し、負の残高も確定する。
 * 元取引の最後の回のbatchで、契機の掃き出しのカーソルを元取引の位置へ進める。
 * 予算が足りないとき、口座の競合が続くとき、同時の実行が先に同じ行を確定していたとき、本人が未確定として差額を書く対象が読んだ後に受領されていたときは、確定済みの回までで`INCOMPLETE`を返す。
 * 受領された対象は、次の実行で読み直して受領した本人へ差額を書く。
 * 確定の時刻は、`now`と契機の基準時刻の遅い方とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#元の分配時点の条件での再計算
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./advance-origin-correction.worker.test.ts
 */
export async function advanceOriginCorrection(
  deps: AdvanceOriginCorrectionDependencies,
  { originLedgerEntryId, trigger }: { originLedgerEntryId: string; trigger: LedgerPosition },
  budget: D1CallBudget,
  now: number,
): Promise<DistributionCompletion> {
  if (budget.remainingCalls() < ORIGIN_READ_CALLS + COMMIT_CALLS) return "INCOMPLETE";
  const origin = await deps.corrections.findCorrectedOrigin(originLedgerEntryId, trigger);
  const { mode, unitTicks } = origin;
  const roots = newRootsOf(origin, trigger);
  const loader = new DepthLoader(deps, origin, budget, {
    reservedCalls: COMMIT_CALLS,
    // 掃き出しは位置の順に進み、位置が前の未完了の初回の分配を先に待つため、ここでは待たない。
    waitsForEarlierOrigins: false,
    weightContext: trigger,
    // 根の木ごとに深さ0を読むため、根の本人の設定を最初の読み出しでまとめて読む。
    settingsUserIds: roots.flatMap(({ recipientKey }) => {
      const recipient = parseRecipientKey(recipientKey);
      return recipient.type === "USER" ? [recipient.userId] : [];
    }),
  });
  const stages: DistributionStage[] = [];
  for await (const stage of traverseDistributionForest(
    roots.map((root) => ({ nodes: [root], startedDistributors: new Set() })),
    { mode, unitTicks },
    (request) => loader.load(request),
  )) {
    stages.push(stage);
  }
  if (loader.stopped) return "INCOMPLETE";
  const plan = planCorrectionRows(
    { mode, roots, stages },
    { correctionTriggerId: trigger.id, rows: committedRowsOf(origin, trigger) },
  );
  const committer = new CorrectionCommitter(deps, origin, trigger, plan.targetIds, budget, {
    committedAt: Math.max(now, trigger.at),
    loader,
  });
  let pendingRoots = plan.roots;
  let pendingStages = plan.stages;
  for (;;) {
    const rootUnit = pendingRoots.slice(0, COMMIT_UNIT_RECEIPT_STAGE_LIMIT);
    pendingRoots = pendingRoots.slice(COMMIT_UNIT_RECEIPT_STAGE_LIMIT);
    // 分配の行は分配元の根の行より後に確定するため、根を全部入れた回から始める。
    const { rows, rest } =
      pendingRoots.length > 0
        ? { rows: [], rest: pendingStages }
        : takeCommitUnit(pendingStages, rootUnit.length);
    const last = pendingRoots.length === 0 && rest.length === 0;
    if (!(await committer.commit(rootUnit, rows, last))) return "INCOMPLETE";
    if (last) return "COMPLETED";
    pendingStages = rest;
  }
}

// --------------------------------------------------

/**
 * 根の新しい額の節を、受取先キーの順に返す。
 * 受取先キーは、旧結果と同じく契機の文脈の帰属（契機の時刻以前に受領した根は受領した本人）とする。
 */
function newRootsOf(origin: CorrectedOrigin, trigger: LedgerPosition): DistributionNode[] {
  const { entryType, rows, monthVersions, substitutionSource, unitTicks } = origin;
  const applied = appliedVersionAt(monthVersions, trigger.at);
  let roots: DistributionNode[];
  if (entryType === "DIRECT_EVALUATION") {
    const initial = rows.find(({ id }) => id === origin.originLedgerEntryId)!;
    const adopted = isDirectEvaluationAdopted(origin.referenceAt, monthVersions, trigger.at);
    roots = [rootNodeOf(identityOf(initial, trigger), adopted ? initial.deltaTicks : 0n)];
  } else if (entryType === "SUBSTITUTION_EVALUATION") {
    const recalculates =
      applied?.evaluationMode === "SUBSTITUTION" &&
      applied.sourceEvaluationCriterionId === substitutionSource!.evaluationCriterionId;
    // 組を採用しない月では、新しい結果に根を持たず、旧結果の根を全部0へ訂正する。
    roots = recalculates
      ? substitutionRootsOf(
          substitutionSource!.contributions,
          toTicks(applied.coefficient!),
          unitTicks,
        ).map(({ recipientKey, ticks }) => rootNodeOf(recipientKey, ticks))
      : [];
  } else {
    const rootType = rootTypeOf(entryType);
    roots = rows
      .filter((row) => row.id === row.targetLedgerEntryId && row.entryType === rootType)
      .map((initial) =>
        rootNodeOf(
          identityOf(initial, trigger),
          rows
            .filter(
              (row) =>
                row.targetLedgerEntryId === initial.id && row.correctionTriggerId !== trigger.id,
            )
            .reduce((sum, { deltaTicks }) => sum + deltaTicks, 0n),
        ),
      );
  }
  return roots.toSorted((left, right) =>
    compareRecipientKeys(left.recipientKey, right.recipientKey),
  );
}

/**
 * 元取引の全行のうち、根の対象と分配の対象の行を、訂正の計画に渡す行にする。
 * 受取先キーは、対象の初回行の契機の文脈の帰属とする。
 * 譲渡の引き落としの行は、分配の木の外にあるため含めない。
 */
function committedRowsOf(origin: CorrectedOrigin, trigger: LedgerPosition): CommittedOriginRow[] {
  const rootType = rootTypeOf(origin.entryType);
  const initials = new Map(
    origin.rows.filter((row) => row.id === row.targetLedgerEntryId).map((row) => [row.id, row]),
  );
  return origin.rows.flatMap((row): CommittedOriginRow[] => {
    const initial = initials.get(row.targetLedgerEntryId)!;
    const columns = {
      id: row.id,
      targetLedgerEntryId: row.targetLedgerEntryId,
      previousLedgerEntryId: row.previousLedgerEntryId,
      recipientKey: identityOf(initial, trigger),
      deltaTicks: row.deltaTicks,
      correctionTriggerId: row.correctionTriggerId,
      receivedAt: row.receivedAt,
    };
    if (isDistributionEntryType(initial.entryType)) {
      return [
        {
          ...columns,
          parentLedgerEntryId: initial.parentLedgerEntryId!,
          entryType: initial.entryType,
        },
      ];
    }
    return initial.entryType === rootType
      ? [{ ...columns, parentLedgerEntryId: null, entryType: initial.entryType }]
      : [];
  });
}

/**
 * 元取引の初回行の種別から、分配の木の根の対象の種別を返す。
 * 譲渡は受取人への加算の行、評価は元取引と同じ種別の行を根とする。
 */
function rootTypeOf(entryType: LedgerEntryType): LedgerEntryType {
  return entryType === "TRANSFER_DEBIT" ? "TRANSFER_CREDIT" : entryType;
}

/**
 * 対象の初回行の、契機の文脈での帰属を受取先キーにする。
 * 元取引の行は、どれも受取先キーを持つ。
 */
function identityOf(initial: CorrectedOriginRow, trigger: LedgerPosition): string {
  return identityAt({ ...initial, recipientKey: initial.recipientKey! }, trigger.at);
}

/**
 * 1つの元取引の訂正の1回分の行を、ポイント増減履歴・口座・軸と契機のカーソルへ1回のbatchで確定する。
 */
class CorrectionCommitter {
  /**
   * 対象の初回行を、IDから引けるようにしたもの。
   */
  readonly #initials: ReadonlyMap<string, CorrectedOriginRow>;

  /**
   * 根の行に付ける月別設定のバージョン。
   * 代用評価の根は適用したバージョン、採用しない直接評価の根は採用しない理由のバージョンとし、それ以外は付けない。
   */
  readonly #rootVersionId: string | undefined;

  constructor(
    private readonly deps: AdvanceOriginCorrectionDependencies,
    private readonly origin: CorrectedOrigin,
    private readonly trigger: LedgerPosition,
    private readonly targetIds: Map<DistributionNode, string>,
    private readonly budget: D1CallBudget,
    private readonly options: { committedAt: number; loader: DepthLoader },
  ) {
    this.#initials = new Map(
      origin.rows.filter((row) => row.id === row.targetLedgerEntryId).map((row) => [row.id, row]),
    );
    const applied = appliedVersionAt(origin.monthVersions, trigger.at);
    this.#rootVersionId =
      origin.entryType === "SUBSTITUTION_EVALUATION" ||
      (origin.entryType === "DIRECT_EVALUATION" &&
        !isDirectEvaluationAdopted(origin.referenceAt, origin.monthVersions, trigger.at))
        ? applied?.id
        : undefined;
  }

  /**
   * 根と分配の行のIDを並びの順に決め、新しい対象を節の行IDとして登録して確定する。
   * 同じbatchで、その実行で重みを読んだ計算元の軸を記録し、`last`の回では契機のカーソルを進める。
   * 口座の`version`が競合したら、読み直して1回だけ確定し直す。
   * 予算が足りない、競合が続く、同じ行が先に確定していた場合は、確定せずに`false`を返す。
   */
  async commit(
    roots: readonly PlannedRootCorrection[],
    rows: readonly PlannedCorrectionRow[],
    last: boolean,
  ): Promise<boolean> {
    const { corrections } = this.deps;
    const entries = [
      ...roots.map((root) => this.rootEntryOf(root)),
      ...rows.map((row) => this.rowEntryOf(row)),
    ];
    const reflections = entries.flatMap(ledgerReflectionOf);
    for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt += 1) {
      if (this.budget.remainingCalls() < (reflections.length > 0 ? COMMIT_CALLS : 1)) return false;
      const states =
        reflections.length > 0 ? await corrections.findAccountStates(reflections) : new Map();
      const plan = planAccountChanges(states, reflections);
      // 訂正の差額は残高で拒否しないため、金額の桁の上限を超えた場合だけになる。
      if (!plan.ok) throw new Error(`Correction cannot be reflected: ${plan.reason}`);
      const { originLedgerEntryId, referenceAt } = this.origin;
      const outcome = await corrections.commitCorrection({
        triggerId: this.trigger.id,
        committedAt: this.options.committedAt,
        entries,
        accountWrites: plan.writes,
        origin: { originLedgerEntryId, referenceAt },
        weightCriterionIds: this.options.loader.weightCriterionIds,
        cursor: last ? { at: referenceAt, id: originLedgerEntryId } : null,
      });
      if (outcome !== "ACCOUNT_CONFLICT") return outcome === "COMMITTED";
    }
    return false;
  }

  /**
   * 根の対象の訂正の1行を作る。
   * 新しい根（代用評価の組の新しい受取先）は、組の元評価と適用したバージョンを持つ初回行にする。
   */
  private rootEntryOf({
    node,
    recipientKey,
    deltaTicks,
    target,
  }: PlannedRootCorrection): NewLedgerEntry {
    const id = createPrefixedId("ledger");
    if (target !== null) return this.correctionOf(id, deltaTicks, target, this.#rootVersionId);
    this.targetIds.set(node, id);
    return {
      ...this.newTargetOf(id, deltaTicks, recipientKey),
      entryType: rootTypeOf(this.origin.entryType),
      affectsEvaluationTotal: this.origin.affectsEvaluationTotal,
      substitutionSourceLedgerEntryId: this.origin.substitutionSource?.ledgerEntryId,
      monthlyEvaluationSettingVersionId: this.#rootVersionId,
    };
  }

  /**
   * 分配の対象の訂正の1行を作る。
   * 新しい対象は、分配元の対象の初回行を親にし、受取の行なら受け取った節の行IDとして登録する。
   */
  private rowEntryOf(row: PlannedCorrectionRow): NewLedgerEntry {
    const id = createPrefixedId("ledger");
    if (row.target !== null) return this.correctionOf(id, row.deltaTicks, row.target, undefined);
    if (row.child !== null) this.targetIds.set(row.child, id);
    return {
      ...this.newTargetOf(id, row.deltaTicks, row.recipientKey),
      entryType: row.entryType,
      affectsEvaluationTotal:
        this.origin.affectsEvaluationTotal && row.entryType === "DISTRIBUTION_CREDIT",
      parentLedgerEntryId: this.targetIds.get(row.distributor)!,
    };
  }

  /**
   * 既存の対象へ差額を足す行を作る。
   * 種別・反映区分・対象月・親・元評価・受取先キー・本人は、対象の初回行と同じにする。
   */
  private correctionOf(
    id: string,
    deltaTicks: bigint,
    { ledgerEntryId, lastLedgerEntryId }: NonNullable<PlannedRootCorrection["target"]>,
    monthlyEvaluationSettingVersionId: string | undefined,
  ): NewLedgerEntry {
    const initial = this.#initials.get(ledgerEntryId)!;
    return {
      id,
      entryType: initial.entryType,
      isCorrection: true,
      correctionTriggerId: this.trigger.id,
      evaluationCriterionId: this.origin.evaluationCriterionId,
      deltaAmount: fromTicks(deltaTicks),
      affectsEvaluationTotal: initial.affectsEvaluationTotal,
      evaluationMonth: initial.evaluationMonth ?? undefined,
      originLedgerEntryId: this.origin.originLedgerEntryId,
      targetLedgerEntryId: ledgerEntryId,
      previousLedgerEntryId: lastLedgerEntryId,
      parentLedgerEntryId: initial.parentLedgerEntryId ?? undefined,
      substitutionSourceLedgerEntryId: initial.substitutionSourceLedgerEntryId ?? undefined,
      monthlyEvaluationSettingVersionId,
      recipientKey: initial.recipientKey ?? undefined,
      userId: initial.userId ?? undefined,
    };
  }

  /**
   * 訂正で初めて生じる対象の初回行の、種別によらない列を作る。
   * 本人への行は確定の時刻で受領済みにし、本人が未確定の宛先への行は受取先キーから宛先の列を作る。
   */
  private newTargetOf(id: string, deltaTicks: bigint, recipientKey: string) {
    const { evaluationCriterionId, evaluationMonth, originLedgerEntryId } = this.origin;
    return {
      id,
      isCorrection: true,
      correctionTriggerId: this.trigger.id,
      evaluationCriterionId,
      deltaAmount: fromTicks(deltaTicks),
      evaluationMonth,
      originLedgerEntryId,
      targetLedgerEntryId: id,
      recipientKey,
      ...recipientColumnsOf(recipientKey, this.options.committedAt),
    };
  }
}
