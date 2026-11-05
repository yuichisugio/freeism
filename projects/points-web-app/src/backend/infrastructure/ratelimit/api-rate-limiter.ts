/**
 * API共通の回数制限で、枠を分ける操作主体。
 * Cookieセッションの本人は本人ID、OAuth認証は本人IDと検証済みのClient IDの組、未ログインの公開APIはCloudflareが確認した接続元IPとする。
 */
export type RateLimitActor =
  | { userId: string }
  | { userId: string; clientId: string }
  | { ip: string };

/**
 * 操作主体の枠を、Rate Limiting bindingで1回数える。
 * 枠の上限（60秒60回）を超えていれば`false`を返す。
 * キーには要求の種類を含め、本人IDとIPが同じ文字列でも別の枠にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#rate-limit
 */
export async function consumeApiRequest(
  limiter: RateLimit,
  actor: RateLimitActor,
): Promise<boolean> {
  const key =
    "clientId" in actor
      ? `oauth:${actor.userId}:${actor.clientId}`
      : "userId" in actor
        ? `user:${actor.userId}`
        : `ip:${actor.ip}`;
  const { success } = await limiter.limit({ key });
  return success;
}
