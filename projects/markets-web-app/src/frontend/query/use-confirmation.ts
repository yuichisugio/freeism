import { useState } from "react";

import { ApiError, type ApiRequest } from "../api/api-client.ts";
import { useUnsavedGuard } from "../components/unsaved-changes.tsx";
import { type ApiCommand, useApiMutation, useApiPreview } from "./api-mutation.ts";

/** 表示中の確認。 */
interface Review<Input, Preview> {
  input: Input;
  preview: Preview;
  /** 確定しようとした後に内容が変わり、最新の内容を表示しているか。 */
  isChanged: boolean;
}

interface ConfirmationOptions<Input, Preview, Result> {
  /** 確認の内容を取得する`QUERY`。 */
  preview: (input: Input) => Pick<ApiRequest, "path" | "body">;
  /** 確定。本文には、確認の`validationHash`など、APIが求める値を入れる。 */
  confirm: (input: Input, preview: Preview) => ApiCommand;
  onConfirmed: (result: Result, input: Input) => void;
}

/**
 * 入力から、内容の確認、確定までの状態を持つ。確認は`ConfirmPanel`で表示する。
 * 確認の後に内容が変わっていれば、最新の内容を取得して、もう一度確認する。
 * 確認の結果は未保存の内容とし、画面を離れる前に破棄を確認する。
 * @example <form hidden={confirmation.review !== null} onSubmit={form.handleSubmit(confirmation.open)}>
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 */
export function useConfirmation<Input, Preview, Result = void>({
  preview,
  confirm,
  onConfirmed,
}: ConfirmationOptions<Input, Preview, Result>) {
  const [review, setReview] = useState<Review<Input, Preview> | null>(null);
  const previewing = useApiPreview<Input, Preview>(preview);
  const confirming = useApiMutation<Review<Input, Preview>, Result>((current) =>
    confirm(current.input, current.preview),
  );
  useUnsavedGuard(review !== null);

  const load = (input: Input, isChanged: boolean) => {
    confirming.reset();
    previewing.mutate(input, {
      onSuccess: (data) => setReview({ input, preview: data, isChanged }),
      onError: () => setReview(null),
    });
  };

  return {
    /** 表示中の確認。入力の間は`null`とする。 */
    review,
    /** 確認の取得か確定の失敗。 */
    error: confirming.error ?? previewing.error,
    isPreviewing: previewing.isPending,
    isConfirming: confirming.isPending || (review !== null && previewing.isPending),
    open: (input: Input) => load(input, false),
    close: () => {
      confirming.reset();
      setReview(null);
    },
    confirm: () => {
      if (!review) return;
      confirming.mutate(review, {
        onSuccess: (result) => {
          setReview(null);
          onConfirmed(result, review.input);
        },
        onError: (error) => {
          if (error instanceof ApiError && error.code === "CONFIRMATION_CHANGED") {
            load(review.input, true);
          }
        },
      });
    },
  };
}

export type Confirmation = Omit<ReturnType<typeof useConfirmation>, "open">;
