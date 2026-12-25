import type { Window } from "happy-dom";

/**
 * happy-domの画面の幅の既定。
 */
const DEFAULT_WIDTH = 1024;

/**
 * 画面の幅を変え、メディアクエリの変化を知らせる。
 */
function setWidth(width: number): void {
  (window as unknown as Window).happyDOM.setViewport({ width });
}

/**
 * スマートフォンの幅で描画する。
 * 画面を描く前に呼び、テストの後に`resetViewport()`で戻す。
 */
export function setPhoneViewport(): void {
  setWidth(390);
}

/**
 * 画面の幅を既定（PCの幅）へ戻す。
 */
export function resetViewport(): void {
  setWidth(DEFAULT_WIDTH);
}
