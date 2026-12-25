import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { server } from "../test/support/msw-server";
import { renderRoute } from "../test/support/render-route";

/**
 * `build.license`が出力する依存の一覧の応答に置き換える。
 */
function mockLicenses(entries: unknown[]) {
  server.use(http.get("/licenses.json", () => HttpResponse.json(entries)));
}

/**
 * OSSライセンスの画面の表示を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ossライセンス画面
 * @see ./licenses.tsx
 */
describe("OSSライセンス", () => {
  it("原文のある依存を名前・バージョンの順に並べ、ライセンス名・npmのページ・原文を表示する", async () => {
    mockLicenses([
      { name: "zod", version: "1.0.0", identifier: "MIT", text: "zod license" },
      { name: "react", version: "19.3.1", identifier: "MIT", text: "react license" },
      { name: "react", version: "18.0.0", text: "old react license" },
      { name: "no-text", version: "1.0.0", identifier: "ISC" },
    ]);
    renderRoute("/licenses");

    const list = await screen.findByRole("list", { name: "利用しているライブラリ" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => within(item).getByRole("heading").textContent)).toEqual([
      "react 18.0.0",
      "react 19.3.1",
      "zod 1.0.0",
    ]);
    expect(items[0]?.textContent).toContain("記載なし");
    expect(items[1]?.textContent).toContain("MIT");
    expect(
      within(items[1]!)
        .getByRole("link", { name: "react 19.3.1のnpmのページ" })
        .getAttribute("href"),
    ).toBe("https://www.npmjs.com/package/react/v/19.3.1");
    const details = items[1]!.querySelector("details");
    expect(details?.querySelector("summary")?.textContent).toBe("ライセンスの原文");
    expect(details?.querySelector("pre")?.textContent).toBe("react license");
  });

  it("Points自身のApache-2.0の本文とソースコードへのリンクを、依存とは別の区画に表示する", async () => {
    mockLicenses([]);
    renderRoute("/licenses");

    const region = await screen.findByRole("region", { name: "Freeism Pointsのライセンス" });
    expect(region.querySelector("pre")?.textContent).toContain("Apache License");
    expect(within(region).getByRole("link", { name: "ソースコード" }).getAttribute("href")).toBe(
      "https://github.com/yuichisugio/freeism",
    );
  });

  it("掲載できる依存がなければ、その旨を表示する", async () => {
    mockLicenses([{ name: "no-text", version: "1.0.0", identifier: "MIT" }]);
    renderRoute("/licenses");

    expect(await screen.findByText("掲載できるライブラリはありません。")).toBeTruthy();
  });

  it("一覧を取得できなければ、0件と区別して失敗を表示する", async () => {
    server.use(http.get("/licenses.json", () => HttpResponse.error()));
    renderRoute("/licenses");

    expect(await screen.findByText("ライセンスの一覧を読み込めませんでした。")).toBeTruthy();
    expect(screen.queryByText("掲載できるライブラリはありません。")).toBeNull();
  });

  it("英語では、項目名と案内を英語で表示し、パッケージ名と原文は取得した内容のまま表示する", async () => {
    mockLicenses([{ name: "react", version: "19.3.1", text: "react license" }]);
    renderRoute("/licenses", { language: "en" });

    const list = await screen.findByRole("list", { name: "Libraries in use" });
    const item = within(list).getByRole("listitem");
    expect(item.textContent).toContain("Not specified");
    expect(item.querySelector("summary")?.textContent).toBe("License text");
    expect(item.querySelector("pre")?.textContent).toBe("react license");
  });
});
