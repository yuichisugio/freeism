import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it, vi } from "vite-plus/test";

import type { PointPackageCsvPreview } from "../../../shared/contracts/csv-import";
import { bodyOf, mockApi, problemResponse } from "../../test/support/api-responses";
import { mockSignedIn } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * パッケージのCSVの検証の応答。
 * 構成を持つ作成1行と削除1行とする。
 */
const csvPreview: PointPackageCsvPreview = {
  rowCount: 2,
  rows: [
    {
      row: 2,
      action: "CREATE",
      pointPackageId: null,
      expectedVersion: null,
      name: "開発チーム",
      description: null,
      relatedUrl: [],
      status: "INACTIVE",
      isPublic: false,
      components: [
        { type: "AXIS", id: "criterion_1", weight: 1 },
        { type: "PACKAGE", id: "package_2", weight: 3 },
      ],
    },
    {
      row: 3,
      action: "DELETE",
      pointPackageId: "package_3",
      expectedVersion: 1,
      name: "旧パッケージ",
    },
  ],
  summary: { createCount: 1, updateCount: 0, deleteCount: 1 },
  duplicateGroups: [],
  validationHash: "d".repeat(64),
};

/**
 * パッケージの作成の画面の、構成の入力・確認・作成と、構成の誤りの案内を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 * @see ./new.tsx
 */
describe("パッケージの作成のフォーム", () => {
  it("構成を追加・並べ替えて確認し、配列の順の構成でIdempotency-Keyを付けて作成する", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const keys: (string | null)[] = [];
    const creates = mockApi("/point-packages", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return HttpResponse.json(bodyOf({ id: "package_9", version: 1 }), { status: 201 });
    });
    renderRoute("/package/new");

    await user.type(await screen.findByLabelText("名前"), "開発チーム");
    await user.type(screen.getByLabelText("1件目のID"), "criterion_1");
    await user.clear(screen.getByLabelText("1件目の割合"));
    await user.type(screen.getByLabelText("1件目の割合"), "2");
    await user.click(screen.getByRole("button", { name: "構成要素を追加" }));
    await user.click(
      within(screen.getByRole("radiogroup", { name: "2件目の種類" })).getByRole("radio", {
        name: "パッケージ",
      }),
    );
    await user.type(screen.getByLabelText("2件目のID"), "package_2");
    await user.click(screen.getByRole("button", { name: "2件目を上へ" }));
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(within(confirmation).getByText("1/3・約33.3333%")).toBeTruthy();
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    const notice = await screen.findByText("パッケージを作成しました。");
    expect(
      within(notice.closest("[role]") ?? document.body)
        .getByRole("link", { name: "管理画面を開く" })
        .getAttribute("href"),
    ).toBe("/package/package_9/manage");
    expect((screen.getByLabelText("名前") as HTMLInputElement).value).toBe("");
    expect(screen.queryByLabelText("2件目のID")).toBeNull();
    expect(creates).toEqual([
      {
        name: "開発チーム",
        description: null,
        relatedUrl: [],
        status: "INACTIVE",
        isPublic: false,
        components: [
          { type: "PACKAGE", pointPackageId: "package_2", weight: 1 },
          { type: "AXIS", evaluationCriterionId: "criterion_1", weight: 2 },
        ],
      },
    ]);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("割合が1以上の整数でない構成要素は、確認へ進まずに示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const creates = mockApi("/point-packages", () =>
      HttpResponse.json(bodyOf({ id: "package_9", version: 1 }), { status: 201 }),
    );
    renderRoute("/package/new");

    await user.type(await screen.findByLabelText("名前"), "開発チーム");
    await user.type(screen.getByLabelText("1件目のID"), "criterion_1");
    await user.clear(screen.getByLabelText("1件目の割合"));
    await user.type(screen.getByLabelText("1件目の割合"), "1.5");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    expect(await screen.findByText("割合は1以上の整数にしてください。")).toBeTruthy();
    expect(creates).toEqual([]);
  });

  it("構成の重複・循環の誤りを、何件目の構成要素かで示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/point-packages", () =>
      problemResponse(422, {
        code: "VALIDATION_FAILED",
        errors: [
          {
            field: "components.0.evaluationCriterionId",
            code: "POINT_PACKAGE_CYCLE_DETECTED",
            message: "Cycle.",
          },
        ],
      }),
    );
    renderRoute("/package/new");

    await user.type(await screen.findByLabelText("名前"), "開発チーム");
    await user.type(screen.getByLabelText("1件目のID"), "criterion_1");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "確定する" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "1件目のID: パッケージの構成が循環しています。自分自身や親のパッケージを構成に入れないでください。",
      ),
    );
  });
  it("並べ替えた後は動かした件の同じ向きのボタンへ、端では反対の向きへ、外した後は次の件か追加ボタンへフォーカスを移す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    renderRoute("/package/new");

    await screen.findByLabelText("1件目のID");
    await user.click(screen.getByRole("button", { name: "構成要素を追加" }));
    await user.click(screen.getByRole("button", { name: "構成要素を追加" }));
    await user.click(screen.getByRole("button", { name: "1件目を下へ" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "2件目を下へ" }));
    await user.click(screen.getByRole("button", { name: "2件目を下へ" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "3件目を上へ" }));
    await user.click(screen.getByRole("button", { name: "1件目を外す" }));
    expect(document.activeElement).toBe(
      within(screen.getByRole("radiogroup", { name: "1件目の種類" })).getByRole("radio", {
        checked: true,
      }),
    );
    await user.click(screen.getByRole("button", { name: "2件目を外す" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "構成要素を追加" }));
  });
});

