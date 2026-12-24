import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it, vi } from "vite-plus/test";

import type { EvaluationCriterionCsvPreview } from "../../../shared/contracts/csv-import";
import { bodyOf, mockApi, problemResponse } from "../../test/support/api-responses";
import { expectFocusOn } from "../../test/support/focus";
import { mockSignedIn } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * 評価軸のCSVの検証の応答。
 * 作成1行と削除1行とする。
 */
const csvPreview: EvaluationCriterionCsvPreview = {
  rowCount: 2,
  rows: [
    {
      row: 2,
      action: "CREATE",
      evaluationCriterionId: null,
      expectedVersion: null,
      name: "翻訳",
      description: "翻訳への貢献",
      relatedUrl: [],
      status: "INACTIVE",
      isPublic: false,
      transferEnabled: true,
      exchangeEnabled: true,
      buyNowEnabled: true,
      autoDistributionMode: "OWN_SHARE",
      minimumUnit: "1",
    },
    {
      row: 3,
      action: "DELETE",
      evaluationCriterionId: "criterion_2",
      expectedVersion: 4,
      name: "旧軸",
    },
  ],
  summary: { createCount: 1, updateCount: 0, deleteCount: 1 },
  duplicateGroups: [],
  validationHash: "c".repeat(64),
};

/**
 * 評価軸の作成の画面の、フォームの確認と作成、CSVの検証と確定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvアップロード
 * @see ./new.tsx
 */
describe("評価軸の作成のフォーム", () => {
  it("初期値と入力を確認してから、Idempotency-Keyを付けて作成し、管理画面への導線を示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const keys: (string | null)[] = [];
    const creates = mockApi("/evaluation-criteria", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return HttpResponse.json(bodyOf({ id: "criterion_9", version: 1 }), { status: 201 });
    });
    renderRoute("/criteria/new");

    await user.type(await screen.findByLabelText("名前"), "開発");
    await user.type(screen.getByLabelText("説明"), "開発への貢献");
    await user.type(
      screen.getByLabelText("関連URL"),
      "https://example.com/a{enter}{enter}https://example.com/b",
    );
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(document.activeElement).toBe(
      within(confirmation).getByRole("heading", { name: "内容の確認" }),
    );
    expect(within(confirmation).getByText("https://example.com/b")).toBeTruthy();
    expect(within(confirmation).getByText("本人の取り分から配る方式")).toBeTruthy();
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    const notice = await screen.findByText("評価軸を作成しました。");
    await waitFor(() => expectFocusOn(notice));
    expect(
      within(notice.closest("[role]") ?? document.body)
        .getByRole("link", { name: "管理画面を開く" })
        .getAttribute("href"),
    ).toBe("/criteria/criterion_9/manage");
    expect(creates).toEqual([
      {
        name: "開発",
        description: "開発への貢献",
        relatedUrl: ["https://example.com/a", "https://example.com/b"],
        status: "INACTIVE",
        isPublic: false,
        transferEnabled: true,
        exchangeEnabled: true,
        buyNowEnabled: true,
        autoDistributionMode: "OWN_SHARE",
        minimumUnit: "1",
      },
    ]);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect((screen.getByLabelText("名前") as HTMLInputElement).value).toBe("");
  });

  it("必須の空欄・HTTPSでないURL・誤った最小単位は、確認へ進まずに項目ごとに示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const creates = mockApi("/evaluation-criteria", () =>
      HttpResponse.json(bodyOf({ id: "criterion_9", version: 1 }), { status: 201 }),
    );
    renderRoute("/criteria/new");

    await user.type(await screen.findByLabelText("関連URL"), "http://example.com");
    await user.clear(screen.getByLabelText("最小単位"));
    await user.type(screen.getByLabelText("最小単位"), "0");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    expect((await screen.findAllByText("入力してください。")).length).toBe(2);
    expect(
      screen.getByText("関連URLは、https:// で始まるURLを1行に1つずつ入れてください。"),
    ).toBeTruthy();
    expect(screen.getByText("0より大きい金額を入れてください。")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "内容の確認" })).toBeNull();
    expect(creates).toEqual([]);
  });

  it("作成の失敗は確認の中に示し、入力に戻れる", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/evaluation-criteria", () =>
      problemResponse(422, {
        code: "VALIDATION_FAILED",
        errors: [{ field: "name", code: "MAX_CODE_POINTS", message: "Too long." }],
      }),
    );
    renderRoute("/criteria/new");

    await user.type(await screen.findByLabelText("名前"), "開発");
    await user.type(screen.getByLabelText("説明"), "開発への貢献");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect((await within(confirmation).findByRole("alert")).textContent).toContain("名前: ");
    await user.click(within(confirmation).getByRole("button", { name: "入力に戻る" }));
    expect(((await screen.findByLabelText("名前")) as HTMLInputElement).value).toBe("開発");
  });
});

