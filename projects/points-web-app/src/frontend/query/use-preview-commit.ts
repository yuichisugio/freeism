import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { ApiError, requestApi } from "../api/api-client";
import { hasCompletedPosition, useConfirmedCommit } from "./use-confirmed-commit";

/**
 * 確認の応答が一覧の1ページ目を含む場合の、次のページの有無。
 */
interface PreviewPage {
  hasNext: boolean;
}

/**
 * 一部を確定した後の失敗で止めた確定。
 * `error`は確定済みの位置を持つ失敗、`inputKept`はフォームに確定した要求の入力が残っているか（確認を開いていたか）とする。
 */
export interface StoppedCommit {
  error: ApiError;
  inputKept: boolean;
}

/**
 * フォームの内容を確認（`QUERY`）してから確定（`POST`）する操作の状態。
 * 確認の応答の`validationHash`を確定の本文に加えて送り、確定は`useConfirmedCommit`で冪等に送る。
 * 確定が`409 CONFIRMATION_CHANGED`になったら、同じ内容で確認し直し、最新の内容を示して確定し直させる。
 * ただし失敗のProblem Detailsに確定済みの位置（`lastCompletedEntry`・`lastCompletedMonth`）があれば、確認を閉じて止め、`stopped`で示す。
 * 同じ内容を新しいキーで確定すると確定済みの分を重ねて反映するため、`409`でも確認し直さない。
 * 確認を開いていた確定が止まったら、`onStopped`に失敗を渡し、フォームから確定済みの分を外させる。
 * 開き直して再開した確定は、確定済みの位置のない`409 CONFIRMATION_CHANGED`なら確定しなかったことを失敗として示す。
 * 確定が完了したら、確認を閉じて`onCompleted`に結果と確認を開いていたか（`confirmed`）を渡し、確定が失敗したら`onCommitFailed`を呼ぶ。
 * 確認を経ずに、`commit`で`validationHash`のない確定を直接送ることもできる（Accounts連携の自動受領）。
 * 確定の方法は既定で`POST`とし、月別評価方式のように`PATCH`で確定する操作は`commitMethod`で指定する。
 * 新しい内容の確認を始めるときと入力に戻るときは、前の確定の失敗の表示を消す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#条件変更と再送
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./use-confirmed-commit.ts
 * @see ../routes/criteria/$evaluationCriterionId/manage-direct-evaluations.test.tsx
 */
export function usePreviewCommit<TRequest, TPreview extends { validationHash: string }, TResult>({
  userId,
  operationId,
  previewPath,
  commitPath,
  commitMethod,
  onCompleted,
  onCommitFailed,
  onStopped,
}: {
  userId: string;
  operationId: string;
  previewPath: string;
  commitPath: string;
  commitMethod?: "POST" | "PATCH";
  onCompleted: (result: TResult, completion: { confirmed: boolean }) => void;
  onCommitFailed?: (error: Error) => void;
  onStopped?: (error: ApiError) => void;
}) {
  // 確認している要求。
  // 確認を閉じている間は`null`とする。
  const [request, setRequest] = useState<TRequest | null>(null);
  // 確定の前に確認した内容が変わり、確認し直したか。
  const [confirmationChanged, setConfirmationChanged] = useState(false);
  // 一部を確定した後の失敗で止めた確定。
  const [stopped, setStopped] = useState<StoppedCommit | null>(null);
  // 確認の応答の`meta`のページ情報。
  // 確認の中の一覧（月別評価方式の`changes`など）のページ送りに使う。
  const [previewPage, setPreviewPage] = useState<PreviewPage | null>(null);
  const preview = useMutation({
    mutationFn: async (body: TRequest) => {
      const { data, meta } = await requestApi<{ data: TPreview; meta: Partial<PreviewPage> }>(
        previewPath,
        { body },
      );
      setPreviewPage(meta.hasNext === undefined ? null : { hasNext: meta.hasNext });
      return data;
    },
  });
  const commit = useConfirmedCommit<TResult & { completion?: "COMPLETED" | "INCOMPLETE" }>({
    userId,
    operationId,
    path: commitPath,
    method: commitMethod,
    onConfirmationChanged: (error) => {
      if (request === null || hasCompletedPosition(error)) return;
      setConfirmationChanged(true);
      preview.mutate(request);
    },
    onCompleted: (result) => {
      setRequest(null);
      setConfirmationChanged(false);
      preview.reset();
      onCompleted(result, { confirmed: request !== null });
    },
    onFailed: (error) => {
      if (error instanceof ApiError && hasCompletedPosition(error)) {
        setStopped({ error, inputKept: request !== null });
        setRequest(null);
        setConfirmationChanged(false);
        preview.reset();
        if (request !== null) onStopped?.(error);
      }
      onCommitFailed?.(error);
    },
  });

  return {
    /** 確認している要求。 */
    request,
    /**
     * 確定の失敗。
     * 確認を開いている間の`409 CONFIRMATION_CHANGED`は、確認し直したことの案内で示すため含めない。
     */
    commitError:
      request !== null &&
      commit.error instanceof ApiError &&
      commit.error.code === "CONFIRMATION_CHANGED"
        ? null
        : commit.error,
    /** 一部を確定した後の失敗で止めた確定。 */
    stopped,
    /** 確認の応答。確認し直している間は、前の応答を出さない。 */
    preview,
    /** 確認の応答の一覧の1ページ目の、次のページの有無。一覧を持たない確認では`null`とする。 */
    previewPage,
    commit,
    confirmationChanged,
    /** 要求を確認する。 */
    start: (body: TRequest) => {
      commit.reset();
      setStopped(null);
      setRequest(body);
      setConfirmationChanged(false);
      preview.mutate(body);
    },
    /** 確認を閉じて、入力に戻る。 */
    cancel: () => {
      commit.reset();
      setStopped(null);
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

/**
 * 確認してから確定する操作の状態の型。
 * 確認と確定を表示する部品の引数に使う。
 */
export type PreviewCommit<
  TRequest,
  TPreview extends { validationHash: string },
  TResult,
> = ReturnType<typeof usePreviewCommit<TRequest, TPreview, TResult>>;
