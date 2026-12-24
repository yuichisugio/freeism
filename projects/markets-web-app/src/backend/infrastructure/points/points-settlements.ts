import * as v from "valibot";

import { normalizeAmount } from "../../../shared/utils/amount.ts";
import { ExternalServiceError } from "../../usecases/ports/external-service-error.ts";
import type {
  DebitPreparation,
  DebitRequest,
  DebitResult,
  PreparedDebit,
  SettlementGateway,
} from "../../usecases/ports/settlement-gateway.ts";
import { createDpopProof, requestResource } from "../auth/oauth-client.ts";
import { type PointsResponse, readPointsResponse } from "./points-response.ts";
import type { PointsToken, PointsTokens } from "./points-tokens.ts";
import { toRetryAt } from "./retry-after.ts";

/**
 * 一括精算の待機時間の上限。
 * Pointsが全員分の署名を検証してから確定するため、ほかの要求より長く待ち、結果不明を減らす。
 */
const DEBIT_TIMEOUT_MS = 30_000;

/**
 * Pointsの一括精算を、準備と送信に分けて行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#一括精算
 */
export class PointsSettlements implements SettlementGateway {
  readonly #tokens: Pick<PointsTokens, "getAll" | "reject">;

  constructor(tokens: Pick<PointsTokens, "getAll" | "reject">) {
    this.#tokens = tokens;
  }

  async prepare(request: DebitRequest): Promise<DebitPreparation> {
    const result = await this.#tokens.getAll(
      request.winners.map(({ pointsConnectionId }) => pointsConnectionId),
    );
    if (result.outcome !== "AVAILABLE") return result;
    return { outcome: "READY", debit: await this.#createDebit(request, result.tokens) };
  }

  /** 要求の本文を組み立てる。`tokens`は、`winners`と同じ並びとする。 */
  async #createDebit(
    { idempotencyKey, winners }: DebitRequest,
    tokens: readonly PointsToken[],
  ): Promise<PreparedDebit> {
    // 1つのオークションの落札者は、全員が同じ接続先の名義で支払う。
    const { client } = tokens[0]!;
    const target = { method: "POST", url: `${client.resource}/settlement-debits` } as const;
    const body = {
      winners: await Promise.all(
        winners.map(async ({ components }, index) => {
          const { accessToken } = tokens[index]!;
          return {
            accessToken,
            dpopProof: await createDpopProof(client.dpopPrivateKeyJwk, { ...target, accessToken }),
            components: components.map(({ evaluationCriterionId, requiredAmount }) => ({
              evaluationCriterionId,
              requiredAmount: normalizeAmount(requiredAmount),
            })),
          };
        }),
      ),
    };
    return {
      send: async () => {
        try {
          const response = await requestResource(client, {
            ...target,
            body,
            idempotencyKey,
            timeoutMs: DEBIT_TIMEOUT_MS,
          });
          return toDebitResult(await readPointsResponse(response), winners.length);
        } catch (cause) {
          return { outcome: "UNKNOWN", cause };
        }
      },
      rejectTokens: ({ winnerIndexes, settlementCreatedAt }) =>
        this.#tokens.reject(
          winnerIndexes.map((index) => tokens[index]!),
          settlementCreatedAt,
        ),
    };
  }
}

// --------------------------------------------------

/**
 * Pointsの応答を、精算の次の処理が変わる単位に分ける。
 * Pointsの形式でない失敗は、Pointsが要求を処理したかを示さないため、結果不明とする。
 */
function toDebitResult(
  { status, code, body, requestId, retryAfter }: PointsResponse,
  winnerCount: number,
): DebitResult {
  if (status === 200) {
    const parsed = v.safeParse(debitedSchema, body);
    return parsed.success
      ? { outcome: "DEBITED", debitedAt: parsed.output.data.debitedAt }
      : { outcome: "UNKNOWN", cause: new v.ValiError(parsed.issues) };
  }
  const cause = new ExternalServiceError({ status, code, requestId });
  const retryAt = toRetryAt(retryAfter);
  // Pointsは、引き落としの処理の前に回数を数える。
  if (status === 429) return { outcome: "RATE_LIMITED", retryAt, cause };
  if (status >= 500 || code === undefined) return { outcome: "UNKNOWN", retryAt, cause };
  switch (code) {
    case "AUTHORIZATION_UNAVAILABLE":
    case "INSUFFICIENT_BALANCE": {
      const parsed = v.safeParse(createRejectionSchema(winnerCount), body);
      return parsed.success
        ? { outcome: "REJECTED", rejectedWinners: parsed.output.rejectedWinners }
        : { outcome: "PROCEDURE_FAILED", cause };
    }
    case "RESOURCE_NOT_FOUND":
    case "EVALUATION_CRITERION_INACTIVE":
      return { outcome: "CRITERION_UNAVAILABLE", cause };
    default:
      return { outcome: "PROCEDURE_FAILED", cause };
  }
}

const debitedSchema = v.object({
  data: v.object({
    status: v.literal("DEBITED"),
    debitedAt: v.pipe(
      v.string(),
      v.isoTimestamp(),
      v.transform((debitedAt) => new Date(debitedAt)),
    ),
  }),
});

/** 落札者ごとの拒否の本文。拒否された人がいないか、位置が送った人数を超えれば、受け付けない。 */
function createRejectionSchema(winnerCount: number) {
  return v.object({
    rejectedWinners: v.pipe(
      v.array(
        v.object({
          index: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(winnerCount - 1)),
          reason: v.picklist(["INSUFFICIENT_BALANCE", "AUTHORIZATION_UNAVAILABLE"]),
        }),
      ),
      v.minLength(1),
    ),
  });
}
