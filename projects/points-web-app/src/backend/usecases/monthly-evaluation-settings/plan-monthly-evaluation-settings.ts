import type BigNumber from "bignumber.js";

import { isUserRecipientKey, parseRecipientKey } from "../../domain/distribution/recipient-key";
import type { EvaluationCriterion } from "../../domain/evaluation-criteria/evaluation-criterion";
import { formatAmount } from "../../domain/money/amount";
import { formatTicks, toTicks } from "../../domain/money/amount-ticks";
import {
  describeSubstitutionSource,
  type MonthlyEvaluationMode,
  type SubstitutionSourceView,
} from "../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import type { RecipientInput } from "../../domain/recipients/recipient-input";
import { monthlyConfirmationHashOf } from "../../domain/substitution/monthly-confirmation-hash";
import {
  appliedVersionAt,
  directAdoptionStartOf,
} from "../../domain/substitution/monthly-evaluation-adoption";
import {
  type MonthlyEvaluationResultChange,
  type MonthlyEvaluationSettingValue,
  proposeMonthlyEvaluationResults,
} from "../../domain/substitution/monthly-evaluation-proposal";
import { findSubstitutionCycle } from "../../domain/substitution/substitution-cycle";
import {
  type EvaluationCriterionManagementDependencies,
  findManagedEvaluationCriterion,
} from "../evaluation-criteria/find-managed-evaluation-criterion";
import type {
  CriterionMonth,
  MonthlyEvaluationSettingRepository,
  MonthlyEvaluationSettingSnapshot,
  MonthlyEvaluationSettingState,
  MonthlyEvaluationSettingVersion,
  SubstitutionInputQuery,
} from "../ports/monthly-evaluation-setting-repository";
import { UsecaseError, type UsecaseFieldError } from "../usecase-error";

/**
 * 試算・確定の要求の1か月。
 * `DIRECT`では代用元と係数を持たず、`SUBSTITUTION`では係数を必ず持つ。
 * `SUBSTITUTION`で代用元を省略した月は、今の代用元のままとする。
 * `expectedVersion`は、新規の設定では`null`とする。
 */
export type MonthlyEvaluationSettingInput = {
  evaluationMonth: string;
  expectedVersion: number | null;
} & (
  | { evaluationMode: "DIRECT" }
  | { evaluationMode: "SUBSTITUTION"; sourceEvaluationCriterionId?: string; coefficient: BigNumber }
);

/**
 * 代用元を決めた1か月。
 * `DIRECT`では代用元と係数を持たず、`SUBSTITUTION`では必ず持つ。
 */
export type MonthlyEvaluationSettingItem = {
  evaluationMonth: string;
  expectedVersion: number | null;
} & (
  | { evaluationMode: "DIRECT" }
  | { evaluationMode: "SUBSTITUTION"; sourceEvaluationCriterionId: string; coefficient: BigNumber }
);

/**
 * 1か月と、要求の`items`での0から始まる位置。
 */
export interface IndexedMonthlyEvaluationSettingItem<
  Item extends MonthlyEvaluationSettingInput = MonthlyEvaluationSettingItem,
> {
  index: number;
  item: Item;
}

/**
 * 月の設定の表示。
 */
export interface MonthlyEvaluationSettingValueView {
  evaluationMode: MonthlyEvaluationMode;
  sourceEvaluationCriterion: SubstitutionSourceView | null;
  coefficient: string | null;
}

/**
 * 試算の月ごとの項目。
 * 確定の検証値の対象になるため、閲覧者に見せる形のまま持つ。
 */
export interface MonthlyEvaluationPreviewMonth {
  evaluationMonth: string;
  current: (MonthlyEvaluationSettingValueView & { version: number }) | null;
  proposed: MonthlyEvaluationSettingValueView;
  summary: {
    recipientCount: number;
    unclaimedCount: number;
    positiveTotal: string;
    negativeTotal: string;
  };
}

/**
 * 試算の受取先ごとの増減。
 * 本人が決まっていない受取先は、受取先キーから戻した宛先を持つ。
 */
