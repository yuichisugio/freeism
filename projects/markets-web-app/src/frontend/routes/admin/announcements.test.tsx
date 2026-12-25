import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import type { Announcement } from "../../../shared/contracts/announcements.ts";
import {
  dataResponse,
  mockApi,
  pageResponse,
  problemResponse,
} from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

const SENT: Announcement = {
  announcementId: "announcement-a",
  content: { ja: { title: "停止の予告", body: "詳しくは https://example.com/notice を参照。" } },
  senderUserId: "admin-b",
  createdAt: "2026-12-01T01:20:00.000Z",
};

function mockAnnouncements() {
  mockAuth({ accounts: [{ userId: "admin-a", name: "運営", role: "appAdmin" }] });
  let announcements = [SENT];
  mockApi("QUERY", "/announcements", () => pageResponse(announcements));
  const previews = mockApi("QUERY", "/announcements/preview", () =>
    dataResponse({ recipientCount: 1284 }),
  );
  const sends = mockApi("POST", "/announcements", ({ body }) => {
    const { content } = body as Pick<Announcement, "content">;
    announcements = [{ ...SENT, announcementId: "announcement-b", content }, ...announcements];
    return dataResponse(
      { announcementId: "announcement-b", recipientCount: 1284, createdAt: SENT.createdAt },
      201,
    );
  });
  return { previews, sends };
}

type User = Awaited<ReturnType<typeof renderApp>>["user"];

const findLanguage = async (name: "日本語" | "英語") =>
  within(await screen.findByRole("group", { name }));

async function fill(user: User, name: "日本語" | "英語", title: string, body: string) {
  const group = await findLanguage(name);
  if (title) await user.type(group.getByRole("textbox", { name: "タイトル" }), title);
  if (body) await user.type(group.getByRole("textbox", { name: "本文" }), body);
}

const openReview = (user: User) => user.click(screen.getByRole("button", { name: "確認する" }));

describe("お知らせの送信", () => {
  it("人数と本文を確認してから全員に送信し、入力を空にする", async () => {
    const { previews, sends } = mockAnnouncements();
    const { user } = await renderApp("/admin/announcements");
    await fill(user, "日本語", "新機能", "使えます。");
    await openReview(user);

    const review = within(await screen.findByRole("region", { name: "内容の確認" }));
    expect(review.getByText(/1,284/)).toBeTruthy();
    expect(review.getByText("使えます。")).toBeTruthy();
    expect(review.getByText(/利用中の全ユーザーが読めます/)).toBeTruthy();
    expect(sends).toHaveLength(0);
    await user.click(review.getByRole("button", { name: "全員に送信する" }));

    const notice = await screen.findByText("1,284人に送信しました。");
    await waitFor(() => expect(notice.closest('[role="status"]')).toBe(document.activeElement));
    const content = { ja: { title: "新機能", body: "使えます。" } };
    expect(previews.map(({ body }) => body)).toEqual([{ content }]);
    expect(sends.map(({ body }) => body)).toEqual([{ content }]);
    expect(sends[0]!.request.headers.get("Idempotency-Key")).toBeTruthy();
    const title = (await findLanguage("日本語")).getByRole<HTMLInputElement>("textbox", {
      name: "タイトル",
    });
    expect(title.value).toBe("");
    expect(await screen.findByText("新機能")).toBeTruthy();
  });

  it("どちらも空なら入力を求め、片方だけ入力した言語は確認へ進めない", async () => {
    const { previews } = mockAnnouncements();
    const { user } = await renderApp("/admin/announcements");
    await findLanguage("日本語");
    await openReview(user);
    expect(await (await findLanguage("日本語")).findAllByText("入力してください。")).toHaveLength(
      2,
    );

    await fill(user, "日本語", "新機能", "使えます。");
    await fill(user, "英語", "New feature", "");
    await openReview(user);
    expect(await (await findLanguage("英語")).findByText("入力してください。")).toBeTruthy();
    expect(previews).toHaveLength(0);
  });

  it("送信の失敗を確認の画面に示し、戻っても入力を残す", async () => {
    mockAnnouncements();
    mockApi("POST", "/announcements", () => problemResponse(403, "PERMISSION_DENIED"));
    const { user } = await renderApp("/admin/announcements");
    await fill(user, "英語", "New feature", "Available now.");
    await openReview(user);
    await user.click(await screen.findByRole("button", { name: "全員に送信する" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "入力に戻る" }));
    const title = (await findLanguage("英語")).getByRole<HTMLInputElement>("textbox", {
      name: "タイトル",
    });
    expect(title.value).toBe("New feature");
  });

  it("管理者でなければ、権限がないことを示し、APIを呼ばない", async () => {
    mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
    const lists = mockApi("QUERY", "/announcements", () => pageResponse([]));
    await renderApp("/admin/announcements");
    expect(await screen.findByText("この画面を使う権限がありません。")).toBeTruthy();
    expect(lists).toHaveLength(0);
  });

  it("送信済みのお知らせを、本文・送信者・日時と並べる", async () => {
    mockAnnouncements();
    await renderApp("/admin/announcements");
    const sent = within(await screen.findByRole("list", { name: "送信済み" }));
    const [item] = sent.getAllByRole("listitem");
    expect(item!.textContent).toContain("停止の予告");
    expect(item!.textContent).toContain("admin-b");
    expect(item!.textContent).toContain("2026/12/01 10:20");
    expect(sent.getByRole("link").getAttribute("href")).toBe("https://example.com/notice");
  });
});
