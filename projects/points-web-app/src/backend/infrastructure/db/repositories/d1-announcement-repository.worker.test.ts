import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vite-plus/test";

import { createIdempotencyResult } from "../../../domain/idempotency/idempotency-result";
import {
  insertAdminMember,
  insertEvaluationCriterion,
} from "../../../test/support/evaluation-criteria";
import { notificationsOf } from "../../../test/support/notifications";
import { insertUser } from "../../../test/support/user-rows";
import { D1AnnouncementRepository } from "./d1-announcement-repository";

const NOW = Date.UTC(2026, 10, 5, 12);

/**
 * 数えた後に受信者の人数が変わった送信を、batchの中で取り消すことを確かめる。
 * 確認と送信の間の変更は送信の要求の中で起きるため、保存先を直接呼んで確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1announcements
 */
describe("お知らせの送信の人数の照合", () => {
  it("送信時の人数が違えば、お知らせ・通知・冪等性の結果のどれも保存しない", async () => {
    const admin = await insertUser();
    const id = await insertEvaluationCriterion({ updatedByUserId: admin });
    await insertAdminMember(id, admin);
    const repository = new D1AnnouncementRepository(drizzle(env.DB));
    const target = { type: "EVALUATION_CRITERION", id } as const;
    const result = createIdempotencyResult({
      scope: { owner: { userId: admin }, operation: "ANNOUNCEMENT_SEND", idempotencyKey: "key" },
      requestHash: "0".repeat(64),
      status: 201,
      resultId: null,
      data: {},
      committedAt: NOW,
      followUpPending: false,
      inputPending: false,
    });

    const outcome = await repository.send(
      {
        id: `ann_${crypto.randomUUID()}`,
        target,
        audience: "CO_ADMINS",
        content: { ja: { title: "件名", body: "本文" } },
        senderUserId: admin,
        recipientCount: 2,
        createdAt: NOW,
      },
      result,
    );

    expect(outcome).toBe("RECIPIENTS_CHANGED");
    expect(await repository.list(target, { page: 1, pageSize: 20 })).toEqual({
      items: [],
      hasNext: false,
    });
    expect(await notificationsOf(admin)).toEqual([]);
    expect(
      await env.DB.prepare("SELECT count(*) AS count FROM idempotency_result WHERE id = ?")
        .bind(result.id)
        .first<number>("count"),
    ).toBe(0);
  });
});
