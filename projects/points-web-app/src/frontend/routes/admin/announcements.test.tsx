import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { bodyOf, mockApi } from "../../test/support/api-responses";
import { mockSignedIn } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * 全体管理者のお知らせの画面を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 * @see ./announcements.tsx
 */
describe("全体のお知らせ", () => {
  it("全体管理者は、アプリ全体を対象に、全体管理者・利用中の全ユーザーの範囲で送る", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田", role: "appAdmin" });
    const lists = mockApi("/announcements", () => HttpResponse.json(bodyOf([])));
    const previews = mockApi("/announcements/preview", () =>
      HttpResponse.json(
        bodyOf({ targetName: null, recipientCount: 100, validationHash: "a".repeat(64) }),
      ),
    );
    renderRoute("/admin/announcements");

    expect(await screen.findByRole("heading", { level: 1, name: "全体のお知らせ" })).toBeTruthy();
    await user.click(await screen.findByRole("radio", { name: "利用中の全ユーザー" }));
    await user.type(screen.getByLabelText("タイトル（英語）"), "Notice");
    await user.type(screen.getByLabelText("本文（英語）"), "Body");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(await within(confirmation).findByText("100人")).toBeTruthy();
    expect(within(confirmation).getByText("アプリ全体")).toBeTruthy();
    expect(previews).toEqual([
      {
        targetType: "APP",
        audience: "RELATED_USERS",
        content: { en: { title: "Notice", body: "Body" } },
      },
    ]);
    expect(lists[0]).toEqual({ targetType: "APP" });
  });

  it("全体管理者でなければ、権限がないことを示し、APIを呼ばない", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    const lists = mockApi("/announcements", () => HttpResponse.json(bodyOf([])));
    renderRoute("/admin/announcements");

    expect(await screen.findByText("この操作を行う権限がありません。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "確認する" })).toBeNull();
    expect(lists).toEqual([]);
  });
});
