import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { bodyOf, mockQuery, spyApiCredentials } from "../../../test/support/api-responses";
import { mockSignedIn } from "../../../test/support/msw-server";
import {
  pointPackageFactory,
  searchResultFactory,
  userProfileFactory,
} from "../../../test/support/public-factories";
import { renderRoute } from "../../../test/support/render-route";

/**
 * 構成と最終的な評価軸の割合を持つ、パッケージの詳細。
 * 非公開の要素は匿名名で示す。
 */
const pointPackage = pointPackageFactory.build({
  id: "package_1",
  totalWeight: 6,
  components: [
    {
      type: "AXIS",
      weight: 2,
      displayOrder: 0,
      anonymized: false,
      name: "開発",
      evaluationCriterionId: "criterion_1",
      status: "INACTIVE",
    },
    { type: "PACKAGE", weight: 4, displayOrder: 1, anonymized: true, name: "匿名Bのパッケージ" },
  ],
  calculation: [
    {
      evaluationCriterionId: "criterion_1",
      weight: 1,
      minimumUnit: "1",
      status: "INACTIVE",
      buyNowEnabled: true,
      isPublic: true,
      anonymized: false,
      name: "開発",
    },
    {
      evaluationCriterionId: "criterion_secret",
      weight: 2,
      minimumUnit: "1",
      status: "ACTIVE",
      buyNowEnabled: true,
      isPublic: false,
      anonymized: true,
      name: "匿名Aの評価軸",
    },
  ],
});

/**
 * パッケージのプロフィールの、構成・割合・公式パッケージへの追加の導線と送る要求を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#パッケージのプロフィール画面
 * @see ./index.tsx
 */
describe("パッケージのプロフィール", () => {
  it("構成と最終的な評価軸の割合を分数と百分率で表示し、匿名の要素はIDとリンクを出さない", async () => {
    mockQuery("/point-packages/package_1", () => HttpResponse.json(bodyOf(pointPackage)));
    renderRoute("/package/package_1");

    const components = await screen.findByRole("region", { name: "構成" });
    expect(
      within(components)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "評価軸開発 ID：criterion_1停止中1/3・約33.3333%",
      "パッケージ匿名Bのパッケージ2/3・約66.6667%",
    ]);
    const calculation = await screen.findByRole("region", { name: "最終的な評価軸の割合" });
    expect(within(calculation).getAllByRole("link")).toHaveLength(1);
    expect(within(calculation).queryByText(/criterion_secret/)).toBeNull();
  });

  it("英語では、匿名名を英語で組み直す", async () => {
    mockQuery("/point-packages/package_1", () => HttpResponse.json(bodyOf(pointPackage)));
    renderRoute("/package/package_1", { language: "en" });

    expect(await screen.findByText("Anonymous package B")).toBeTruthy();
    expect(screen.getByText("Anonymous criterion A")).toBeTruthy();
  });

  it("未ログインで公式パッケージに追加を選ぶと、ログインを開く", async () => {
    const user = userEvent.setup();
    mockQuery("/point-packages/package_1", () => HttpResponse.json(bodyOf(pointPackage)));
    renderRoute("/package/package_1");

    await user.click(await screen.findByRole("button", { name: "公式パッケージに追加" }));

    expect(await screen.findByRole("dialog", { name: "ログイン" })).toBeTruthy();
  });

  it("ログイン中は、本人のプロフィールで未登録なら設定画面への導線を、登録済みならその旨を表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockQuery("/point-packages/package_1", () => HttpResponse.json(bodyOf(pointPackage)));
    mockQuery("/point-packages/package_2", () =>
      HttpResponse.json(bodyOf({ ...pointPackage, id: "package_2" })),
    );
    mockQuery("/search", () => HttpResponse.json(bodyOf([searchResultFactory.build()])));
    mockQuery("/users/user_1", () =>
      HttpResponse.json(bodyOf(userProfileFactory.build({ id: "user_1" }))),
    );
    const credentialsOf = spyApiCredentials();
    renderRoute("/package/package_2");

    expect(
      (await screen.findByRole("link", { name: "公式パッケージに追加" })).getAttribute("href"),
    ).toBe("/settings/auto-distribution?add=package_2");
    expect(credentialsOf("/point-packages/package_2")).toEqual(["omit"]);
    expect(credentialsOf("/users/user_1")).toEqual(["same-origin"]);
  });

  it("登録済みのパッケージは、追加を無効にして登録済みであることを表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockQuery("/point-packages/package_1", () => HttpResponse.json(bodyOf(pointPackage)));
    mockQuery("/search", () => HttpResponse.json(bodyOf([])));
    mockQuery("/users/user_1", () =>
      HttpResponse.json(bodyOf(userProfileFactory.build({ id: "user_1" }))),
    );
    renderRoute("/package/package_1");

    expect(await screen.findByText("公式パッケージに登録済みです。")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "公式パッケージに追加" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("停止中のパッケージは、登録しても自動分配の計算から除かれることを案内する", async () => {
    mockQuery("/point-packages/package_3", () =>
      HttpResponse.json(bodyOf(pointPackageFactory.build({ id: "package_3", status: "INACTIVE" }))),
    );
    renderRoute("/package/package_3");

    const summary = await screen.findByRole("region", { name: "基本情報" });
    expect(
      within(summary).getByText(
        "このパッケージは停止中です。登録していても自動分配の計算から除かれます。",
      ),
    ).toBeTruthy();
  });
});
