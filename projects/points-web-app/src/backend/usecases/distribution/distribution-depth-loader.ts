import type {
  DistributorSetting,
  EvaluationWeights,
} from "../../domain/distribution/calculate-distribution";
import type { LedgerPosition } from "../../domain/distribution/correction-closure";
import type {
  DistributionDepthContext,
  DistributionDepthRequest,
  DistributionNode,
} from "../../domain/distribution/distribution-tree";
import { parseRecipientKey, recipientKeyOf } from "../../domain/distribution/recipient-key";
import {
  expandRegisteredPointPackages,
  type PointPackageVersionSource,
} from "../../domain/point-packages/point-package-expansion";
import type { D1CallBudget } from "../ports/d1-call-budget";
import type {
  DistributionOrigin,
  DistributionRepository,
  RegisteredDistributorSetting,
} from "../ports/distribution-repository";
import { PointPackageVersionCache } from "./point-package-version-cache";

/**
 * まだ読んでいない本人がいる深さの、本人設定の読み出しの呼び出し回数。
 */
const SETTINGS_READ_CALLS = 1;

/**
 * まだ読んでいないパッケージの、1つの階層のバージョンか構成の読み出しの呼び出し回数。
 * 階層の数は読むまで分からないため、深さの読み出しの前ではなく、1回読むごとに予算を確かめる。
 */
const PACKAGE_READ_CALLS = 1;

/**
 * まだ読んでいない計算元の軸の、重み・利用状態・待機の読み出し（1回のbatch）の呼び出し回数。
 */
const CRITERION_READ_CALLS = 1;

/**
 * 深さの読み出しが使う、設定・重みの読み出し先と、子パッケージのバージョンと構成の読み出し先。
 */
export interface DepthLoaderDependencies {
  distributions: DistributionRepository;
  pointPackages: PointPackageVersionSource;
}

/**
 * 深さの読み出しの対象の元取引。
 * 確認の見積もりでは、まだ確定していない元取引の位置（今の時刻と新しい行ID）を渡す。
 */
export type DepthLoaderOrigin = Pick<
  DistributionOrigin,
  "originLedgerEntryId" | "referenceAt" | "evaluationCriterionId" | "affectsEvaluationTotal"
>;

/**
 * 深さの読み出しの条件。
 * `reservedCalls`は、読み出しの後の確定のために残す呼び出し回数とする。
 * `waitsForEarlierOrigins`は、位置が前の未完了の元取引や訂正の契機が計算元の軸を変え得るなら止めるかとし、確定しない見積もりと、掃き出しの順で待つ訂正では止めない。
 * `weightContext`は、重みに訂正の行を数える文脈の位置とし、省略すると元取引の位置（初回の分配）とする。
 * `settingsUserIds`は、最初の本人設定の読み出しでまとめて読む本人とし、森の全体を計算し直す訂正で、根の本人を1回で読むために使う。
 */
export interface DepthLoaderOptions {
  reservedCalls: number;
  waitsForEarlierOrigins: boolean;
  weightContext?: LedgerPosition;
  settingsUserIds?: readonly string[];
}

/**
 * 1つの元取引の深さごとに、元取引の基準時刻の本人設定と、元取引の位置での計算元の軸の重みを読む。
 * 本人設定、パッケージのバージョンと構成、計算元の軸の重みと利用状態は、1回の実行の中で読んだものを全段階で使い回す。
 * 実行ごとに読み直すため、再開までの間に位置が前の行や設定が確定すると、前の実行と変わり得る。
 * @see ./advance-distribution.ts
 */
export class DepthLoader {
  /**
   * 予算か待機で、途中の深さで止めたか。
   */
  stopped = false;

  readonly #packages: PointPackageVersionCache;

  /**
   * 読んだ計算元の軸ごとの重み。
   * 基準時刻で停止中の軸は`null`とする。
   */
  readonly #criterionWeights = new Map<string, ReadonlyMap<string, bigint> | null>();

  /**
   * 読んだ本人ごとの、基準時刻の本人設定。
   * 設定がない・無効・登録0件の本人は`null`とする。
   * 基準時刻は元取引の中で一定のため、深さと根の木をまたいで使い回す。
   */
  readonly #settings = new Map<string, RegisteredDistributorSetting | null>();

