import type { TransferRepository } from "../ports/transfer-repository";
import { planTransfer, type TransferRequest, type TransferView } from "./plan-transfer";

/**
 * 本人の譲渡を検証し、確認の項目と、確定で送り返す`validationHash`を返す。
 * 何も書かない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1metransferspreview
 * @see ../../http/routes/transfer-routes.worker.test.ts
 */
export async function previewTransfer(
  transfers: Pick<TransferRepository, "readStateForRows">,
  { senderId, request }: { senderId: string; request: TransferRequest },
): Promise<TransferView & { validationHash: string }> {
  const { view, validationHash } = await planTransfer(transfers, { senderId, request });
  return { ...view, validationHash };
}
