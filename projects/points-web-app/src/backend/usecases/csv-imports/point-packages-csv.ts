import { nanoid } from "nanoid";

import {
  componentKeyOf,
  normalizeComponentWeights,
  POINT_PACKAGE_COMPONENT_LIMIT,
  type PointPackageComponent,
  type PointPackageSettings,
  type PointPackageStatus,
} from "../../domain/point-packages/point-package";
import type { PointPackageVersionSource } from "../../domain/point-packages/point-package-expansion";
import { PointPackageVersionCache } from "../distribution/point-package-version-cache";
import type { IdempotentRequest } from "../idempotency/execute-idempotently";
import type { AuditContext } from "../ports/log-writer";
import type {
  ComponentTarget,
  PointPackageChange,
  PointPackageRepository,
} from "../ports/point-package-repository";
import { compositionChangeOf } from "../point-packages/update-point-package";
import {
  type PointPackageCompositionSource,
  validatePointPackageComposition,
} from "../point-packages/validate-point-package-composition";
import { UsecaseError, type UsecaseFieldError } from "../usecase-error";
import {
  type CsvChangeCommitDependencies,
  type CsvChangePlan,
  type CsvChangePreview,
  commitCsvChanges,
  managedTargetErrorsOf,
  type PlannedCsvChange,
  previewCsvChanges,
} from "./commit-csv-changes";
import { type CsvRow, csvRowFailureOf } from "./csv-import";

/**
 * パッケージのCSVの1行の変更。
 * 保存の行は、説明・関連URLの空欄を空に置き換えた全設定と全構成を持つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
export type PointPackageCsvChange =
  | { operation: "CREATE"; settings: PointPackageSettings }
  | { operation: "UPDATE"; id: string; expectedVersion: number; settings: PointPackageSettings }
  | { operation: "DELETE"; id: string; expectedVersion: number };

/**
 * パッケージのCSVの、確認画面に表示する行。
 * 作成・更新は割合を正規化した全設定と全構成、削除は対象の名前を持つ。
 * 作成の`pointPackageId`・`expectedVersion`は`null`とする。
 */
export type PointPackageCsvView = {
  row: number;
  pointPackageId: string | null;
  expectedVersion: number | null;
} & (({ action: "CREATE" | "UPDATE" } & PointPackageSettings) | { action: "DELETE"; name: string });

/**
 * パッケージのCSVの全行を検証し、確認画面の結果を返す。
 * 何も保存しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 * @see ../../http/routes/csv-import-point-packages.worker.test.ts
 */
export async function previewPointPackagesCsv(
  { pointPackages }: { pointPackages: PointPackageRepository },
  { actorId, rows }: { actorId: string; rows: readonly CsvRow<PointPackageCsvChange>[] },
): Promise<CsvChangePreview<PointPackageCsvView>> {
  return previewCsvChanges(
    await planPointPackageRows(pointPackages, {
      actorId,
      rows,
      phase: "PREVIEW",
      now: Date.now(),
    }),
  );
}

/**
 * パッケージのCSVの全行を今の条件で検証し直し、全行と冪等性の結果を1つの原子処理で確定する。
 * 作成したパッケージは、操作者を管理者にする。
 * 削除するパッケージが参照されていれば、行を特定せずに`409 POINT_PACKAGE_IN_USE`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ../../http/routes/csv-import-point-packages.worker.test.ts
 */
export function commitPointPackagesCsv(
  {
    pointPackages,
    ...dependencies
  }: CsvChangeCommitDependencies & { pointPackages: PointPackageRepository },
  {
    actorId,
    rows,
    validationHash,
    request,
    audit,
  }: {
    actorId: string;
    rows: readonly CsvRow<PointPackageCsvChange>[];
    validationHash: string;
    request: IdempotentRequest;
    audit: AuditContext;
  },
) {
  return commitCsvChanges(dependencies, {
    plan: () =>
      planPointPackageRows(pointPackages, { actorId, rows, phase: "COMMIT", now: request.now }),
    validationHash,
    request,
    audit: { ...audit, operation: "commitPointPackagesCsv", resourceType: "POINT_PACKAGE" },
  });
}

// --------------------------------------------------

/**
 * 保存の行の変更。
 */
type SaveChange = Exclude<PointPackageCsvChange, { operation: "DELETE" }>;

