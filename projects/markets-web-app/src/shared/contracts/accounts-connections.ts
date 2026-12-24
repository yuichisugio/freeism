import * as v from "valibot";

import { timestampSchema } from "./values.ts";

/**
 * 本人のAccounts連携と、Accountsから取得した外部アカウント。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#accounts連携の画面とapi
 */

/** Accountsで所有を確認した外部アカウント。公開プロフィールでも同じ形で返す。 */
export const verifiedAccountSchema = v.object({
  service: v.pipe(v.nullable(v.string()), v.description("Null if the service is unknown.")),
  accountName: v.nullable(v.string()),
  url: v.nullable(v.string()),
  verifiedAt: timestampSchema,
});

export const accountsConnectionSchema = v.object({
  accountsConnectionId: v.string(),
  accountsUserId: v.string(),
  verifiedAccounts: v.pipe(
    v.nullable(v.array(verifiedAccountSchema)),
    v.description("Null if the external accounts have not been fetched from Accounts yet."),
  ),
});

export type AccountsConnection = v.InferOutput<typeof accountsConnectionSchema>;