export interface MonthlyEvaluationPreviewChange {
  evaluationMonth: string;
  recipientUserId: string | null;
  recipient: RecipientInput | null;
  currentAmount: string;
  newAmount: string;
  deltaAmount: string;
  receiptStatus: "RECEIVED" | "UNCLAIMED";
}

/**
 * 計画した1か月。
 * `item`は、省略した代用元を今の代用元で補った1か月とする。
 * `latestVersion`は今の最新のバージョン、`needsTrigger`は確定で訂正の契機を作るかとする。
 * 契機は、提案が代用評価の月（設定を変えない再計算も新しい元評価の組を作るため）と、代用評価から直接評価へ戻す月で作る。
 */
export interface PlannedMonthlyEvaluationSetting extends IndexedMonthlyEvaluationSettingItem {
  latestVersion: MonthlyEvaluationSettingVersion | null;
  needsTrigger: boolean;
  month: MonthlyEvaluationPreviewMonth;
  changes: MonthlyEvaluationPreviewChange[];
  confirmationHash: string;
}

/**
 * 試算と確定で共通の計画が使う、評価軸・管理権限・月別設定の読み出し先と時計。
 */
export interface MonthlyEvaluationSettingPlanningDependencies extends EvaluationCriterionManagementDependencies {
  monthlySettings: Pick<
    MonthlyEvaluationSettingRepository,
    "findStates" | "findSnapshot" | "findMonthResults"
  >;
  clock: () => number;
}

/**
 * 計画のD1の呼び出し回数の上限。
 * 評価軸・管理権限・月別設定の状態・評価結果の読み出しを1回ずつとし、代用元を省略した月があれば付与先の月の状態の読み出しを1回足す。
 */
export const PLANNING_D1_CALLS = 5;

/**
 * 月別設定の各月を検証し、評価結果の現在額と試算後の額から、月ごとの確認内容と検証値を求める。
 * 月は`evaluationMonth`の古い順に返す。
 * 管理できない操作者は、非公開の軸なら`RESOURCE_NOT_FOUND`、公開の軸なら`PERMISSION_DENIED`とする。
 * 代用評価で代用元を省略した月は今の代用元で補い、今の設定が代用評価でなければ`VALIDATION_FAILED`とする。
 * 新しく選べない代用元・循環・金額の桁の超過は、月ごとの項目のパスでまとめて`VALIDATION_FAILED`とする。
 * `version`の競合、その月か、その月を代用元にする月の未完了の契機、代用評価の代用元の月の未完了の契機は、該当する月を`evaluationMonths`に入れて409とする。
 * `idempotencyKey`を渡すと、同じ操作者・キーで確定したバージョンも返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価代用のapi
 * @see ../../http/routes/monthly-evaluation-setting-routes.worker.test.ts
 */
