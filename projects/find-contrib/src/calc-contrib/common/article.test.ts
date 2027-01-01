/** @see ./article.ts */
import { describe, expect, it } from "vite-plus/test";

import type { Target } from "../../infra/common/target.ts";
import { type Article, articleContributions, hasKeyword } from "./article.ts";

describe("hasKeyword", () => {
  it.each([
    ["Honoで作る", "Hono", true],
    ["Honor of Kings", "Hono", false],
    ["honoの紹介", "Hono", true],
    ["C++入門", "C++", true],
    ["Nextajsの話", "Next.js", false],
    ["Next.js 16", "next.js", true],
  ])("題名「%s」に%sがあるか: %s", (title, keyword, expected) => {
    expect(hasKeyword(title, [keyword])).toBe(expected);
  });
});

describe("articleContributions", () => {
  it("keywordsが文字列なら、トピックが一致する記事だけでもエラーにする", () => {
    const article: Article = {
      url: "https://zenn.dev/alice_z/articles/0123456789abcd",
      title: "Honoで作る",
      user: "alice_z",
      userId: null,
      userUrl: "https://zenn.dev/alice_z",
      github: null,
      publishedAt: "2026-11-03T01:23:45Z",
      reactions: 10,
      hasTopic: true,
    };
    const target = { name: "hono", keywords: "Hono" } as unknown as Target;

    expect(() =>
      articleContributions([article], {
        service: "zenn",
        config: { max: 100, half: 10 },
        target,
      }),
    ).toThrow(TypeError);
  });
});
