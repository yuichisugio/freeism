import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vite-plus/test";

import apiJa from "../../content/docs/api.ja.md?raw";
import * as documentSearch from "../../content/document-search";
import { DOCUMENT_LAST_UPDATED } from "../../content/documents";
import { extractSections } from "../../content/markdown-sections";
import { server } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * 日本語のAPIの説明で、`title`の見出しの章のid。
 */
function apiSectionIdOf(title: string): string | undefined {
  return extractSections(apiJa).find((section) => section.title === title)?.id;
}

/**
 * 操作の一覧を作るOpenAPIの文書の応答に置き換える。
 */
function mockOpenApi() {
  server.use(
    http.get("/openapi.json", () =>
      HttpResponse.json({
        openapi: "3.2.0",
        paths: {
          "/api/v1/me/point-balances": {
            query: {
              operationId: "listPointBalances",
              summary: "List my point balances",
              security: [{ oauth: ["points:read"] }, { cookieSession: [] }],
            },
          },
          "/api/v1/search": {
            query: {
              operationId: "search",
              summary: "Search",
              security: [{}, { oauth: ["points:read"] }, { cookieSession: [] }],
            },
          },
          "/api/v1/oauth-clients": {
            post: {
              operationId: "createOAuthClient",
              summary: "Create an OAuth client",
              security: [{ cookieSession: [] }],
            },
          },
          "/api/v1/settlement-debits": {
            post: { operationId: "debitPointSettlement", summary: "Debit", security: [] },
          },
        },
      }),
    ),
  );
}

/**
 * ドキュメントの4ページの表示・目次・全文検索を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ドキュメント画面
 * @see ../../components/document-page.tsx
 */
