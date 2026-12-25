/** 回数を数える操作主体。種類が違えば、同じ文字列でも別の枠とする。 */
export type RateLimitSubject =
  | { type: "USER"; userId: string }
  | { type: "IP"; address: string | undefined };

/** 操作主体の要求を1回数え、共通枠に収まっているかを返す。 */
export type ConsumeRateLimit = (subject: RateLimitSubject) => Promise<boolean>;

/**
 * 共通枠の回数制限を、Rate Limiting bindingで数える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#rate-limit
 */
export function createRateLimiter(binding: RateLimit): ConsumeRateLimit {
  return async (subject) => {
    const id = subject.type === "USER" ? subject.userId : subject.address;
    const { success } = await binding.limit({ key: `${subject.type}:${id}` });
    return success;
  };
}