describe("評価軸のCSV", () => {
  it("テンプレートは、列の見出しと新規の作成の初期値の行をダウンロードさせる", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:template");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderRoute("/criteria/new");

    await user.click(await screen.findByRole("tab", { name: "CSV" }));
    await user.click(screen.getByRole("button", { name: "テンプレートをダウンロード" }));

    expect(await (createObjectURL.mock.calls[0]![0] as Blob).text()).toBe(
      [
        "operation,evaluationCriterionId,expectedVersion,status,isPublic,name,description,minimumUnit,transferEnabled,exchangeEnabled,buyNowEnabled,autoDistributionMode,relatedUrl",
        "SAVE,,,INACTIVE,false,,,1,true,true,true,OWN_SHARE,",
        "",
      ].join("\n"),
    );
  });

  it("検証の結果を作成・更新・削除の件数と行ごとの内容で示し、確定した行数を示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/csv-imports/evaluation-criteria/preview", () =>
      HttpResponse.json(bodyOf(csvPreview)),
    );
    const commits = mockApi("/csv-imports/evaluation-criteria", () =>
      HttpResponse.json(
        bodyOf({
          completion: "COMPLETED",
          completedRowCount: 2,
          lastCompletedRow: 3,
          results: [
            { row: 2, action: "CREATE", id: "criterion_9", version: 1 },
            { row: 3, action: "DELETE", id: null, version: null },
          ],
        }),
      ),
    );
    renderRoute("/criteria/new");

    await user.click(await screen.findByRole("tab", { name: "CSV" }));
    await user.upload(
      document.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(["operation\n"], "criteria.csv", { type: "text/csv" }),
    );

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(within(confirmation).getByText("作成 1件・更新 0件・削除 1件")).toBeTruthy();
    expect(within(confirmation).getByText("翻訳")).toBeTruthy();
    expect(within(confirmation).getByText("旧軸")).toBeTruthy();
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect(await screen.findByText("2行を確定しました。")).toBeTruthy();
    expect(commits[0]).toMatchObject({ validationHash: "c".repeat(64) });
  });
  it("確定の応答が届かなかったら、全行を一括で確定する操作の案内を示し、同じファイルを同じキーで再送できる", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/csv-imports/evaluation-criteria/preview", () =>
      HttpResponse.json(bodyOf(csvPreview)),
    );
    const keys: (string | null)[] = [];
    mockApi("/csv-imports/evaluation-criteria", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return keys.length === 1
        ? HttpResponse.error()
        : HttpResponse.json(
            bodyOf({
              completion: "COMPLETED",
              completedRowCount: 2,
              lastCompletedRow: 3,
              results: [],
            }),
          );
    });
    renderRoute("/criteria/new");

    await user.click(await screen.findByRole("tab", { name: "CSV" }));
    await user.upload(
      document.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(["operation\n"], "criteria.csv", { type: "text/csv" }),
    );
    await user.click(await screen.findByRole("button", { name: "確定する" }));

    expect(await screen.findByText(/前の確定が保存されたか分かりません。/)).toBeTruthy();
    expect(screen.getByText(/管理対象の一覧で確かめられます。/)).toBeTruthy();
    expect(screen.queryByText(/残りの行だけ/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "同じファイルで再送" }));

    expect(await screen.findByText("2行を確定しました。")).toBeTruthy();
    expect(keys).toEqual([keys[0], keys[0]]);
  });
});
