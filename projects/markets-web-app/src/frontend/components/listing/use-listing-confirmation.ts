import { useState } from "react";

import { type ApiCommand, useApiMutation } from "../../query/api-mutation.ts";

/**
 * 出品と編集の、送る前の確認。
 * 内容は画面の入力から作り、確認のための取得はしない。
 * 確認中の内容はフォームの未保存の入力に含まれるため、離脱の確認はフォームに任せる。
 * @example <ConfirmPanel confirmation={confirmation}>
 */
export function useListingConfirmation<Input, Result>({
  toCommand,
  onConfirmed,
}: {
  toCommand: (input: Input) => ApiCommand;
  onConfirmed: (result: Result, input: Input) => void;
}) {
  const [input, setInput] = useState<Input>();
  const [isReviewing, setIsReviewing] = useState(false);
  const confirming = useApiMutation<Input, Result>(toCommand);
  return {
    /** 最後に確認した内容。 */
    input,
    review: isReviewing ? { isChanged: false } : null,
    /** 確定の失敗。入力に戻って直せるように、次に確認するまで残す。 */
    error: confirming.error,
    isConfirming: confirming.isPending,
    open: (nextInput: Input) => {
      confirming.reset();
      setInput(nextInput);
      setIsReviewing(true);
    },
    close: () => setIsReviewing(false),
    confirm: () => {
      // 確定のボタンは、確認を開いている間だけ表示する。
      const confirmed = input!;
      confirming.mutate(confirmed, { onSuccess: (result) => onConfirmed(result, confirmed) });
    },
  };
}
