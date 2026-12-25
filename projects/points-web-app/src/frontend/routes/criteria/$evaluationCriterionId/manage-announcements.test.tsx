import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import type { SentAnnouncement } from "../../../../shared/contracts/notifications";
import { bodyOf, mockApi, problemResponse } from "../../../test/support/api-responses";
import { expectFocusOn } from "../../../test/support/focus";
import { mockManagedCriterion } from "../../../test/support/manage-support";
import { renderRoute } from "../../../test/support/render-route";

/**
 * 未完了の確定要求を保存する`localStorage`のキー。
 */
const STORAGE_KEY = "freeism-incomplete-operations";

/**
 * 確認の応答の検証値。
 */
const HASH_1 = "a".repeat(64);
const HASH_2 = "b".repeat(64);

/**
 * 送信済みのお知らせの1件。
 */
const sentAnnouncement: SentAnnouncement = {
  announcementId: "announcement_1",
  audience: "RELATED_USERS",
  content: { en: { title: "Maintenance", body: "We will stop tomorrow." } },
  senderUserId: "user_1",
  recipientCount: 12,
  createdAt: "2026-04-01T00:00:00.000Z",
};

/**
 * 結果が分からないまま残った、お知らせの送信の確定要求を作る。
 */
function savedSend(targetType: string, targetId: string) {
  return {
    userId: "user_1",
    operationId: `sendAnnouncement:${targetType}:${targetId}`,
    path: "/announcements",
    idempotencyKey: `key-${targetId}`,
    createdAt: new Date().toISOString(),
    body: {
      targetType,
      targetId,
      audience: "CO_ADMINS",
      content: { ja: { title: "メンテナンス", body: "明日は停止します。" } },
      validationHash: HASH_1,
    },
  };
}

/**
 * 日本語のタイトルと本文を入力する。
 */
async function fillJapanese(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("タイトル（日本語）"), "メンテナンス");
  await user.type(screen.getByLabelText("本文（日本語）"), "明日は停止します。");
}

/**
 * 評価軸の管理画面のお知らせのタブの、送信と送信済みの一覧を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 * @see ../../../components/announcements.tsx
 */
describe("評価軸のお知らせ", () => {
  it("送信範囲・本文を確認してから、対象名と人数を示して送信し、送信済みを取得し直す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    const lists = mockApi("/announcements", (_body, request) =>
      request.method === "QUERY"
        ? HttpResponse.json(bodyOf([sentAnnouncement]))
        : HttpResponse.json(
            bodyOf({
              announcementId: "announcement_2",
              recipientCount: 12,
              createdAt: "2026-05-01T00:00:00.000Z",
            }),
            { status: 201 },
          ),
    );
    const previews = mockApi("/announcements/preview", () =>
      HttpResponse.json(bodyOf({ targetName: "開発", recipientCount: 12, validationHash: HASH_1 })),
    );
    renderRoute("/criteria/criterion_1/manage?tab=announcements");

    expect(await screen.findByText("Maintenance")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "関係ユーザー" }));
    await fillJapanese(user);
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(await within(confirmation).findByText("12人")).toBeTruthy();
    expect(within(confirmation).getByText("開発")).toBeTruthy();
    expect(within(confirmation).getByText("関係ユーザー")).toBeTruthy();
    expect(within(confirmation).getByText("明日は停止します。")).toBeTruthy();
    expect(
      within(confirmation).getByText(/送信範囲の全員へ同じ文章として共有されます/),
    ).toBeTruthy();
    expect(document.activeElement).toBe(
      within(confirmation).getByRole("heading", { name: "内容の確認" }),
    );
    const request = {
      targetType: "EVALUATION_CRITERION",
      targetId: "criterion_1",
      audience: "RELATED_USERS",
      content: { ja: { title: "メンテナンス", body: "明日は停止します。" } },
    };
    expect(previews).toEqual([request]);
    await user.click(within(confirmation).getByRole("button", { name: "送信する" }));

    const notice = await screen.findByText("お知らせを12人へ送信しました。");
    await waitFor(() => expectFocusOn(notice));
    expect(lists.filter((body) => "validationHash" in body)).toEqual([
      { ...request, validationHash: HASH_1 },
    ]);
    await waitFor(() =>
      expect(lists.filter((body) => !("validationHash" in body)).length).toBeGreaterThan(1),
    );
    expect(lists[0]).toEqual({ targetType: "EVALUATION_CRITERION", targetId: "criterion_1" });
  });

  it("どちらの言語も入力していないか、片方だけの言語は確認へ進まない", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    mockApi("/announcements", () => HttpResponse.json(bodyOf([])));
    const previews = mockApi("/announcements/preview", () => HttpResponse.json(bodyOf({})));
    renderRoute("/criteria/criterion_1/manage?tab=announcements");

    await user.click(await screen.findByRole("button", { name: "確認する" }));
    expect(
      await screen.findByText(
        "日本語・英語の少なくとも一方で、タイトルと本文の両方を入力してください。",
      ),
    ).toBeTruthy();

    await user.type(screen.getByLabelText("タイトル（英語）"), "Title only");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    expect(await screen.findByText("入力してください。")).toBeTruthy();
    expect(previews).toEqual([]);
  });

  it("確認した後に内容が変わったら、確認し直して最新の人数を示す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    let sends = 0;
    mockApi("/announcements", (_body, request) => {
      if (request.method === "QUERY") return HttpResponse.json(bodyOf([]));
      sends += 1;
      return problemResponse(409, { code: "CONFIRMATION_CHANGED" });
    });
    let previewCount = 0;
    mockApi("/announcements/preview", () => {
      previewCount += 1;
      return HttpResponse.json(
        bodyOf({
          targetName: "開発",
          recipientCount: previewCount === 1 ? 12 : 13,
          validationHash: previewCount === 1 ? HASH_1 : HASH_2,
        }),
      );
    });
    renderRoute("/criteria/criterion_1/manage?tab=announcements");

    await fillJapanese(user);
    await user.click(screen.getByRole("button", { name: "確認する" }));
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await within(confirmation).findByText("12人");
    await user.click(within(confirmation).getByRole("button", { name: "送信する" }));

    expect(await within(confirmation).findByRole("alert")).toBeTruthy();
    expect(await within(confirmation).findByText("13人")).toBeTruthy();
    expect(sends).toBe(1);
  });

  it("送信済みのお知らせがなければ、その旨を表示する", async () => {
    mockManagedCriterion();
    mockApi("/announcements", () => HttpResponse.json(bodyOf([])));
    renderRoute("/criteria/criterion_1/manage?tab=announcements");

    expect(await screen.findByText("送信済みのお知らせはありません。")).toBeTruthy();
  });

  it("開き直したときは、結果が分からない送信のうち、この対象の送信だけを再開する", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        savedSend("POINT_PACKAGE", "package_1"),
        savedSend("EVALUATION_CRITERION", "criterion_1"),
      ]),
    );
    mockManagedCriterion();
    const lists = mockApi("/announcements", (_body, request) =>
      request.method === "QUERY"
        ? HttpResponse.json(bodyOf([]))
        : HttpResponse.json(
            bodyOf({
              announcementId: "announcement_2",
              recipientCount: 3,
              createdAt: "2026-05-01T00:00:00.000Z",
            }),
            { status: 201 },
          ),
    );
    renderRoute("/criteria/criterion_1/manage?tab=announcements");

    expect(await screen.findByText("お知らせを3人へ送信しました。")).toBeTruthy();
    expect(lists.filter((body) => "validationHash" in body)).toEqual([
      savedSend("EVALUATION_CRITERION", "criterion_1").body,
    ]);
  });
});
