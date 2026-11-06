import * as v from "valibot";

import {
  jwksSchema,
  oauthClientDescriptionSchema,
  oauthClientNameSchema,
  oauthClientUriSchema,
  redirectUrisSchema,
} from "../../shared/schemas/oauth-client";

/**
 * 開発者向けの画面の、OAuthクライアントの登録・更新のフォームの検証。
 * 項目の制約は、サーバーと共通の`shared/schemas`の定義を使う。
 * 複数行の入力欄は、行の一覧やJSONへ変換してから検査し、誤りは入力欄ごとの業務のコードで示す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ../routes/settings/developer.test.tsx
 */

// --------------------------------------------------

/**
 * 公開鍵のインラインJWKSの型。
 */
type Jwks = v.InferOutput<typeof jwksSchema>;

/**
 * 複数行の入力を、空行を除いた行の一覧にする。
 */
function linesOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/**
 * JSONとして読み、読めなければ`undefined`とする。
 */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * 1行に1件のリダイレクトURLの入力。
 * 行の一覧にしてから、件数とURLの条件を共通の定義で検査する。
 */
const redirectUrisTextSchema = v.pipe(
  v.string(),
  v.transform(linesOf),
  v.check((uris) => v.is(redirectUrisSchema, uris), "OAUTH_REDIRECT_URIS_INVALID"),
);

/**
 * 紹介URLの入力。
 * 空欄は未入力の`undefined`とする。
 */
const uriTextSchema = v.pipe(
  v.string(),
  v.check((text) => text === "" || v.is(oauthClientUriSchema, text), "URL"),
  v.transform((text) => (text === "" ? undefined : text)),
);

/**
 * 登録のフォームの検証。
 * 公開鍵はJSONとして読み、共通の定義でJWKSを検査する。
 * 紹介URLと説明文は、未入力なら本文に入れない。
 */
export const registrationFormSchema = v.pipe(
  v.object({
    name: oauthClientNameSchema,
    uri: uriTextSchema,
    description: oauthClientDescriptionSchema,
    redirectUris: redirectUrisTextSchema,
    jwks: v.pipe(
      v.string(),
      v.transform(parseJson),
      v.guard((value): value is Jwks => v.is(jwksSchema, value), "OAUTH_JWKS_INVALID"),
    ),
  }),
  v.transform(({ uri, description, ...settings }) => ({
    ...settings,
    ...(uri === undefined ? {} : { uri }),
    ...(description === null ? {} : { description }),
  })),
);

/**
 * 登録のフォームの初期値。
 */
export const REGISTRATION_DEFAULTS: v.InferInput<typeof registrationFormSchema> = {
  name: "",
  uri: "",
  description: "",
  redirectUris: "",
  jwks: "",
};

/**
 * 更新のフォームの検証。
 * 紹介URLは削除できないため、登録済みのクライアントでは空欄にできない。
 * 説明文の空欄は、説明文の削除とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1oauth-clientsclientid
 */
export function settingsFormSchemaOf({ hasUri }: { hasUri: boolean }) {
  return v.object({
    name: oauthClientNameSchema,
    uri: v.pipe(
      v.string(),
      v.check((text) => !hasUri || text !== "", "REQUIRED"),
      uriTextSchema,
    ),
    description: oauthClientDescriptionSchema,
    redirectUris: redirectUrisTextSchema,
  });
}

/**
 * 更新のフォームの値。
 */
export type SettingsFormInput = v.InferInput<ReturnType<typeof settingsFormSchemaOf>>;

/**
 * 更新のフォームの、変換した後の値。
 */
export type SettingsFormOutput = v.InferOutput<ReturnType<typeof settingsFormSchemaOf>>;

/**
 * 登録済みのクライアントから、更新のフォームの初期値を作る。
 */
export function settingsDefaultsOf(client: {
  name: string;
  uri: string | null;
  description: string | null;
  redirectUris: readonly string[];
}): SettingsFormInput {
  return {
    name: client.name,
    uri: client.uri ?? "",
    description: client.description ?? "",
    redirectUris: client.redirectUris.join("\n"),
  };
}
