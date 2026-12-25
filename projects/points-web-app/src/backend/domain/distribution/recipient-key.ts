import type { NewLedgerEntry, RecipientType } from "../points/point-ledger-entry";

/**
 * 受取先キーの種類。
 * Points本人の`USER`と、ポイント増減履歴の宛先の種類とする。
 */
type RecipientKeyType = "USER" | RecipientType;

/**
 * 受取先キーの種類ごとの、端数配分の同順位で比べる順。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#合算単位と端数
 */
const RECIPIENT_KEY_TYPE_ORDER: Record<RecipientKeyType, number> = {
  USER: 0,
  ACCOUNTS_USER: 1,
  URL: 2,
  PROVIDER_ACCOUNT: 3,
  PROVIDER_USERNAME: 4,
};

/**
 * Points本人の受取先キーの接頭辞。
 */
const USER_KEY_PREFIX = "USER:";

/**
 * 分配の受取先。
 * 帰属がPoints本人へ固定済みなら`USER`、それ以外は宛先の種類と識別情報の組とする。
 * URL候補とユーザー名は、比較用に正規化した値を渡す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先と配分の重み
 */
export type Recipient = {
  [Type in RecipientKeyType]: { type: Type } & RecipientIdentifiers[Type];
}[RecipientKeyType];

/**
 * 受取先キーの種類ごとの識別情報。
 */
interface RecipientIdentifiers {
  USER: { userId: string };
  ACCOUNTS_USER: { accountsOrigin: string; accountsUserId: string };
  URL: { profileUrls: readonly string[] };
  PROVIDER_ACCOUNT: { provider: string; providerAccountId: string };
  PROVIDER_USERNAME: { provider: string; providerUsername: string };
}

/**
 * ポイント増減履歴の、受取先を表す本人または宛先の列。
 */
type RecipientColumns = Pick<
  NewLedgerEntry,
  | "userId"
  | "receivedAt"
  | "recipientType"
  | "recipientProfileUrls"
  | "recipientAccountsOrigin"
  | "recipientAccountsUserId"
  | "recipientProvider"
  | "recipientProviderAccountId"
  | "recipientProviderUsername"
>;

/**
 * 受取先から、`point_ledger_entry.recipient_key`に入れるキーを作る。
 * 本人は`USER:{userId}`、宛先は`種類:識別情報のJSON配列`とする。
 * URL候補は順番を区別しないため、重複を除いて昇順に並べた組にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ./recipient-key.test.ts
 */
export function recipientKeyOf(recipient: Recipient): string {
  if (recipient.type === "USER") return `${USER_KEY_PREFIX}${recipient.userId}`;
  return `${recipient.type}:${JSON.stringify(identifiersOf(recipient))}`;
}

/**
 * 受取先キーが、帰属がPoints本人へ固定済みの受取先（`USER`）かを判定する。
 */
export function isUserRecipientKey(key: string): boolean {
  return key.startsWith(USER_KEY_PREFIX);
}

/**
 * 受取先キーを、受取先に戻す。
 */
export function parseRecipientKey(key: string): Recipient {
  const { type, identifiers } = splitRecipientKey(key);
  const [first = "", second = ""] = identifiers;
  switch (type) {
    case "USER":
      return { type, userId: first };
    case "ACCOUNTS_USER":
      return { type, accountsOrigin: first, accountsUserId: second };
    case "URL":
      return { type, profileUrls: identifiers };
    case "PROVIDER_ACCOUNT":
      return { type, provider: first, providerAccountId: second };
    case "PROVIDER_USERNAME":
      return { type, provider: first, providerUsername: second };
  }
}

/**
 * 受取先キーから、ポイント増減履歴の本人または宛先の列を作る。
 * 本人は`receivedAt`で受領済みにし、本人が未確定の宛先は種類と識別情報の列にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配結果と計算記録の保存
 * @see ./recipient-key.test.ts
 */
export function recipientColumnsOf(recipientKey: string, receivedAt: number): RecipientColumns {
  const recipient = parseRecipientKey(recipientKey);
  switch (recipient.type) {
    case "USER":
      return { userId: recipient.userId, receivedAt };
    case "URL":
      return { recipientType: recipient.type, recipientProfileUrls: [...recipient.profileUrls] };
    case "ACCOUNTS_USER":
      return {
        recipientType: recipient.type,
        recipientAccountsOrigin: recipient.accountsOrigin,
        recipientAccountsUserId: recipient.accountsUserId,
      };
    case "PROVIDER_ACCOUNT":
      return {
        recipientType: recipient.type,
        recipientProvider: recipient.provider,
        recipientProviderAccountId: recipient.providerAccountId,
      };
    case "PROVIDER_USERNAME":
      return {
        recipientType: recipient.type,
        recipientProvider: recipient.provider,
        recipientProviderUsername: recipient.providerUsername,
      };
  }
}

/**
 * 受取先キーを、端数配分の同順位を決める順で比べる。
 * 種類を`RECIPIENT_KEY_TYPE_ORDER`の順で比べ、同じ種類では識別情報を要素ごとに昇順で比べる。
 * 前方の要素が同じなら、要素の少ない組を先にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#合算単位と端数
 */
export function compareRecipientKeys(left: string, right: string): number {
  // 本人のキーは同じ接頭辞の後がユーザーIDだけのため、解析せずに文字列のまま比べる。
  if (isUserRecipientKey(left) && isUserRecipientKey(right)) {
    return compareTexts(left, right);
  }
  const leftType = typeOfRecipientKey(left);
  const rightType = typeOfRecipientKey(right);
  if (leftType !== rightType) {
    return RECIPIENT_KEY_TYPE_ORDER[leftType] - RECIPIENT_KEY_TYPE_ORDER[rightType];
  }
  const leftKey = splitRecipientKey(left);
  const rightKey = splitRecipientKey(right);
  for (const [index, identifier] of leftKey.identifiers.entries()) {
    const other = rightKey.identifiers[index];
    if (other === undefined) return 1;
    const order = compareTexts(identifier, other);
    if (order !== 0) return order;
  }
  return leftKey.identifiers.length - rightKey.identifiers.length;
}

/**
 * 文字列を、UTF-16の符号単位の順で比べる。
 * 確認と確定のどちらもWorkerで比べるため、同じ順になる。
 */
export function compareTexts(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

// --------------------------------------------------

/**
 * 宛先の識別情報を、キーに入れる順の配列にする。
 */
function identifiersOf(recipient: Exclude<Recipient, { type: "USER" }>): string[] {
  switch (recipient.type) {
    case "ACCOUNTS_USER":
      return [recipient.accountsOrigin, recipient.accountsUserId];
    case "URL":
      return [...new Set(recipient.profileUrls)].toSorted(compareTexts);
    case "PROVIDER_ACCOUNT":
      return [recipient.provider, recipient.providerAccountId];
    case "PROVIDER_USERNAME":
      return [recipient.provider, recipient.providerUsername];
  }
}

/**
 * 受取先キーを、種類と識別情報の配列に分ける。
 * 本人は、ユーザーIDだけの配列にする。
 */
function splitRecipientKey(key: string): { type: RecipientKeyType; identifiers: string[] } {
  const type = typeOfRecipientKey(key);
  const rest = key.slice(type.length + 1);
  return { type, identifiers: type === "USER" ? [rest] : (JSON.parse(rest) as string[]) };
}

/**
 * 受取先キーの種類（最初の`:`より前）を返す。
 */
function typeOfRecipientKey(key: string): RecipientKeyType {
  return key.slice(0, key.indexOf(":")) as RecipientKeyType;
}
