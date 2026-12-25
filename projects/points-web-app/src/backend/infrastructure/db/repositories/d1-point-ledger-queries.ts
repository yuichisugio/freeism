import { and, eq, getTableColumns, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

import {
  type AccountKey,
  type AccountRef,
  type AccountState,
  type AccountWrite,
  accountKeyOf,
} from "../../../domain/points/point-account-plan";
import { parseRecipientKey } from "../../../domain/distribution/recipient-key";
import type { NewLedgerEntry } from "../../../domain/points/point-ledger-entry";
import { isNotNullViolation } from "../d1-errors";
import { ledgerRecipientUrl } from "../schema/ledger-recipient-url";
import { pointAccount, pointLedgerEntry } from "../schema/point-ledger";

/**
 * JSONで渡す引数1つのUTF-8のバイト数の上限。
 * D1の1つの文字列の上限（2MB）に余裕を持たせる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#d1の一括書き込み制約
 */
const JSON_PARAMETER_MAX_BYTES = 1_900_000;

/**
 * 表の列を、プロパティ名と組にして表の列の順に並べたもの。
 */
type ColumnEntries = readonly (readonly [string, SQLiteColumn])[];

const LEDGER_COLUMNS: ColumnEntries = Object.entries(getTableColumns(pointLedgerEntry));
const ACCOUNT_COLUMNS: ColumnEntries = Object.entries(getTableColumns(pointAccount));

const utf8 = new TextEncoder();

/**
 * 増減履歴の追記と口座の最終値の保存を、業務変更と同じ`db.batch()`へ入れる文を返す。
 * 履歴と口座はそれぞれJSONの配列1つを`json_each`で展開して書き、JSONが上限を超える場合は渡した順のまま複数の文に分ける。
 * URL候補を宛先にした対象の初回行は、受領でURLから引けるよう、受取先キーの正規化したURL候補ごとに補助表へも書く。
 * 親の行・初回行を先に渡せば、分けた後も参照先の行が先に挿入される。
 * 口座は、読んだ時点の`version`の次の値で保存する。
 * 読んだ後にほかの要求が口座を更新・作成していれば`version`がNULLになり、NOT NULLの違反でbatch全体を取り消す。
 * 取り消しの理由は`isPointAccountConflict`で見分ける。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#d1の一括書き込み制約
 * @see ./d1-point-ledger-queries.worker.test.ts
 */
export function pointLedgerCommitQueries(
  db: DrizzleD1Database,
  {
    now,
    entries,
    accountWrites,
  }: { now: number; entries: readonly NewLedgerEntry[]; accountWrites: readonly AccountWrite[] },
): BatchItem<"sqlite">[] {
  const ledgerRows = entries.map((entry) => {
    const values: LedgerValues = { ...entry, isCorrection: entry.isCorrection ?? false };
    return jsonRowOf(LEDGER_COLUMNS, values);
  });
  // 行の`version`は、表の既定値と同じ1から始める。
  const ledgerQueries = jsonArrayChunks(ledgerRows).map((rows) =>
    db
      .insert(pointLedgerEntry)
      .select(
        selectFromJsonEach(LEDGER_COLUMNS, rows, { createdAt: sql`${now}`, version: sql`1` }),
      ),
  );
  const recipientUrlQueries = jsonArrayChunks(entries.flatMap(recipientUrlRowsOf)).map((rows) =>
    db
      .insert(ledgerRecipientUrl)
      .select(sql`SELECT value ->> 0, value ->> 1 FROM json_each(${rows})`),
  );
  const accountRows = accountWrites.map((write) => {
    const values: AccountValues = {
      userId: write.userId,
      evaluationCriterionId: write.evaluationCriterionId,
      balance: write.balance,
      evaluationTotal: write.evaluationTotal,
      version: (write.expectedVersion ?? 0) + 1,
    };
    return jsonRowOf(ACCOUNT_COLUMNS, values);
  });
  const accountQueries = jsonArrayChunks(accountRows).map((rows) =>
    db
      .insert(pointAccount)
      .select(
        selectFromJsonEach(ACCOUNT_COLUMNS, rows, {
          createdAt: sql`${now}`,
          updatedAt: sql`${now}`,
        }),
      )
      .onConflictDoUpdate({
        target: [pointAccount.userId, pointAccount.evaluationCriterionId],
        set: {
          balance: sql`excluded.balance`,
          evaluationTotal: sql`excluded.evaluation_total`,
          updatedAt: sql`excluded.updated_at`,
          version: sql`CASE WHEN ${pointAccount.version} + 1 = excluded.version THEN excluded.version END`,
        },
      }),
  );
  return [...ledgerQueries, ...recipientUrlQueries, ...accountQueries];
}

/**
 * 本人と評価軸の組の口座を1回の問い合わせで読み、口座のキーごとの現在値を返す。
 * 口座がない組は、結果に含めない。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 */
export async function findPointAccountStates(
  db: DrizzleD1Database,
  refs: readonly AccountRef[],
): Promise<Map<AccountKey, AccountState>> {
  if (refs.length === 0) return new Map();
  return accountStatesOf(await pointAccountStatesQuery(db, refs));
}

/**
 * 本人と評価軸の組の口座を読む問い合わせを返す。
 * ほかの読み出しと同じ`db.batch()`へ入れ、結果は`accountStatesOf`で口座のキーごとの現在値にする。
 */
export function pointAccountStatesQuery(db: DrizzleD1Database, refs: readonly AccountRef[]) {
  const pairs = JSON.stringify(refs.map((ref) => [ref.userId, ref.evaluationCriterionId]));
  return db
    .select({
      userId: pointAccount.userId,
      evaluationCriterionId: pointAccount.evaluationCriterionId,
      balance: pointAccount.balance,
      evaluationTotal: pointAccount.evaluationTotal,
      version: pointAccount.version,
    })
    .from(pointAccount)
    .where(
      sql`(${pointAccount.userId}, ${pointAccount.evaluationCriterionId}) IN (SELECT value ->> 0, value ->> 1 FROM json_each(${pairs}))`,
    );
}

/**
 * `pointAccountStatesQuery`の結果を、口座のキーごとの現在値にする。
 */
export function accountStatesOf(
  rows: readonly ({ userId: string; evaluationCriterionId: string } & AccountState)[],
): Map<AccountKey, AccountState> {
  return new Map(
    rows.map(({ userId, evaluationCriterionId, ...state }) => [
      accountKeyOf(userId, evaluationCriterionId),
      state,
    ]),
  );
}

/**
 * 操作者が同じ`Idempotency-Key`で確定した入力の行（元取引の初回行）があるかを返す。
 * キーは操作をまたいで一意のため、操作の種類を区別しない。
 * 保存した結果の期限が切れた後の同じキーの確定を、`IDEMPOTENCY_KEY_REUSED`にするために使う。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export async function hasLedgerInputRows(
  db: DrizzleD1Database,
  actorUserId: string,
  idempotencyKey: string,
): Promise<boolean> {
  // 部分一意索引`(actor_user_id, idempotency_key, input_row_number)`で引く。
  const row = await db
    .select({ id: pointLedgerEntry.id })
    .from(pointLedgerEntry)
    .where(
      and(
        eq(pointLedgerEntry.actorUserId, actorUserId),
        eq(pointLedgerEntry.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1)
    .get();
  return row !== undefined;
}

/**
 * 読んだ後にほかの要求が口座を更新・作成したために、確定のbatchが取り消されたかを判定する。
 */
export function isPointAccountConflict(error: unknown): boolean {
  return isNotNullViolation(error, "point_account.version");
}

// --------------------------------------------------

/**
 * 履歴の1行として保存する値。
 * `NewLedgerEntry`が`point_ledger_entry`へ挿入できる値の型と合うことを、型検査で確かめる。
 */
type LedgerValues = Omit<typeof pointLedgerEntry.$inferInsert, "createdAt" | "version">;

/**
 * 口座の1行として保存する値。
 */
type AccountValues = Omit<typeof pointAccount.$inferInsert, "createdAt" | "updatedAt">;

/**
 * URL候補を宛先にした対象の初回行から、補助表の`[正規化したURL, 初回行ID]`の組を作る。
 * それ以外の行は組を持たない。
 */
function recipientUrlRowsOf({ id, targetLedgerEntryId, recipientKey }: NewLedgerEntry): string[][] {
  if (id !== targetLedgerEntryId || recipientKey === undefined) return [];
  const recipient = parseRecipientKey(recipientKey);
  return recipient.type === "URL" ? recipient.profileUrls.map((url) => [url, id]) : [];
}

/**
 * 1行の値を、列名をキーとし、列の保存形式（金額の文字列、真偽値の0・1など）の値を持つJSONの要素にする。
 * 値のない列はキーを省き、`json_each`の展開でNULLにする。
 */
function jsonRowOf(
  columns: ColumnEntries,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [key, column] of columns) {
    const value = values[key];
    if (value !== undefined && value !== null) row[column.name] = column.mapToDriverValue(value);
  }
  return row;
}