export async function planMonthlyEvaluationSettings(
  deps: MonthlyEvaluationSettingPlanningDependencies,
  {
    actorId,
    evaluationCriterionId,
    items,
    idempotencyKey,
  }: {
    actorId: string;
    evaluationCriterionId: string;
    items: readonly IndexedMonthlyEvaluationSettingItem<MonthlyEvaluationSettingInput>[];
    idempotencyKey: string | null;
  },
): Promise<{
  months: PlannedMonthlyEvaluationSetting[];
  requestVersions: MonthlyEvaluationSettingSnapshot["requestVersions"];
}> {
  const { criterion } = await findManagedEvaluationCriterion(deps, {
    id: evaluationCriterionId,
    actorId,
  });
  const sorted = await withCurrentSources(
    deps.monthlySettings,
    evaluationCriterionId,
    items.toSorted((left, right) =>
      left.item.evaluationMonth < right.item.evaluationMonth ? -1 : 1,
    ),
  );
  const evaluationMonths = sorted.map(({ item }) => item.evaluationMonth);
  const snapshot = await deps.monthlySettings.findSnapshot({
    evaluationCriterionId,
    evaluationMonths,
    sources: sorted.flatMap(({ item }) =>
      item.evaluationMode === "SUBSTITUTION"
        ? [
            {
              evaluationCriterionId: item.sourceEvaluationCriterionId,
              evaluationMonth: item.evaluationMonth,
            },
          ]
        : [],
    ),
    actorUserId: actorId,
    idempotencyKey,
  });
  const context = new SnapshotContext(criterion, snapshot);
  throwIfInvalid(sorted.flatMap((indexed) => sourceErrorsOf(context, indexed)));

  const at = deps.clock();
  const substitutionItems = sorted.flatMap(({ item }) =>
    item.evaluationMode === "SUBSTITUTION" ? [item] : [],
  );
  const results = await deps.monthlySettings.findMonthResults({
    evaluationCriterionId,
    evaluationMonths,
    inputs: substitutionItems.map((item) => context.inputQueryOf(item, at)),
  });
  const inputsOf = new Map(
    substitutionItems.map((item, position) => [item.evaluationMonth, results.inputs[position]!]),
  );
  const proposals = sorted.map((indexed) => {
    const state = context.targetStateOf(indexed.item.evaluationMonth);
    const latestVersion = state.versions.at(-1) ?? null;
    const { changes, withinAmountDigits } = proposeMonthlyEvaluationResults({
      current: latestVersion === null ? null : monthlyEvaluationSettingValueOf(latestVersion),
      versions: state.versions,
      proposal: monthlyEvaluationSettingValueOf(indexed.item),
      roots: results.roots.get(indexed.item.evaluationMonth)!,
      inputs: inputsOf.get(indexed.item.evaluationMonth) ?? [],
      currentUnitTicks: toTicks(criterion.minimumUnit),
      at,
    });
    return { indexed, state, latestVersion, changes, withinAmountDigits };
  });
  throwIfInvalid(
    proposals.flatMap(({ indexed, withinAmountDigits }): UsecaseFieldError[] =>
      withinAmountDigits
        ? []
        : [
            {
              field: `items.${indexed.index}.coefficient`,
              code: "AMOUNT_OUT_OF_RANGE",
              message: "The substituted amount exceeds the amount limit.",
            },
          ],
    ),
  );
  throwIfConflicting(context, sorted);

  const months = await Promise.all(
    proposals.map(async ({ indexed, state, latestVersion, changes }) => {
      const month = context.monthOf(indexed.item, state, changes);
      const changeViews = changes.map((change) =>
        changeViewOf(indexed.item.evaluationMonth, change),
      );
      return {
        ...indexed,
        latestVersion,
        needsTrigger:
          indexed.item.evaluationMode === "SUBSTITUTION" ||
          latestVersion?.evaluationMode === "SUBSTITUTION",
        month,
        changes: changeViews,
        confirmationHash: await monthlyConfirmationHashOf({
          ...month,
          changes: changeViews,
          proposedSourceEvaluationCriterionId:
            indexed.item.evaluationMode === "SUBSTITUTION"
              ? indexed.item.sourceEvaluationCriterionId
              : null,
        }),
      };
    }),
  );
  return { months, requestVersions: snapshot.requestVersions };
}

/**
 * 代用元の月で時点`at`に採用中の元評価を読む問い合わせを作る。
 * 時点で適用する代用元の月のバージョンが代用評価ならその組、そうでなければ時点で採用中の直接評価を元評価にする。
 * 試算・確定では今の時刻、訂正の契機では契機の基準時刻を時点にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
export function substitutionInputQueryOf(
  { evaluationCriterionId, evaluationMonth }: CriterionMonth,
  sourceVersions: readonly MonthlyEvaluationSettingVersion[],
  at: number,
): SubstitutionInputQuery {
  const applied = appliedVersionAt(sourceVersions, at);
  return {
    evaluationCriterionId,
    evaluationMonth,
    at,
    adoption:
      applied?.evaluationMode === "SUBSTITUTION"
        ? {
            evaluationMode: "SUBSTITUTION",
            sourceEvaluationCriterionId: applied.sourceEvaluationCriterionId!,
          }
        : { evaluationMode: "DIRECT", adoptedAfter: directAdoptionStartOf(sourceVersions, at) },
  };
}

/**
 * 入力やバージョンの方式・代用元・係数を、試算や再計算の判定に使う設定にする。
 */
