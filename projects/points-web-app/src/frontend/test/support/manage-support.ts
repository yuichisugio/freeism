import { HttpResponse } from "msw";

import type { EvaluationCriterionDetail } from "../../../shared/contracts/evaluation-criterion";
import { bodyOf, mockApi } from "./api-responses";
import { mockSignedIn } from "./msw-server";
import { evaluationCriterionFactory } from "./public-factories";

/**
 * 管理画面のテストで使う、管理者のログインと管理する評価軸の取得。
 */

// --------------------------------------------------

/**
 * ログイン中の管理者`user_1`と、管理画面の評価軸`criterion_1`の取得を置き換える。
 * 評価軸は、管理者の`user_1`と`user_2`を持つ非公開の評価軸とし、`overrides`で項目を上書きする。
 * 送った取得の本文を順に記録した配列を返す。
 */
export function mockManagedCriterion(overrides: Partial<EvaluationCriterionDetail> = {}) {
  mockSignedIn({ id: "user_1", name: "山田" });
  return mockApi("/evaluation-criteria/criterion_1", () =>
    HttpResponse.json(
      bodyOf(
        evaluationCriterionFactory.build({
          id: "criterion_1",
          name: "開発",
          editable: true,
          isPublic: false,
          admins: [
            { hidden: false, userId: "user_1", name: "山田", addedAt: "2026-01-01T00:00:00.000Z" },
            { hidden: false, userId: "user_2", name: "佐藤", addedAt: "2026-02-01T00:00:00.000Z" },
          ],
          ...overrides,
        }),
      ),
    ),
  );
}
