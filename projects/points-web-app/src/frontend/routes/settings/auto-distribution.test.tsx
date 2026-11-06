import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import type { UserProfile } from "../../../shared/contracts/user-profile";
import { bodyOf, mockApi, problemResponse } from "../../test/support/api-responses";
import { mockSignedIn } from "../../test/support/msw-server";
import { pointPackageFactory } from "../../test/support/public-factories";
import { renderRoute } from "../../test/support/render-route";
import { ownProfileFactory } from "../../test/support/settings-factories";

/**
 * 2件の公式パッケージを登録し、自動分配を割合10%で有効にした本人。
 */
const registeredProfile = ownProfileFactory.build({
  pointPackages: {
    isPublic: true,
    autoDistributionEnabled: true,
    distributionBasis: "PERCENT",
    distributionValue: "10",
    effectiveAt: "2026-11-01T00:00:00.000Z",
    items: [
      { pointPackageId: "package_a", anonymized: false, name: "パッケージA", weight: 1 },
      { pointPackageId: "package_b", anonymized: false, name: "パッケージB", weight: 3 },
    ],
  },
});

/**
 * 本人のプロフィールの取得と、設定の保存を置き換え、保存の本文を記録する。
 * 保存は、送った登録をそのまま返す。
 */
function mockSetting(profile: UserProfile = registeredProfile) {
  mockApi("/users/user_1", () => HttpResponse.json(bodyOf(profile)));
  return mockApi("/me/auto-distribution-setting", (body) =>
    HttpResponse.json(
      bodyOf({
        enabled: body.enabled,
        distributionBasis: body.distributionBasis ?? null,
        distributionValue: body.distributionValue ?? null,
        targets: body.targets,
        effectiveAt: "2026-11-06T00:00:00.000Z",
      }),
    ),
  );
}

/**
 * 公式パッケージと自動分配の設定の、追加・並べ替え・解除・確認と保存の本文を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの設定自動分配
 * @see ./auto-distribution.tsx
 */
describe("公式パッケージと自動分配の設定", () => {
  it("登録したパッケージを設定した順に割合とともに表示し、有効なら設定中と示す", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockSetting();
    renderRoute("/settings/auto-distribution");

    const list = await screen.findByRole("region", { name: "登録したパッケージ" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.split("ID")[0]),
    ).toEqual(["パッケージA ", "パッケージB "]);
    expect(within(list).getByText("1/4・25%")).toBeTruthy();
    expect(screen.getByText("自動分配を設定中")).toBeTruthy();
  });

  it("パッケージのプロフィールから追加したパッケージを末尾に足し、確認してから全体を保存する", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const bodies = mockSetting();
    const packageBodies = mockApi("/point-packages/package_c", () =>
      HttpResponse.json(
        bodyOf(pointPackageFactory.build({ id: "package_c", name: "パッケージC" })),
      ),
    );
    const { router } = renderRoute("/settings/auto-distribution?add=package_c");

    expect(
      await screen.findByText("パッケージCを追加しました。保存すると登録されます。"),
    ).toBeTruthy();
    expect(router.state.location.search).toEqual({});
    expect(packageBodies).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "確認する" }));
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(document.activeElement).toBe(
      within(confirmation).getByRole("heading", { name: "内容の確認" }),
    );
    expect(
      within(confirmation)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["パッケージA 1/5・20%", "パッケージB 3/5・60%", "パッケージC 1/5・20%"]);
    await user.click(within(confirmation).getByRole("button", { name: "保存" }));

    expect(await screen.findByText("保存しました。")).toBeTruthy();
    expect(document.activeElement?.textContent).toContain("保存しました。");
    expect(bodies).toEqual([
      {
        enabled: true,
        distributionBasis: "PERCENT",
        distributionValue: "10",
        targets: [
          { pointPackageId: "package_a", weight: 1 },
          { pointPackageId: "package_b", weight: 3 },
          { pointPackageId: "package_c", weight: 1 },
        ],
      },
    ]);
  });

  it("登録済みのパッケージを追加しようとしたら、追加せずにその旨を示す", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockSetting();
    renderRoute("/settings/auto-distribution?add=package_a");

    expect(await screen.findByText("このパッケージは登録済みです。")).toBeTruthy();
  });

  it("並べ替えと配分割合の変更を、表示順の配列で送る", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const bodies = mockSetting();
    renderRoute("/settings/auto-distribution");

    await user.click(await screen.findByRole("button", { name: "パッケージAを下へ" }));
    const weight = screen.getByLabelText("パッケージAの配分割合");
    await user.clear(weight);
    await user.type(weight, "2");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "保存" }));

    await screen.findByText("保存しました。");
    expect(bodies[0]?.targets).toEqual([
      { pointPackageId: "package_b", weight: 3 },
      { pointPackageId: "package_a", weight: 2 },
    ]);
  });

  it("最後の1件を解除したら、自動分配を無効にして送る", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const bodies = mockSetting();
    renderRoute("/settings/auto-distribution");

    await user.click(await screen.findByRole("button", { name: "パッケージAの登録を解除" }));
    await user.click(screen.getByRole("button", { name: "パッケージBの登録を解除" }));
    expect(
      (screen.getByRole("switch", { name: "自動分配を有効にする" }) as HTMLInputElement).checked,
    ).toBe(false);
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "保存" }));

    await screen.findByText("保存しました。");
    expect(bodies[0]).toMatchObject({ enabled: false, targets: [] });
  });

  it("割合が100%を超えるなど入力に誤りがあれば、確認へ進めない", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockSetting();
    renderRoute("/settings/auto-distribution");

    const weight = await screen.findByLabelText("パッケージBの配分割合");
    await user.clear(weight);
    await user.type(weight, "0");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    expect(await screen.findByText("値が小さすぎます。")).toBeTruthy();

    await user.clear(weight);
    await user.type(weight, "3");
    const value = screen.getByLabelText("分配する割合（%）");
    await user.clear(value);
    await user.type(value, "100.5");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    expect(await screen.findByText("割合は0〜100%にしてください。")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "内容の確認" })).toBeNull();
  });

  it("保存で使えないパッケージがあれば、そのパッケージの名前とコードの説明を示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/users/user_1", () => HttpResponse.json(bodyOf(registeredProfile)));
    mockApi("/me/auto-distribution-setting", () =>
      problemResponse(422, {
        code: "VALIDATION_FAILED",
        errors: [
          {
            field: "targets.1.pointPackageId",
            code: "AUTO_DISTRIBUTION_TARGET_UNAVAILABLE",
            message: "Choose an available point package.",
          },
        ],
      }),
    );
    renderRoute("/settings/auto-distribution");

    await user.click(await screen.findByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "パッケージB: このパッケージは登録できません。",
      ),
    );
  });
});
