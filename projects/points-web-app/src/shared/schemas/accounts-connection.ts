import * as v from "valibot";

/**
 * 接続先Accountsの作成・有効化の入力の形と制約。
 * サーバーの検証と、全体管理者の画面のフォームで共通に使う。
 * originの形式は、ローカルでloopbackのHTTPを受け付けるかによるため、サーバーのユースケースで検査する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */

// --------------------------------------------------

/**
 * 表示名の文字数（コードポイント）の上限。
 * 表示名は、前後の空白を除いた1〜100文字とする。
 */
export const ACCOUNTS_CONNECTION_DISPLAY_NAME_MAX_LENGTH = 100;

/**
 * Client IDの文字数（コードポイント）の上限。
 * Client IDは、前後の空白を除いた1〜255文字とする。
 */
export const ACCOUNTS_CLIENT_ID_MAX_LENGTH = 255;

/**
 * 接続先の表示名。
 * 前後の空白を除き、Unicodeのコードポイント数で1〜100文字を検査する。
 */
export const accountsConnectionDisplayNameSchema = v.pipe(
  v.string("ACCOUNTS_CONNECTION_DISPLAY_NAME_INVALID"),
  v.trim(),
  v.nonEmpty("ACCOUNTS_CONNECTION_DISPLAY_NAME_INVALID"),
  v.maxCodePoints(
    ACCOUNTS_CONNECTION_DISPLAY_NAME_MAX_LENGTH,
    "ACCOUNTS_CONNECTION_DISPLAY_NAME_INVALID",
  ),
);

/**
 * 接続先のClient ID。
 * 前後の空白を除き、Unicodeのコードポイント数で1〜255文字を検査する。
 */
export const accountsClientIdSchema = v.pipe(
  v.string("ACCOUNTS_CLIENT_ID_INVALID"),
  v.trim(),
  v.nonEmpty("ACCOUNTS_CLIENT_ID_INVALID"),
  v.maxCodePoints(ACCOUNTS_CLIENT_ID_MAX_LENGTH, "ACCOUNTS_CLIENT_ID_INVALID"),
);
