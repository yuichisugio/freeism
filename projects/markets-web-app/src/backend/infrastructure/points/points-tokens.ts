import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { nanoid } from "nanoid";

import { ExternalServiceError } from "../../usecases/ports/external-service-error.ts";
import type { PointsFailure } from "../../usecases/ports/points-gateway.ts";
import { POINTS_SCOPES } from "../auth/link-providers.ts";
import type { PointsOAuthClient } from "../auth/oauth-client-config.ts";
import { discoverOAuthServer, requestTokens } from "../auth/oauth-client.ts";
import type { TokenCipher } from "../auth/token-cipher.ts";
import { account } from "../db/schema/auth.ts";
import { notification } from "../db/schema/notification.ts";

/** 要求の途中で期限が切れないように、この時間より早く期限が切れるAccess Tokenは更新する。 */
const EXPIRATION_MARGIN_MS = 60_000;

/** PointsのRefresh Tokenの有効期間。 */
const REFRESH_TOKEN_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;

/** Pointsが、入れ替え済みのRefresh Tokenの再送に同じ応答を返す時間。 */
const RESEND_WINDOW_MS = 30_000;

const RESEND_INTERVAL_MS = 500;

/** 1回の更新で送る要求の上限。 */
const MAXIMUM_ATTEMPTS = 3;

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
    const expiresAt = current.token.accessTokenExpiresAt?.getTime() ?? 0;
    return expiresAt > Date.now() + EXPIRATION_MARGIN_MS ? current : this.#renew(current.token);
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
    const isUnchanged = isSameToken(token);
    await this.#db.batch([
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
    ]);
  }

  /**
   * 保存済みのトークンを読む。
   * Refresh Tokenの有効期間を過ぎた連携は、暗号化に使った鍵も設定から外れうるため、復号せずに確定失効とする。
   */
  async #read(pointsConnectionId: string): Promise<PointsTokenResult> {
    const row = await this.#db
      .select()
      .from(account)
      .where(and(eq(account.id, pointsConnectionId), isNotNull(account.refreshToken)))
      .get();
    if (!row) return { outcome: "LINK_REQUIRED" };
    const encryptedRefreshToken = row.refreshToken!;
    if (row.updatedAt.getTime() + REFRESH_TOKEN_LIFETIME_MS <= Date.now()) {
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
        accessTokenExpiresAt: row.accessTokenExpiresAt,
        encryptedRefreshToken,
        updatedAt: row.updatedAt,
      },
    };
  }

  /**
   * Refresh Tokenでトークンを更新し、保存した後のトークンを返す。
   * 応答を受け取れないか保存できなければ、Pointsが同じ応答を返す時間のうちに、同じ内容で送り直す。
   * 同時の更新では、Pointsが先の要求の応答を保存し終えるまで`invalid_grant`を返すため、1回だけ送り直して確かめる。
   */
  async #renew(token: PointsToken): Promise<PointsTokenResult> {
    const { client, pointsConnectionId, encryptedRefreshToken } = token;
    const refreshToken = await this.#cipher.decrypt(encryptedRefreshToken);
    let tokenEndpoint: string;
    try {
      ({ token_endpoint: tokenEndpoint } = await discoverOAuthServer(client));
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
        await this.#db
          .update(account)
          .set({
            accessToken: await this.#cipher.encrypt(tokens.accessToken),
            refreshToken: await this.#cipher.encrypt(tokens.refreshToken),
            accessTokenExpiresAt: tokens.accessTokenExpiresAt,
          })
          .where(isSameToken(token));
        // 更新の間に解除か再認可で置き換わっていれば、保存されず、置き換わった後の状態を返す。
        return await this.#read(pointsConnectionId);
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