/**
 * 全行のパッケージを検証し、確定する変更を計画する。
 * 既存のパッケージの最新の構成と管理権限、全行の構成要素の情報を、それぞれ1回で読む。
 * 子パッケージのバージョンと構成は、全行の分を階層ごとにまとめて先に読み、行ごとの検証では読み直さない。
 * 構成は、ファイルで更新するパッケージの変更後の構成を重ねて、参照・循環・追加権限・展開の上限を検証する。
 * 削除する行のパッケージを構成に入れた行は、`POINT_PACKAGE_COMPONENT_UNAVAILABLE`とする。
 * 保存の行の直接の構成要素は、ファイル全体で1,000件までとする。
 * `now`は、保存の時刻とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ファイル形式と受付上限
 */
async function planPointPackageRows(
  pointPackages: PointPackageRepository,
  {
    actorId,
    rows,
    phase,
    now,
  }: {
    actorId: string;
    rows: readonly CsvRow<PointPackageCsvChange>[];
    phase: "PREVIEW" | "COMMIT";
    now: number;
  },
): Promise<CsvChangePlan<PointPackageCsvView>> {
  const targetOf = (input: PointPackageCsvChange) => (input.operation === "CREATE" ? null : input);
  const current = await pointPackages.findManyForActor(
    rows.flatMap(({ input }) => targetOf(input)?.id ?? []),
    actorId,
  );
  const errors = managedTargetErrorsOf(rows, targetOf, current, "pointPackageId");
  const failedRows = new Set(errors.map(({ row }) => row));
  const valid = rows.filter(({ row }) => !failedRows.has(row));
  const saves = valid.filter((row): row is CsvRow<SaveChange> => row.input.operation !== "DELETE");

  const limitError = componentLimitErrorOf(saves);
  if (limitError !== null) throw csvRowFailureOf([...errors, limitError], phase);

  const createdIds = new Map(
    saves.flatMap(({ row, input }) => (input.operation === "CREATE" ? [[row, nanoid()]] : [])),
  );
  const deletedIds = new Set(
    valid.flatMap(({ input }) => (input.operation === "DELETE" ? [input.id] : [])),
  );
  const targets = await pointPackages.findComponentTargets(
    actorId,
    saves.flatMap(({ input }) => input.settings.components),
  );
  for (const id of deletedIds) targets.delete(componentKeyOf({ type: "PACKAGE", id }));
  const source = csvOverlaySourceOf(new PointPackageVersionCache(pointPackages), targets, saves);
  await prefetchChildPackages(
    source,
    saves.flatMap(({ input }) => input.settings.components),
    now,
  );

  const normalized = new Map<number, PointPackageComponent[]>();
  for (const { row, input } of saves) {
    try {
      normalized.set(
        row,
        await validatePointPackageComposition(source, {
          pointPackageId: input.operation === "CREATE" ? createdIds.get(row)! : input.id,
          status: input.settings.status,
          components: input.settings.components,
          keptComponents: input.operation === "CREATE" ? [] : current.get(input.id)!.components,
          actorId,
          now,
        }),
      );
    } catch (error) {
      if (!(error instanceof UsecaseError) || error.code !== "VALIDATION_FAILED") throw error;
      // 構成の要素ごとの誤りは、構成の列の誤りとする。
      errors.push(
        ...(error.details.errors ?? []).map(({ code, message }) => ({
          row,
          field: "components",
          code,
          message,
        })),
      );
    }
  }
  if (errors.length > 0) {
    throw csvRowFailureOf(
      errors.toSorted((left, right) => left.row! - right.row!),
      phase,
    );
  }

  const planned = rows.map(
    ({ row, input }): PlannedCsvChange<PointPackageCsvView> & { change: PointPackageChange } => {
      if (input.operation === "DELETE") {
        const { id, expectedVersion } = input;
        const pointPackage = current.get(id)!;
        return {
          view: {
            row,
            action: "DELETE",
            pointPackageId: id,
            expectedVersion,
            name: pointPackage.name,
          },
          result: { row, action: "DELETE", id: null, version: null },
          change: { action: "DELETE", pointPackage, expectedVersion, now },
        };
      }
      const settings = { ...input.settings, components: normalized.get(row)! };
      if (input.operation === "CREATE") {
        const id = createdIds.get(row)!;
        return {
          view: { row, action: "CREATE", pointPackageId: null, expectedVersion: null, ...settings },
          result: { row, action: "CREATE", id, version: 1 },
          duplicateKey: settings.name,
          change: { action: "CREATE", pointPackage: { id, settings, actorId, now } },
        };
      }
      const { id, expectedVersion } = input;
      const pointPackage = current.get(id)!;
      return {
        view: { row, action: "UPDATE", pointPackageId: id, expectedVersion, ...settings },
        result: { row, action: "UPDATE", id, version: expectedVersion + 1 },
        change: {
          action: "UPDATE",
          update: {
            id,
            expectedVersion,
            settings,
            actorId,
            now,
            statusChanged: settings.status !== pointPackage.status,
            compositionChange: compositionChangeOf(pointPackage, settings, now),
          },
        },
      };
    },
  );
  return {
    rows: planned,
    commit: async (result) => {
      const outcome = await pointPackages.applyChanges(
        planned.map(({ change }) => change),
        result,
      );
      if (outcome === "IN_USE") throw new UsecaseError("POINT_PACKAGE_IN_USE");
      return outcome === "APPLIED";
    },
  };
}

