import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import type { ExchangeRateChange } from "../../../domain/exchange-rates/exchange-rate";
import { createEvaluationCriterion } from "../../../test/support/evaluation-criteria";
import { signInAsNewUser } from "../../../test/support/oauth-login";
import { D1ExchangeRateRepository } from "./d1-exchange-rate-repository";

let a: string;
let b: string;
let c: string;

// 各テストを、a→bの倍率（version 2）だけがある状態から始める。
beforeEach(async () => {
  const { browser } = await signInAsNewUser();
  [a, b, c] = [
    await createEvaluationCriterion(browser),
    await createEvaluationCriterion(browser),
    await createEvaluationCriterion(browser),
  ];
  await env.DB.prepare(
    `INSERT INTO exchange_rate
      (source_evaluation_criterion_id, target_evaluation_criterion_id, multiplier, status, version, created_at, updated_at)
    VALUES (?, ?, '1', 'ACTIVE', 2, 0, 0)`,
  )
    .bind(a, b)
    .run();
});

/**
 * このテストの軸の交換倍率の行を、D1から読む。
 */
async function findRows() {
  const { results } = await env.DB.prepare(
    `SELECT source_evaluation_criterion_id AS source, target_evaluation_criterion_id AS target, multiplier, version
    FROM exchange_rate WHERE source_evaluation_criterion_id IN (?, ?, ?) ORDER BY source, target`,
  )
    .bind(a, b, c)
    .all();
  return results;
}

/**
 * 倍率の保存の変更を作る。
 */
function save(source: string, target: string, expectedVersion: number | null): ExchangeRateChange {
  return {
    operation: "SAVE",
    sourceEvaluationCriterionId: source,
    targetEvaluationCriterionId: target,
    multiplier: new BigNumber("3"),
    status: "ACTIVE",
    expectedVersion,
  };
}

/**
 * 検証の後にほかの要求が同じ方向を変えた場合の、確定の原子性を確かめる。
 * 軸のIDは各テストの前に決まるため、変更は関数で作る。
 * HTTPの経路では検証で先に拒否するため、保存先へ直接、古い`expectedVersion`を渡す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1exchange-rates
 */
describe("交換倍率の確定の競合", () => {
  const repository = () => new D1ExchangeRateRepository(drizzle(env.DB));

  it.each([
    ["古いversionの更新", (): ExchangeRateChange => save(a, b, 1)],
    ["既にある方向の新規作成", (): ExchangeRateChange => save(a, b, null)],
    [
      "古いversionの削除",
      (): ExchangeRateChange => ({
        operation: "DELETE",
        sourceEvaluationCriterionId: a,
        targetEvaluationCriterionId: b,
        expectedVersion: 1,
      }),
    ],
  ])("%sを含む確定は、ほかの変更も保存せずにfalseを返す", async (_, conflicting) => {
    const applied = await repository().apply([save(a, c, null), conflicting()], Date.now());

    expect(applied).toBe(false);
    expect(await findRows()).toEqual([{ source: a, target: b, multiplier: "1", version: 2 }]);
  });

  it("検証の後に消された方向の更新は、保存する値と次のversionで作り直す", async () => {
    const applied = await repository().apply([save(b, a, 4)], Date.now());

    expect(applied).toBe(true);
    expect(await findRows()).toContainEqual({ source: b, target: a, multiplier: "3", version: 5 });
  });
});
