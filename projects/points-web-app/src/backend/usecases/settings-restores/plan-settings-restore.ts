import type BigNumber from "bignumber.js";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import {
  type AutoDistributionSettings,
  type DistributionBasis,
  hasSameCalculation,
  hasSameOrder,
  normalizeTargetWeights,
} from "../../domain/auto-distribution/auto-distribution-setting";
import {
  DEFAULT_EVALUATION_CRITERION_SETTINGS,
  type EvaluationCriterionSettings,
  hasSameEvaluationCriterionSettings,
} from "../../domain/evaluation-criteria/evaluation-criterion";
import {
  type ExchangeRate,
  type ExchangeRatePair,
  type ExchangeRateStatus,
  pairKeyOf,
} from "../../domain/exchange-rates/exchange-rate";
import { formatAmount } from "../../domain/money/amount";
import {
  componentKeyOf,
  DEFAULT_POINT_PACKAGE_SETTINGS,
  hasSamePointPackageSettings,
  normalizeComponentWeights,
  type PointPackageComponent,
  type PointPackageSettings,
} from "../../domain/point-packages/point-package";
import type { PointPackageVersionSource } from "../../domain/point-packages/point-package-expansion";
import type { PointAmountVisibilityChange } from "../../domain/points/point-account";
import { nextEffectiveAt } from "../../domain/versioning/effective-version";
import { validateExpansion } from "../auto-distribution/replace-auto-distribution-setting";
import { PointPackageVersionCache } from "../distribution/point-package-version-cache";
import type { EvaluationCriterionDraft } from "../evaluation-criteria/create-evaluation-criterion";
import { evaluationCriterionUpdateOf } from "../evaluation-criteria/update-evaluation-criterion";
import { findItemFailure } from "../exchange-rates/update-exchange-rates";
import {
  compositionOverlaySourceOf,
  type PlannedComposition,
  prefetchChildPackages,
} from "../point-packages/composition-overlay-source";
import { compositionChangeOf } from "../point-packages/update-point-package";
import { validatePointPackageComposition } from "../point-packages/validate-point-package-composition";
import type { ExchangeRateCriterion } from "../ports/exchange-rate-repository";
import type { ComponentTarget } from "../ports/point-package-repository";
import type {
  RestorableEvaluationCriterion,
  RestorablePointPackage,
  SettingsRestoreCatalog,
  SettingsRestoreChange,
  SettingsRestoreRepository,
} from "../ports/settings-restore-repository";
import { UsecaseError, type UsecaseFieldError } from "../usecase-error";
import { toProfileSettings, type UserProfilePatch } from "../user-profile/update-user-profile";

/**
 * 復元する評価軸の1件。
 * 作成APIの項目に、ファイル内で対象を指すIDを加える。
 */
export type RestoreEvaluationCriterionInput = EvaluationCriterionDraft & { id: string };

/**
 * 復元するパッケージの1件。
 * 作成APIの項目に、ファイル内で対象を指すIDを加える。
 */
export type RestorePointPackageInput = Pick<PointPackageSettings, "name" | "components"> &
  Partial<Omit<PointPackageSettings, "name" | "components">> & { id: string };

/**
 * 復元する交換倍率の1件。
 * 方向を対象のキーとする。
 */
export interface RestoreExchangeRateInput extends ExchangeRatePair {
  multiplier: BigNumber;
  status: ExchangeRateStatus;
}

/**
 * 復元する設定。
 * エクスポートの`settings`からOAuthクライアントを除いた区画とし、省いた区画の設定は変えない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1mesettings-restorespreview
 */
export interface RestoreSettings {
  profile?: UserProfilePatch;
  pointPackageRegistration?: AutoDistributionSettings;
  evaluationCriteria?: RestoreEvaluationCriterionInput[];
  pointPackages?: RestorePointPackageInput[];
  exchangeRates?: RestoreExchangeRateInput[];
}

/**
 * 復元する対象の種類。
 */
export type SettingsRestoreTargetType =
  | "PROFILE"
  | "POINT_PACKAGE_REGISTRATION"
  | "EVALUATION_CRITERION"
  | "POINT_PACKAGE"
  | "EXCHANGE_RATE";

/**
 * 計画の1件。
 * `currentVersion`は、更新する評価軸・パッケージ・交換倍率の現在の`version`とし、それ以外は`null`とする。
 */
export interface SettingsRestorePlanItem {
  order: number;
  targetType: SettingsRestoreTargetType;
  action: "CREATE" | "UPDATE";
  sourcePath: string;
  currentVersion: number | null;
}

/**
 * 復元先で反映せずに飛ばした項目。
 * 本人が口座を持たない評価軸の金額の公開設定を、`POINT_ACCOUNT_NOT_FOUND`とする。
 */
export interface SettingsRestoreSkip {
  sourcePath: string;
  code: "POINT_ACCOUNT_NOT_FOUND";
}

