import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { announcementContentSchema, announcementValidationHashOf } from "./announcement";

/**
 * 指定した文字数の文字列を作る。
 */
function textOf(length: number): string {
  return "あ".repeat(length);
}

/**
 * お知らせの本文の言語・文字数の条件と、正規化を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */
describe("お知らせの本文", () => {
  it("1言語だけの入力と、タイトル100文字・本文5,000文字を受け付ける", () => {
    const content = { en: { title: textOf(100), body: textOf(5_000) } };

    expect(v.parse(announcementContentSchema, content)).toEqual(content);
  });

  it.each([
    ["言語がない", {}],
    ["タイトルだけの言語", { ja: { title: "件名" } }],
    ["空のタイトル", { ja: { title: "", body: "本文" } }],
    ["101文字のタイトル", { ja: { title: textOf(101), body: "本文" } }],
    ["5,001文字の本文", { ja: { title: "件名", body: textOf(5_001) } }],
  ])("%sは受け付けない", (_, content) => {
    expect(v.safeParse(announcementContentSchema, content).success).toBe(false);
  });

  it("NFCへ正規化し、CRLFをLFにしてから文字数を数える", () => {
    const content = {
      ja: { title: "が", body: `${"あ\r\n".repeat(2_500)}` },
    };

    expect(v.parse(announcementContentSchema, content)).toEqual({
      ja: { title: "が", body: "あ\n".repeat(2_500) },
    });
  });
});

/**
 * 確認内容の検証値が、確認内容のどれかが変われば変わることを確かめる。
 */
describe("お知らせの確認の検証値", () => {
  const confirmation = {
    target: { type: "EVALUATION_CRITERION", id: "ec_a" },
    audience: "BOTH",
    targetName: "貢献ポイント",
    recipientCount: 3,
    content: { ja: { title: "件名", body: "本文" } },
  } as const;

  it("同じ確認内容なら同じ値、人数が違えば違う値にする", async () => {
    const hash = await announcementValidationHashOf(confirmation);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await announcementValidationHashOf({ ...confirmation })).toBe(hash);
    expect(await announcementValidationHashOf({ ...confirmation, recipientCount: 4 })).not.toBe(
      hash,
    );
  });
});
