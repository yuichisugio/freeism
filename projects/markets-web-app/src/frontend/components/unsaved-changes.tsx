import { useBlocker } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";

import { useMessages } from "../i18n/language.ts";
import { commonMessages } from "../i18n/messages/common-messages.ts";
import { ConfirmDialog } from "./confirm-dialog.tsx";

interface UnsavedChanges {
  hasUnsavedChanges: boolean;
  /** 未保存の内容があれば、破棄してよいかを確かめる。なければ`true`をすぐに返す。 */
  confirmDiscard: () => Promise<boolean>;
  /** 未保存の内容を破棄したものとし、離脱を確認しない。外部の画面へ移る直前に使う。 */
  setDiscarded: (isDiscarded: boolean) => void;
  register: (id: string) => () => void;
}

const UnsavedChangesContext = createContext<UnsavedChanges | null>(null);

/**
 * 未保存の入力と、未確定の確認結果の有無を、画面全体で1か所にまとめる。
 * 画面の移動・再読み込み・アカウントの切替・ログアウト・ログインが、同じ判定で破棄を確認する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入力フォーム表示補助
 */
export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const messages = useMessages(commonMessages);
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const [isDiscarded, setDiscarded] = useState(false);
  const [request, setRequest] = useState<{ respond: (canDiscard: boolean) => void }>();
  const hasUnsavedChanges = ids.size > 0 && !isDiscarded;

  const blocker = useBlocker({
    // 同じ画面の中で検索条件だけを変える移動では、入力が残る。
    shouldBlockFn: ({ current, next }) => hasUnsavedChanges && current.pathname !== next.pathname,
    enableBeforeUnload: () => hasUnsavedChanges,
    withResolver: true,
  });

  const register = useCallback((id: string) => {
    setIds((previous) => new Set(previous).add(id));
    return () => setIds((previous) => new Set([...previous].filter((other) => other !== id)));
  }, []);
  const confirmDiscard = useCallback(
    () =>
      hasUnsavedChanges
        ? new Promise<boolean>((respond) => setRequest({ respond }))
        : Promise.resolve(true),
    [hasUnsavedChanges],
  );
  const context = useMemo(
    () => ({ hasUnsavedChanges, confirmDiscard, setDiscarded, register }),
    [hasUnsavedChanges, confirmDiscard, register],
  );

  const respond = (canDiscard: boolean) => {
    if (canDiscard) blocker.proceed?.();
    else blocker.reset?.();
    request?.respond(canDiscard);
    setRequest(undefined);
  };

  return (
    <UnsavedChangesContext value={context}>
      {children}
      <ConfirmDialog
        cancelLabel={messages.back}
        confirmLabel={messages.discard.confirm}
        isOpen={blocker.status === "blocked" || request !== undefined}
        onCancel={() => respond(false)}
        onConfirm={() => respond(true)}
        title={messages.discard.title}
      >
        <p>{messages.discard.description}</p>
      </ConfirmDialog>
    </UnsavedChangesContext>
  );
}

/** 未保存の内容があるかと、破棄の確認を使う。 */
export function useUnsavedChanges(): UnsavedChanges {
  const context = use(UnsavedChangesContext);
  if (!context) throw new Error("UnsavedChangesProvider is missing");
  return context;
}

/**
 * 未保存の内容がある間、画面を離れる前の確認を有効にする。
 * フォームは`useValidatedForm()`、確認の結果は`useConfirmation()`が呼ぶため、ファイルの選択など、ほかの未保存の内容で使う。
 */
export function useUnsavedGuard(isDirty: boolean) {
  const id = useId();
  const { register } = useUnsavedChanges();
  useEffect(() => (isDirty ? register(id) : undefined), [isDirty, id, register]);
}
