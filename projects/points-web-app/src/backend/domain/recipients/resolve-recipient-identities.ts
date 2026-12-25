import { serializeOrigin } from "../accounts-connections/accounts-origin";
import {
  ACCOUNTS_RESOLVE_IDENTIFIER_LIMIT,
  type AccountsIdentifier,
  type AccountsIdentityResolver,
  type AccountsResolution,
} from "./accounts-identity";
import { accountsIdentifiersOf, type RecipientInput } from "./recipient-input";

/**
 * 照合する宛先の1件。
 * `index`は、要求の`entries`での0から始まる位置とする。
 */
export interface RecipientIdentityEntry {
  index: number;
  recipient: RecipientInput;
}

/**
 * 照合先の有効な接続先。
 * `origin`はURL Standardで直列化した値とする。
 */
export interface ResolvableAccountsConnection {
  id: string;
  origin: string;
}

/**
 * 宛先1件の照合結果。
 * `MATCHED`は、人物が見つかった接続先とAccountsユーザーIDを持つ。
 */
export type RecipientIdentityOutcome =
  | { status: "MATCHED"; connectionId: string; accountsOrigin: string; accountsUserId: string }
  | { status: "NO_MATCH" };

/**
 * 受付できない入力と回答された、宛先の項目。
 * `field`は宛先の中の位置（`profileUrls.1`・`accountsUserId`・`providerAccountId`・`providerUsername`）とする。
 */
export interface RecipientFieldRef {
  entryIndex: number;
  field: string;
}

/**
 * 宛先の照合の結果。
 * - `RESOLVED`：すべての宛先の照合を終えた。`outcomes`は宛先の`index`ごとの結果とする。
 * - `CONNECTION_NOT_ACTIVE`：宛先に対応する有効な接続先がないため、問い合わせずに止めた。
 * - `INVALID_INPUT`：Accountsが受付できない入力と回答した。
 */
export type RecipientIdentityResolution =
  | { status: "RESOLVED"; outcomes: Map<number, RecipientIdentityOutcome> }
  | { status: "CONNECTION_NOT_ACTIVE"; entryIndexes: number[] }
  | { status: "INVALID_INPUT"; fields: RecipientFieldRef[] };

/**
 * 照合する宛先の候補の1件。
 * `key`は、種類・Provider・入力値が同じ識別子の重複を除くキーとする。
 */
interface Candidate {
  key: string;
  identifier: AccountsIdentifier;
}

/**
 * 照合する宛先と、候補の入力順の識別子。
 */
interface AskedEntry {
  entry: RecipientIdentityEntry;
  candidates: Candidate[];
}

/**
 * 宛先を、有効な接続先へ順に問い合わせて照合する。
 * 接続先は作成日時・IDの昇順で渡し、1つの接続先の問い合わせを終えてから次の接続先へ進む。
 * - URL・Provider指定は、まだ見つかっていない宛先だけを各接続先へ問い合わせ、同じ接続先の中では候補の入力順で最初に見つかった人物を選ぶ。
 * - AccountsユーザーID指定は、同じoriginの接続先だけへ1回問い合わせる。
 * - 同じ接続先へ送る識別子は、種類・Provider・入力値が同じものの重複を除き、最初に現れた順に1,000件ずつ送る。
 * 照合の失敗は、`openResolver`の照合が投げた例外をそのまま投げる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 * @see ./resolve-recipient-identities.test.ts
 */
