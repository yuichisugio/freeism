import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vite-plus/test";

import { createDependencies } from "../../app.ts";
import { session } from "../../infrastructure/db/schema/auth.ts";
import { createSignedInUser } from "../../test/support/auth.ts";
import { createBaseApp } from "../base-app.ts";
import { successResponse } from "../responses.ts";
import {
  requireAppAdmin,
  requireCookieSession,
  requireCookieSessionIncludingClosed,
  resolveViewer,
} from "./viewer-middleware.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

const db = drizzle(env.DB);

const app = createBaseApp(() => ({ log: () => {} }), createDependencies);
app.use(resolveViewer);
app.get("/public", (c) => c.json(c.var.viewer?.userId ?? null));
app.get("/me", requireCookieSession, (c) => successResponse(c, c.var.viewer.userId));
app.get("/reopening", requireCookieSessionIncludingClosed, (c) => c.json(c.var.viewer.userId));
app.get("/admin", requireCookieSession, requireAppAdmin, (c) => c.json(c.var.viewer.userId));

function get(path: string, headers?: Headers) {
  return app.request(path, { headers }, env);
}

describe("操作主体の確認", () => {
  it("未ログインと無効なCookieでは、公開の取得だけを許し、本人の操作を401で拒否する", async () => {
    for (const headers of [new Headers(), new Headers({ Cookie: "markets.session_token=x.y" })]) {
      const publicResponse = await get("/public", headers);
      expect(publicResponse.status).toBe(200);
      expect(await publicResponse.json()).toBeNull();
      for (const path of ["/me", "/reopening", "/admin"]) {
        const response = await get(path, headers);
        expect(response.status).toBe(401);
        expect(response.headers.get("WWW-Authenticate")).toBe('Cookie realm="Markets"');
        expect(await response.json()).toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
      }
    }
  });

  it("ログイン中の本人を、セッションから決める", async () => {
    const { userId, headers } = await createSignedInUser();
    for (const path of ["/public", "/reopening"]) {
      expect(await (await get(path, headers)).json()).toBe(userId);
    }
    expect(await (await get("/me", headers)).json()).toMatchObject({ data: userId });
  });

  it("退会済みの本人には、公開の取得と再開だけを許す", async () => {
    const { userId, headers } = await createSignedInUser({ profileStatus: "CLOSED" });
    expect((await get("/public", headers)).status).toBe(200);
    expect(await (await get("/reopening", headers)).json()).toBe(userId);
    const response = await get("/me", headers);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
  });

  it.each([
    ["appAdmin", 200],
    ["user,appAdmin", 200],
    ["user", 403],
    [null, 403],
  ])("ロールが%sの本人の管理操作に、%iを返す", async (role, status) => {
    const { headers } = await createSignedInUser({ role });
    const response = await get("/admin", headers);
    expect(response.status).toBe(status);
    if (status === 403) {
      expect(await response.json()).toMatchObject({ code: "PERMISSION_DENIED" });
    }
  });

  it("更新の時期が来たセッションを7日へ延長し、新しいCookieを返す", async () => {
    const { userId, headers } = await createSignedInUser();
    await db
      .update(session)
      .set({ expiresAt: new Date(Date.now() + 5 * DAY_MS) })
      .where(eq(session.userId, userId));
    const response = await get("/me", headers);
    expect(response.headers.getSetCookie()).toContainEqual(
      expect.stringMatching(/^markets\.session_token=.*Max-Age=604800/),
    );
    const saved = await db.select().from(session).where(eq(session.userId, userId)).get();
    expect(saved!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * DAY_MS);
  });
});
