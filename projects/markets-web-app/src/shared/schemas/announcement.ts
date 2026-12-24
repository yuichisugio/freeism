import * as v from "valibot";

import { MULTI_LINE_PATTERN, SINGLE_LINE_PATTERN } from "./auction.ts";

/** 1つの言語の、タイトルと本文。 */
const localizedContentSchema = v.object({
  title: v.pipe(
    v.string(),
    v.normalize("NFC"),
    v.trim(),
    v.minLength(1),
    v.maxCodePoints(100),
    v.regex(SINGLE_LINE_PATTERN),
  ),
  body: v.pipe(
    v.string(),
    v.transform((text) => text.replaceAll("\r\n", "\n")),
    v.normalize("NFC"),
    v.trim(),
    v.minLength(1),
    v.maxCodePoints(5_000),
    v.regex(MULTI_LINE_PATTERN),
  ),
});

/**
 * 管理者が入力する、お知らせの内容。
 * 少なくとも一方の言語で、タイトルと本文の両方を受け取る。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */
export const announcementContentSchema = v.pipe(
  v.object({
    ja: v.optional(localizedContentSchema),
    en: v.optional(localizedContentSchema),
  }),
  v.check(({ ja, en }) => ja !== undefined || en !== undefined, "REQUIRED"),
);
