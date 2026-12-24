import { useHydrated, useMatches } from "@tanstack/react-router";

/**
 * 画面の経路に書く、共通の枠の設定。
 * @example createFileRoute("/auctions/$auctionId/edit")({
 *   staticData: { access: "user", navigationPath: "/me/histories/created" },
 * })
 */
export interface ScreenSettings {
  /** 画面を使える人。省くと公開の画面とし、`user`は本人、`admin`は管理者に限る。 */
  access?: "user" | "admin";
  /** `procedure`では、ヘッダーをアカウントの選択などの手続きの画面用にする。 */
  frame?: "procedure";
  /** メニューにない画面で、現在地として示すメニューの項目のパス。 */
  navigationPath?: string;
  /** 静的生成するページ。`ssr`は画面のコードから除かれるため、`ssr: true`と合わせて書く。 */
  isStaticPage?: true;
}

/** 表示中の画面の設定。 */
export function useScreenSettings(): ScreenSettings {
  return useScreen().settings;
}

/** 表示中の画面が、メニューの項目の画面かを判定する関数を使う。 */
export function useIsCurrentPath(): (path: string) => boolean {
  const { pathname, settings } = useScreen();
  return (path) => path === (settings.navigationPath ?? pathname);
}

/**
 * 表示中の画面のパスと設定。
 * SPAの初期HTMLはホームの枠で生成しているため、hydrationが終わるまでは、どの画面もホームの枠で描画する。
 * 静的生成するページは、生成時も同じ画面で描画している。
 */
function useScreen(): { pathname: string; settings: ScreenSettings } {
  const isHydrated = useHydrated();
  const { pathname, staticData } = useMatches({ select: (matches) => matches.at(-1)! });
  return isHydrated || staticData.isStaticPage
    ? { pathname, settings: staticData }
    : { pathname: "/", settings: {} };
}