describe("ドキュメント", () => {
  it("目次・このページの章・ホームへ戻る導線と、UTCの最終更新日を表示する", async () => {
    renderRoute("/docs/usage");

    const main = await screen.findByRole("main");
    expect(within(main).getByRole("heading", { level: 1, name: "使い方" })).toBeTruthy();
    expect(
      within(main).getByText(`最終更新日：${DOCUMENT_LAST_UPDATED.docsUsage}（UTC）`),
    ).toBeTruthy();
    const toc = screen.getByRole("navigation", { name: "ドキュメントの目次" });
    const sections = screen.getByRole("navigation", { name: "このページの章" });
    expect(
      within(toc)
        .getAllByRole("link")
        .filter((link) => !sections.contains(link))
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["ドキュメント", "/docs"],
      ["無料主義とPoints", "/docs/concept"],
      ["使い方", "/docs/usage"],
      ["API", "/docs/api"],
      ["OSSライセンス", "/licenses"],
      ["ホームへ戻る", "/"],
    ]);
    const firstSection = within(sections).getAllByRole("link")[0]!;
    expect(firstSection.getAttribute("href")).toBe("#section-1");
    expect(
      within(main).getByRole("heading", { level: 2, name: firstSection.textContent! }).id,
    ).toBe("section-1");
  });

  it("現在のページとして示すのは、目次の今のページへのリンクだけとする", async () => {
    const user = userEvent.setup();
    renderRoute("/docs/usage");

    const main = await screen.findByRole("main");
    await user.type(
      within(main).getByRole("searchbox", { name: "ドキュメントを検索" }),
      "ログイン{Enter}",
    );
    const results = await screen.findByRole("list", { name: "検索結果" });
    expect(within(results).getByRole("link", { name: "ドキュメント" })).toBeTruthy();
    expect(within(results).getAllByRole("link", { name: /^使い方：/ }).length).toBeGreaterThan(0);

    expect(
      [...main.querySelectorAll('[aria-current="page"]')].map((link) => link.textContent),
    ).toEqual(["使い方"]);
  });

  it("英語では英語の本文を、日本語と同じ見出しのidで表示する", async () => {
    renderRoute("/docs/concept", { language: "en" });

    const main = await screen.findByRole("main");
    expect(
      within(main).getByRole("heading", { level: 1, name: "Freeism and Points" }),
    ).toBeTruthy();
    expect(
      within(main).getByText(`Last updated: ${DOCUMENT_LAST_UPDATED.docsConcept} (UTC)`),
    ).toBeTruthy();
    const headings = within(main).getAllByRole("heading", { level: 2 });
    expect(headings[0]?.id).toBe("section-1");
    expect(headings[0]?.textContent).not.toMatch(/[ぁ-んァ-ン]/);
  });

  it("言語を切り替えると、URLの章を表示し直す", async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    const user = userEvent.setup();
    renderRoute("/docs/usage#section-2");
    await screen.findByRole("heading", { level: 1, name: "使い方" });
    scrollIntoView.mockClear();

    await user.click(screen.getByRole("button", { name: "English" }));

    await screen.findByRole("heading", { level: 1, name: "How to use" });
    expect(scrollIntoView.mock.contexts.map((element) => (element as Element).id)).toContain(
      "section-2",
    );
  });

  it("全文検索は、選択中の言語の章を探し、件数を読み上げ、ページ名・章名・抜粋と章へのリンクを表示する", async () => {
    const user = userEvent.setup();
    renderRoute("/docs/");

    await user.type(
      await screen.findByRole("searchbox", { name: "ドキュメントを検索" }),
      "Idempotency-Key{Enter}",
    );

    const results = await screen.findByRole("list", { name: "検索結果" });
    const link = within(results).getByRole("link", { name: "API：Idempotency-Key" });
    expect(link.getAttribute("href")).toBe(`/docs/api#${apiSectionIdOf("Idempotency-Key")}`);
    expect(link.closest("li")?.textContent).toContain("ヘッダーが必要です");
    const status = screen.getByRole("status");
    expect(status.textContent).toBe(
      `${within(results).getAllByRole("listitem").length}件の章が見つかりました。`,
    );
    expect(status.contains(results)).toBe(false);
  });

  it("全文検索で該当する章がなければ、0件を表示する", async () => {
    const user = userEvent.setup();
    renderRoute("/docs/");

    await user.type(
      await screen.findByRole("searchbox", { name: "ドキュメントを検索" }),
      "該当しない語zzzz{Enter}",
    );

    expect(await screen.findByText("該当する章はありません。")).toBe(screen.getByRole("status"));
  });

  it("全文検索で本文を読み込めなければ、0件と区別して失敗を表示する", async () => {
    vi.spyOn(documentSearch, "loadSearchDocuments").mockRejectedValue(new Error("chunk"));
    const user = userEvent.setup();
    renderRoute("/docs/");

    await user.type(
      await screen.findByRole("searchbox", { name: "ドキュメントを検索" }),
      "Points{Enter}",
    );

    expect((await screen.findByRole("alert")).textContent).toBe(
      "検索データを読み込めませんでした。",
    );
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("操作の一覧を取得できなければ、説明は表示したまま取得の失敗を表示する", async () => {
    server.use(http.get("/openapi.json", () => HttpResponse.error()));
    renderRoute("/docs/api");

    expect(await screen.findByText("操作の一覧を読み込めませんでした。")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "API" })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 2 }).length).toBeGreaterThan(1);
  });

  it("APIの説明の後に、OpenAPIの文書から作った操作の一覧と認証の区別を表示する", async () => {
    mockOpenApi();
    renderRoute("/docs/api");

    const list = await screen.findByRole("list", { name: "操作の一覧" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "QUERY /api/v1/me/point-balancesList my point balanceslistPointBalancespoints:read の認可、またはPoints画面のログイン",
      "QUERY /api/v1/searchSearchsearch認証なしで取得できます。points:read の認可かPoints画面のログインがあれば本人として扱います。",
      "POST /api/v1/oauth-clientsCreate an OAuth clientcreateOAuthClientPoints画面のログインだけ",
      "POST /api/v1/settlement-debitsDebitdebitPointSettlementAuthorizationヘッダーとCookieを使わない",
    ]);
    expect(screen.getByRole("link", { name: "/openapi.json" }).getAttribute("href")).toBe(
      "/openapi.json",
    );
  });
});
