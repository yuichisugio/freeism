import type { PointBalance } from "../../shared/contracts/point-balances";
import type { SuccessBody } from "../../shared/contracts/success-body";
import { apiQueryOptions } from "./api-query";

/**
 * 本人が残高を持つ評価軸の一覧の取得。
 * サイドバーの評価軸に使い、確定の後に取得し直す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#本人の残高一覧api
 */
export const pointBalancesQueryOptions = apiQueryOptions<SuccessBody<PointBalance[]>>({
  path: "/me/point-balances",
  access: "session",
});
