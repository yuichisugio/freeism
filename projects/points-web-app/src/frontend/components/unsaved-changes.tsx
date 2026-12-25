import { AlertDialog, Button } from "@heroui/react";
import { useBlocker } from "@tanstack/react-router";
import { createContext, type ReactNode, use, useEffect, useRef, useState } from "react";

import { useMessages } from "../i18n/messages";

/**
 * 未保存の入力の判定と、破棄の確認。
 */
interface UnsavedChanges {
  /** 画面の未保存の入力と未確定の確認結果を、初期状態へ戻す関数とともに登録し、登録を外す関数を返す。 */
  register: (source: symbol, reset: () => void) => () => void;
  /** 未保存の入力があるか。 */
  hasUnsavedChanges: () => boolean;
  /** 未保存の入力があれば破棄を確認し、続けてよいかを返す。なければ確認せずに`true`を返す。 */
  confirmDiscard: () => Promise<boolean>;
  /** 外部認証の開始のように、確認済みとして未保存の入力を初期状態へ戻し、登録を外す。 */
  discardUnsavedChanges: () => void;
}

const UnsavedChangesContext = createContext<UnsavedChanges | null>(null);

/**
 * 未保存の入力の判定と破棄の確認を、全画面で1つにまとめる。
 * 画面の移動はTanStack Routerの`useBlocker`で止めて確認し、再読み込みやタブを閉じる操作はブラウザ標準の離脱確認を出す。
 * アカウントの切替・追加・ログアウトとログインの前にも、同じ判定を`useUnsavedChangesState()`で使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入力フォーム表示補助
 * @see ./unsaved-changes.test.tsx
 */
export function UnsavedChangesProvider({ children }: Readonly<{ children: ReactNode }>) {
  const messages = useMessages();
  // 未保存の入力ごとの、初期状態へ戻す関数。
  const dirtySources = useRef(new Map<symbol, () => void>());
  // 確認の答えを待つ関数。確認の画面を開いている間だけ持つ。
  const [answer, setAnswer] = useState<((discards: boolean) => void) | null>(null);

  const [value] = useState<UnsavedChanges>(() => ({
    register: (source, reset) => {
      dirtySources.current.set(source, reset);
      return () => {
        dirtySources.current.delete(source);
      };
    },
    hasUnsavedChanges: () => dirtySources.current.size > 0,
    confirmDiscard: () =>
      dirtySources.current.size === 0
        ? Promise.resolve(true)
        : new Promise((resolve) => setAnswer(() => resolve)),
    discardUnsavedChanges: () => {
      const resets = [...dirtySources.current.values()];
      dirtySources.current.clear();
      for (const reset of resets) reset();
    },
  }));

  useBlocker({
    shouldBlockFn: async () => !(await value.confirmDiscard()),
    enableBeforeUnload: value.hasUnsavedChanges,
  });

  /**
   * 確認の答えを返し、確認の画面を閉じる。
   */
  const close = (discards: boolean) => {
    if (discards) value.discardUnsavedChanges();
    answer?.(discards);
    setAnswer(null);
  };

  return (
    <UnsavedChangesContext value={value}>
      {children}
      <AlertDialog>
        <AlertDialog.Backdrop
          isOpen={answer !== null}
          onOpenChange={(isOpen) => {
            if (!isOpen) close(false);
          }}
        >
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="warning" />
                <AlertDialog.Heading>{messages.unsavedChanges.title}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{messages.unsavedChanges.description}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={() => close(false)}>
                  {messages.unsavedChanges.cancel}
                </Button>
                <Button variant="danger" onPress={() => close(true)}>
                  {messages.unsavedChanges.discard}
                </Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </UnsavedChangesContext>
  );
}

/**
 * 未保存の入力の判定と破棄の確認を返す。
 */
export function useUnsavedChangesState(): UnsavedChanges {
  const value = use(UnsavedChangesContext);
  if (value === null) throw new Error("UnsavedChangesProvider is required");
  return value;
}

/**
 * 画面の未保存の入力（React Hook Formの`formState.isDirty`など）と未確定の確認結果の有無を登録する。
 * 登録した間は、画面の移動・アカウントの切替・ログインの前に破棄を確認する。
 * 破棄したときは`reset`（React Hook Formの`form.reset`など）で入力を初期状態へ戻し、画面に留まった場合も入力を残さない。
 * 保存した直後は描画し直すまで登録が残るため、保存した後の移動は`navigate({ ..., ignoreBlocker: true })`で確認を省く。
 * @see ./unsaved-changes.test.tsx
 */
export function useUnsavedChanges(isDirty: boolean, reset: () => void): void {
  const { register } = useUnsavedChangesState();
  // 呼び出し側が描画のたびに作る関数でも登録し直さないよう、最新の`reset`を参照で持つ。
  const latestReset = useRef(reset);
  useEffect(() => {
    latestReset.current = reset;
  });
  useEffect(
    () => (isDirty ? register(Symbol("unsaved-changes"), () => latestReset.current()) : undefined),
    [isDirty, register],
  );
}
