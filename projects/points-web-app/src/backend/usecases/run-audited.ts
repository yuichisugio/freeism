import type { AuditEntry, LogWriter } from "./ports/log-writer";
import { UsecaseError } from "./usecase-error";

/**
 * 監査で記録する操作の、実行環境・通信ID・処理名・対象の種類。
 */
export type AuditTarget = Pick<
  AuditEntry,
  "environment" | "requestId" | "operation" | "resourceType"
>;

/**
 * 監査の対象の操作を実行し、確定した成功と、業務の条件による拒否を監査ログへ記録する。
 * 成功に加える状態の変化と件数（確定した件数・解除した連携の数）は`describeSuccess`で結果から求める。
 * 連携の解除など、成功の内容を表すコードがある場合は、`describeSuccess`の`code`で`OK`を置き換える。
 * 想定外の例外は記録せず、共通のエラー処理に任せる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 */
export async function runAudited<T>(
  logWriter: LogWriter,
  target: AuditTarget,
  run: () => Promise<T>,
  describeSuccess: (
    result: T,
  ) => Partial<
    Pick<
      AuditEntry,
      "code" | "affectedCount" | "releasedLinkCount" | "previousStatus" | "nextStatus"
    >
  > = () => ({}),
): Promise<T> {
  let result: T;
  try {
    result = await run();
  } catch (error) {
    if (error instanceof UsecaseError) {
      logWriter.audit({ ...target, outcome: "REJECTED", code: error.code });
    }
    throw error;
  }
  logWriter.audit({ ...target, outcome: "SUCCESS", code: "OK", ...describeSuccess(result) });
  return result;
}
