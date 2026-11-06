import { useEffect, useRef } from "react";

/**
 * 件の中で、フォーカスを移す最初の要素。
 * ラジオは選んだものだけを順に辿れるため、辿れないもの（`tabindex="-1"`）を除く。
 */
const FOCUSABLE_SELECTOR =
  "input:not([tabindex='-1']):not([disabled]), textarea:not([disabled]), button:not([disabled])";

/**
 * 入力欄の一覧（`useFieldArray`）で、件を外す・並べ替えた後のフォーカスの移し先を決める。
 * React は動かした件のDOMを入れ直し、外した件はDOMから消すため、押したボタンのフォーカスが本文へ戻る。
 * そのため、描画の後に移し先へフォーカスを移す。
 * 外した後は、同じ位置に来た次の件の最初の入力欄へ、次の件がなければ追加のボタンへ移す。
 * 並べ替えた後は、続けて動かせるよう、動かした件の同じ向きのボタンへ移す。
 * 端に着いてそのボタンが無効なら、反対の向きのボタンへ移す。
 * 並べ替えのボタンは`data-move="up"`・`data-move="down"`で示す。
 * @see ../../routes/package/new.test.tsx
 */
export function useListFocus() {
  // 件の`<li>`だけを子に持つ一覧。
  const listRef = useRef<HTMLOListElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  // 次の描画の後に移すフォーカス。
  const pendingFocus = useRef<(() => void) | null>(null);
  useEffect(() => {
    const focus = pendingFocus.current;
    pendingFocus.current = null;
    focus?.();
  });

  /**
   * 一覧の位置の件の要素を返す。
   */
  const itemAt = (index: number) => listRef.current?.children.item(index) ?? null;

  return {
    listRef,
    addButtonRef,
    /** `index`の件を外した後のフォーカスを決める。 */
    afterRemove: (index: number) => {
      pendingFocus.current = () => {
        const next = itemAt(index)?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
        (next ?? addButtonRef.current)?.focus();
      };
    },
    /** 件を`to`の位置へ`direction`の向きに動かした後のフォーカスを決める。 */
    afterMove: (to: number, direction: "up" | "down") => {
      pendingFocus.current = () => {
        const item = itemAt(to);
        const same = item?.querySelector<HTMLButtonElement>(`[data-move="${direction}"]`);
        const opposite = item?.querySelector<HTMLButtonElement>(
          `[data-move="${direction === "up" ? "down" : "up"}"]`,
        );
        (same?.disabled === false ? same : opposite)?.focus();
      };
    },
  };
}
