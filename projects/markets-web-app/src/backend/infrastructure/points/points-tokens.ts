import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { nanoid } from "nanoid";

import { ExternalServiceError } from "../../usecases/ports/external-service-error.ts";
import type { PointsFailure } from "../../usecases/ports/points-gateway.ts";
import type { DebitPreparation } from "../../usecases/ports/settlement-gateway.ts";
import { POINTS_SCOPES } from "../auth/link-providers.ts";
import type { PointsOAuthClient } from "../auth/oauth-client-config.ts";
import { discoverOAuthServer, requestTokens } from "../auth/oauth-client.ts";
import type { TokenCipher } from "../auth/token-cipher.ts";
import { account } from "../db/schema/auth.ts";
import { notification } from "../db/schema/notification.ts";
import { toRetryAt } from "./retry-after.ts";

/** 要求の途中で期限が切れないように、この時間より早く期限が切れるAccess Tokenは更新する。 */
const EXPIRATION_MARGIN_MS = 60_000;

/** PointsのRefresh Tokenの有効期間。 */
const REFRESH_TOKEN_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;

/** Pointsが、入れ替え済みのRefresh Tokenの再送に同じ応答を返す時間。 */
const RESEND_WINDOW_MS = 30_000;

const RESEND_INTERVAL_MS = 500;

/** 1回の更新で送る要求の上限。 */
const MAXIMUM_ATTEMPTS = 3;

/**
 * まとめて使うトークンのうち、1回に更新する件数の上限。
 * 外部への要求は、Workers Freeで1回の実行につき50回までのため、全件を`MAXIMUM_ATTEMPTS`回送っても、discoveryの1回と一括精算の1回を加えて収まる数とする。
 */
const MAXIMUM_RENEWALS = 15;

/** 並列に送る更新の数。Workersの1回の実行が同時に開ける接続の上限と同じにする。 */
const RENEWAL_CONCURRENCY = 6;

/** 読んだときのトークンを特定する値。 */
interface PointsTokenIdentity {
  pointsConnectionId: string;
  /** 暗号文は保存のたびに変わるため、ほかの処理がトークンを置き換えたかの判定にも使う。 */
  encryptedRefreshToken: string;
}

/** 保存済みの、連携のトークン。 */
export interface PointsToken extends PointsTokenIdentity {
  /** 連携の接続先に登録したOAuthクライアント。 */
  client: PointsOAuthClient;
  accessToken: string;
  accessTokenExpiresAt: Date | null;
  /** トークンを最後に保存した日時。 */
  updatedAt: Date;
}

export type PointsTokenResult = { outcome: "AVAILABLE"; token: PointsToken } | PointsFailure;

/** まとめて使うトークンを、送れる状態にした結果。 */
type PointsTokensResult =
  | { outcome: "AVAILABLE"; tokens: PointsToken[] }
  | Exclude<DebitPreparation, { outcome: "READY" }>;

type AccountRow = typeof account.$inferSelect;

/**
 * Points連携のトークンの取得・更新・確定失効。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#トークンの保存と更新
 */
export class PointsTokens {
  readonly #db: DrizzleD1Database;
  readonly #clients: readonly PointsOAuthClient[];
  readonly #cipher: TokenCipher;

  constructor(db: DrizzleD1Database, clients: readonly PointsOAuthClient[], cipher: TokenCipher) {
    this.#db = db;
    this.#clients = clients;
    this.#cipher = cipher;
  }

  /** 有効なAccess Tokenを返す。期限が切れていれば、更新してから返す。 */
  async get(pointsConnectionId: string): Promise<PointsTokenResult> {
    const current = await this.#read(pointsConnectionId);
    if (current.outcome !== "AVAILABLE") return current;
    return isExpired(current.token) ? this.#renew(current.token) : current;
  }

