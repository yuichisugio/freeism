import { useQuery } from "@tanstack/react-query";

import type { SearchBody, SearchResultItem } from "../../shared/contracts/search";
import type { SuccessBody } from "../../shared/contracts/success-body";
import type { UserProfile } from "../../shared/contracts/user-profile";
import { useSessionUser } from "../auth/session-user";
import { apiQueryOptions } from "./api-query";

/**
 * 公開画面に重ねる、ログイン中の本人向けの補助の取得。
 * 公開画面の区画はCookieを送らない公開の取得だけで描き、本人の情報を混ぜない。
 * 本人向けの補助は、Cookieを送る別の取得で求め、ログイン中だけ取得する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpとapi
 */

// --------------------------------------------------

/**
 * ログイン中の本人が、指定した評価軸・パッケージを編集できるかを返す。
 * 検索APIへ種類とIDを指定して、本人の編集可否を求める。
 * 未ログイン・確定前・取得の失敗では`false`とする。
 */
export function useEditableByViewer(
  type: Exclude<SearchResultItem["type"], "USER">,
  id: string,
): boolean {
  const user = useSessionUser();
  const result = useQuery({
    ...apiQueryOptions<SearchBody>({
      path: "/search",
      body: { types: [type], ids: [id], pageSize: 5 },
      access: "session",
    }),
    enabled: Boolean(user),
  });
  return result.data?.data[0]?.editable === true;
}

/**
 * 本人のプロフィールのポイント一覧の評価軸の1件。
 * 本人の取得は、残高・累計評価額・使える額を返す。
 */
export type OwnPointItem = Extract<UserProfile["points"], { items: unknown }>["items"][number];

/**
 * 本人のプロフィールの取得。
 * 本人には、公開設定によらず全区画の内容と、本人だけの項目を返す。
 * 本人の設定の画面と公開画面の補助で、同じ`queryKey`の取得結果を共有する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuserid
 */
export function ownProfileQueryOptions(userId: string) {
  return apiQueryOptions<SuccessBody<UserProfile>>({
    path: `/users/${encodeURIComponent(userId)}`,
    access: "session",
  });
}

/**
 * ログイン中の本人が公式パッケージに登録しているパッケージのIDの一覧を返す。
 * 本人のプロフィールの取得で、公開設定によらず登録した全パッケージのIDを求める。
 * 未ログインなら`null`、確定前・取得中では`undefined`とする。
 * 取得に失敗したら、登録の確定でサーバーが重複と上限を検証するため、未登録として空の一覧とする。
 */
export function useRegisteredPackageIds(): string[] | null | undefined {
  const user = useSessionUser();
  const result = useQuery({ ...ownProfileQueryOptions(user?.id ?? ""), enabled: Boolean(user) });
  if (user === null) return null;
  if (result.isError) return [];
  const pointPackages = result.data?.data.pointPackages;
  if (pointPackages === undefined) return undefined;
  // 本人の取得は、公開設定によらず全区画の内容を返す。
  return "items" in pointPackages
    ? pointPackages.items.flatMap((item) =>
        item.pointPackageId === null ? [] : [item.pointPackageId],
      )
    : [];
}
