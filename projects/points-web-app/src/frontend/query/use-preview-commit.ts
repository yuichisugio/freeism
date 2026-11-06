import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import type { SuccessBody } from "../../shared/contracts/success-body";
import { ApiError, requestApi } from "../api/api-client";
import { useConfirmedCommit } from "./use-confirmed-commit";

/**
 * フォームの内容を確認（`QUERY`）してから確定（`POST`）する操作の状態。
 * 確認の応答の`validationHash`を確定の本文に加えて送り、確定は`useConfirmedCommit`で冪等に送る。
 * 確定が`409 CONFIRMATION_CHANGED`になったら、同じ内容で確認し直し、最新の内容を示して確定し直させる。
 * 開き直して再開した確定が`409 CONFIRMATION_CHANGED`になったら、確定しなかったことを示し、入力からやり直させる。
 * 確定が完了したら、確認を閉じて`onCompleted`に結果と確認を開いていたか（`confirmed`）を渡し、確定が失敗したら`onCommitFailed`を呼ぶ。
 * 確認を経ずに、`commit`で`validationHash`のない確定を直接送ることもできる（Accounts連携の自動受領）。
 * 新しい内容の確認を始めるときと入力に戻るときは、前の確定の失敗の表示を消す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#条件変更と再送
 * @see ./use-confirmed-commit.ts
 */
export function usePreviewCommit<TRequest, TPreview extends { validationHash: string }, TResult>({
  userId,
  operationId,
  previewPath,
  commitPath,
  onCompleted,
  onCommitFailed,
}: {
  userId: string;
  operationId: string;
  previewPath: string;
  commitPath: string;
  onCompleted: (result: TResult, completion: { confirmed: boolean }) => void;
  onCommitFailed?: (error: Error) => void;
}) {
  // 確認している要求。確認を閉じている間は`null`とする。
  const [request, setRequest] = useState<TRequest | null>(null);
  // 確定の前に確認した内容が変わり、確認し直したか。
  const [confirmationChanged, setConfirmationChanged] = useState(false);
  const preview = useMutation({
    mutationFn: async (body: TRequest) =>
      (await requestApi<SuccessBody<TPreview>>(previewPath, { body })).data,
  });
  const commit = useConfirmedCommit<TResult & { completion?: "COMPLETED" | "INCOMPLETE" }>({
    userId,
    operationId,
    path: commitPath,
    onConfirmationChanged: () => {
      if (request === null) return;
      setConfirmationChanged(true);
      preview.mutate(request);
    },
    onCompleted: (result) => {
      setRequest(null);
      setConfirmationChanged(false);
      preview.reset();
      onCompleted(result, { confirmed: request !== null });
    },
    onFailed: onCommitFailed,
  });

  return {
    /** 確認している要求。 */
    request,
    /**
     * 確定の失敗。
     * 確認を開いている間の`409 CONFIRMATION_CHANGED`は、確認し直したことの案内で示すため含めない。
     * 開き直して再開した確定の`409 CONFIRMATION_CHANGED`は、確認を開いていないため、確定しなかったことを失敗として示す。
     */
    commitError:
      request !== null &&
      commit.error instanceof ApiError &&
      commit.error.code === "CONFIRMATION_CHANGED"
        ? null
        : commit.error,
    /** 確認の応答。確認し直している間は、前の応答を出さない。 */
    preview,
    commit,
    confirmationChanged,
    /** 要求を確認する。 */
    start: (body: TRequest) => {
      commit.reset();
      setRequest(body);
      setConfirmationChanged(false);
      preview.mutate(body);
    },
    /** 確認を閉じて、入力に戻る。 */
    cancel: () => {
      commit.reset();
      setRequest(null);
      setConfirmationChanged(false);
      preview.reset();
    },
    /** 確認した内容で確定する。 */
    confirm: () => {
      if (request === null || preview.data === undefined) return;
      commit.commit({ body: { ...request, validationHash: preview.data.validationHash } });
    },
  };
}