  constructor(
    private readonly deps: DepthLoaderDependencies,
    private readonly origin: DepthLoaderOrigin,
    private readonly budget: D1CallBudget,
    private readonly options: DepthLoaderOptions,
  ) {
    this.#packages = new PointPackageVersionCache(
      budgetedSourceOf(deps.pointPackages, budget, options.reservedCalls),
    );
  }

  /**
   * この実行で重みを読んだ、基準時刻で利用中の計算元の軸。
   * 重みが0で計算から除く軸も含む。
   */
  get weightCriterionIds(): string[] {
    return [...this.#criterionWeights]
      .filter(([, weights]) => weights !== null)
      .map(([evaluationCriterionId]) => evaluationCriterionId);
  }

  /**
   * 深さの分配元の設定と重みを読む。
   * 予算に届きそうなとき（パッケージの階層を1回読むごとにも確かめる）、または待つ条件で、位置が前の未完了の元取引が計算元の軸を配っているか、位置が前で段階1が未完了の訂正の契機の閉包が計算元の軸を含む（閉包が未計算の場合も含む）ときは、止めて`null`を返す。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
   */
  async load({
    distributors,
    receipts,
  }: DistributionDepthRequest): Promise<DistributionDepthContext | null> {
    const { reservedCalls, waitsForEarlierOrigins } = this.options;
    const userIds = [...new Set(distributors.map(userIdOf))];
    const unreadUserIds = [
      ...new Set([...userIds, ...(this.options.settingsUserIds ?? [])]),
    ].filter((userId) => !this.#settings.has(userId));
    let read = new Map<string, RegisteredDistributorSetting>();
    if (unreadUserIds.length > 0) {
      if (
        this.budget.remainingCalls() <
        SETTINGS_READ_CALLS + CRITERION_READ_CALLS + reservedCalls
      ) {
        return this.stop();
      }
      read = await this.deps.distributions.listDistributorSettings(
        unreadUserIds,
        this.origin.referenceAt,
      );
      for (const userId of unreadUserIds) this.#settings.set(userId, read.get(userId) ?? null);
    }
    const settings = new Map(
      userIds.flatMap((userId) => {
        const setting = this.#settings.get(userId);
        return setting == null ? [] : [[userId, setting] as const];
      }),
    );
    let expanded: Map<string, DistributorSetting>;
    try {
      expanded = await this.expand(settings, [...read.values()]);
    } catch (error) {
      if (error instanceof PackageReadBudgetExhausted) return this.stop();
      throw error;
    }
    const unreadCriterionIds = [
      ...new Set(
        [...expanded.values()].flatMap(({ criterionWeights }) =>
          criterionWeights.map(({ evaluationCriterionId }) => evaluationCriterionId),
        ),
      ),
    ].filter((id) => !this.#criterionWeights.has(id));
    if (unreadCriterionIds.length > 0) {
      if (this.budget.remainingCalls() < CRITERION_READ_CALLS + reservedCalls) return this.stop();
      const { originLedgerEntryId, referenceAt } = this.origin;
      const snapshot = await this.deps.distributions.findCriterionWeights(
        this.origin,
        unreadCriterionIds,
        this.options.weightContext ?? { at: referenceAt, id: originLedgerEntryId },
      );
      if (waitsForEarlierOrigins && snapshot.waitingCriterionIds.length > 0) return this.stop();
      for (const id of unreadCriterionIds) {
        this.#criterionWeights.set(id, snapshot.weights.get(id) ?? null);
      }
    }
    return {
      distributorSettings: this.withoutInactiveCriteria(expanded),
      evaluationWeights: this.weightsWith(receipts),
    };
  }

  /**
   * 止めたことを覚えて、深さの読み出しの結果を`null`にする。
   */
  private stop(): null {
    this.stopped = true;
    return null;
  }

  /**
   * 本人設定の登録パッケージを、基準時刻のバージョンで展開する。
   * 先に全分配元の登録と、この呼び出しで読んだ本人設定の登録をまとめて1回展開し、この深さと後の深さで辿るパッケージのバージョンと構成を読んでおく。
   * 構成行が上限を超えた分配元は、計算元がない場合と同じく分配を始めないため、結果に含めない。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配結果と計算記録の保存
   */
  private async expand(
    settings: ReadonlyMap<string, RegisteredDistributorSetting>,
    readSettings: readonly RegisteredDistributorSetting[],
  ): Promise<Map<string, DistributorSetting>> {
    const options = { referenceAt: this.origin.referenceAt, excludesInactivePackages: true };
    const pointPackageIds = new Set(
      [...settings.values(), ...readSettings].flatMap(({ targets }) =>
        targets.map((target) => target.pointPackageId),
      ),
    );
    await expandRegisteredPointPackages(
      this.#packages,
      [...pointPackageIds].map((pointPackageId) => ({ pointPackageId, weight: 1 })),
      options,
    );
    const expanded = new Map<string, DistributorSetting>();
    for (const [userId, { targets, ...setting }] of settings) {
      const expansion = await expandRegisteredPointPackages(this.#packages, targets, options);
      if (!expansion.ok) continue;
      expanded.set(recipientKeyOf({ type: "USER", userId }), {
        ...setting,
        criterionWeights: expansion.weights.map(({ evaluationCriterionId, weight }) => ({
          evaluationCriterionId,
          weight: BigInt(weight),
        })),
      });
    }
    return expanded;
  }

  /**
   * 基準時刻で停止中の計算元の軸を、全経路から除く。
   * 計算元の軸が残らない分配元は、分配を始めないため含めない。
   */
  private withoutInactiveCriteria(
    expanded: ReadonlyMap<string, DistributorSetting>,
  ): Map<string, DistributorSetting> {
    const settings = new Map<string, DistributorSetting>();
    for (const [recipientKey, setting] of expanded) {
      const criterionWeights = setting.criterionWeights.filter(
        ({ evaluationCriterionId }) => this.#criterionWeights.get(evaluationCriterionId) != null,
      );
      if (criterionWeights.length > 0) settings.set(recipientKey, { ...setting, criterionWeights });
    }
    return settings;
  }

  /**
   * 読んだ重みに、この元取引のこの深さまでの受取を足す。
   * 評価が起点なら、受取額を配るポイントの軸の重みへ受取先ごとに足し、譲渡が起点なら足さない。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#配分の計算順序
   */
  private weightsWith(receipts: readonly DistributionNode[]): EvaluationWeights {
    const weights = new Map<string, ReadonlyMap<string, bigint>>();
    for (const [id, criterionWeights] of this.#criterionWeights) {
      if (criterionWeights !== null) weights.set(id, criterionWeights);
    }
    const { evaluationCriterionId, affectsEvaluationTotal } = this.origin;
    const distributed = weights.get(evaluationCriterionId);
    if (!affectsEvaluationTotal || distributed === undefined) return weights;
    const withReceipts = new Map(distributed);
    for (const { recipientKey, receivedTicks } of receipts) {
      withReceipts.set(recipientKey, (withReceipts.get(recipientKey) ?? 0n) + receivedTicks);
    }
    weights.set(evaluationCriterionId, withReceipts);
    return weights;
  }
}

// --------------------------------------------------

/**
 * パッケージを読む前に、予算が足りずに止めたことを表す。
 */
class PackageReadBudgetExhausted extends Error {}

/**
 * 子パッケージのバージョンと構成の読み出し先を、1回読むごとに予算を確かめる読み出し先にする。
 * 読んだ後に計算元の軸の読み出しと確定ができなくなるなら、読まずに`PackageReadBudgetExhausted`を投げる。
 */
function budgetedSourceOf(
  source: PointPackageVersionSource,
  budget: D1CallBudget,
  reservedCalls: number,
): PointPackageVersionSource {
  const ensureBudget = () => {
    if (budget.remainingCalls() < PACKAGE_READ_CALLS + CRITERION_READ_CALLS + reservedCalls) {
      throw new PackageReadBudgetExhausted();
    }
  };
  return {
    listEffectiveVersions(pointPackageIds, referenceAt) {
      ensureBudget();
      return source.listEffectiveVersions(pointPackageIds, referenceAt);
    },
    listComponents(versionIds, limit) {
      ensureBudget();
      return source.listComponents(versionIds, limit);
    },
  };
}

/**
 * 再分配する節（本人）のユーザーIDを返す。
 */
function userIdOf({ recipientKey }: DistributionNode): string {
  const recipient = parseRecipientKey(recipientKey);
  // 走査は本人の節だけを分配元にする。
  if (recipient.type !== "USER") throw new Error("Only users redistribute.");
  return recipient.userId;
}