export async function resolveRecipientIdentities<Connection extends ResolvableAccountsConnection>(
  entries: readonly RecipientIdentityEntry[],
  activeConnections: readonly Connection[],
  openResolver: (connection: Connection) => AccountsIdentityResolver,
): Promise<RecipientIdentityResolution> {
  const activeOrigins = new Set(activeConnections.map(({ origin }) => origin));
  const entryIndexesWithoutConnection = entries
    .filter(({ recipient }) =>
      recipient.type === "ACCOUNTS_USER"
        ? !activeOrigins.has(serializeOrigin(recipient.accountsOrigin))
        : activeConnections.length === 0,
    )
    .map(({ index }) => index);
  if (entryIndexesWithoutConnection.length > 0) {
    return { status: "CONNECTION_NOT_ACTIVE", entryIndexes: entryIndexesWithoutConnection };
  }

  const matches = new Map<number, RecipientIdentityOutcome>();
  for (const connection of activeConnections) {
    const askedEntries = entries
      .filter((entry) => !matches.has(entry.index) && isAskedAt(entry.recipient, connection))
      .map(askedEntryOf);
    if (askedEntries.length === 0) continue;
    const resolutions = await resolveAt(openResolver(connection), askedEntries);
    const invalidFields = invalidFieldsOf(askedEntries, resolutions);
    if (invalidFields.length > 0) return { status: "INVALID_INPUT", fields: invalidFields };
    for (const { entry, candidates } of askedEntries) {
      const matched = candidates
        .map(({ key }) => resolutions.get(key))
        .find((resolution) => resolution?.status === "MATCHED");
      if (matched?.status !== "MATCHED") continue;
      matches.set(entry.index, {
        status: "MATCHED",
        connectionId: connection.id,
        accountsOrigin: connection.origin,
        accountsUserId: matched.accountsUserId,
      });
    }
  }
  return {
    status: "RESOLVED",
    outcomes: new Map(
      entries.map(({ index }) => [index, matches.get(index) ?? { status: "NO_MATCH" }]),
    ),
  };
}

// --------------------------------------------------

/**
 * 宛先の候補の識別子と、その重複を除くキーを作る。
 * 種類・Provider・入力値が同じ識別子は、同じ順に項目を持つため同じキーになる。
 */
function askedEntryOf(entry: RecipientIdentityEntry): AskedEntry {
  return {
    entry,
    candidates: accountsIdentifiersOf(entry.recipient).map((identifier) => ({
      key: JSON.stringify(identifier),
      identifier,
    })),
  };
}

/**
 * 宛先を、その接続先へ問い合わせるかを判定する。
 * AccountsユーザーID指定は同じoriginの接続先だけ、それ以外はどの接続先へも問い合わせる。
 */
function isAskedAt(recipient: RecipientInput, connection: ResolvableAccountsConnection): boolean {
  return (
    recipient.type !== "ACCOUNTS_USER" ||
    serializeOrigin(recipient.accountsOrigin) === connection.origin
  );
}

/**
 * 宛先の識別子を重複を除いて1,000件ずつ照合し、キーごとの結果を返す。
 */
async function resolveAt(
  resolver: AccountsIdentityResolver,
  askedEntries: readonly AskedEntry[],
): Promise<Map<string, AccountsResolution | undefined>> {
  const identifiers = new Map<string, AccountsIdentifier>();
  for (const { key, identifier } of askedEntries.flatMap(({ candidates }) => candidates)) {
    if (!identifiers.has(key)) identifiers.set(key, identifier);
  }
  const uniqueIdentifiers = [...identifiers.values()];
  const resolutions: AccountsResolution[] = [];
  for (
    let start = 0;
    start < uniqueIdentifiers.length;
    start += ACCOUNTS_RESOLVE_IDENTIFIER_LIMIT
  ) {
    const batch = uniqueIdentifiers.slice(start, start + ACCOUNTS_RESOLVE_IDENTIFIER_LIMIT);
    resolutions.push(...(await resolver.resolve(batch)));
  }
  return new Map([...identifiers.keys()].map((key, position) => [key, resolutions[position]]));
}

/**
 * 受付できない入力と回答された識別子を指定した、すべての宛先の項目を、宛先と候補の入力順に返す。
 */
function invalidFieldsOf(
  askedEntries: readonly AskedEntry[],
  resolutions: ReadonlyMap<string, AccountsResolution | undefined>,
): RecipientFieldRef[] {
  return askedEntries.flatMap(({ entry, candidates }) =>
    candidates.flatMap(({ key }, candidateIndex) =>
      resolutions.get(key)?.status === "INVALID_INPUT"
        ? [{ entryIndex: entry.index, field: candidateFieldOf(entry.recipient, candidateIndex) }]
        : [],
    ),
  );
}

/**
 * 宛先の候補の項目の位置を返す。
 */
function candidateFieldOf(recipient: RecipientInput, candidateIndex: number): string {
  switch (recipient.type) {
    case "URL":
      return `profileUrls.${candidateIndex}`;
    case "ACCOUNTS_USER":
      return "accountsUserId";
    case "PROVIDER_ACCOUNT":
      return "providerAccountId";
    case "PROVIDER_USERNAME":
      return "providerUsername";
  }
}
