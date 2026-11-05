import { drizzle } from "drizzle-orm/d1";

import type { AdvanceDistributionDependencies } from "../usecases/distribution/advance-distribution";
import type {
  FollowUpContinuation,
  IdempotencyDependencies,
} from "../usecases/idempotency/execute-idempotently";
import { d1CallBudgetOf } from "./db/counting-d1-database";
import { D1CorrectionTriggerRepository } from "./db/repositories/d1-correction-trigger-repository";
import { D1DistributionRepository } from "./db/repositories/d1-distribution-repository";
import { D1IdempotencyResultRepository } from "./db/repositories/d1-idempotency-result-repository";
import { D1PointPackageRepository } from "./db/repositories/d1-point-package-repository";
import { structuredLogWriter } from "./observability/structured-log-writer";

/**
 * 分配・訂正の続きを進める依存と、その実行のD1の呼び出しの予算を作る。
 * 要求の冪等な実行と日次Cronが、同じ組み立てを使う。
 * `env.DB`は、配信入口が呼び出しを数えるD1へ替えたものとする。
 * `logContext`は、要求なら実行環境と通信ID、日次Cronなら実行環境だけとする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
export function createFollowUpContinuation(
  env: Env,
  logContext: AdvanceDistributionDependencies["logContext"],
): FollowUpContinuation {
  const db = drizzle(env.DB);
  return {
    dependencies: {
      distributions: new D1DistributionRepository(db),
      pointPackages: new D1PointPackageRepository(db),
      logWriter: structuredLogWriter,
      logContext,
    },
    corrections: new D1CorrectionTriggerRepository(db),
    clock: Date.now,
    budget: d1CallBudgetOf(env.DB),
  };
}

/**
 * `Idempotency-Key`を要求する操作の、結果の保存先と続きの依存を作る。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export function createIdempotencyDependencies(
  env: Env,
  logContext: AdvanceDistributionDependencies["logContext"],
): IdempotencyDependencies {
  return {
    results: new D1IdempotencyResultRepository(drizzle(env.DB)),
    followUps: createFollowUpContinuation(env, logContext),
  };
}
