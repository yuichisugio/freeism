import { useState } from "react";

import type { TargetRevision } from "../../shared/contracts/managed-target";
import { useConfirmedCommit } from "./use-confirmed-commit";

/**
 * 評価軸・パッケージの作成を、画面の中の確認の後に確定する操作の状態。
 * 作成には確認の`QUERY`がないため、確認はフォームで検証した本文から画面で組み立てる。
 * 確定は`useConfirmedCommit`で`Idempotency-Key`を付けて送り、同じ確定の再試行は同じキーで送る。
 * 確定が完了したら、確認を閉じて`onCompleted`に作成した対象を渡す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1evaluation-criteria
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1point-packages
 * @see ./use-confirmed-commit.ts
 */
export function useCreateCommit<TRequest>({
  userId,
  operationId,
  path,
  onCompleted,
}: {
  userId: string;
  operationId: string;
  path: string;
  onCompleted: (result: TargetRevision) => void;
}) {
  // 確認している本文。
  // 確認を閉じている間は`null`とする。
  const [request, setRequest] = useState<TRequest | null>(null);
  const commit = useConfirmedCommit<TargetRevision & { completion?: "COMPLETED" }>({
    userId,
    operationId,
    path,
    onCompleted: (result) => {
      setRequest(null);
      onCompleted(result);
    },
  });
  return {
    request,
    commit,
    /** 本文を確認する。 */
    start: (body: TRequest) => {
      commit.reset();
      setRequest(body);
    },
    /** 確認を閉じて、入力に戻る。 */
    cancel: () => {
      commit.reset();
      setRequest(null);
    },
    /** 確認した本文で作成する。 */
    confirm: () => {
      if (request !== null) commit.commit({ body: request });
    },
  };
}
