import { nanoid } from "nanoid";

import { createIdempotencyResult } from "../../domain/idempotency/idempotency-result";
import {
  DEFAULT_POINT_PACKAGE_SETTINGS,
  type PointPackageSettings,
} from "../../domain/point-packages/point-package";
import {
  executeIdempotently,
  type IdempotencyDependencies,
  type IdempotentRequest,
} from "../idempotency/execute-idempotently";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { PointPackageRepository } from "../ports/point-package-repository";
import { runAudited } from "../run-audited";
import { validatePointPackageComposition } from "./validate-point-package-composition";

/**
 * 作成で指定するパッケージの設定と全構成。
 * 名前と構成を必須とし、省いた項目には初期値を使う。
 */
export type PointPackageDraft = Pick<PointPackageSettings, "name" | "components"> &
  Partial<PointPackageSettings>;

/**
 * 作成・更新したパッケージのIDと`version`。
 */
export interface PointPackageRevision {
  id: string;
  version: number;
}

/**
 * 構成を検証してパッケージを作成し、作成者をそのパッケージの管理者にする。
 * 構成の割合は最大公約数で正規化して保存する。
 * 同じ`Idempotency-Key`の再送には、保存した結果を返し、監査ログを重ねて記録しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1point-packages
 * @see ../../http/routes/point-package-routes.worker.test.ts
 */
export async function createPointPackage(
  {
    pointPackages,
    idempotency,
    logWriter,
  }: {
    pointPackages: PointPackageRepository;
    idempotency: IdempotencyDependencies;
    logWriter: LogWriter;
  },
  {
    actorId,
    draft,
    request,
    audit,
  }: {
    actorId: string;
    draft: PointPackageDraft;
    request: IdempotentRequest;
    audit: AuditContext;
  },
) {
  return executeIdempotently(idempotency, request, {
    execute: () =>
      runAudited(
        logWriter,
        { ...audit, operation: "createPointPackage", resourceType: "POINT_PACKAGE" },
        async () => {
          const id = nanoid();
          const settings = { ...DEFAULT_POINT_PACKAGE_SETTINGS, ...draft };
          const components = await validatePointPackageComposition(pointPackages, {
            pointPackageId: id,
            status: settings.status,
            components: settings.components,
            keptComponents: [],
            actorId,
            now: request.now,
          });
          const result = createIdempotencyResult<PointPackageRevision>({
            scope: request.scope,
            requestHash: request.requestHash,
            status: 201,
            resultId: id,
            data: { id, version: 1 },
            committedAt: request.now,
            followUpPending: false,
            inputPending: false,
          });
          await pointPackages.create(
            { id, settings: { ...settings, components }, actorId, now: request.now },
            result,
          );
          return result;
        },
      ),
  });
}