/**
 * 復元後の公式パッケージの全登録と自動分配の設定。
 * 新しく作るパッケージの登録は、`pointPackageId`を`null`とし、ファイル内の項目を`sourcePath`で示す。
 * ファイル外のパッケージの`sourcePath`は`null`とする。
 */
export interface PointPackageRegistrationPreview {
  enabled: boolean;
  distributionBasis: DistributionBasis | null;
  distributionValue: string | null;
  targets: { pointPackageId: string | null; sourcePath: string | null; weight: number }[];
}

/**
 * 確認の応答の`data`。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1mesettings-restorespreview
 */
export interface SettingsRestorePreview {
  plan: SettingsRestorePlanItem[];
  pointPackageRegistration: PointPackageRegistrationPreview | null;
  skipped: SettingsRestoreSkip[];
  validationHash: string;
}

/**
 * 確定した対象の1件。
 * プロフィールと公式パッケージの登録、交換倍率の`id`は`null`とし、プロフィールと登録の`version`は`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1mesettings-restores
 */
export interface SettingsRestoreResult {
  targetType: SettingsRestoreTargetType;
  action: "CREATE" | "UPDATE";
  sourcePath: string;
  id: string | null;
  version: number | null;
}

/**
 * 計画した復元。
 * `changes`は、作成する対象を参照する変更より前に並べる。
 */
export interface SettingsRestorePlan {
  preview: SettingsRestorePreview;
  results: SettingsRestoreResult[];
  changes: SettingsRestoreChange[];
}

/**
 * 設定復元の計画が読む保存先。
 * 子パッケージのバージョンと構成は、`pointPackageVersions`から階層ごとにまとめて読む。
 */
export interface SettingsRestorePlanningDependencies {
  settingsRestores: SettingsRestoreRepository;
  pointPackageVersions: PointPackageVersionSource;
}

/**
 * ファイルの設定を今の条件で検証し、確定する変更と確認の内容を計画する。
 * ファイルで使う全IDの対象を1回で読み、ファイルの評価軸・パッケージは、IDの対象が存在し本人がその管理者なら更新、それ以外は`newIdOf`のIDで作成する。
 * 参照は、ファイル内の同じ種類の要素、ファイル外で存在し閲覧できる対象の順に解決し、解決できなければ`REFERENCE_NOT_FOUND`とする。
 * 構成と登録は、作成・更新する予定のパッケージを重ねた読み出し先で、既存の検証により循環・展開の上限を確かめる。
 * 本人が口座を持たない評価軸の金額の公開設定は、反映せずに`skipped`へ入れる。
 * 既存の評価軸・パッケージを更新する要素か交換倍率を含み、要求に管理者の権限を使う変更が許されていなければ（`administrationAllowed`が`false`）、`INSUFFICIENT_SCOPE`とする。
 * 全要素の誤りを、ファイル内の項目のパスを付けてまとめて`VALIDATION_FAILED`とする。
 * 内容を変えない更新は、書き込まずに`version`だけを照らす。
 * `validationHash`は、ファイルの設定のハッシュ`settingsHash`と、新しいIDを含めない計画・登録・飛ばした項目から求める。
 * `now`は、保存の時刻と展開の基準時刻とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 * @see ../../http/routes/settings-restore-routes.worker.test.ts
 */
