import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

/**
 * URLで受け取った、操作の結果や初回の案内を、画面を離れるまで保つ。
 * 再読み込みで案内や処理を繰り返さないように、URLからは消す。
 * @example const { deleted } = useOneTimeSearch({ deleted: search.deleted });
 */
export function useOneTimeSearch<Values extends Record<string, string | undefined>>(
  values: Values,
): Values {
  const navigate = useNavigate();
  const [received] = useState(values);
  const isInUrl = Object.values(values).some((value) => value !== undefined);

  useEffect(() => {
    if (!isInUrl) return;
    const removed = Object.fromEntries(Object.keys(received).map((name) => [name, undefined]));
    void navigate({
      to: ".",
      search: (previous) => ({ ...previous, ...removed }),
      replace: true,
      resetScroll: false,
    });
  }, [isInUrl, navigate, received]);

  return received;
}
