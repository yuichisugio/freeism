import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { announcementContentSchema } from "./announcement.ts";

const JA = { title: "停止のお知らせ", body: "10時から停止します。" };

/** 誤りのある項目を並べる。 */
function findInvalidFields(content: unknown) {
  const { issues = [] } = v.safeParse(v.object({ content: announcementContentSchema }), {
    content,
  });
  return issues.map((issue) => v.getDotPath(issue));
}

describe("announcementContentSchema", () => {
  it("日本語だけ、英語だけ、両方の入力を受け付ける", () => {
    for (const content of [{ ja: JA }, { en: JA }, { ja: JA, en: JA }]) {
      expect(v.parse(announcementContentSchema, content)).toEqual(content);
    }
  });

  it("前後の空白を除き、文字をNFCに、本文の改行をLFにそろえる", () => {
    expect(
      v.parse(announcementContentSchema, {
        ja: { title: " か\u3099 ", body: "\r\n1行目\r\n\r\n\tか\u3099\n" },
      }),
    ).toEqual({ ja: { title: "が", body: "1行目\n\n\tが" } });
  });

  it("タイトルは100文字、本文は5,000文字まで受け付ける", () => {
    const longest = { title: "😀".repeat(100), body: "😀".repeat(5_000) };
    expect(findInvalidFields({ ja: longest, en: longest })).toEqual([]);
    expect(
      findInvalidFields({
        ja: { ...longest, title: "あ".repeat(101) },
        en: { ...longest, body: "a".repeat(5_001) },
      }),
    ).toEqual(["content.ja.title", "content.en.body"]);
  });

  it.each([
    ["どの言語もない", {}, ["content"]],
    ["対応しない言語だけを持つ", { fr: JA }, ["content"]],
    ["本文がない", { ja: JA, en: { title: "Notice" } }, ["content.en.body"]],
    ["タイトルが空白だけ", { ja: { ...JA, title: " " } }, ["content.ja.title"]],
    ["本文が空白だけ", { ja: { ...JA, body: "\n " } }, ["content.ja.body"]],
    ["タイトルに改行がある", { ja: { ...JA, title: "停止\n再開" } }, ["content.ja.title"]],
    ["本文に制御文字がある", { ja: { ...JA, body: "停止\u0000" } }, ["content.ja.body"]],
  ])("%s入力を拒否する", (_, content, invalidFields) => {
    expect(findInvalidFields(content)).toEqual(invalidFields);
  });
});
