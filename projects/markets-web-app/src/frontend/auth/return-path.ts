import { useLocation } from "@tanstack/react-router";
import { useEffect } from "react";

/**
 * 初回登録やPoints連携の後に、リンクで戻る画面のパス。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
const STORAGE_KEY = "markets-return-path";

/** ログインや連携の画面へ移る前に、戻る画面のパスを保存する。 */
export function saveReturnPath(path: string) {
  try {
    sessionStorage.setItem(STORAGE_KEY, path);
  } catch {
    // 保存できないブラウザでは、戻るリンクを表示しない。
  }
}

/** 保存した、戻る画面のパス。 */
export function readReturnPath(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function clearReturnPath() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // 保存できないブラウザには、消すパスもない。
  }
}

/** 保存したパスの画面を開いたときに、パスを消す。 */
export function useReturnPathCleanup() {
  const pathname = useLocation({ select: (location) => location.pathname });
  useEffect(() => {
    const path = readReturnPath();
    if (path && new URL(path, location.origin).pathname === pathname) clearReturnPath();
  }, [pathname]);
}