  /**
   * 1つの接続先の連携のAccess Tokenを、まとめて送れる状態にし、渡した順に返す。
   * 期限が切れたトークンは、`MAXIMUM_RENEWALS`件まで更新する。
   * 更新した結果はD1に残るため、残りは、もう一度呼べば続きから更新する。
   */
  async getAll(pointsConnectionIds: readonly string[]): Promise<PointsTokensResult> {
    const rows = await this.#db
      .select()
      .from(account)
      .where(
        and(
          sql`${account.id} IN (SELECT value FROM json_each(${JSON.stringify(pointsConnectionIds)}))`,
          isNotNull(account.refreshToken),
        ),
      );
    const rowById = new Map(rows.map((row) => [row.id, row]));
    const unlinkedIds = pointsConnectionIds.filter((id) => !rowById.has(id));
    if (unlinkedIds.length > 0) {
      return { outcome: "UNAUTHORIZED", pointsConnectionIds: unlinkedIds };
    }

    const expiredRows = pointsConnectionIds.map((id) => rowById.get(id)!).filter(isExpired);
    const renewals = await this.#renewAll(expiredRows.slice(0, MAXIMUM_RENEWALS));
    const renewalFailure = summarizeFailures(renewals);
    if (renewalFailure) return renewalFailure;
    if (expiredRows.length > MAXIMUM_RENEWALS) return { outcome: "TOKENS_REMAINING" };

    const results = await Promise.all(
      pointsConnectionIds.map(
        async (id) => [id, renewals.get(id) ?? (await this.#load(rowById.get(id)!))] as const,
      ),
    );
    const tokens = results.flatMap(([, result]) =>
      result.outcome === "AVAILABLE" ? [result.token] : [],
    );
    return summarizeFailures(results) ?? { outcome: "AVAILABLE", tokens };
  }

  /**
   * 一括精算で拒否されたトークンを、次の`getAll()`で判断できる状態にする。
   * `settlementCreatedAt`より後に保存したトークンは、更新しても拒否されたものとして確定失効にし、それより前のトークンは期限切れにする。
   * 渡したトークンが解除・更新・再認可で置き換わっていれば、何も変えない。
   */
  async reject(tokens: readonly PointsToken[], settlementCreatedAt: Date): Promise<void> {
    const [first, ...rest] = tokens.flatMap((token) =>
      token.updatedAt > settlementCreatedAt
        ? this.#createExpirationStatements(token)
        : [this.#db.update(account).set({ accessTokenExpiresAt: null }).where(isSameToken(token))],
    );
    if (first) await this.#db.batch([first, ...rest]);
  }

  /**
   * Pointsが拒否したトークンを更新する。
   * ほかの処理が先に置き換えていれば、更新せずに保存済みのトークンを返す。
   */
  async renew(rejected: PointsToken): Promise<PointsTokenResult> {
    const current = await this.#read(rejected.pointsConnectionId);
    if (
      current.outcome !== "AVAILABLE" ||
      current.token.encryptedRefreshToken !== rejected.encryptedRefreshToken
    ) {
      return current;
    }
    return this.#renew(current.token);
  }

  /**
   * 本人の認可の確定失効として、トークンを削除し、再認可が必要なことを本人へ知らせる。
   * 渡したトークンが解除・更新・再認可で置き換わっていれば、何も変えない。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#解除と再認可
   */
  async expire(token: PointsTokenIdentity): Promise<void> {
    await this.#db.batch(this.#createExpirationStatements(token));
  }

  /** 確定失効の、通知の作成とトークンの削除の文を作る。通知は削除する行から作るため、先に実行する。 */
  #createExpirationStatements(token: PointsTokenIdentity) {
    const isUnchanged = isSameToken(token);
    return [
      this.#db.insert(notification).select(
        this.#db
          .select({
            id: sql<string>`${nanoid()}`.as("id"),
            recipientUserId: account.userId,
            notificationType: sql<"POINTS_REAUTH_REQUIRED">`'POINTS_REAUTH_REQUIRED'`.as(
              "notification_type",
            ),
            announcementId: sql<null>`NULL`.as("announcement_id"),
            target: sql`json_object('pointsConnectionId', ${account.id})`.as("target"),
            readAt: sql<null>`NULL`.as("read_at"),
            createdAt: sql`${Date.now()}`.as("created_at"),
          })
          .from(account)
          .where(isUnchanged),
      ),
      this.#db.update(account).set({ accessToken: null, refreshToken: null }).where(isUnchanged),
    ] as const;
  }

  /** 保存済みのトークンを読む。 */
  async #read(pointsConnectionId: string): Promise<PointsTokenResult> {
    const row = await this.#db
      .select()
      .from(account)
      .where(and(eq(account.id, pointsConnectionId), isNotNull(account.refreshToken)))
      .get();
    return row ? this.#load(row) : { outcome: "LINK_REQUIRED" };
  }