export function monthlyEvaluationSettingValueOf(value: {
  evaluationMode: MonthlyEvaluationMode;
  sourceEvaluationCriterionId?: string | null;
  coefficient?: BigNumber | null;
}): MonthlyEvaluationSettingValue {
  return {
    evaluationMode: value.evaluationMode,
    sourceEvaluationCriterionId: value.sourceEvaluationCriterionId ?? null,
    coefficientTicks: value.coefficient == null ? null : toTicks(value.coefficient),
  };
}

// --------------------------------------------------

/**
 * 月別設定の状態の読み出しを、月・評価軸から引く。
 */
class SnapshotContext {
  private readonly states: Map<string, MonthlyEvaluationSettingState>;
  private readonly criteria: Map<string, MonthlyEvaluationSettingSnapshot["criteria"][number]>;

  constructor(
    readonly criterion: EvaluationCriterion,
    readonly snapshot: MonthlyEvaluationSettingSnapshot,
  ) {
    this.states = new Map(
      snapshot.states.map((state) => [
        keyOf(state.evaluationCriterionId, state.evaluationMonth),
        state,
      ]),
    );
    this.criteria = new Map(snapshot.criteria.map((source) => [source.id, source]));
  }

  /**
   * 付与先の月の状態を返す。
   */
  targetStateOf(evaluationMonth: string): MonthlyEvaluationSettingState {
    return this.stateOf(this.criterion.id, evaluationMonth);
  }

  /**
   * 評価軸の月の状態を返す。
   */
  stateOf(evaluationCriterionId: string, evaluationMonth: string): MonthlyEvaluationSettingState {
    return this.states.get(keyOf(evaluationCriterionId, evaluationMonth))!;
  }

  /**
   * 代用元の評価軸の情報を返す。
   * 存在しない軸は`undefined`とする。
   */
  sourceOf(evaluationCriterionId: string) {
    return this.criteria.get(evaluationCriterionId);
  }

  /**
   * 代用評価の月の、代用元の月で時点`at`に採用中の元評価を読む問い合わせを作る。
   */
  inputQueryOf(
    item: Extract<MonthlyEvaluationSettingItem, { evaluationMode: "SUBSTITUTION" }>,
    at: number,
  ): SubstitutionInputQuery {
    const source = {
      evaluationCriterionId: item.sourceEvaluationCriterionId,
      evaluationMonth: item.evaluationMonth,
    };
    const { versions } = this.stateOf(source.evaluationCriterionId, source.evaluationMonth);
    return substitutionInputQueryOf(source, versions, at);
  }

  /**
   * 試算の月の項目を作る。
   */
  monthOf(
    item: MonthlyEvaluationSettingItem,
    state: MonthlyEvaluationSettingState,
    changes: readonly MonthlyEvaluationResultChange[],
  ): MonthlyEvaluationPreviewMonth {
    const latest = state.versions.at(-1);
    const deltas = changes.map(({ currentTicks, newTicks }) => newTicks - currentTicks);
    return {
      evaluationMonth: item.evaluationMonth,
      current:
        state.version === null || latest === undefined
          ? null
          : { ...this.valueViewOf(latest), version: state.version },
      proposed: this.valueViewOf(item),
      summary: {
        recipientCount: changes.length,
        unclaimedCount: changes.filter(({ recipientKey }) => !isUserRecipientKey(recipientKey))
          .length,
        positiveTotal: formatTicks(
          deltas.reduce((sum, delta) => (delta > 0n ? sum + delta : sum), 0n),
        ),
        negativeTotal: formatTicks(
          deltas.reduce((sum, delta) => (delta < 0n ? sum + delta : sum), 0n),
        ),
      },
    };
  }

  /**
   * 方式・代用元・係数を、閲覧者に見せる形にする。
   */
  private valueViewOf(value: {
    evaluationMode: MonthlyEvaluationMode;
    sourceEvaluationCriterionId?: string | null;
    coefficient?: BigNumber | null;
  }): MonthlyEvaluationSettingValueView {
    const source =
      value.sourceEvaluationCriterionId == null
        ? undefined
        : this.sourceOf(value.sourceEvaluationCriterionId);
    return {
      evaluationMode: value.evaluationMode,
      sourceEvaluationCriterion: source === undefined ? null : describeSubstitutionSource(source),
      coefficient: value.coefficient == null ? null : formatAmount(value.coefficient),
    };
  }
}

