import { expect } from "vite-plus/test";

/**
 * 画面のテストで使う、フォーカスの移り先の確かめ方。
 */

// --------------------------------------------------

/**
 * 完了の案内のような`tabIndex=-1`でフォーカスを受ける要素へ、フォーカスが移ったことを確かめる。
 * `element`には、フォーカスを受ける要素そのものか、その中の文言の要素を渡す。
 * `document.activeElement.contains()`や`textContent`での確かめ方は、フォーカスが`body`へ落ちても通るため、フォーカスを受ける要素との一致で確かめる。
 * @see ../../components/confirmation-panel.tsx
 */
export function expectFocusOn(element: Element) {
  expect(document.activeElement).toBe(element.closest("[tabindex='-1']"));
}
