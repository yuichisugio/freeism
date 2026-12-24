import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ApiError } from "../../api/api-client.ts";
import { type ApiCommand, useApiMutation } from "../../query/api-mutation.ts";
import { API_QUERY_KEY } from "../../query/api-query.ts";
import { useUnsavedGuard } from "../unsaved-changes.tsx";

/**
 * 入力から、画面の中だけで作る確認、確定までの状態を持つ。確認は`ConfirmPanel`で表示する。
 * 状態が変わったために拒否されたら、入力と確認を保ったまま、最新の状態を取り直す。
 */
export function useReview<Input, Result>({
  toCommand,
  onConfirmed,
}: {
  toCommand: (input: Input) => ApiCommand;
  onConfirmed: (result: Result) => void;
}) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState<Input | null>(null);
  const { mutate, reset, error, isPending } = useApiMutation<Input, Result>(toCommand);
  useUnsavedGuard(input !== null);

  return {
    /** 確認中の入力。入力の間は`null`とする。 */
    input,
    open: (nextInput: Input) => {
      reset();
      setInput(nextInput);
    },
    /** `ConfirmPanel`へ渡す状態。 */
    confirmation: {
      review: null,
      error,
      isConfirming: isPending,
      close: () => {
        reset();
        setInput(null);
      },
      confirm: () => {
        if (input === null) return;
        mutate(input, {
          onSuccess: (result) => {
            setInput(null);
            onConfirmed(result);
          },
          onError: (failure) => {
            if (failure instanceof ApiError && [403, 409].includes(failure.status)) {
              void queryClient.invalidateQueries({ queryKey: [API_QUERY_KEY] });
            }
          },
        });
      },
    },
  };
}