/**
 * 代用評価で代用元を省略した月を、付与先の月の最新のバージョンの代用元で補う。
 * 省略した月があるときだけ付与先の月の状態を読み、最新のバージョンが代用評価でない月は`SUBSTITUTION_SOURCE_REQUIRED`とする。
 */
async function withCurrentSources(
  monthlySettings: Pick<MonthlyEvaluationSettingRepository, "findStates">,
  evaluationCriterionId: string,
  items: readonly IndexedMonthlyEvaluationSettingItem<MonthlyEvaluationSettingInput>[],
): Promise<IndexedMonthlyEvaluationSettingItem[]> {
  const omittedMonths = items.flatMap(({ item }) =>
    item.evaluationMode === "SUBSTITUTION" && item.sourceEvaluationCriterionId === undefined
      ? [item.evaluationMonth]
      : [],
  );
  const states =
    omittedMonths.length === 0
      ? []
      : await monthlySettings.findStates(
          omittedMonths.map((evaluationMonth) => ({ evaluationCriterionId, evaluationMonth })),
        );
  const currentSources = new Map(
    states.map((state) => [
      state.evaluationMonth,
      state.versions.at(-1)?.sourceEvaluationCriterionId ?? undefined,
    ]),
  );
  const sourceOf = (item: MonthlyEvaluationSettingInput & { evaluationMode: "SUBSTITUTION" }) =>
    item.sourceEvaluationCriterionId ?? currentSources.get(item.evaluationMonth);
  throwIfInvalid(
    items.flatMap(({ index, item }): UsecaseFieldError[] =>
      item.evaluationMode === "SUBSTITUTION" && sourceOf(item) === undefined
        ? [
            {
              field: `items.${index}.sourceEvaluationCriterionId`,
              code: "SUBSTITUTION_SOURCE_REQUIRED",
              message: "Choose a source evaluation criterion; the month has no current source.",
            },
          ]
        : [],
    ),
  );
  return items.map(({ index, item }) => ({
    index,
    item:
      item.evaluationMode === "SUBSTITUTION"
        ? { ...item, sourceEvaluationCriterionId: sourceOf(item)! }
        : item,
  }));
}

/**
 * 代用元の誤りを返す。
 * 今の代用元から変える場合だけ、公開か操作者が管理できる軸であることを確かめ、存在しない軸も同じ誤りとする。
 * 循環は、その月の各評価軸の最新の代用評価の辺に、付与先から提案の代用元への辺を重ねて探し、自分自身を代用元にする設定も循環とする。
 */
function sourceErrorsOf(
  context: SnapshotContext,
  { index, item }: IndexedMonthlyEvaluationSettingItem,
): UsecaseFieldError[] {
  if (item.evaluationMode !== "SUBSTITUTION") return [];
  const field = `items.${index}.sourceEvaluationCriterionId`;
  const latest = context.targetStateOf(item.evaluationMonth).versions.at(-1);
  const source = context.sourceOf(item.sourceEvaluationCriterionId);
  if (
    latest?.sourceEvaluationCriterionId !== item.sourceEvaluationCriterionId &&
    (source === undefined || !(source.isPublic || source.manageable))
  ) {
    return [
      {
        field,
        code: "SUBSTITUTION_SOURCE_NOT_ALLOWED",
        message: "Choose a public evaluation criterion or one you manage.",
      },
    ];
  }
  const targetId = context.criterion.id;
  const edges = [
    ...context.snapshot.substitutionEdges.filter(
      (edge) =>
        edge.evaluationMonth === item.evaluationMonth && edge.evaluationCriterionId !== targetId,
    ),
    {
      evaluationCriterionId: targetId,
      sourceEvaluationCriterionId: item.sourceEvaluationCriterionId,
    },
  ];
  if (findSubstitutionCycle(edges) === null) return [];
  return [
    { field, code: "SUBSTITUTION_CYCLE", message: "The substitution settings form a cycle." },
  ];
}

