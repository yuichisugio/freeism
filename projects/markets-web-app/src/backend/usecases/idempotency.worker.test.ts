import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  D1IdempotencyResultRepository,
  saveIdempotencyResult,
} from "../infrastructure/db/repositories/idempotency-result-repository.ts";
import { user } from "../infrastructure/db/schema/auth.ts";
import { idempotencyResult } from "../infrastructure/db/schema/idempotency-result.ts";
import { announcement } from "../infrastructure/db/schema/notification.ts";
import { executeIdempotently } from "./idempotency.ts";
import type { IdempotentOperation } from "./ports/idempotency-result-repository.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

const db = drizzle(env.DB);
const idempotencyResults = new D1IdempotencyResultRepository(db);

let actorUserId: string;

beforeEach(async () => {
  actorUserId = nanoid();
  await db
    .insert(user)
    .values({ id: actorUserId, name: "送信者", email: `${actorUserId}@users.invalid` });
});

/** お知らせの送信を例に、業務変更と操作の結果を同じ`batch()`で保存する。 */
function send(
  title: string,
  {
    idempotencyKey = "key-1",
    as = actorUserId,
    operation = "ANNOUNCEMENT_SEND" as IdempotentOperation,
    beforeCommit = async () => {},
  } = {},
) {
  return executeIdempotently(
    { idempotencyResults },
    { actorUserId: as, operation, idempotencyKey, payload: { title } },
    async () => {
      const announcementId = nanoid();
      await beforeCommit();
      return {
        responseStatus: 201,
        data: { announcementId },
        commit: async (record) => {
          await db.batch([
            db.insert(announcement).values({
              id: announcementId,
              content: { ja: { title, body: "本文" }, en: { title, body: "Body" } },
              senderUserId: as,
              createdAt: record.createdAt,
            }),
            ...saveIdempotencyResult(db, record),
          ]);
        },
      };
    },
  );
}

function countSent(senderUserId = actorUserId) {
  return db.$count(announcement, eq(announcement.senderUserId, senderUserId));
}

/** 保存済みの結果の確定日時を、指定した長さだけ過去へずらす。 */
async function age(milliseconds: number) {
  await db
    .update(idempotencyResult)
    .set({ createdAt: new Date(Date.now() - milliseconds) })
    .where(eq(idempotencyResult.actorUserId, actorUserId));
}

describe("executeIdempotently", () => {
  it("同じキーと内容の再送には、業務変更をせずに初回の結果を返す", async () => {
    const first = await send("告知");
    const replay = await send("告知");
    expect(first.responseStatus).toBe(201);
    expect(replay).toEqual(first);
    expect(await countSent()).toBe(1);
  });

  it("保存済みのキーで内容が違えば、IDEMPOTENCY_KEY_REUSEDで拒否する", async () => {
    await send("告知");
    await expect(send("別の告知")).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await countSent()).toBe(1);
  });

  it("別のキー、別の操作、別の本人の要求は、新しい操作として実行する", async () => {
    const otherUserId = nanoid();
    await db
      .insert(user)
      .values({ id: otherUserId, name: "別人", email: `${otherUserId}@users.invalid` });
    await send("告知");
    await send("告知", { idempotencyKey: "key-2" });
    await send("告知", { operation: "BUY_NOW" });
    await send("告知", { as: otherUserId });
    expect(await countSent()).toBe(3);
    expect(await countSent(otherUserId)).toBe(1);
  });

  it("確定から24時間に満たない結果は、再送に使う", async () => {
    const first = await send("告知");
    await age(DAY_MS - 60_000);
    expect(await send("告知")).toEqual(first);
  });

  it("確定から24時間を過ぎた結果は置き換え、内容が違っても新しい操作として実行する", async () => {
    await send("告知");
    await age(DAY_MS);
    const second = await send("別の告知");
    expect(await countSent()).toBe(2);
    expect(await send("別の告知")).toEqual(second);
  });

  it("失敗した操作は結果を残さず、同じキーで再実行できる", async () => {
    const failure = new Error("commit前の失敗");
    await expect(send("告知", { beforeCommit: () => Promise.reject(failure) })).rejects.toBe(
      failure,
    );
    await send("告知");
    expect(await countSent()).toBe(1);
  });

  it("同じ要求が重なっても1回だけ確定し、後の要求にも先の結果を返す", async () => {
    let winner: unknown;
    const loser = await send("告知", {
      beforeCommit: async () => {
        winner = await send("告知");
      },
    });
    expect(loser).toEqual(winner);
    expect(await countSent()).toBe(1);
  });

  it("重なった要求の内容が違えば、後の要求をIDEMPOTENCY_KEY_REUSEDで拒否する", async () => {
    const loser = send("別の告知", {
      beforeCommit: async () => {
        await send("告知");
      },
    });
    await expect(loser).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await countSent()).toBe(1);
  });
});