  /**
   * Refresh Tokenのある行から、復号したトークンを作る。
   * Refresh Tokenの有効期間を過ぎた連携は、暗号化に使った鍵も設定から外れうるため、復号せずに確定失効とする。
   */
  async #load(row: AccountRow): Promise<PointsTokenResult> {
    const { id: pointsConnectionId, accessTokenExpiresAt, updatedAt } = row;
    const encryptedRefreshToken = row.refreshToken!;
    if (updatedAt.getTime() + REFRESH_TOKEN_LIFETIME_MS <= Date.now()) {
      await this.expire({ pointsConnectionId, encryptedRefreshToken });
      return { outcome: "LINK_REQUIRED" };
    }
    const client = this.#clients.find(({ providerId }) => providerId === row.providerId);
    if (!client) return { outcome: "UNAVAILABLE" };
    return {
      outcome: "AVAILABLE",
      token: {
        pointsConnectionId,
        client,
        accessToken: await this.#cipher.decrypt(row.accessToken!),
        accessTokenExpiresAt,
        encryptedRefreshToken,
        updatedAt,
      },
    };
  }

  /**
   * 1つの接続先のトークンを並列に更新し、連携のIDごとの結果を返す。
   * Pointsが待ち時間を示したら、残りの更新を始めない。
   * 途中で投げると、送った更新の新しいトークンを保存できないため、1件の例外も、その連携の一時的な障害とする。
   */
  async #renewAll(rows: readonly AccountRow[]): Promise<Map<string, PointsTokenResult>> {
    const results = new Map<string, PointsTokenResult>();
    const waiting = [...rows];
    let metadata: ReturnType<typeof discoverOAuthServer> | undefined;
    const discover: typeof discoverOAuthServer = (client) =>
      (metadata ??= discoverOAuthServer(client));
    let isLimited = false;
    const renewNext = async (): Promise<void> => {
      const row = isLimited ? undefined : waiting.shift();
      if (!row) return;
      const result: PointsTokenResult = await this.#load(row)
        .then((current) =>
          current.outcome === "AVAILABLE" ? this.#renew(current.token, discover) : current,
        )
        .catch((cause: unknown) => ({ outcome: "UNAVAILABLE", cause }));
      results.set(row.id, result);
      isLimited ||= result.outcome === "UNAVAILABLE" && result.retryAfter !== undefined;
      return renewNext();
    };
    await Promise.all(Array.from({ length: RENEWAL_CONCURRENCY }, renewNext));
    return results;
  }

  /**
   * Refresh Tokenでトークンを更新し、保存した後のトークンを返す。
   * 応答を受け取れないか保存できなければ、Pointsが同じ応答を返す時間のうちに、同じ内容で送り直す。
   * 同時の更新では、Pointsが先の要求の応答を保存し終えるまで`invalid_grant`を返すため、1回だけ送り直して確かめる。
   */
  async #renew(token: PointsToken, discover = discoverOAuthServer): Promise<PointsTokenResult> {
    const { client, pointsConnectionId, encryptedRefreshToken } = token;
    const refreshToken = await this.#cipher.decrypt(encryptedRefreshToken);
    let tokenEndpoint: string;
    try {
      ({ token_endpoint: tokenEndpoint } = await discover(client));
    } catch (cause) {
      return { outcome: "UNAVAILABLE", cause };
    }

    const firstSentAt = Date.now();
    let isRejected = false;
    for (let attempt = 1; ; attempt += 1) {
      try {
        const tokens = await requestTokens(client, tokenEndpoint, {
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          scope: POINTS_SCOPES.join(" "),
          resource: client.resource,
        });
        const [saved] = await this.#db
          .update(account)
          .set({
            accessToken: await this.#cipher.encrypt(tokens.accessToken),
            refreshToken: await this.#cipher.encrypt(tokens.refreshToken),
            accessTokenExpiresAt: tokens.accessTokenExpiresAt,
          })
          .where(isSameToken(token))
          .returning();
        // 更新の間に解除か再認可で置き換わっていれば、保存されず、置き換わった後の状態を返す。
        return await (saved ? this.#load(saved) : this.#read(pointsConnectionId));
      } catch (cause) {
        if (cause instanceof ExternalServiceError) {
          if (cause.code !== "invalid_grant") {
            return { outcome: "UNAVAILABLE", retryAfter: cause.retryAfter, cause };
          }
          if (isRejected) await this.expire(token);
          const current = await this.#read(pointsConnectionId);
          if (
            current.outcome !== "AVAILABLE" ||
            current.token.encryptedRefreshToken !== encryptedRefreshToken
          ) {
            return current;
          }
          isRejected = true;
        }
        const nextSentAt = Date.now() + RESEND_INTERVAL_MS;
        if (attempt === MAXIMUM_ATTEMPTS || nextSentAt - firstSentAt >= RESEND_WINDOW_MS) {
          return { outcome: "UNAVAILABLE", cause };
        }
        await scheduler.wait(RESEND_INTERVAL_MS);
      }
    }
  }
}

// --------------------------------------------------

/** 連携のトークンが、読んだときから置き換わっていないことを表す条件。 */
function isSameToken({ pointsConnectionId, encryptedRefreshToken }: PointsTokenIdentity) {
  return and(eq(account.id, pointsConnectionId), eq(account.refreshToken, encryptedRefreshToken));
}

/** Access Tokenが、要求の途中で切れない期限を持たないかを判定する。 */
function isExpired({ accessTokenExpiresAt }: Pick<PointsToken, "accessTokenExpiresAt">): boolean {
  return (accessTokenExpiresAt?.getTime() ?? 0) <= Date.now() + EXPIRATION_MARGIN_MS;
}

/** 連携ごとの結果に失敗があれば、まとめて使う側へ返す1つの結果にする。 */
function summarizeFailures(
  results: Iterable<readonly [pointsConnectionId: string, result: PointsTokenResult]>,
): Exclude<PointsTokensResult, { outcome: "AVAILABLE" }> | undefined {
  const entries = [...results];
  const pointsConnectionIds = entries
    .filter(([, { outcome }]) => outcome === "LINK_REQUIRED")
    .map(([id]) => id);
  const failures = entries.flatMap(([, result]) =>
    result.outcome === "UNAVAILABLE" ? [result] : [],
  );
  const limited = failures.find(({ retryAfter }) => retryAfter !== undefined);
  const retryAt = toRetryAt(limited?.retryAfter);
  if (pointsConnectionIds.length > 0) {
    return { outcome: "UNAUTHORIZED", pointsConnectionIds, retryAt };
  }
  const failure = limited ?? failures[0];
  return failure && { outcome: "UNAVAILABLE", retryAt, cause: failure.cause };
}
