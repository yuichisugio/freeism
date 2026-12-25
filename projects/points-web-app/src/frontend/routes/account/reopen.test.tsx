import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { problemResponse } from "../../test/support/api-responses";
import { spyDocumentReload } from "../../test/support/document-reload";
import { mockSignedIn, server } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * 再開の確認の応答に置き換える。
 */
function mockReopeningPreview() {
  server.use(
    http.all("/api/v1/me/reopening/preview", () =>
      HttpResponse.json({
        data: {
          points: [
            {
              evaluationCriterionId: "c1",
              name: "開発",
              balance: "1000",
              evaluationTotal: "2500.25",
            },
          ],
        },
        meta: { requestId: "req_1" },
      }),
    ),
  );
}

/**
 * 退会済みのアカウントの再開画面の、確認と確定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会ボタン
 * @see ./reopen.tsx
 */
describe("アカウントの再開", () => {
  it("引き継ぐ残高・累計評価額と、再開後の手順を表示する", async () => {
    mockSignedIn({ id: "user_1", name: "仮ユーザー" });
    mockReopeningPreview();
    renderRoute("/account/reopen");

    const row = (await screen.findByRole("cell", { name: "開発" })).closest("tr")!;
    expect(within(row).getByRole("cell", { name: "1,000" })).toBeTruthy();
    expect(within(row).getByRole("cell", { name: "2,500.25" })).toBeTruthy();
    expect(screen.getByText(/プロフィールと設定は登録し直してください/)).toBeTruthy();
    expect(screen.getByText(/Accountsへ再び連携すると受け取れます/)).toBeTruthy();
  });

  it("再開を確定すると、再開の要求を送り、画面全体を読み込み直してホームを表示する", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    const bodies: unknown[] = [];
    server.use(
      http.post("/api/v1/me/reopening", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({
          data: { userId: "user_1", pointsStatus: "ACTIVE" },
          meta: { requestId: "req_2" },
        });
      }),
    );
    mockSignedIn({ id: "user_1", name: "仮ユーザー" });
    mockReopeningPreview();
    renderRoute("/account/reopen");
    await screen.findByRole("cell", { name: "開発" });

    await user.click(screen.getByRole("button", { name: "再開する" }));

    await expect.poll(() => reload.mock.calls).toEqual([["/"]]);
    expect(bodies).toEqual([{}]);
  });

  it("再開に失敗したら、失敗の内容を表示して画面に留まる", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/v1/me/reopening", () => problemResponse(500, { code: "INTERNAL_ERROR" })),
    );
    mockSignedIn({ id: "user_1", name: "仮ユーザー" });
    mockReopeningPreview();
    renderRoute("/account/reopen");
    await screen.findByRole("cell", { name: "開発" });

    await user.click(screen.getByRole("button", { name: "再開する" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "サーバーでエラーが起きました",
    );
  });

  it("未ログインでは、ログインを案内する", async () => {
    renderRoute("/account/reopen");

    expect(await screen.findByText("この画面を使うには、ログインしてください。")).toBeTruthy();
  });
});