export async function planSettingsRestore(
  { settingsRestores, pointPackageVersions }: SettingsRestorePlanningDependencies,
  {
    actorId,
    settings,
    settingsHash,
    now,
    newIdOf,
    administrationAllowed,
  }: {
    actorId: string;
    settings: RestoreSettings;
    settingsHash: string;
    now: number;
    newIdOf: (sourcePath: string) => string;
    administrationAllowed: boolean;
  },
): Promise<SettingsRestorePlan> {
  const catalog = await settingsRestores.loadCatalog(actorId, lookupOf(settings));
  const resolver = new ReferenceResolver(
    catalog,
    (settings.evaluationCriteria ?? []).map((input, index) =>
      criterionElementOf(input, `settings.evaluationCriteria.${index}`, catalog, newIdOf),
    ),
    (settings.pointPackages ?? []).map((input, index) =>
      packageElementOf(input, `settings.pointPackages.${index}`, catalog, newIdOf),
    ),
  );
  if (!administrationAllowed && usesAdministration(settings, resolver)) {
    throw new UsecaseError("INSUFFICIENT_SCOPE");
  }
  const context: PlanningContext = { actorId, now, catalog, resolver };

  const registrationInput =
    settings.pointPackageRegistration === undefined
      ? null
      : {
          registration: settings.pointPackageRegistration,
          resolved: resolver.resolveRegistrationTargets(settings.pointPackageRegistration.targets),
        };
  const packageErrors: UsecaseFieldError[] = [];
  const compositions = await planCompositions(
    pointPackageVersions,
    context,
    registrationInput !== null && "targets" in registrationInput.resolved
      ? registrationInput.resolved.targets
      : [],
    packageErrors,
  );
  const registration =
    registrationInput === null
      ? null
      : await planRegistration(registrationInput, compositions.source, context, {
          validatesExpansion: packageErrors.length === 0,
        });
  const rateCriteria = resolver.exchangeRateCriteria();
  const currentRates = new Map(catalog.exchangeRates.map((rate) => [pairKeyOf(rate), rate]));
  const rates = (settings.exchangeRates ?? []).map((input, index) =>
    planExchangeRate(input, `settings.exchangeRates.${index}`, resolver, {
      criteria: rateCriteria,
      currentRates,
      now,
    }),
  );
  const errors = [
    ...packageErrors,
    ...rates.flatMap((rate) => ("error" in rate ? [rate.error] : [])),
    ...(registration !== null && "errors" in registration ? registration.errors : []),
  ];
  if (errors.length > 0) throw new UsecaseError("VALIDATION_FAILED", { errors });

  const registrationPlan = registration !== null && "step" in registration ? registration : null;
  const profile = settings.profile === undefined ? null : planProfile(settings.profile, context);
  const steps: PlannedStep[] = [
    ...(profile === null ? [] : [profile.step]),
    ...resolver.criteria.map((element) => criterionStepOf(element, context)),
    ...resolver.packages.map((element, index) =>
      packageStepOf(element, compositions.normalized[index]!, context),
    ),
    ...rates.flatMap((rate) => ("step" in rate ? [rate.step] : [])),
    ...(registrationPlan === null ? [] : [registrationPlan.step]),
  ];
  const preview = {
    plan: steps.map(({ targetType, action, sourcePath, currentVersion }, index) => ({
      order: index + 1,
      targetType,
      action,
      sourcePath,
      currentVersion,
    })),
    pointPackageRegistration: registrationPlan?.preview ?? null,
    skipped: profile?.skipped ?? [],
  };
  return {
    preview: { ...preview, validationHash: await hashCanonicalJson({ settingsHash, ...preview }) },
    results: steps.map(({ targetType, action, sourcePath, id, version }) => ({
      targetType,
      action,
      sourcePath,
      id,
      version,
    })),
    changes: changeOrderOf(steps.flatMap((step) => step.changes)),
  };
}

// --------------------------------------------------

/**
 * 復元が、管理者の権限を使う変更（既存の評価軸・パッケージの更新か、交換倍率の設定）を含むかを返す。
 * 本人が管理する既存の対象のIDを持つ要素は更新になり、それ以外は作成になる。
 */
function usesAdministration(settings: RestoreSettings, resolver: ReferenceResolver): boolean {
  return (
    (settings.exchangeRates ?? []).length > 0 ||
    [...resolver.criteria, ...resolver.packages].some(({ current }) => current !== null)
  );
}

/**
 * 計画の各段階が使う、本人・時刻・読んだ対象・参照の解決。
 */
interface PlanningContext {
  actorId: string;
  now: number;
  catalog: SettingsRestoreCatalog;
  resolver: ReferenceResolver;
}

/**
 * 計画した1件の対象と、その確定の変更。
 * `id`・`version`は確定後の値とする。
 */
interface PlannedStep {
  targetType: SettingsRestoreTargetType;
  action: "CREATE" | "UPDATE";
  sourcePath: string;
  currentVersion: number | null;
  id: string | null;
  version: number | null;
  changes: SettingsRestoreChange[];
}

/**
 * ファイルの評価軸の1件と、復元先の対象。
 * `current`があれば更新、なければ`id`の新しいIDで作成する。
 * `settings`は、更新では今の設定に、作成では初期値に、ファイルの項目を重ねた設定とする。
 */
interface CriterionElement {
  sourcePath: string;
  fileId: string;
  id: string;
  current: RestorableEvaluationCriterion | null;
  draft: EvaluationCriterionDraft;
  settings: EvaluationCriterionSettings;
}

/**
 * ファイルのパッケージの1件と、復元先の対象。
 * `current`があれば更新、なければ`id`の新しいIDで作成する。
 * `settings`は構成を除き、更新では今の設定に、作成では初期値に、ファイルの項目を重ねた設定とする。
 * `components`は、ファイル内のIDのままの構成とする。
 */
interface PackageElement {
  sourcePath: string;
  fileId: string;
  id: string;
  current: RestorablePointPackage | null;
  components: PointPackageComponent[];
  settings: Omit<PointPackageSettings, "components">;
}

/**
 * ファイルで使う全IDを、読み出す対象の種類ごとに集める。
 */
