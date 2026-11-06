import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { DATA_EXPORT_BYTE_LIMIT } from "../../domain/data-export/data-export-document";
import type { PointHistoryRow } from "../../domain/points/point-history";
import { INITIAL_PROFILE } from "../../domain/users/points-user";
import type { D1CallBudget } from "../ports/d1-call-budget";
import type { DataExportRepository } from "../ports/data-export-repository";
import type { PointHistoryQuery, PointHistoryRepository } from "../ports/point-history-repository";
import { UsecaseError } from "../usecase-error";
import { exportMyData } from "./export-my-data";

/**
 * 設定と参照データが空の本人を返す読み出し。
 * 読むたびにD1の呼び出しを1回使う。
 */
function emptyDataExports(calls: { count: number }): DataExportRepository {
  return {
    async loadSnapshot(userId) {
      calls.count += 1;
      return {
        user: {
          ...INITIAL_PROFILE,
          id: userId,
          pointsStatus: "ACTIVE",
          createdAt: 0,
          isAppAdmin: false,
        },
        pointAccounts: [],
        autoDistributionSetting: null,
        evaluationCriteria: [],
        pointPackages: [],
        exchangeRates: [],
        monthlyEvaluationSettings: [],
        adminMemberships: [],
        loginAccounts: [],
        accountsLinks: [],
        notifications: [],
        oauthClients: [],
        oauthAuthorizations: [],
      };
    },
  };
}

/**
 * 履歴の行を作る。
 * `index`が大きいほど古い、受領済みの直接評価の初回行にする。
 */
function rowOf(index: number): PointHistoryRow {
  const id = `ledger_${String(index).padStart(6, "0")}`;
  return {
    id,
    entryType: "DIRECT_EVALUATION",
    isCorrection: false,
    createdAt: 1_000_000 - index,
    originLedgerEntryId: id,
    targetLedgerEntryId: id,
    previousLedgerEntryId: null,
    evaluationCriterionId: "ec_a",
    criterionName: "軸",
    deltaAmount: new BigNumber(1),
    receivedAt: 0,
    evaluationMonth: "2026-11",
    evaluationAt: null,
    counterpartyUserId: null,
    settlementClientId: null,
    settlementClientName: null,
  };
}

/**
 * 実行単位1件につき1行の履歴を、指定した件数だけ新しい順に持つ読み出し。
 * 位置より後の行から`limit`件を返し、読むたびにD1の呼び出しを1回使う。
 */
function historyOf(count: number, calls: { count: number }): PointHistoryRepository {
  const rows = Array.from({ length: count }, (_, index) => rowOf(index));
  return {
    async listRows({ after, limit }: PointHistoryQuery) {
      calls.count += 1;
      const start =
        after === undefined
          ? 0
          : rows.findIndex((row) => row.originLedgerEntryId === after.originLedgerEntryId) + 1;
      return rows.slice(start, start + limit);
    },
    async listChains() {
      calls.count += 1;
      return [];
    },
  };
}

/**
 * 上限と使った回数から、残りの回数を返す予算。
 */
function budgetOf(limit: number, calls: { count: number }): D1CallBudget {
  return { remainingCalls: () => limit - calls.count };
}

// --------------------------------------------------

/**
 * 履歴を読み切る前にD1の呼び出しの予算が尽きる場合を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 */
describe("exportMyData の履歴の読み出し", () => {
  it("予算の中で読み切れる履歴は、1,000実行単位ずつ続きを読んで全件を出力する", async () => {
    const calls = { count: 0 };

    const bytes = await exportMyData(
      {
        dataExports: emptyDataExports(calls),
        pointHistory: historyOf(2_500, calls),
        budget: budgetOf(5, calls),
      },
      { userId: "user_1", now: 0 },
    );

    const document = JSON.parse(new TextDecoder().decode(bytes)) as {
      reference: { ledgerEntries: unknown[] };
    };
    expect(document.reference.ledgerEntries).toHaveLength(2_500);
  });

  it("続きと訂正の行を読む予算が残らなければ、DATA_EXPORT_TOO_LARGE とする", async () => {
    const calls = { count: 0 };

    const result = exportMyData(
      {
        dataExports: emptyDataExports(calls),
        pointHistory: historyOf(2_500, calls),
        budget: budgetOf(4, calls),
      },
      { userId: "user_1", now: 0 },
    );

    await expect(result).rejects.toThrow(UsecaseError);
    await expect(result).rejects.toMatchObject({ code: "DATA_EXPORT_TOO_LARGE" });
  });

  it("出力が上限を超える見込みになれば、予算が残っていても続きを読まずに DATA_EXPORT_TOO_LARGE とする", async () => {
    const calls = { count: 0 };

    const result = exportMyData(
      {
        dataExports: emptyDataExports(calls),
        pointHistory: historyOf(100_000, calls),
        budget: budgetOf(40, calls),
      },
      { userId: "user_1", now: 0 },
    );

    await expect(result).rejects.toMatchObject({ code: "DATA_EXPORT_TOO_LARGE" });
    // 1実行単位は整形後に約460バイトのため、5MiBを約12ページで超える。
    expect(calls.count - 1).toBeLessThanOrEqual(12);
  });

  it("整形後の出力が上限に近くても、見積もりでは拒否せずに全件を出力する", async () => {
    const calls = { count: 0 };

    const bytes = await exportMyData(
      {
        dataExports: emptyDataExports(calls),
        pointHistory: historyOf(11_000, calls),
        budget: budgetOf(40, calls),
      },
      { userId: "user_1", now: 0 },
    );

    expect(bytes.length).toBeGreaterThan(DATA_EXPORT_BYTE_LIMIT * 0.95);
    expect(bytes.length).toBeLessThanOrEqual(DATA_EXPORT_BYTE_LIMIT);
  });
});
