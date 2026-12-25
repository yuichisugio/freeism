import { createHash } from "node:crypto";

import type {
  IdempotencyRecord,
  IdempotencyResultRepository,
  IdempotencyScope,
  IdempotentOutcome,
} from "./ports/idempotency-result-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

interface IdempotentRequest extends IdempotencyScope {
  /**
   * 経路のパラメーターと、検証・正規化を済ませた本文を合わせた値。
   * 項目の順が要求ごとに変わらないように、検証の定義が出力した値から組み立てる。
   */
  payload: unknown;
}

/** 業務条件の検証と計算を済ませ、確定だけを残した操作。 */
interface PreparedOperation<Data> extends IdempotentOutcome<Data> {
  /** 業務変更と`record`を、同じ原子処理で保存する。 */
  commit: (record: IdempotencyRecord) => Promise<void>;
}

/**
 * `Idempotency-Key`を必須とする操作を、同じ要求につき1回だけ確定する。
 * 有効な結果があれば`prepare`を呼ばずに初回の結果を返すため、業務条件の検証は`prepare`の中で行う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export async function executeIdempotently<Data>(
  { idempotencyResults }: { idempotencyResults: IdempotencyResultRepository },
  { payload, ...scope }: IdempotentRequest,
  prepare: () => Promise<PreparedOperation<Data>>,
): Promise<IdempotentOutcome<Data>> {
  const payloadHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");

  const findReplay = async () => {
    const stored = await idempotencyResults.findValid(scope, new Date());
    if (!stored) return undefined;
    if (stored.payloadHash !== payloadHash) throw new UseCaseError("IDEMPOTENCY_KEY_REUSED");
    return { responseStatus: stored.responseStatus, data: stored.data as Data };
  };

  const replay = await findReplay();
  if (replay) return replay;
  try {
    const { responseStatus, data, commit } = await prepare();
    await commit({ ...scope, payloadHash, responseStatus, data, createdAt: new Date() });
    return { responseStatus, data };
  } catch (error) {
    // 重なった同じ要求が先に確定すると、一意制約か業務条件で失敗するため、その結果を返す。
    const concurrentResult = await findReplay();
    if (concurrentResult) return concurrentResult;
    throw error;
  }
}