/**
 * JSONの配列の各要素から、表の全列の値を表の列の順に選ぶ`SELECT`。
 * `insert().select()`は表の全列へ表の順で入れるため、同じ順に並べる。
 * `fixedValues`に指定した列は、要素の値の代わりにその式を使う。
 * 挿入の後に`ON CONFLICT`を続けられるよう、構文の曖昧さを避ける`WHERE true`を付ける。
 */
function selectFromJsonEach(
  columns: ColumnEntries,
  rows: string,
  fixedValues: Record<string, SQL>,
): SQL {
  const values = columns.map(
    ([key, column]) => fixedValues[key] ?? sql.raw(`value ->> '$.${column.name}'`),
  );
  return sql`SELECT ${sql.join(values, sql`, `)} FROM json_each(${rows}) WHERE true`;
}

/**
 * 要素を渡された順のまま、UTF-8で上限のバイト数を超えないJSONの配列の文字列に分ける。
 */
export function jsonArrayChunks(rows: readonly unknown[]): string[] {
  const chunks: string[] = [];
  let members: string[] = [];
  let bytes = "[]".length;
  for (const row of rows) {
    const member = JSON.stringify(row);
    const memberBytes = utf8.encode(member).byteLength + ",".length;
    if (members.length > 0 && bytes + memberBytes > JSON_PARAMETER_MAX_BYTES) {
      chunks.push(`[${members.join(",")}]`);
      members = [];
      bytes = "[]".length;
    }
    members.push(member);
    bytes += memberBytes;
  }
  if (members.length > 0) chunks.push(`[${members.join(",")}]`);
  return chunks;
}
