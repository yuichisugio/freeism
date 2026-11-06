import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import type { AccountClosurePreview } from "../../../shared/contracts/account-closure";
import { bodyOf, mockApi, problemResponse } from "../../test/support/api-responses";
import { spyDocumentReload } from "../../test/support/document-reload";
import { mockSignedIn } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * 退会の確認の既定の応答。
 * 全体管理者と評価軸の管理者を兼ね、ほかに操作できる全体管理者がいる本人とする。
 */
const closablePreview: AccountClosurePreview = {
  closable: true,
  adminMemberships: [
    { targetType: "APP", targetId: null, name: null },
    { targetType: "EVALUATION_CRITERION", targetId: "criterion_1", name: "開発" },
  ],
};

/**
 * 退会の確定を2回目以降は`409 ACCOUNT_CLOSE_LAST_ADMIN`にする場合などに使う、確認の応答を順に返す置き換え。
 */
function mockPreview(...previews: AccountClosurePreview[]) {
  let count = 0;
  return mockApi("/me/closure/preview", () => {
    const preview = previews[Math.min(count, previews.length - 1)]!;
    count += 1;
    return HttpResponse.json(bodyOf(preview));
  });
}

/**
 * 退会の画面の、確認の内容・退会できない理由・確定と移動・失敗の表示を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会ボタン
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 * @see ./closure.tsx
 */
describe("アプリ退会", () => {
  it("削除する情報・保持する記録・外部アプリへの影響と、解除する管理者の所属を表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockPreview(closablePreview);
    renderRoute("/settings/closure");

    const admins = await screen.findByRole("list", { name: "解除する管理者の所属" });
    expect(
      within(admins)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["全体管理者", expect.stringMatching(/評価軸.*開発.*criterion_1/)]);
    expect(screen.getByRole("heading", { name: "削除する情報" })).toBeTruthy();
    expect(screen.getByText(/退会しても帳消しになりません/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "連携と外部アプリへの影響" })).toBeTruthy();
  });

  it("操作できる最後の全体管理者なら、理由と案内を示し、退会の操作を出さない", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockPreview({ ...closablePreview, closable: false });
    renderRoute("/settings/closure");

    expect(
      await screen.findByText("操作できる最後の全体管理者のため、退会できません。"),
    ).toBeTruthy();
    expect(screen.getByText("操作できる別の全体管理者を先に追加してください。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "退会する" })).toBeNull();
  });

  it("確認してから退会し、ほかのアカウントがなければ公開のホームを読み込み直す", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockPreview(closablePreview);
    const closures = mockApi("/me/closure", () =>
      HttpResponse.json(bodyOf({ userId: "user_1", pointsStatus: "CLOSED" })),
    );
    renderRoute("/settings/closure");

    await user.click(await screen.findByRole("button", { name: "退会する" }));
    const dialog = await screen.findByRole("alertdialog", { name: "退会しますか" });
    expect(closures).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "退会する" }));

    await expect.poll(() => reload.mock.calls).toEqual([["/"]]);
    expect(closures).toEqual([{}]);
  });

  it("このブラウザにほかのアカウントがあれば、退会の後にアカウントの選択を読み込み直す", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    mockSignedIn({ id: "user_1", name: "山田" }, [
      { id: "user_1", name: "山田" },
      { id: "user_2", name: "佐藤" },
    ]);
    mockPreview(closablePreview);
    mockApi("/me/closure", () =>
      HttpResponse.json(bodyOf({ userId: "user_1", pointsStatus: "CLOSED" })),
    );
    renderRoute("/settings/closure");

    await user.click(await screen.findByRole("button", { name: "退会する" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "退会する" }),
    );

    await expect.poll(() => reload.mock.calls).toEqual([["/account/select"]]);
  });

  it("確定で最後の全体管理者と分かったら、失敗を示して確認を取り直し、退会しない", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockPreview(closablePreview, { ...closablePreview, closable: false });
    mockApi("/me/closure", () => problemResponse(409, { code: "ACCOUNT_CLOSE_LAST_ADMIN" }));
    renderRoute("/settings/closure");

    await user.click(await screen.findByRole("button", { name: "退会する" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "退会する" }),
    );

    expect(await screen.findByText("最後の全体管理者は退会できません。")).toBeTruthy();
    expect(
      await screen.findByText("操作できる最後の全体管理者のため、退会できません。"),
    ).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it("確認を取得できなければ、失敗と再読み込みの操作を示す", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/me/closure/preview", () => problemResponse(500, { code: "INTERNAL_ERROR" }));
    renderRoute("/settings/closure");

    expect(await screen.findByRole("button", { name: "再読み込み" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "退会する" })).toBeNull();
  });
});
