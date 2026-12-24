import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { screen, waitFor, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { getRouter } from "../router.tsx";
import { mockAuth } from "../test/support/mock-auth.ts";
import { renderApp } from "../test/support/render-app.tsx";

beforeEach(() => mockAuth());

describe("固定ページ", () => {
  it.each([
    ["/terms", "利用規約", "Terms of Service"],
    ["/privacy", "プライバシーポリシー", "Privacy Policy"],
    ["/help", "ヘルプ", "Help"],
    ["/docs", "ドキュメント", "Docs"],
    ["/licenses", "OSSライセンス", "Open-source licenses"],
  ])("%sは、未ログインで日英の本文とページのタイトルを表示する", async (url, ja, en) => {
    const { user } = await renderApp(url);

    expect(await screen.findByRole("heading", { level: 1, name: ja })).toBeTruthy();
    await waitFor(() => expect(document.title).toBe(`${ja} | Freeism Markets`));

    await user.click(within(screen.getByRole("banner")).getByRole("button", { name: "English" }));
    expect(await screen.findByRole("heading", { level: 1, name: en })).toBeTruthy();
    expect(document.title).toBe(`${en} | Freeism Markets`);
  });

  it.each(["/terms", "/privacy", "/help", "/docs", "/licenses"] as const)(
    "%sは、画面のコードから`ssr`が除かれていても、hydrationの前から現在地を示す",
    async (url) => {
      const router = getRouter();
      router.update({
        ...router.options,
        history: createMemoryHistory({ initialEntries: [url] }),
      } as Parameters<typeof router.update>[0]);
      vi.spyOn(router.routesById[url].options, "ssr", "get").mockReturnValue(undefined);
      await router.load();

      const html = new DOMParser().parseFromString(
        renderToString(<RouterProvider router={router} />),
        "text/html",
      );
      expect(html.querySelector(`a[href="${url}"]`)!.getAttribute("aria-current")).toBe("page");
    },
  );

  it.each(["/docs", "/help"])("%sの目次から、本文のすべての章へ移れる", async (url) => {
    await renderApp(url);

    const contents = await screen.findByRole("navigation", { name: "目次" });
    const chapters = screen.getAllByRole("heading", { level: 2 });
    expect(chapters.length).toBeGreaterThan(3);
    expect(
      within(contents)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual(chapters.map((chapter) => [chapter.textContent, `#${chapter.id}`]));
  });

  it.each(["/terms", "/privacy"])(
    "%sは、最終更新日・正本の言語・変更内容・施行日を表示する",
    async (url) => {
      await renderApp(url);

      expect(
        await screen.findByText(/最終更新日：.+日本語が正本、英語は参照翻訳です。/),
      ).toBeTruthy();
      expect(screen.getByRole("heading", { level: 2, name: "変更内容" })).toBeTruthy();
      expect(screen.getByRole("heading", { level: 2, name: "附則" })).toBeTruthy();
      expect(screen.getByText(/から施行します。/)).toBeTruthy();
    },
  );

  it("プライバシーポリシーは、窓口のメールと外部サービスのポリシーへのリンクを持つ", async () => {
    await renderApp("/privacy");

    const email = await screen.findByRole("link", { name: /@/ });
    expect(email.getAttribute("href")).toBe(`mailto:${email.textContent}`);
    const policy = screen.getAllByRole("link", { name: /Cloudflare/ })[0]!;
    expect(policy.getAttribute("href")).toBe("https://www.cloudflare.com/policies/privacy/");
    expect(policy.getAttribute("target")).toBe("_blank");
  });

  it("OSSライセンスは、使っているライブラリの名前・ライセンス・原文を表示する", async () => {
    const { user } = await renderApp("/licenses");

    const summary = await screen.findByText("react-dom");
    const library = summary.closest("details")!;
    expect(library.open).toBe(false);
    await user.click(summary);
    expect(library.open).toBe(true);
    expect(library.textContent).toContain("MIT");
    expect(library.textContent).toContain("Permission is hereby granted, free of charge");
  });
});

// --------------------------------------------------

/** 日英の本文。`terms.ja.md`のように、ページ名と言語をファイル名に持つ。 */
const contents = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("../content/*.md", { eager: true, query: "?raw", import: "default" }),
  ).map(([path, markdown]) => [path.replace("../content/", ""), markdown]),
);

describe("日英の本文", () => {
  it.each(["terms", "privacy", "help", "docs"])(
    "%sの英語は、日本語と同じ章・項目・日付・連絡先を持つ",
    (page) => {
      expect(summarize(contents[`${page}.en.md`]!)).toEqual(summarize(contents[`${page}.ja.md`]!));
    },
  );

  it("本文の中の章へのリンクは、すべて実在する章を指す", () => {
    const links = Object.entries(contents).flatMap(([file, markdown]) => {
      const [page, language] = file.split(".");
      return [...markdown.matchAll(/\]\((?:\/(\w+))?#([\w-]+)\)/g)].map(([, target, id]) => ({
        file,
        target: `${target ?? page}.${language}.md`,
        id,
      }));
    });
    expect(links).not.toHaveLength(0);
    expect(links.filter(({ target, id }) => !contents[target]?.includes(`{#${id}}`))).toEqual([]);
  });
});

/** 訳によらず日英で同じになる、章の並び・項目の数・日付・連絡先。 */
function summarize(markdown: string) {
  return {
    outline: markdown
      .split("\n")
      .filter((line) => /^(#+|\s*-|\s*\d+\.) /.test(line))
      .map((line) => /\{#.+\}/.exec(line)?.[0] ?? /^\s*(#+|-|\d)/.exec(line)![0]),
    values: [
      ...new Set(markdown.match(/YYYY-MM-DD|\d{4}-\d{2}-\d{2}|[\w.]+@[\w.]+|https:\/\/[^\s)`]+/g)),
    ],
  };
}
