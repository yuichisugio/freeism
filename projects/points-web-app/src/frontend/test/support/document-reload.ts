import { vi } from "vite-plus/test";

/**
 * 画面全体の読み込み直しを記録する。
 * 切替・ログアウト・再開の後は、`location.replace()`で移動先を読み込み直す。
 * 記録は`setup.ts`の`vi.restoreAllMocks()`で各テストの後に戻る。
 */
export function spyDocumentReload() {
  return vi.spyOn(window.location, "replace").mockImplementation(() => {});
}