/**
 * 保存の行の直接の構成要素を記載順に数え、ファイル全体で上限を超えた最初の行の誤りを返す。
 * 超えなければ`null`を返す。
 */
function componentLimitErrorOf(saves: readonly CsvRow<SaveChange>[]): UsecaseFieldError | null {
  let total = 0;
  for (const { row, input } of saves) {
    total += input.settings.components.length;
    if (total > POINT_PACKAGE_COMPONENT_LIMIT) {
      return {
        row,
        field: "components",
        code: "POINT_PACKAGE_LIMIT_EXCEEDED",
        message: "Reduce the components in the file to 1,000 or fewer in total.",
      };
    }
  }
  return null;
}

/**
 * 構成から辿れる子パッケージのバージョンと構成を、階層ごとにまとめて読む。
 * 読んだ結果は、`source`が包むキャッシュに覚えさせる。
 * ファイルで更新するパッケージは、`source`が重ねた変更後の構成から辿る。
 */
async function prefetchChildPackages(
  source: PointPackageVersionSource,
  components: readonly PointPackageComponent[],
  referenceAt: number,
): Promise<void> {
  const visited = new Set<string>();
  let frontier = components;
  while (true) {
    const ids = [
      ...new Set(
        frontier.flatMap((component) =>
          component.type === "PACKAGE" && !visited.has(component.id) ? [component.id] : [],
        ),
      ),
    ];
    if (ids.length === 0) return;
    for (const id of ids) visited.add(id);
    const versions = await source.listEffectiveVersions(ids, referenceAt);
    frontier = await source.listComponents(
      versions.map((version) => version.id),
      versions.length * POINT_PACKAGE_COMPONENT_LIMIT,
    );
  }
}

/**
 * 構成の検証で読む情報に、ファイルの変更を重ねたものを作る。
 * 構成要素の情報は、全行の分を先に読んだ`targets`を返す。
 * ファイルで更新するパッケージは、変更後の利用状態と構成を持つ合成したバージョン`csv:<ID>`を返し、それ以外は保存先から読む。
 * 新しく作るパッケージはファイル内で参照できないため、重ねない。
 */
function csvOverlaySourceOf(
  pointPackages: PointPackageVersionSource,
  targets: Map<string, ComponentTarget>,
  saves: readonly CsvRow<SaveChange>[],
): PointPackageCompositionSource {
  const updates = new Map<string, { status: PointPackageStatus; versionId: string }>();
  const componentsByVersion = new Map<string, readonly PointPackageComponent[]>();
  for (const { input } of saves) {
    if (input.operation !== "UPDATE") continue;
    const versionId = `csv:${input.id}`;
    const { status, components } = input.settings;
    updates.set(input.id, { status, versionId });
    // 割合の安全整数の範囲を超える構成は、その行の検証で拒否するため、そのままの割合で重ねる。
    componentsByVersion.set(versionId, normalizeComponentWeights(components) ?? components);
  }
  return {
    findComponentTargets: async () => targets,
    listEffectiveVersions: async (pointPackageIds, referenceAt) => {
      const stored = pointPackageIds.filter((id) => !updates.has(id));
      return [
        ...pointPackageIds.flatMap((id) => {
          const update = updates.get(id);
          return update === undefined
            ? []
            : [
                {
                  id: update.versionId,
                  pointPackageId: id,
                  status: update.status,
                  effectiveAt: referenceAt,
                },
              ];
        }),
        ...(stored.length > 0
          ? await pointPackages.listEffectiveVersions(stored, referenceAt)
          : []),
      ];
    },
    listComponents: async (versionIds, limit) => {
      const stored = versionIds.filter((id) => !componentsByVersion.has(id));
      return [
        ...versionIds.flatMap((pointPackageVersionId) =>
          (componentsByVersion.get(pointPackageVersionId) ?? []).map((component) => ({
            ...component,
            pointPackageVersionId,
          })),
        ),
        ...(stored.length > 0 ? await pointPackages.listComponents(stored, limit) : []),
      ].slice(0, limit);
    },
  };
}
