import { nanoid } from "nanoid";

import {
  createIdempotencyResult,
  type IdempotencyResult,
} from "../../domain/idempotency/idempotency-result";
import {
  executeIdempotently,
  type IdempotencyDependencies,
  type IdempotentRequest,
} from "../idempotency/execute-idempotently";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  planSettingsRestore,
  type RestoreSettings,
  type SettingsRestorePlanningDependencies,
  type SettingsRestorePreview,
  type SettingsRestoreResult,
} from "./plan-settings-restore";

/**
 * 確定の応答と、再送に返す結果の本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1mesettings-restores
 */
export interface SettingsRestoreResultData {
  results: SettingsRestoreResult[];
}

/**
 * 設定復元の計画を確かめ、確認の内容と`validationHash`を返す。
 * 何も保存せず、新しいIDも発行しない。
 * `administrationAllowed`は、要求に管理者の権限を使う変更が許されているか（Cookieセッションか、OAuth認証の`points:admin`）とする。
 * `settingsHash`は、ファイルの設定を正規化したJSONのハッシュとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1mesettings-restorespreview
 * @see ../../http/routes/settings-restore-routes.worker.test.ts
 */
export async function previewSettingsRestore(
  dependencies: SettingsRestorePlanningDependencies,
  {
    actorId,
    settings,
    settingsHash,
    administrationAllowed,
  }: {
    actorId: string;
    settings: RestoreSettings;
    settingsHash: string;
    administrationAllowed: boolean;
  },
): Promise<SettingsRestorePreview> {
  const { preview } = await planSettingsRestore(dependencies, {
    actorId,
    settings,
    settingsHash,
    now: Date.now(),
    newIdOf: (sourcePath) => `new:${sourcePath}`,
    administrationAllowed,
  });
  return preview;
}

/**
 * 確認した計画で設定を復元する。
 * 今の本人・管理権限・`version`・参照先で計画し直し、`validationHash`が違えば`CONFIRMATION_CHANGED`とする。
 * 新しいIDを発行し、作成・更新・本人の設定と冪等性の結果を1つの原子処理で確定する。
 * 確定の時点で照らした`version`か参照先が変わっていれば、何も保存せずに`CONFIRMATION_CHANGED`とする。
 * 同じ`Idempotency-Key`の再送には、作成したIDを含む保存した結果を返し、監査ログを重ねて記録しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1mesettings-restores
 * @see ../../http/routes/settings-restore-routes.worker.test.ts
 */
export async function commitSettingsRestore(
  {
    idempotency,
    logWriter,
    ...dependencies
  }: SettingsRestorePlanningDependencies & {
    idempotency: IdempotencyDependencies;
    logWriter: LogWriter;
  },
  {
    actorId,
    settings,
    settingsHash,
    validationHash,
    administrationAllowed,
    request,
    audit,
  }: {
    actorId: string;
    settings: RestoreSettings;
    settingsHash: string;
    validationHash: string;
    administrationAllowed: boolean;
    request: IdempotentRequest;
    audit: AuditContext;
  },
): Promise<IdempotencyResult<SettingsRestoreResultData>> {
  return executeIdempotently(idempotency, request, {
    execute: () =>
      runAudited(
        logWriter,
        { ...audit, operation: "commitSettingsRestore", resourceType: "SETTINGS_RESTORE" },
        async () => {
          const plan = await planSettingsRestore(dependencies, {
            actorId,
            settings,
            settingsHash,
            now: request.now,
            newIdOf: () => nanoid(),
            administrationAllowed,
          });
          if (plan.preview.validationHash !== validationHash) {
            throw new UsecaseError("CONFIRMATION_CHANGED");
          }
          const result = createIdempotencyResult<SettingsRestoreResultData>({
            scope: request.scope,
            requestHash: request.requestHash,
            status: 200,
            resultId: null,
            data: { results: plan.results },
            committedAt: request.now,
            followUpPending: false,
            inputPending: false,
          });
          if (!(await dependencies.settingsRestores.apply(plan.changes, result))) {
            throw new UsecaseError("CONFIRMATION_CHANGED");
          }
          return result;
        },
        (result) => ({ affectedCount: result.data.results.length }),
      ),
  });
}
