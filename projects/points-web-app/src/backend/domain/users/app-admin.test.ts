import { describe, expect, it } from "vite-plus/test";

import { type AppAdmin, isAppAdminLimitReached, isLastOperableAppAdmin } from "./app-admin";

/**
 * 操作できる`appAdmin`を1人作る。
 */
function operableAppAdmin(userId: string): AppAdmin {
  return { userId, pointsStatus: "ACTIVE", banned: false };
}

/**
 * 全体管理者の人数の上限と、最後の`appAdmin`の判定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
describe("操作できる最後のappAdmin", () => {
  it("操作できるappAdminが本人だけなら、本人は最後のappAdminとする", () => {
    expect(isLastOperableAppAdmin([operableAppAdmin("a")], "a")).toBe(true);
  });

  it("操作できる別のappAdminがいれば、最後のappAdminとしない", () => {
    expect(isLastOperableAppAdmin([operableAppAdmin("a"), operableAppAdmin("b")], "a")).toBe(false);
  });

  it.each([
    ["ログイン停止中", { pointsStatus: "ACTIVE", banned: true }],
    ["退会済み", { pointsStatus: "CLOSED", banned: false }],
  ] as const)("%sのappAdminは、残る管理者として数えない", (_, state) => {
    const appAdmins = [operableAppAdmin("a"), { userId: "b", ...state }];

    expect(isLastOperableAppAdmin(appAdmins, "a")).toBe(true);
  });

  it("操作できない本人を外しても、操作できるappAdminは減らない", () => {
    const appAdmins = [{ userId: "a", pointsStatus: "ACTIVE", banned: true } as const];

    expect(isLastOperableAppAdmin(appAdmins, "a")).toBe(false);
  });

  it("appAdminでない利用者は、最後のappAdminとしない", () => {
    expect(isLastOperableAppAdmin([operableAppAdmin("a")], "b")).toBe(false);
  });
});

describe("全体管理者の人数の上限", () => {
  const twentyAppAdmins = Array.from({ length: 20 }, (_, index) =>
    index === 0
      ? { userId: "admin-0", pointsStatus: "ACTIVE", banned: true }
      : operableAppAdmin(`admin-${index}`),
  ) satisfies AppAdmin[];

  it("ログイン停止中を含めて20人に達していれば、新しく加えられない", () => {
    expect(isAppAdminLimitReached(twentyAppAdmins, "new-admin")).toBe(true);
  });

  it("20人に達していても、既にappAdminの利用者は人数を増やさない", () => {
    expect(isAppAdminLimitReached(twentyAppAdmins, "admin-1")).toBe(false);
  });

  it("19人なら、新しく加えられる", () => {
    expect(isAppAdminLimitReached(twentyAppAdmins.slice(1), "new-admin")).toBe(false);
  });
});
