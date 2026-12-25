import { parseAccountsOrigin } from "../accounts-connections/accounts-origin";
import { RECIPIENT_TYPES, type RecipientType } from "../points/point-ledger-entry";
import { normalizeProfileUrl } from "./profile-url";
import { isProviderId } from "./providers";
import {
  RECIPIENT_IDENTIFIER_MAX_BYTES,
  RECIPIENT_PROFILE_URL_LIMIT,
  RECIPIENT_PROFILE_URL_MAX_LENGTH,
  type RecipientInput,
} from "./recipient-input";

/**
 * 宛先の入力の誤りの1件。
 * `path`は宛先の中の項目の位置（宛先全体は空）とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
export interface RecipientInputIssue {
  path: (string | number)[];
  code:
    | "RECIPIENT_IDENTIFIER_REQUIRED"
    | "RECIPIENT_IDENTIFIER_AMBIGUOUS"
    | "RECIPIENT_IDENTIFIER_INVALID";
}

/**
 * 宛先の種類ごとの、指定する項目。
 */
const FIELDS_BY_TYPE = {
  URL: ["profileUrls"],
  ACCOUNTS_USER: ["accountsOrigin", "accountsUserId"],
  PROVIDER_ACCOUNT: ["provider", "providerAccountId"],
  PROVIDER_USERNAME: ["provider", "providerUsername"],
} as const satisfies Record<RecipientType, readonly string[]>;

/**
 * どれかの種類で指定する項目。
 */
const RECIPIENT_FIELDS = [...new Set(Object.values(FIELDS_BY_TYPE).flat())];

const utf8 = new TextEncoder();

/**
 * 宛先の入力を検証し、選んだ種類の項目だけを持つ宛先を返す。
 * 宛先・種類・必須の項目が空なら`RECIPIENT_IDENTIFIER_REQUIRED`、別の種類の項目を含めば`RECIPIENT_IDENTIFIER_AMBIGUOUS`、件数・長さ・形式が条件を満たさなければ`RECIPIENT_IDENTIFIER_INVALID`とする。
 * URL候補はAccountsと同じ規則で正規化できるものに限り、originは形式だけを検査する（有効な接続先かは照合で判定する）。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先の指定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 * @see ../../http/routes/direct-evaluation-routes.worker.test.ts
 */
export function parseRecipientInput(
  value: unknown,
): { ok: true; recipient: RecipientInput } | { ok: false; issues: RecipientInputIssue[] } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return failure([{ path: [], code: "RECIPIENT_IDENTIFIER_REQUIRED" }]);
  }
  const fields = value as Record<string, unknown>;
  const { type } = fields;
  if (typeof type !== "string" || !(RECIPIENT_TYPES as readonly string[]).includes(type)) {
    return failure([{ path: ["type"], code: "RECIPIENT_IDENTIFIER_REQUIRED" }]);
  }
  const recipientType = type as RecipientType;
  const ownFields: readonly string[] = FIELDS_BY_TYPE[recipientType];
  if (RECIPIENT_FIELDS.some((field) => !ownFields.includes(field) && fields[field] !== undefined)) {
    return failure([{ path: [], code: "RECIPIENT_IDENTIFIER_AMBIGUOUS" }]);
  }
  const missing = ownFields.filter((field) => fields[field] === undefined || fields[field] === "");
  if (missing.length > 0) {
    return failure(
      missing.map((field) => ({ path: [field], code: "RECIPIENT_IDENTIFIER_REQUIRED" })),
    );
  }
  const issues = invalidFieldsOf(recipientType, fields).map((path): RecipientInputIssue => ({
    path,
    code: "RECIPIENT_IDENTIFIER_INVALID",
  }));
  if (issues.length > 0) return failure(issues);
  return { ok: true, recipient: pickRecipientFields(recipientType, fields) };
}

// --------------------------------------------------

/**
 * 誤りの結果を作る。
 */
function failure(issues: RecipientInputIssue[]): { ok: false; issues: RecipientInputIssue[] } {
  return { ok: false, issues };
}

/**
 * 必須の項目がそろった宛先の、件数・長さ・形式の条件を満たさない項目の位置を返す。
 */
function invalidFieldsOf(
  type: RecipientType,
  fields: Record<string, unknown>,
): (string | number)[][] {
  switch (type) {
    case "URL": {
      const { profileUrls } = fields;
      if (
        !Array.isArray(profileUrls) ||
        profileUrls.length === 0 ||
        profileUrls.length > RECIPIENT_PROFILE_URL_LIMIT
      ) {
        return [["profileUrls"]];
      }
      return profileUrls.flatMap((url: unknown, index) =>
        isProfileUrl(url) ? [] : [["profileUrls", index]],
      );
    }
    case "ACCOUNTS_USER":
      return [
        ...(isAccountsOrigin(fields.accountsOrigin) ? [] : [["accountsOrigin"]]),
        ...(isIdentifier(fields.accountsUserId) ? [] : [["accountsUserId"]]),
      ];
    case "PROVIDER_ACCOUNT":
    case "PROVIDER_USERNAME": {
      const identifierField =
        type === "PROVIDER_ACCOUNT" ? "providerAccountId" : "providerUsername";
      return [
        ...(typeof fields.provider === "string" && isProviderId(fields.provider)
          ? []
          : [["provider"]]),
        ...(isIdentifier(fields[identifierField]) ? [] : [[identifierField]]),
      ];
    }
  }
}

/**
 * URL候補として受け付けるか（512文字以下で、Accountsと同じ規則で正規化できるか）を判定する。
 */
function isProfileUrl(url: unknown): boolean {
  return (
    typeof url === "string" &&
    url.length <= RECIPIENT_PROFILE_URL_MAX_LENGTH &&
    normalizeProfileUrl(url) !== null
  );
}

/**
 * Accountsのoriginの形式かを判定する。
 * 有効な接続先かは照合で判定するため、loopbackのHTTPも形式としては受け付ける。
 */
function isAccountsOrigin(origin: unknown): boolean {
  return (
    typeof origin === "string" && parseAccountsOrigin(origin, { allowLoopbackHttp: true }) !== null
  );
}

/**
 * AccountsユーザーID・Providerの固有ID・ユーザー名として、UTF-8で256bytes以下の文字列かを判定する。
 */
function isIdentifier(identifier: unknown): boolean {
  return (
    typeof identifier === "string" &&
    utf8.encode(identifier).byteLength <= RECIPIENT_IDENTIFIER_MAX_BYTES
  );
}

/**
 * 検証を通った項目から、選んだ種類の宛先を作る。
 */
function pickRecipientFields(type: RecipientType, fields: Record<string, unknown>): RecipientInput {
  return {
    type,
    ...Object.fromEntries(FIELDS_BY_TYPE[type].map((field) => [field, fields[field]])),
  } as RecipientInput;
}
