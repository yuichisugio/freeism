import type { ExchangeRepository } from "../ports/exchange-repository";
import { type ExchangeRequest, type ExchangeView, planExchange } from "./plan-exchange";

/**
 * 本人の交換を計算し、確認の項目と、確定で送り返す`validationHash`を返す。
 * 何も書かない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meexchangespreview
 * @see ../../http/routes/exchange-routes.worker.test.ts
 */
export async function previewExchange(
  exchanges: Pick<ExchangeRepository, "readStateForRows">,
  { userId, request }: { userId: string; request: ExchangeRequest },
): Promise<ExchangeView & { validationHash: string }> {
  const { view, validationHash } = await planExchange(exchanges, { userId, request });
  return { ...view, validationHash };
}
