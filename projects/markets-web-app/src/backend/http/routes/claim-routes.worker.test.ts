import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { Claim, IssuedClaim } from "../../../shared/contracts/claims.ts";
import { user } from "../../infrastructure/db/schema/auth.ts";
import { auctionClaimToken } from "../../infrastructure/db/schema/settlement.ts";
import { createSignedInUser } from "../../test/support/auth.ts";
import {
  createBuyNowSettlement,
  createClosingSettlement,
  type SignedInUser,
} from "../../test/support/settlements.ts";

/**
 * 外部EC向けの落札証明の、発行・検証・詳細のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#トークンによる検証
 */

const db = drizzle(env.DB);

function send(method: "POST" | "QUERY", path: string, body: object, viewer?: SignedInUser) {
  const headers = new Headers(viewer?.headers);
  headers.set("Origin", env.APP_ORIGIN);
  headers.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}/api/v1/claims${path}`, {
      method,
      headers,
      body: JSON.stringify(body),
    }),
  );
}

const issue = (settlementId: string, viewer?: SignedInUser) =>
  send("POST", "", { settlementId }, viewer);
const verify = (token: string, viewer?: SignedInUser) =>
  send("QUERY", "/verifications", { token }, viewer);
const getClaim = (claimId: string, viewer?: SignedInUser) =>
  send("QUERY", `/${claimId}`, {}, viewer);

async function readData<Data>(response: Response) {
  return (await response.json<{ data: Data }>()).data;
}

async function issueClaim(settlementId: string, winner: SignedInUser) {
  const response = await issue(settlementId, winner);
  expect(response.status).toBe(201);
  return readData<IssuedClaim>(response);
}

// --------------------------------------------------

describe("issueClaim", () => {
  afterEach(() => vi.restoreAllMocks());

  it("平文のトークンを発行の応答だけに出し、DBとログに残さない", async () => {
    const { settlementId, users } = await createClosingSettlement("SETTLED");
    const logs = vi.spyOn(console, "info").mockImplementation(() => {});

    const issued = await issueClaim(settlementId, users.winner);
    await verify(issued.token, users.seller);

    // 英数字22文字は、128ビットを超える。
    expect(issued).toEqual({
      claimId: expect.any(String),
      token: expect.stringMatching(/^clm_[0-9A-Za-z]{22}$/),
    });
    const rows = await db
      .select()
      .from(auctionClaimToken)
      .where(eq(auctionClaimToken.settlementId, settlementId));
    expect(rows).toMatchObject([{ id: issued.claimId, winnerUserId: users.winner.userId }]);
    expect(logs).toHaveBeenCalled();
    expect(JSON.stringify([rows, logs.mock.calls])).not.toContain(issued.token.slice(4));
  });

  it("再発行すると、本人の前のトークンだけが使えなくなり、claimIdは変わらない", async () => {
    const { settlementId, users } = await createClosingSettlement("SETTLED");
    const { winner, lateWinner, seller } = users;
    const first = await issueClaim(settlementId, winner);
    const other = await issueClaim(settlementId, lateWinner);

    const second = await issueClaim(settlementId, winner);

    expect(second.claimId).toBe(first.claimId);
    expect((await verify(first.token, seller)).status).toBe(404);
    expect((await verify(second.token, seller)).status).toBe(200);
    expect((await verify(other.token, seller)).status).toBe(200);
  });

  it("落札していない利用者と、存在しない精算では404を返す", async () => {
    const { settlementId, users } = await createClosingSettlement("SETTLED");
    const { seller, loser, rejected, buyer, stranger, winner } = users;
    for (const viewer of [seller, loser, rejected, buyer, stranger]) {
      expect((await issue(settlementId, viewer)).status).toBe(404);
    }
    const missing = await issue(nanoid(), winner);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
  });

  it.each(["DEBITING", "SETTLEMENT_FAILED", "FAILED_RESTORED"] as const)(
    "%sの精算では、購入者にも404を返す",
    async (status) => {
      const { settlementId, users } = await createBuyNowSettlement(status);
      expect((await issue(settlementId, users.buyer)).status).toBe(404);
    },
  );
});

describe("verifyClaim", () => {
  it("有効なトークンでは、落札の内容と閲覧者の出品かを、何度でも返す", async () => {
    const { settlementId, auctionId, users } = await createClosingSettlement("SETTLED");
    const { claimId, token } = await issueClaim(settlementId, users.winner);
    for (const [viewer, isSeller] of [
      [users.seller, true],
      [users.stranger, false],
      [users.winner, false],
      [users.seller, true],
    ] as const) {
      const response = await verify(token, viewer);
      expect(response.status).toBe(200);
      expect(await readData<Claim>(response)).toEqual({
        claimId,
        auctionId,
        auctionTitle: "手作りの棚",
        sellerName: "出品者",
        winnerName: "落札者",
        debitedAt: "2026-12-01T00:00:00.000Z",
        quantity: 2,
        isSeller,
      });
    }
  });

  it("即時購入では、購入した数量を返す", async () => {
    const { settlementId, users } = await createBuyNowSettlement("SETTLED");
    const { token } = await issueClaim(settlementId, users.buyer);
    expect(await readData<Claim>(await verify(token, users.seller))).toMatchObject({
      winnerName: "購入者",
      quantity: 2,
    });
  });

  it("貼り付けで前後に付いた空白を除いて照合する", async () => {
    const { settlementId, users } = await createBuyNowSettlement("SETTLED");
    const { token } = await issueClaim(settlementId, users.buyer);
    expect((await verify(` ${token}\n`, users.seller)).status).toBe(200);
  });

  it("一致しないトークンでは404、空のトークンでは422を返す", async () => {
    const viewer = await createSignedInUser();
    const unknown = await verify(`clm_${"0".repeat(22)}`, viewer);
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    expect((await verify(" ", viewer)).status).toBe(422);
  });

  it("落札者が退会した後も、退会後の表示名で確かめられる", async () => {
    const { settlementId, users } = await createBuyNowSettlement("SETTLED");
    const { token } = await issueClaim(settlementId, users.buyer);
    await db
      .update(user)
      .set({ name: "仮ユーザー", profileStatus: "CLOSED" })
      .where(eq(user.id, users.buyer.userId));
    expect(await readData<Claim>(await verify(token, users.seller))).toMatchObject({
      winnerName: "仮ユーザー",
    });
  });
});

describe("getClaim", () => {
  it("検証と同じ内容を、claimIdで返す", async () => {
    const { settlementId, users } = await createClosingSettlement("SETTLED");
    const { claimId, token } = await issueClaim(settlementId, users.winner);
    const response = await getClaim(claimId, users.stranger);
    expect(response.status).toBe(200);
    expect(await readData<Claim>(response)).toEqual(
      await readData<Claim>(await verify(token, users.stranger)),
    );
  });

  it("一致する落札証明がなければ404を返す", async () => {
    expect((await getClaim(nanoid(), await createSignedInUser())).status).toBe(404);
  });
});

it("発行・検証・詳細の取得は、利用中の本人の認証を必要とする", async () => {
  const { settlementId, users } = await createClosingSettlement("SETTLED");
  const { claimId, token } = await issueClaim(settlementId, users.winner);
  const closed = await createSignedInUser({ profileStatus: "CLOSED" });
  for (const request of [
    (viewer?: SignedInUser) => issue(settlementId, viewer),
    (viewer?: SignedInUser) => verify(token, viewer),
    (viewer?: SignedInUser) => getClaim(claimId, viewer),
  ]) {
    expect((await request()).status).toBe(401);
    expect((await request(closed)).status).toBe(403);
  }
});
