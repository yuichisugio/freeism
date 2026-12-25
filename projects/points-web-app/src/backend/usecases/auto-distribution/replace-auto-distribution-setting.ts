import {
  type AutoDistributionSettings,
  type AutoDistributionSettingVersion,
  type AutoDistributionSettingView,
  describeAutoDistributionSetting,
  hasSameCalculation,
  hasSameOrder,
  normalizeTargetWeights,
} from "../../domain/auto-distribution/auto-distribution-setting";
import { componentKeyOf } from "../../domain/point-packages/point-package";
import {
  expandRegisteredPointPackages,
  type PointPackageVersionSource,
} from "../../domain/point-packages/point-package-expansion";
import { nextEffectiveAt } from "../../domain/versioning/effective-version";
import type { AutoDistributionSettingRepository } from "../ports/auto-distribution-setting-repository";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { PointPackageRepository } from "../ports/point-package-repository";
import { runAudited } from "../run-audited";
import { UsecaseError, type UsecaseFieldError } from "../usecase-error";

/**
 * 設定の保存に使う保存先。
 */
export interface AutoDistributionSettingDependencies {
  autoDistributionSettings: AutoDistributionSettingRepository;
  pointPackages: PointPackageRepository;
  logWriter: LogWriter;
}

/**
 * 本人の公式パッケージ・自動分配の設定全体を保存し、保存後の設定を返す。
 * 新しく登録できるのは公開のパッケージと本人が編集できる非公開のパッケージとし、最新のバージョンに登録済みのものは非公開でも残せる。
 * 有効にして計算条件が変わる保存では、登録を停止中のパッケージも含めて現在の時刻で展開し、辿る構成行の上限を検証する。
 * 無効の設定は分配に使わず、並べ替えは計算条件を変えないため、展開を検証しない。
 * 計算条件が変わる保存は新しいバージョンを足し、並べ替えだけなら最新のバージョンの表示順を書き換え、同じ内容なら書き込まない。
 * 保存の競合は検査せず、あとから保存した内容を確定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#put-apiv1meauto-distribution-setting
 * @see ../../http/routes/auto-distribution-setting-routes.worker.test.ts
 */
export async function replaceAutoDistributionSetting(
  { autoDistributionSettings, pointPackages, logWriter }: AutoDistributionSettingDependencies,
  {
    userId,
    settings,
    audit,
  }: { userId: string; settings: AutoDistributionSettings; audit: AuditContext },
): Promise<AutoDistributionSettingView> {
  return runAudited(
    logWriter,
    {
      ...audit,
      operation: "replaceAutoDistributionSetting",
      resourceType: "AUTO_DISTRIBUTION_SETTING",
    },
    async () => {
      const latest = await autoDistributionSettings.findLatest(userId);
      const now = Date.now();
      const next = { ...settings, targets: normalizeTargetWeights(settings.targets) };
      await validateTargets(pointPackages, { userId, next, latest });
      const changesCalculation = latest === null || !hasSameCalculation(latest, next);
      if (next.enabled && changesCalculation) {
        await validateExpansion(pointPackages, next.targets, now);
      }

      if (changesCalculation) {
        const effectiveAt = nextEffectiveAt(now, latest?.effectiveAt ?? null);
        return describeAutoDistributionSetting(
          await autoDistributionSettings.addVersion(userId, next, effectiveAt),
        );
      }
      if (!hasSameOrder(latest.targets, next.targets)) {
        await autoDistributionSettings.reorder(
          latest.id,
          next.targets.map(({ pointPackageId }) => pointPackageId),
        );
      }
      return describeAutoDistributionSetting({ ...latest, targets: next.targets });
    },
  );
}

// --------------------------------------------------

/**
 * 登録するパッケージが使えるかを検証する。
 * 存在しないパッケージと、新しく登録する編集権限のない非公開パッケージは区別せず、`AUTO_DISTRIBUTION_TARGET_UNAVAILABLE`とする。
 */
async function validateTargets(
  pointPackages: PointPackageRepository,
  {
    userId,
    next,
    latest,
  }: {
    userId: string;
    next: AutoDistributionSettings;
    latest: AutoDistributionSettingVersion | null;
  },
): Promise<void> {
  const components = next.targets.map(({ pointPackageId }) => ({
    type: "PACKAGE" as const,
    id: pointPackageId,
  }));
  const found = await pointPackages.findComponentTargets(userId, components);
  const keptIds = new Set(latest?.targets.map(({ pointPackageId }) => pointPackageId));
  const errors = components.flatMap((component, index): UsecaseFieldError[] => {
    const target = found.get(componentKeyOf(component));
    const available =
      target !== undefined && (target.isPublic || target.manageable || keptIds.has(component.id));
    return available
      ? []
      : [
          {
            field: `targets.${index}.pointPackageId`,
            code: "AUTO_DISTRIBUTION_TARGET_UNAVAILABLE",
            message: "Choose an available point package.",
          },
        ];
  });
  if (errors.length > 0) throw new UsecaseError("VALIDATION_FAILED", { errors });
}

/**
 * 全登録を現在の時刻で展開し、辿る構成行と割合の上限を検証する。
 * 設定復元は、ファイルで作成・更新するパッケージを重ねた読み出し先で使う。
 */
export async function validateExpansion(
  pointPackages: PointPackageVersionSource,
  targets: AutoDistributionSettings["targets"],
  now: number,
): Promise<void> {
  const expansion = await expandRegisteredPointPackages(pointPackages, targets, {
    referenceAt: now,
    excludesInactivePackages: false,
  });
  if (!expansion.ok) {
    throw new UsecaseError("VALIDATION_FAILED", {
      errors: [
        {
          field: "targets",
          code: "POINT_PACKAGE_LIMIT_EXCEEDED",
          message: "Reduce the point packages.",
        },
      ],
    });
  }
}