describe("パッケージのCSV", () => {
  it("テンプレートは、列の見出しと新規の作成の初期値の行をダウンロードさせる", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:template");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderRoute("/package/new");

    await user.click(await screen.findByRole("tab", { name: "CSV" }));
    await user.click(screen.getByRole("button", { name: "テンプレートをダウンロード" }));

    expect(await (createObjectURL.mock.calls[0]![0] as Blob).text()).toBe(
      [
        "operation,pointPackageId,expectedVersion,status,isPublic,name,description,relatedUrl,components",
        "SAVE,,,INACTIVE,false,,,,",
        "",
      ].join("\n"),
    );
  });

  it("検証の結果を件数と行ごとの内容で示し、行の構成をダイアログで開いて閉じ、確定した行数を示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/csv-imports/point-packages/preview", () => HttpResponse.json(bodyOf(csvPreview)));
    const commits = mockApi("/csv-imports/point-packages", () =>
      HttpResponse.json(
        bodyOf({ completion: "COMPLETED", completedRowCount: 2, lastCompletedRow: 3, results: [] }),
      ),
    );
    renderRoute("/package/new");

    await user.click(await screen.findByRole("tab", { name: "CSV" }));
    await user.upload(
      document.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(["operation\n"], "packages.csv", { type: "text/csv" }),
    );

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(within(confirmation).getByText("作成 1件・更新 0件・削除 1件")).toBeTruthy();
    const rows = within(confirmation).getByRole("table", { name: "行ごとの内容" });
    expect(within(rows).getByText("旧パッケージ")).toBeTruthy();
    await user.click(within(rows).getByRole("button", { name: "2行目の構成を見る" }));
    const dialog = await screen.findByRole("dialog", { name: "開発チーム" });
    expect(within(dialog).getByText(/^1\/4・/)).toBeTruthy();
    expect(within(dialog).getByText("package_2")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect(await screen.findByText("2行を確定しました。")).toBeTruthy();
    expect(commits[0]).toMatchObject({ validationHash: "d".repeat(64) });
  });
});

describe("作成のフォームの未保存の入力", () => {
  it("入力の途中でほかの画面へ移るときは、破棄の確認を出す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const { router } = renderRoute("/package/new");

    await user.type(await screen.findByLabelText("名前"), "開発チーム");
    act(() => router.history.push("/settings/managed"));

    expect(await screen.findByRole("button", { name: "破棄して続ける" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "戻る" }));
    expect((screen.getByLabelText("名前") as HTMLInputElement).value).toBe("開発チーム");
  });
});
