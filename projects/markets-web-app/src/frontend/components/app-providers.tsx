import { I18nProvider, RouterProvider } from "@heroui/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";

import { AccountActionsProvider } from "../auth/account-actions.tsx";
import { LoginProvider } from "../auth/login-modal.tsx";
import { ViewerProvider } from "../auth/viewer.tsx";
import { useLanguage } from "../i18n/language.ts";
import { UnsavedChangesProvider } from "./unsaved-changes.tsx";

const LOCALES = { ja: "ja-JP", en: "en-US" };

/** 新しい配信で消えたチャンクを読み込んだときは、新しいHTMLで開き直す。 */
const reloadPage = () => location.reload();

/** 全画面が使う、取得結果の保存先・表示言語・画面の移動・本人・破棄の確認・ログイン。 */
export function AppProviders({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { queryClient } = router.options.context;
  useEffect(() => {
    window.addEventListener("vite:preloadError", reloadPage);
    return () => window.removeEventListener("vite:preloadError", reloadPage);
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider locale={LOCALES[useLanguage()]}>
        <RouterProvider navigate={(href) => void router.navigate({ href })}>
          <ViewerProvider>
            <UnsavedChangesProvider>
              <LoginProvider>
                <AccountActionsProvider>{children}</AccountActionsProvider>
              </LoginProvider>
            </UnsavedChangesProvider>
          </ViewerProvider>
        </RouterProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}