function lookupOf(settings: RestoreSettings) {
  const components = (settings.pointPackages ?? []).flatMap(({ components }) => components);
  const idsOf = (type: PointPackageComponent["type"]) =>
    components.flatMap((component) => (component.type === type ? [component.id] : []));
  return {
    evaluationCriterionIds: [
      ...new Set([
        ...(settings.evaluationCriteria ?? []).map(({ id }) => id),
        ...idsOf("AXIS"),
        ...(settings.exchangeRates ?? []).flatMap((rate) => [
          rate.sourceEvaluationCriterionId,
          rate.targetEvaluationCriterionId,
        ]),
      ]),
    ],
    pointPackageIds: [
      ...new Set([
        ...(settings.pointPackages ?? []).map(({ id }) => id),
        ...idsOf("PACKAGE"),
        ...(settings.pointPackageRegistration?.targets ?? []).map(
          ({ pointPackageId }) => pointPackageId,
        ),
      ]),
    ],
    exchangeRatePairs: settings.exchangeRates ?? [],
    pointAccountEvaluationCriterionIds: (settings.profile?.points?.items ?? []).map(
      ({ evaluationCriterionId }) => evaluationCriterionId,
    ),
  };
}

/**
 * ファイルの評価軸の1件の、復元先の対象と重ねた設定を決める。
 * 本人が管理者として登録されている既存の評価軸だけを更新し、`appAdmin`だけで管理できる評価軸は作成する。
 */
function criterionElementOf(
  { id: fileId, ...draft }: RestoreEvaluationCriterionInput,
  sourcePath: string,
  catalog: SettingsRestoreCatalog,
  newIdOf: (sourcePath: string) => string,
): CriterionElement {
  const current = catalog.evaluationCriteria.get(fileId);
  if (current?.isMember) {
    return { sourcePath, fileId, id: fileId, current, draft, settings: { ...current, ...draft } };
  }
  return {
    sourcePath,
    fileId,
    id: newIdOf(sourcePath),
    current: null,
    draft,
    settings: { ...DEFAULT_EVALUATION_CRITERION_SETTINGS, ...draft },
  };
}

/**
 * ファイルのパッケージの1件の、復元先の対象と重ねた設定を決める。
 * 本人が管理者として登録されている既存のパッケージだけを更新し、`appAdmin`だけで管理できるパッケージは作成する。
 */
function packageElementOf(
  { id: fileId, components, ...input }: RestorePointPackageInput,
  sourcePath: string,
  catalog: SettingsRestoreCatalog,
  newIdOf: (sourcePath: string) => string,
): PackageElement {
  const current = catalog.pointPackages.get(fileId);
  if (current?.isMember) {
    const { description, relatedUrl, status, isPublic } = current;
    return {
      sourcePath,
      fileId,
      id: fileId,
      current,
      components,
      settings: { description, relatedUrl, status, isPublic, ...input },
    };
  }
  return {
    sourcePath,
    fileId,
    id: newIdOf(sourcePath),
    current: null,
    components,
    settings: { ...DEFAULT_POINT_PACKAGE_SETTINGS, ...input },
  };
}

// --------------------------------------------------

/**
 * ファイル内の参照を、復元先の対象のIDへ解決する。
 * ファイル内の同じ種類の要素を先に探し、なければファイル外の存在する対象とする。
 */
class ReferenceResolver {
  readonly #criteriaByFileId: Map<string, CriterionElement>;
  readonly #packagesByFileId: Map<string, PackageElement>;

  constructor(
    private readonly catalog: SettingsRestoreCatalog,
    readonly criteria: readonly CriterionElement[],
    readonly packages: readonly PackageElement[],
  ) {
    this.#criteriaByFileId = new Map(criteria.map((element) => [element.fileId, element]));
    this.#packagesByFileId = new Map(packages.map((element) => [element.fileId, element]));
  }

  /**
   * 評価軸のIDを、復元先のIDへ解決する。
   */
  criterionIdOf(fileId: string): string {
    return this.#criteriaByFileId.get(fileId)?.id ?? fileId;
  }

