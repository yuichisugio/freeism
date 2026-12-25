import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import type {
  Announcement,
  AnnouncementPreview,
  SentAnnouncement,
} from "../../../shared/contracts/announcements.ts";
import type { PageResponse } from "../../../shared/contracts/responses.ts";
import { user } from "../../infrastructure/db/schema/auth.ts";
import { announcement, notification } from "../../infrastructure/db/schema/notification.ts";
import { createSignedInUser, createUser } from "../../test/support/auth.ts";
import { announcementFactory } from "../../test/support/factories.ts";

/**
 * 管理者のお知らせのAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */

const db = drizzle(env.DB);

const CONTENT = {
  ja: { title: "停止のお知らせ", body: "1行目\n2行目" },
  en: { title: "Maintenance", body: "Service stops." },
};

function request(
  method: "QUERY" | "POST",
  path: "" | "/preview",
  body: object,
  headers: Record<string, string> | Headers = {},
) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  requestHeaders.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}/api/v1/announcements${path}`, {
      method,
      headers: requestHeaders,
      body: JSON.stringify(body),
    }),
  );
}

/** 管理者を作り、お知らせのAPIを呼ぶ関数を返す。 */
async function createAdmin() {
  const { userId, headers } = await createSignedInUser({ role: "appAdmin" });
  return {
    userId,
    list: (body: object = {}) => request("QUERY", "", body, headers),
    preview: (content: object) => request("QUERY", "/preview", { content }, headers),
    send: (content: object, idempotencyKey: string = nanoid()) =>
      request(
        "POST",
        "",
        { content },
        { ...Object.fromEntries(headers), "Idempotency-Key": idempotencyKey },
      ),
  };
}

async function readData<Data>(response: Response): Promise<Data> {
  return (await response.json<{ data: Data }>()).data;
}

/** 本人が受け取った、お知らせの通知を返す。 */
async function listReceived(userId: string) {
  return db.select().from(notification).where(eq(notification.recipientUserId, userId));
}

async function countRows() {
  return [await db.$count(announcement), await db.$count(notification)];
}

// --------------------------------------------------

describe("previewAnnouncement", () => {
  it("退会済みを除いた送信先の人数を返し、何も保存しない", async () => {
    const admin = await createAdmin();
    const before = await readData<AnnouncementPreview>(await admin.preview(CONTENT));
    await createUser();
    await createUser({ profileStatus: "CLOSED" });
    const rows = await countRows();

    const response = await admin.preview(CONTENT);
    expect(response.status).toBe(200);
    expect(await readData(response)).toEqual({ recipientCount: before.recipientCount + 1 });
    expect(await countRows()).toEqual(rows);
  });
});

describe("sendAnnouncement", () => {
  it("ログイン停止中の人と操作者を含む利用中の全員へ送り、退会済みと後から登録した人へ送らない", async () => {
    const admin = await createAdmin();
    const [member, banned, closed] = await Promise.all([
      createUser(),
      createUser(),
      createUser({ profileStatus: "CLOSED" }),
    ]);
    await db.update(user).set({ banned: true }).where(eq(user.id, banned.id));
    const { recipientCount } = await readData<AnnouncementPreview>(await admin.preview(CONTENT));

    const response = await admin.send(CONTENT);
    expect(response.status).toBe(201);
    const sent = await readData<SentAnnouncement>(response);
    expect(sent).toEqual({
      announcementId: expect.any(String),
      recipientCount,
      createdAt: expect.any(String),
    });
    const late = await createUser();

    for (const userId of [admin.userId, member.id, banned.id]) {
      expect(await listReceived(userId)).toMatchObject([
        {
          notificationType: "ANNOUNCEMENT",
          announcementId: sent.announcementId,
          target: null,
          readAt: null,
          createdAt: new Date(sent.createdAt),
        },
      ]);
    }
    for (const userId of [closed.id, late.id]) expect(await listReceived(userId)).toEqual([]);

    const received = await db
      .select()
      .from(notification)
      .where(eq(notification.announcementId, sent.announcementId));
    expect(received).toHaveLength(recipientCount);
    expect(received.every(({ id }) => /^[\w-]{21}$/.test(id))).toBe(true);
    expect(
      await db.select().from(announcement).where(eq(announcement.id, sent.announcementId)).get(),
    ).toEqual({
      id: sent.announcementId,
      content: CONTENT,
      senderUserId: admin.userId,
      createdAt: new Date(sent.createdAt),
    });
  });

  it("同じ要求の再送では初回の結果を返し、内容が違えば拒否して、二重に送らない", async () => {
    const admin = await createAdmin();
    const idempotencyKey = nanoid();
    const first = await readData(await admin.send(CONTENT, idempotencyKey));
    const rows = await countRows();
    await createUser();

    // 前後の空白と項目の順だけが違う内容は、同じ要求として扱う。
    const { ja, en } = CONTENT;
    const replay = await admin.send({ en, ja: { ...ja, title: ` ${ja.title} ` } }, idempotencyKey);
    expect(replay.status).toBe(201);
    expect(await readData(replay)).toEqual(first);

    const changed = await admin.send({ ja }, idempotencyKey);
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await countRows()).toEqual(rows);
  });

  it("1人分の通知でも保存に失敗すると何も確定せず、同じキーで送り直せる", async () => {
    const admin = await createAdmin();
    const { id: failingUserId } = await createUser();
    const rows = await countRows();
    await env.DB.prepare(
      `CREATE TRIGGER reject_recipient BEFORE INSERT ON notification
       WHEN NEW.recipient_user_id = '${failingUserId}'
       BEGIN SELECT RAISE(ABORT, 'rejected'); END`,
    ).run();
    const idempotencyKey = nanoid();
    const failure = await admin.send(CONTENT, idempotencyKey);
    await env.DB.prepare("DROP TRIGGER reject_recipient").run();

    expect(failure.status).toBe(500);
    expect(await countRows()).toEqual(rows);
    expect((await admin.send(CONTENT, idempotencyKey)).status).toBe(201);
    expect(await listReceived(failingUserId)).toHaveLength(1);
  });

  it("Idempotency-Keyのない要求を拒否する", async () => {
    const { headers } = await createSignedInUser({ role: "appAdmin" });
    const response = await request("POST", "", { content: CONTENT }, headers);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REQUIRED" });
  });
});

describe("listAnnouncements", () => {
  it("送信済みのお知らせを、新しい順に20件ずつ返す", async () => {
    const admin = await createAdmin();
    const ids: string[] = [];
    for (let day = 1; day <= 21; day += 1) {
      const { id } = await announcementFactory.create({
        content: CONTENT,
        senderUserId: admin.userId,
        // ほかのテストのお知らせより新しくする。
        createdAt: new Date(Date.UTC(2100, 0, day)),
      });
      ids.unshift(id);
    }

    const response = await admin.list();
    expect(response.status).toBe(200);
    const first = await response.json<PageResponse<Announcement>>();
    expect(first.data.map(({ announcementId }) => announcementId)).toEqual(ids.slice(0, 20));
    expect(first.data[0]).toEqual({
      announcementId: ids[0],
      content: CONTENT,
      senderUserId: admin.userId,
      createdAt: "2100-01-21T00:00:00.000Z",
    });
    expect(first.meta).toMatchObject({ page: 1, pageSize: 20, hasPrevious: false, hasNext: true });

    const second = await (await admin.list({ page: 2 })).json<PageResponse<Announcement>>();
    expect(second.data[0]!.announcementId).toBe(ids[20]);
    expect(second.meta).toMatchObject({ page: 2, hasPrevious: true });
  });
});

// --------------------------------------------------

it("確認と送信は、同じ条件で内容を検証する", async () => {
  const admin = await createAdmin();
  const rows = await countRows();
  for (const response of [await admin.preview({}), await admin.send({})]) {
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [{ field: "content", code: "REQUIRED" }],
    });
  }
  expect(await countRows()).toEqual(rows);
});

it.each([
  ["listAnnouncements", "QUERY", "", {}],
  ["previewAnnouncement", "QUERY", "/preview", { content: CONTENT }],
  ["sendAnnouncement", "POST", "", { content: CONTENT }],
] as const)("%sは、利用中の管理者だけに許す", async (_, method, path, body) => {
  const [member, closedAdmin] = await Promise.all([
    createSignedInUser(),
    createSignedInUser({ role: "appAdmin", profileStatus: "CLOSED" }),
  ]);
  const rows = await countRows();
  expect((await request(method, path, body)).status).toBe(401);
  for (const [{ headers }, code] of [
    [member, "PERMISSION_DENIED"],
    [closedAdmin, "ACCOUNT_CLOSED"],
  ] as const) {
    const response = await request(method, path, body, headers);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code });
  }
  expect(await countRows()).toEqual(rows);
});
