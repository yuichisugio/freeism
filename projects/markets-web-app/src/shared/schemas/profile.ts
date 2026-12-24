import * as v from "valibot";

import { boundedArray } from "../contracts/requests.ts";
import { SINGLE_LINE_PATTERN } from "./auction.ts";

/** 本人が登録できる、外部サービスのアカウント名の件数の上限。 */
const MAX_EXTERNAL_ACCOUNTS = 10;

/** 表示名、サービス名、アカウント名。 */
const nameSchema = v.pipe(
  v.string(),
  v.normalize("NFC"),
  v.trim(),
  v.minLength(1),
  v.maxCodePoints(100),
  v.regex(SINGLE_LINE_PATTERN),
);

/**
 * 本人が編集する、公開プロフィールの項目の形と範囲。
 * 同じサービス名の重複は、英字の大文字と小文字を区別せずに判定する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#プロフィールのapi
 */
export const profileFieldSchemas = {
  name: nameSchema,
  externalAccounts: v.pipe(
    boundedArray(v.object({ service: nameSchema, accountName: nameSchema }), {
      maxLength: MAX_EXTERNAL_ACCOUNTS,
    }),
    v.checkItems(
      ({ service }, index, items) =>
        items.findIndex((item) => item.service.toLowerCase() === service.toLowerCase()) === index,
      "DUPLICATED",
    ),
  ),
};