  /**
   * パッケージの構成要素を、復元先のIDへ解決する。
   * ファイル外の要素は、公開か本人が管理できる対象と、更新する対象の今の構成にある対象だけを使える。
   * 使えない要素があれば、その全要素の誤りを返す。
   */
  resolveComponents(
    element: PackageElement,
  ): { components: PointPackageComponent[] } | { errors: UsecaseFieldError[] } {
    const keptKeys = new Set((element.current?.components ?? []).map(componentKeyOf));
    const errors = element.components.flatMap((component, index) => {
      if (this.#fileElementOf(component) !== undefined) return [];
      const external =
        component.type === "AXIS"
          ? this.catalog.evaluationCriteria.get(component.id)
          : this.catalog.pointPackages.get(component.id);
      if (
        external !== undefined &&
        (external.isPublic || external.manageable || keptKeys.has(componentKeyOf(component)))
      ) {
        return [];
      }
      const idField = component.type === "AXIS" ? "evaluationCriterionId" : "pointPackageId";
      return [referenceNotFound(`${element.sourcePath}.components.${index}.${idField}`)];
    });
    if (errors.length > 0) return { errors };
    return {
      components: element.components.map((component) => ({
        ...component,
        id: this.#fileElementOf(component)?.id ?? component.id,
      })),
    };
  }

  /**
   * 公式パッケージの登録を、復元先のIDへ解決する。
   * ファイル外のパッケージは、公開か本人が管理できるものと、今の登録にあるものだけを使える。
   */
  resolveRegistrationTargets(
    targets: AutoDistributionSettings["targets"],
  ): { targets: ResolvedRegistrationTarget[] } | { errors: UsecaseFieldError[] } {
    const keptIds = new Set(
      this.catalog.autoDistributionSetting?.targets.map(({ pointPackageId }) => pointPackageId),
    );
    const errors = targets.flatMap(({ pointPackageId }, index) => {
      if (this.#packagesByFileId.has(pointPackageId)) return [];
      const external = this.catalog.pointPackages.get(pointPackageId);
      if (
        external !== undefined &&
        (external.isPublic || external.manageable || keptIds.has(pointPackageId))
      ) {
        return [];
      }
      return [
        referenceNotFound(`settings.pointPackageRegistration.targets.${index}.pointPackageId`),
      ];
    });
    if (errors.length > 0) return { errors };
    return {
      targets: targets.map(({ pointPackageId, weight }) => {
        const element = this.#packagesByFileId.get(pointPackageId) ?? null;
        return { pointPackageId: element?.id ?? pointPackageId, weight, element };
      }),
    };
  }

  /**
   * 交換倍率の検査に使う評価軸を、復元先のIDを鍵として返す。
   * ファイル内の評価軸は、重ねた設定で本人が管理できるものとする。
   */
  exchangeRateCriteria(): Map<string, ExchangeRateCriterion> {
    const criteria = new Map<string, ExchangeRateCriterion>();
    for (const {
      id,
      name,
      isPublic,
      exchangeEnabled,
      manageable,
    } of this.catalog.evaluationCriteria.values()) {
      criteria.set(id, { id, name, isPublic, exchangeEnabled, manageable });
    }
    for (const { id, settings } of this.criteria) {
      const { name, isPublic, exchangeEnabled } = settings;
      criteria.set(id, { id, name, isPublic, exchangeEnabled, manageable: true });
    }
    return criteria;
  }

  /**
   * 構成の検証に使う構成要素の情報を、`componentKeyOf`のキーで返す。
   * ファイル外の対象は今の情報、ファイル内の要素は重ねた設定で本人が管理できるものとする。
   */
  componentTargets(): Map<string, ComponentTarget> {
    const axisOf = (
      id: string,
      { name, status, isPublic, minimumUnit, buyNowEnabled }: EvaluationCriterionSettings,
      manageable: boolean,
    ): ComponentTarget => ({
      type: "AXIS",
      id,
      name,
      status,
      isPublic,
      manageable,
      minimumUnit,
      buyNowEnabled,
    });
    const packageOf = (
      id: string,
      { name, status, isPublic }: Omit<PointPackageSettings, "components">,
      manageable: boolean,
    ): ComponentTarget => ({ type: "PACKAGE", id, name, status, isPublic, manageable });
    const targets = [
      ...[...this.catalog.evaluationCriteria.values()].map((criterion) =>
        axisOf(criterion.id, criterion, criterion.manageable),
      ),
      ...[...this.catalog.pointPackages.values()].map((pointPackage) =>
        packageOf(pointPackage.id, pointPackage, pointPackage.manageable),
      ),
      ...this.criteria.map(({ id, settings }) => axisOf(id, settings, true)),
      ...this.packages.map(({ id, settings }) => packageOf(id, settings, true)),
    ];
    return new Map(targets.map((target) => [componentKeyOf(target), target]));
  }

  /**
   * 構成要素が指すファイル内の要素を返す。
   */
  #fileElementOf(component: PointPackageComponent): CriterionElement | PackageElement | undefined {
    return component.type === "AXIS"
      ? this.#criteriaByFileId.get(component.id)
      : this.#packagesByFileId.get(component.id);
  }
}

/**
 * 復元先のIDへ解決した登録の1件。
 * `element`は、ファイル内のパッケージを指す場合のその要素とする。
 */
interface ResolvedRegistrationTarget {
  pointPackageId: string;
  weight: number;
  element: PackageElement | null;
}

// --------------------------------------------------

/**
 * ファイルの全パッケージの構成を解決し、作成・更新する予定の構成を重ねた読み出し先で検証する。
 * 予定の構成と、解決した登録の対象から辿る子パッケージは、検証の前に階層ごとにまとめて読む。
 * 参照を解決できないパッケージを含むパッケージは検証しない。
 * 誤りは`errors`へ足し、検証できた構成は割合を正規化して、パッケージの位置ごとに返す。
 */
async function planCompositions(
  pointPackageVersions: PointPackageVersionSource,
  { actorId, now, resolver }: PlanningContext,
  registrationTargets: readonly ResolvedRegistrationTarget[],
  errors: UsecaseFieldError[],
) {
  const resolved = resolver.packages.map((element) => {
    const result = resolver.resolveComponents(element);
    if ("errors" in result) {
      errors.push(...result.errors);
      return null;
    }
    return result.components;
  });
  const planned = new Map<string, PlannedComposition>(
    resolver.packages.flatMap((element, index) => {
      const components = resolved[index]!;
      if (components === null) return [];
      // 割合の安全整数の範囲を超える構成は、その要素の検証で拒否するため、そのままの割合で重ねる。
      const normalized = normalizeComponentWeights(components) ?? components;
      return [[element.id, { status: element.settings.status, components: normalized }]];
    }),
  );
  const blocked = blockedPackageIdsOf(resolver.packages, planned);
  const source = compositionOverlaySourceOf(
    new PointPackageVersionCache(pointPackageVersions),
    resolver.componentTargets(),
    planned,
  );
  await prefetchChildPackages(
    source,
    [
      ...[...planned.values()].flatMap(({ components }) => components),
      // 登録の展開の検証も同じ読み出し先を使うため、登録の対象からも辿る。
      ...registrationTargets.map(({ pointPackageId }) => ({
        type: "PACKAGE" as const,
        id: pointPackageId,
        weight: 1,
      })),
    ],
    now,
  );

  const normalized: (PointPackageComponent[] | null)[] = [];
  for (const [index, element] of resolver.packages.entries()) {
    const components = resolved[index]!;
    if (components === null || blocked.has(element.id)) {
      normalized.push(null);
      continue;
    }
    try {
      normalized.push(
        await validatePointPackageComposition(source, {
          pointPackageId: element.id,
          status: element.settings.status,
          components,
          keptComponents: element.current?.components ?? [],
          actorId,
          now,
        }),
      );
    } catch (error) {
      errors.push(...prefixedErrorsOf(error, element.sourcePath));
      normalized.push(null);
    }
  }
  return { source, normalized };
}

/**
 * 参照を解決できなかったファイル内のパッケージを、構成で直接・間接に含むパッケージのIDを返す。
 * これらは展開できないため検証せず、解決できなかったパッケージの誤りだけを返す。
 */
function blockedPackageIdsOf(
  packages: readonly PackageElement[],
  planned: ReadonlyMap<string, PlannedComposition>,
): Set<string> {
  const blocked = new Set(packages.flatMap(({ id }) => (planned.has(id) ? [] : [id])));
  for (let changed = blocked.size > 0; changed;) {
    changed = false;
    for (const [id, { components }] of planned) {
      if (blocked.has(id)) continue;
      if (
        components.some((component) => component.type === "PACKAGE" && blocked.has(component.id))
      ) {
        blocked.add(id);
        changed = true;
      }
    }
  }
  return blocked;
}

/**
 * 公式パッケージの登録と自動分配の設定の全置換を計画する。
 * 登録の配分割合を正規化し、計算条件が変われば新しいバージョンを、並べ替えだけなら表示順の書き換えを、同じなら何も書かない。
 * 有効にして計算条件が変わる場合は、予定の構成を重ねた読み出し先で全登録の展開の上限を検証する。
 * パッケージの構成に誤りがある間は、展開を検証しない。
 * 登録の対象は、構成の計画の前に復元先のIDへ解決したもの（`resolved`）を使う。
 */
async function planRegistration(
  {
    registration,
    resolved,
  }: {
    registration: AutoDistributionSettings;
    resolved: ReturnType<ReferenceResolver["resolveRegistrationTargets"]>;
  },
  source: PointPackageVersionSource,
  { actorId, now, catalog }: PlanningContext,
  { validatesExpansion }: { validatesExpansion: boolean },
): Promise<
  { step: PlannedStep; preview: PointPackageRegistrationPreview } | { errors: UsecaseFieldError[] }
> {
  if ("errors" in resolved) return { errors: resolved.errors };
  const latest = catalog.autoDistributionSetting;
  const next = {
    ...registration,
    targets: normalizeTargetWeights(
      resolved.targets.map(({ pointPackageId, weight }) => ({ pointPackageId, weight })),
    ),
  };
  const changesCalculation = latest === null || !hasSameCalculation(latest, next);
  if (validatesExpansion && next.enabled && changesCalculation) {
    try {
      await validateExpansion(source, next.targets, now);
    } catch (error) {
      return { errors: prefixedErrorsOf(error, "settings.pointPackageRegistration") };
    }
  }
  const changes: SettingsRestoreChange[] = changesCalculation
    ? [
        {
          type: "AUTO_DISTRIBUTION_VERSION",
          userId: actorId,
          settings: next,
          effectiveAt: nextEffectiveAt(now, latest?.effectiveAt ?? null),
        },
      ]
    : hasSameOrder(latest.targets, next.targets)
      ? []
      : [
          {
            type: "AUTO_DISTRIBUTION_REORDER",
            versionId: latest.id,
            pointPackageIds: next.targets.map(({ pointPackageId }) => pointPackageId),
          },
        ];
  return {
    step: {
      targetType: "POINT_PACKAGE_REGISTRATION",
      action: "UPDATE",
      sourcePath: "settings.pointPackageRegistration",
      currentVersion: null,
      id: null,
      version: null,
      changes,
    },
    preview: {
      enabled: next.enabled,
      distributionBasis: next.distributionBasis,
      distributionValue:
        next.distributionValue === null ? null : formatAmount(next.distributionValue),
      targets: next.targets.map(({ pointPackageId, weight }, index) => {
        const { element } = resolved.targets[index]!;
        return {
          pointPackageId: element !== null && element.current === null ? null : pointPackageId,
          sourcePath: element?.sourcePath ?? null,
          weight,
        };
      }),
    },
  };
}

/**
 * 交換倍率の1件を、方向をキーとして計画する。
 * 通常の交換倍率の変更と同じく、交換先の評価軸の管理権限と、交換元の評価軸の閲覧権限を検査する。
 * 解決できない評価軸は`REFERENCE_NOT_FOUND`、管理できない公開の交換先は`PERMISSION_DENIED`とする。
 * 倍率と状態が今の設定と同じなら、書き込まずに`version`だけを照らす。
 */
function planExchangeRate(
  { multiplier, status, ...filePair }: RestoreExchangeRateInput,
  sourcePath: string,
  resolver: ReferenceResolver,
  {
    criteria,
    currentRates,
    now,
  }: {
    criteria: Map<string, ExchangeRateCriterion>;
    currentRates: Map<string, ExchangeRate>;
    now: number;
  },
): { step: PlannedStep } | { error: UsecaseFieldError } {
  const pair = {
    sourceEvaluationCriterionId: resolver.criterionIdOf(filePair.sourceEvaluationCriterionId),
    targetEvaluationCriterionId: resolver.criterionIdOf(filePair.targetEvaluationCriterionId),
  };
  const current = currentRates.get(pairKeyOf(pair));
  const expectedVersion = current?.version ?? null;
  const failure = findItemFailure(
    { ...pair, operation: "SAVE", expectedVersion },
    criteria,
    current,
  );
  if (failure !== null) {
    const field = `${sourcePath}.${failure.field}`;
    return {
      error:
        failure.code === "PERMISSION_DENIED"
          ? { field, code: "PERMISSION_DENIED", message: "Choose a target you can manage." }
          : referenceNotFound(field),
    };
  }
  const unchanged =
    current !== undefined && current.multiplier.isEqualTo(multiplier) && current.status === status;
  return {
    step: {
      targetType: "EXCHANGE_RATE",
      action: current === undefined ? "CREATE" : "UPDATE",
      sourcePath,
      currentVersion: expectedVersion,
      id: null,
      version: current === undefined ? 1 : unchanged ? current.version : current.version + 1,
      changes: unchanged
        ? [{ type: "EXCHANGE_RATE_VERIFY", pair, expectedVersion: current.version }]
        : [
            {
              type: "EXCHANGE_RATE_SAVE",
              change: { ...pair, operation: "SAVE", multiplier, status, expectedVersion },
              now,
            },
          ],
    },
  };
}

/**
 * 本人のプロフィールの設定を計画する。
 * 金額の公開設定は、評価軸の参照を解決し、本人が口座を持つ評価軸だけを反映して、それ以外は飛ばす。
 */
function planProfile(
  patch: UserProfilePatch,
  { actorId, now, catalog, resolver }: PlanningContext,
): { step: PlannedStep; skipped: SettingsRestoreSkip[] } {
  const skipped: SettingsRestoreSkip[] = [];
  const amountVisibilities: PointAmountVisibilityChange[] = [];
  for (const [index, item] of (patch.points?.items ?? []).entries()) {
    const evaluationCriterionId = resolver.criterionIdOf(item.evaluationCriterionId);
    if (catalog.pointAccountEvaluationCriterionIds.has(evaluationCriterionId)) {
      amountVisibilities.push({ ...item, evaluationCriterionId });
    } else {
      skipped.push({
        sourcePath: `settings.profile.points.items.${index}`,
        code: "POINT_ACCOUNT_NOT_FOUND",
      });
    }
  }
  return {
    step: {
      targetType: "PROFILE",
      action: "UPDATE",
      sourcePath: "settings.profile",
      currentVersion: null,
      id: null,
      version: null,
      changes: [
        {
          type: "PROFILE",
          userId: actorId,
          update: { settings: toProfileSettings(patch), amountVisibilities, now },
        },
      ],
    },
    skipped,
  };
}

/**
 * 評価軸の1件の作成・更新を計画する。
 * 作成した評価軸は、本人を管理者にする。
 */
function criterionStepOf(
  { sourcePath, id, current, draft, settings }: CriterionElement,
  { actorId, now }: PlanningContext,
): PlannedStep {
  const step = { targetType: "EVALUATION_CRITERION", sourcePath, id } as const;
  if (current === null) {
    return {
      ...step,
      action: "CREATE",
      currentVersion: null,
      version: 1,
      changes: [{ type: "EVALUATION_CRITERION_CREATE", criterion: { id, settings, actorId, now } }],
    };
  }
  const unchanged = hasSameEvaluationCriterionSettings(current, settings);
  return {
    ...step,
    action: "UPDATE",
    currentVersion: current.version,
    version: unchanged ? current.version : current.version + 1,
    changes: [
      unchanged
        ? { type: "EVALUATION_CRITERION_VERIFY", id, expectedVersion: current.version }
        : {
            type: "EVALUATION_CRITERION_UPDATE",
            update: evaluationCriterionUpdateOf(current, draft, {
              expectedVersion: current.version,
              actorId,
              now,
            }),
          },
    ],
  };
}

/**
 * パッケージの1件の作成・更新を、検証して正規化した構成で計画する。
 * 作成したパッケージは、本人を管理者にする。
 */
function packageStepOf(
  { sourcePath, id, current, settings: scalarSettings }: PackageElement,
  components: PointPackageComponent[],
  { actorId, now }: PlanningContext,
): PlannedStep {
  const settings = { ...scalarSettings, components };
  const step = { targetType: "POINT_PACKAGE", sourcePath, id } as const;
  if (current === null) {
    return {
      ...step,
      action: "CREATE",
      currentVersion: null,
      version: 1,
      changes: [{ type: "POINT_PACKAGE_CREATE", pointPackage: { id, settings, actorId, now } }],
    };
  }
  const unchanged = hasSamePointPackageSettings(current, settings);
  return {
    ...step,
    action: "UPDATE",
    currentVersion: current.version,
    version: unchanged ? current.version : current.version + 1,
    changes: [
      unchanged
        ? { type: "POINT_PACKAGE_VERIFY", id, expectedVersion: current.version }
        : {
            type: "POINT_PACKAGE_UPDATE",
            update: {
              id,
              expectedVersion: current.version,
              settings,
              actorId,
              now,
              statusChanged: settings.status !== current.status,
              compositionChange: compositionChangeOf(current, settings, now),
            },
          },
    ],
  };
}

// --------------------------------------------------

/**
 * 確定の変更の種類の、batchに並べる順。
 * 参照される評価軸・パッケージを、参照する変更より前に置く。
 */
const CHANGE_ORDER = [
  "EVALUATION_CRITERION_CREATE",
  "EVALUATION_CRITERION_UPDATE",
  "EVALUATION_CRITERION_VERIFY",
  "POINT_PACKAGE_CREATE",
  "POINT_PACKAGE_UPDATE",
  "POINT_PACKAGE_VERIFY",
  "EXCHANGE_RATE_SAVE",
  "EXCHANGE_RATE_VERIFY",
  "PROFILE",
  "AUTO_DISTRIBUTION_VERSION",
  "AUTO_DISTRIBUTION_REORDER",
] as const satisfies readonly SettingsRestoreChange["type"][];

/**
 * 確定の変更を、種類の順に並べる。
 * 作成するパッケージは、構成で参照する作成するパッケージを先にする。
 */
function changeOrderOf(changes: readonly SettingsRestoreChange[]): SettingsRestoreChange[] {
  const sorted = changes.toSorted(
    (left, right) => CHANGE_ORDER.indexOf(left.type) - CHANGE_ORDER.indexOf(right.type),
  );
  const creations = new Map(
    sorted.flatMap((change) =>
      change.type === "POINT_PACKAGE_CREATE" ? [[change.pointPackage.id, change] as const] : [],
    ),
  );
  const ordered: SettingsRestoreChange[] = [];
  const visit = (id: string) => {
    const change = creations.get(id);
    if (change === undefined) return;
    // 循環は検証で拒否しているため、訪れた作成は消して重ねて並べない。
    creations.delete(id);
    for (const component of change.pointPackage.settings.components) {
      if (component.type === "PACKAGE") visit(component.id);
    }
    ordered.push(change);
  };
  for (const change of sorted) {
    if (change.type === "POINT_PACKAGE_CREATE") visit(change.pointPackage.id);
    else ordered.push(change);
  }
  return ordered;
}

/**
 * 構成・登録の検証の誤りの`field`へ、ファイル内の要素のパスを前に付ける。
 * 入力エラー以外は投げ直す。
 */
function prefixedErrorsOf(error: unknown, prefix: string): UsecaseFieldError[] {
  if (!(error instanceof UsecaseError) || error.code !== "VALIDATION_FAILED") throw error;
  return (error.details.errors ?? []).map((fieldError) => ({
    ...fieldError,
    field: fieldError.field === undefined ? prefix : `${prefix}.${fieldError.field}`,
  }));
}

/**
 * 解決できない参照の誤りを作る。
 */
function referenceNotFound(field: string): UsecaseFieldError {
  return {
    field,
    code: "REFERENCE_NOT_FOUND",
    message: "Fix the reference to an existing item you can view.",
  };
}
