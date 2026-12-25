import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vite-plus/test";

import { insertOAuthClient } from "../../../test/support/oauth-clients";
import { insertUser } from "../../../test/support/user-rows";
import { D1OAuthClientRepository } from "./d1-oauth-client-repository";

/**
 * 登録に使うOrganizationの作成が、同時の要求でも本人の管理件数の上限を超えないことを確かめる。
 * HTTPの要求では同時の要求の重なり方を選べないため、保存先を直に同時に呼ぶ。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
describe("登録に使うOrganizationの作成", () => {
  it("同時に作っても、本人の管理件数は5件を超えない", async () => {
    const userId = await insertUser();
    for (let count = 0; count < 4; count += 1) {
      await insertOAuthClient({ adminUserIds: [userId] });
    }
    const repository = new D1OAuthClientRepository(drizzle(env.DB));
    const now = Date.now();

    const reserved = await Promise.all(
      Array.from({ length: 5 }, () => repository.reserveOrganization(userId, now)),
    );

    expect(reserved.filter((organizationId) => organizationId !== null)).toHaveLength(1);
    expect(await repository.countManagedClients(userId, now)).toBe(5);
  });
});
