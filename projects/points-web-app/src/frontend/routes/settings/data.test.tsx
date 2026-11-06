import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it, vi } from "vite-plus/test";

import type { SettingsRestorePreview } from "../../../shared/contracts/settings-restore";
import { bodyOf, mockApi, problemResponse } from "../../test/support/api-responses";
import { mockSignedIn } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * エクスポートしたファイルの設定。
 * 評価軸1件・パッケージ1件と、復元しないOAuthクライアント1件を持つ。
 */
const exportedSettings = {
  profile: {
    isPublic: true,
    basicInfo: { isPublic: true, name: "山田", description: "" },
    points: {
      isPublic: true,
      items: [
        {
          evaluationCriterionId: "criterion_9",
          isBalancePublic: true,
          isEvaluationTotalPublic: false,
        },
      ],
    },
    pointPackages: { isPublic: false },
    connections: { isPublic: false },
    history: { isPublic: false },
  },
  evaluationCriteria: [{ id: "criterion_1", version: 3, name: "開発" }],
  pointPackages: [{ id: "package_1", version: 1, name: "OSS" }],
  oauthClients: [{ clientId: "client_1", name: "Markets" }],
};

/**
 * エクスポートしたJSONファイル。
 */
const exportedFile = {
  formatVersion: 1,
  exportedAt: "2026-11-06T00:00:00.000Z",
  settings: exportedSettings,
  reference: { user: { userId: "user_1" } },
};

/**
 * 設定の復元の確認の応答。
 */
const restorePreview: SettingsRestorePreview = {
  plan: [
    {
      order: 1,
      targetType: "PROFILE",
      action: "UPDATE",
      sourcePath: "settings.profile",
      currentVersion: null,
    },
    {
      order: 2,
      targetType: "EVALUATION_CRITERION",
      action: "CREATE",
      sourcePath: "settings.evaluationCriteria.0",
      currentVersion: null,
    },
    {
      order: 3,
      targetType: "POINT_PACKAGE",
      action: "UPDATE",
      sourcePath: "settings.pointPackages.0",
      currentVersion: 4,
    },
  ],
  pointPackageRegistration: {
    enabled: true,
    distributionBasis: "PERCENT",
    distributionValue: "10",
    targets: [{ pointPackageId: null, sourcePath: "settings.pointPackages.0", weight: 1 }],
  },
  skipped: [{ sourcePath: "settings.profile.points.items.0", code: "POINT_ACCOUNT_NOT_FOUND" }],
  validationHash: "c".repeat(64),
};

/**
 * JSONの内容をファイルにする。
 */
function jsonFile(content: unknown, name = "points-export.json"): File {
  return new File([typeof content === "string" ? content : JSON.stringify(content)], name, {
    type: "application/json",
  });
}

/**
 * 設定の復元のファイルの選択欄を返す。
 */
async function restoreFileInput(): Promise<HTMLInputElement> {
  await screen.findByRole("button", { name: "JSONファイルを選ぶ" });
  return document.querySelector<HTMLInputElement>('input[type="file"]')!;
}

/**
 * データの出力と復元の画面の、エクスポートの保存と、設定の復元の確認・確定・失敗を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 * @see ./data.tsx
 */
describe("データの出力と復元", () => {
  it("エクスポートの本文を、1つのJSONファイルとして保存させる", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const exports = mockApi("/me/data-export", () => HttpResponse.json(exportedFile));
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:export");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderRoute("/settings/data");

    await user.click(await screen.findByRole("button", { name: "JSONを出力" }));

    const notice = await screen.findByText("JSONファイルを保存しました。");
    expect(notice.closest("[tabindex='-1']")).toBe(document.activeElement);
    expect(exports).toEqual([{}]);
    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    expect(JSON.parse(await blob.text())).toEqual(exportedFile);
    expect(blob.type).toBe("application/json");
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe(
      "points-export-user_1-2026-11-06.json",
    );
  });

  it("エクスポートが大きすぎれば、保存せずに失敗を示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/me/data-export", () => problemResponse(422, { code: "DATA_EXPORT_TOO_LARGE" }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderRoute("/settings/data");

    await user.click(await screen.findByRole("button", { name: "JSONを出力" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "エクスポートするデータが大きすぎます。",
    );
    expect(click).not.toHaveBeenCalled();
  });

  it("選んだファイルの設定を確認し、計画と反映しない項目を示してから、確認した検証値を付けて確定する", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const previews = mockApi("/me/settings-restores/preview", () =>
      HttpResponse.json(bodyOf(restorePreview)),
    );
    const keys: (string | null)[] = [];
    const commits = mockApi("/me/settings-restores", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return HttpResponse.json(
        bodyOf({
          results: [
            {
              targetType: "EVALUATION_CRITERION",
              action: "CREATE",
              sourcePath: "settings.evaluationCriteria.0",
              id: "criterion_new",
              version: 1,
            },
          ],
        }),
      );
    });
    renderRoute("/settings/data");

    await user.upload(await restoreFileInput(), jsonFile(exportedFile));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(within(confirmation).getByRole("heading", { name: "内容の確認" })).toBe(
      document.activeElement,
    );
    const rows = within(await within(confirmation).findByRole("table", { name: "反映する内容" }))
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.textContent);
    expect(rows).toEqual([
      expect.stringContaining("プロフィールと公開設定"),
      expect.stringMatching(/評価軸.*作成.*開発/),
      expect.stringMatching(/パッケージ.*更新.*OSS.*4/),
    ]);
    expect(confirmation.textContent).toContain(
      "ポイントを持たない評価軸の金額の公開設定は反映しません。",
    );
    expect(confirmation.textContent).toContain(
      "ファイルのOAuthクライアント1件は、この復元では保存しません。",
    );
    expect(previews).toEqual([{ formatVersion: 1, settings: exportedSettings }]);
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    const notice = await screen.findByText("設定を復元しました。");
    expect(notice.closest("[tabindex='-1']")).toBe(document.activeElement);
    expect(notice.closest("[tabindex='-1']")!.textContent).toContain("criterion_new");
    expect(commits).toEqual([{ ...previews[0], validationHash: "c".repeat(64) }]);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    [
      "JSONとして読めないファイル",
      jsonFile("{"),
      "JSONファイルとして読めません。出力したファイルを選んでください。",
    ],
    [
      "対応しない形式のバージョン",
      jsonFile({ ...exportedFile, formatVersion: 2 }),
      "このファイルの形式のバージョンには対応していません。",
    ],
  ])("%sは、確認を送らずに理由を示す", async (_label, file, message) => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const previews = mockApi("/me/settings-restores/preview", () =>
      HttpResponse.json(bodyOf(restorePreview)),
    );
    renderRoute("/settings/data");

    await user.upload(await restoreFileInput(), file);

    expect((await screen.findByRole("alert")).textContent).toContain(message);
    expect(previews).toEqual([]);
  });

  it("参照を解決できない確認の誤りは、ファイルの項目の位置と理由で示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/me/settings-restores/preview", () =>
      problemResponse(422, {
        code: "VALIDATION_FAILED",
        errors: [
          {
            field: "settings.pointPackages.0.components.0.pointPackageId",
            code: "REFERENCE_NOT_FOUND",
            message: "The referenced package was not found.",
          },
        ],
      }),
    );
    renderRoute("/settings/data");

    await user.upload(await restoreFileInput(), jsonFile(exportedFile));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "settings.pointPackages.0.components.0.pointPackageId: The referenced package was not found.",
    );
  });
});