/**
 * 月の競合を、`VERSION_CONFLICT`・`MONTHLY_EVALUATION_IN_PROGRESS`・`SUBSTITUTION_SOURCE_NOT_CONFIRMED`の順に確かめる。
 * 代用元の月の初回の分配が未完了なだけなら競合とせず、確定後の契機の待機で扱う。
 */
function throwIfConflicting(
  context: SnapshotContext,
  items: readonly IndexedMonthlyEvaluationSettingItem[],
): void {
  const targetId = context.criterion.id;
  const { openTriggers } = context.snapshot;
  const hasOpenTrigger = (
    evaluationMonth: string,
    matches: (trigger: (typeof openTriggers)[number]) => boolean,
  ) =>
    openTriggers.some((trigger) => trigger.evaluationMonth === evaluationMonth && matches(trigger));
  const conflicts: [
    "VERSION_CONFLICT" | "MONTHLY_EVALUATION_IN_PROGRESS" | "SUBSTITUTION_SOURCE_NOT_CONFIRMED",
    (item: MonthlyEvaluationSettingItem) => boolean,
  ][] = [
    [
      "VERSION_CONFLICT",
      (item) => context.targetStateOf(item.evaluationMonth).version !== item.expectedVersion,
    ],
    [
      "MONTHLY_EVALUATION_IN_PROGRESS",
      (item) =>
        hasOpenTrigger(
          item.evaluationMonth,
          (trigger) =>
            trigger.evaluationCriterionId === targetId ||
            trigger.sourceEvaluationCriterionId === targetId,
        ),
    ],
    [
      "SUBSTITUTION_SOURCE_NOT_CONFIRMED",
      (item) =>
        item.evaluationMode === "SUBSTITUTION" &&
        context.stateOf(item.sourceEvaluationCriterionId, item.evaluationMonth).versions.at(-1)
          ?.evaluationMode === "SUBSTITUTION" &&
        hasOpenTrigger(
          item.evaluationMonth,
          (trigger) => trigger.evaluationCriterionId === item.sourceEvaluationCriterionId,
        ),
    ],
  ];
  for (const [code, isConflicting] of conflicts) {
    const evaluationMonths = items
      .filter(({ item }) => isConflicting(item))
      .map(({ item }) => item.evaluationMonth);
    if (evaluationMonths.length > 0) throw new UsecaseError(code, { evaluationMonths });
  }
}

/**
 * 入力エラーがあれば`VALIDATION_FAILED`とする。
 */
function throwIfInvalid(errors: readonly UsecaseFieldError[]): void {
  if (errors.length > 0) throw new UsecaseError("VALIDATION_FAILED", { errors: [...errors] });
}

/**
 * 受取先ごとの増減を、試算の`changes`の1件にする。
 */
function changeViewOf(
  evaluationMonth: string,
  { recipientKey, currentTicks, newTicks }: MonthlyEvaluationResultChange,
): MonthlyEvaluationPreviewChange {
  const recipient = parseRecipientKey(recipientKey);
  const amounts = {
    currentAmount: formatTicks(currentTicks),
    newAmount: formatTicks(newTicks),
    deltaAmount: formatTicks(newTicks - currentTicks),
  };
  if (recipient.type === "USER") {
    return {
      evaluationMonth,
      recipientUserId: recipient.userId,
      recipient: null,
      ...amounts,
      receiptStatus: "RECEIVED",
    };
  }
  // 本人が決まっていない受取先の識別情報は、入力した宛先と同じ形で返す。
  return {
    evaluationMonth,
    recipientUserId: null,
    recipient: recipient as RecipientInput,
    ...amounts,
    receiptStatus: "UNCLAIMED",
  };
}

/**
 * 評価軸と評価対象月の組の鍵を作る。
 */
function keyOf(evaluationCriterionId: string, evaluationMonth: string): string {
  return JSON.stringify([evaluationCriterionId, evaluationMonth]);
}
