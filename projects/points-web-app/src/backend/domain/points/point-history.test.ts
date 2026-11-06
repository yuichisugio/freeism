import { describe, expect, it } from "vite-plus/test";

import { parseAmount } from "../money/amount";
import {
  correctionTargetIdsOf,
  describeHistoryUnit,
  groupHistoryUnits,
  type LedgerChainEntry,
  type PointHistoryRow,
} from "./point-history";

const OCCURRED_AT = Date.UTC(2026, 10, 4, 12);
const RECEIVED_AT = Date.UTC(2026, 10, 5, 9);

/**
 * 本人の履歴の行を作る。
 * 指定しない項目は、受領済みの直接評価の初回行にする。
 */
function rowOf(
  id: string,
  fields: Partial<Omit<PointHistoryRow, "deltaAmount">> & { deltaAmount?: string } = {},
): PointHistoryRow {
  const { deltaAmount = "0", ...rest } = fields;
  return {
    id,
    entryType: "DIRECT_EVALUATION",
    isCorrection: false,
    createdAt: OCCURRED_AT,
    originLedgerEntryId: id,
    targetLedgerEntryId: id,
    previousLedgerEntryId: null,
    evaluationCriterionId: "criterion-a",
    criterionName: "軸A",
    receivedAt: RECEIVED_AT,
    evaluationMonth: "2026-11",
    evaluationAt: null,
    counterpartyUserId: null,
    settlementClientId: null,
    settlementClientName: null,
    ...rest,
    deltaAmount: parseAmount(deltaAmount),
  };
}

/**
 * 行を実行単位の履歴へまとめ、本人または公開の取得として表示する。
 */
function describeRows(rows: PointHistoryRow[], isOwner: boolean, chains: LedgerChainEntry[] = []) {
  return groupHistoryUnits(rows).map((unit) => describeHistoryUnit(unit, chains, isOwner));
}

/**
 * 本人の履歴の行を、実行単位の履歴へまとめて表示する形にすることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 */
describe("履歴の表示", () => {
  it("確定日時・元取引・種類・訂正かが同じ行を1件にまとめ、受領日時を増減ごとに本人へだけ返す", () => {
    const rows = [
      rowOf("ledger-debit", {
        entryType: "DISTRIBUTION_DEBIT",
        originLedgerEntryId: "ledger-origin",
        deltaAmount: "-20",
        evaluationAt: "2026-11-01",
      }),
      rowOf("ledger-origin", { deltaAmount: "100", evaluationAt: "2026-11-01" }),
      rowOf("ledger-other", {
        createdAt: OCCURRED_AT - 1,
        evaluationCriterionId: "criterion-b",
        criterionName: "軸B",
        deltaAmount: "5",
      }),
    ];

    expect(describeRows(rows, true)).toEqual([
      {
        kind: "DISTRIBUTION",
        isCorrection: false,
        occurredAt: "2026-11-04T12:00:00.000Z",
        evaluationMonth: "2026-11",
        evaluationAt: "2026-11-01",
        changes: [
          {
            evaluationCriterionId: "criterion-a",
            name: "軸A",
            deltaAmount: "-20",
            firstLedgerEntryId: "ledger-debit",
            receivedAt: "2026-11-05T09:00:00.000Z",
          },
        ],
      },
      {
        kind: "DIRECT_EVALUATION",
        isCorrection: false,
        occurredAt: "2026-11-04T12:00:00.000Z",
        evaluationMonth: "2026-11",
        evaluationAt: "2026-11-01",
        changes: [
          {
            evaluationCriterionId: "criterion-a",
            name: "軸A",
            deltaAmount: "100",
            firstLedgerEntryId: "ledger-origin",
            receivedAt: "2026-11-05T09:00:00.000Z",
          },
        ],
      },
      {
        kind: "DIRECT_EVALUATION",
        isCorrection: false,
        occurredAt: "2026-11-04T11:59:59.999Z",
        evaluationMonth: "2026-11",
        evaluationAt: null,
        changes: [
          {
            evaluationCriterionId: "criterion-b",
            name: "軸B",
            deltaAmount: "5",
            firstLedgerEntryId: "ledger-other",
            receivedAt: "2026-11-05T09:00:00.000Z",
          },
        ],
      },
    ]);
    expect(describeRows(rows, false).map((item) => item.changes)).toEqual([
      [
        {
          evaluationCriterionId: "criterion-a",
          name: "軸A",
          deltaAmount: "-20",
          firstLedgerEntryId: "ledger-debit",
        },
      ],
      [
        {
          evaluationCriterionId: "criterion-a",
          name: "軸A",
          deltaAmount: "100",
          firstLedgerEntryId: "ledger-origin",
        },
      ],
      [
        {
          evaluationCriterionId: "criterion-b",
          name: "軸B",
          deltaAmount: "5",
          firstLedgerEntryId: "ledger-other",
        },
      ],
    ]);
  });

  it("訂正の前後の額を、対象の行を直前の行の順にたどった合計で求める", () => {
    const chains: LedgerChainEntry[] = [
      { id: "ledger-first", previousLedgerEntryId: null, deltaAmount: parseAmount("100") },
      {
        id: "ledger-minus",
        previousLedgerEntryId: "ledger-first",
        deltaAmount: parseAmount("-50"),
      },
      { id: "ledger-plus", previousLedgerEntryId: "ledger-minus", deltaAmount: parseAmount("20") },
    ].map((entry) => ({ ...entry, targetLedgerEntryId: "ledger-first" }));
    const correctionOf = (
      id: string,
      previousLedgerEntryId: string,
      deltaAmount: string,
      createdAt: number,
    ) =>
      rowOf(id, {
        entryType: "SUBSTITUTION_EVALUATION",
        isCorrection: true,
        createdAt,
        originLedgerEntryId: "ledger-first",
        targetLedgerEntryId: "ledger-first",
        previousLedgerEntryId,
        deltaAmount,
      });
    const units = groupHistoryUnits([
      correctionOf("ledger-plus", "ledger-minus", "20", OCCURRED_AT),
      correctionOf("ledger-minus", "ledger-first", "-50", OCCURRED_AT - 1),
    ]);

    expect(correctionTargetIdsOf(units)).toEqual(["ledger-first"]);
    expect(units.map((unit) => describeHistoryUnit(unit, chains, false).changes[0])).toEqual([
      expect.objectContaining({ deltaAmount: "20", previousAmount: "50", currentAmount: "70" }),
      expect.objectContaining({ deltaAmount: "-50", previousAmount: "100", currentAmount: "50" }),
    ]);
  });

  it("交換の適用倍率を受取額÷消費額で求め、本人にだけ返す", () => {
    const debit = rowOf("ledger-debit", {
      entryType: "EXCHANGE_DEBIT",
      deltaAmount: "-30",
      evaluationMonth: null,
    });
    const credit = rowOf("ledger-credit", {
      entryType: "EXCHANGE_CREDIT",
      originLedgerEntryId: "ledger-debit",
      evaluationCriterionId: "criterion-b",
      criterionName: "軸B",
      deltaAmount: "45",
      evaluationMonth: null,
    });

    const [ownerItem] = describeRows([debit, credit], true);
    const [publicItem] = describeRows([debit], false);

    expect(ownerItem).toMatchObject({ kind: "EXCHANGE", exchangeMultiplier: "1.5" });
    expect(ownerItem!.changes).toHaveLength(2);
    expect(publicItem).not.toHaveProperty("exchangeMultiplier");
  });

  it("譲渡の相手を本人にだけ返す", () => {
    const rows = [
      rowOf("ledger-transfer", {
        entryType: "TRANSFER_DEBIT",
        deltaAmount: "-10",
        evaluationMonth: null,
        counterpartyUserId: "user-receiver",
      }),
    ];

    expect(describeRows(rows, true)[0]).toMatchObject({
      kind: "TRANSFER",
      counterpartyUserId: "user-receiver",
    });
    expect(describeRows(rows, false)[0]).not.toHaveProperty("counterpartyUserId");
  });

  it("精算したサービスのClient IDと名前を、本人と公開の両方に返し、クライアントの削除後は名前をnullにする", () => {
    const settlementOf = (settlementClientName: string | null) => [
      rowOf("ledger-settlement", {
        entryType: "SETTLEMENT_DEBIT",
        deltaAmount: "-60",
        evaluationMonth: null,
        settlementClientId: "client-markets",
        settlementClientName,
      }),
    ];

    expect(describeRows(settlementOf("Markets"), true)[0]).toMatchObject({
      kind: "SETTLEMENT",
      settlementClient: { clientId: "client-markets", name: "Markets" },
    });
    expect(describeRows(settlementOf("Markets"), false)[0]).toMatchObject({
      settlementClient: { clientId: "client-markets", name: "Markets" },
    });
    expect(describeRows(settlementOf(null), false)[0]).toMatchObject({
      settlementClient: { clientId: "client-markets", name: null },
    });
    expect(describeRows([rowOf("ledger-evaluation")], true)[0]).not.toHaveProperty(
      "settlementClient",
    );
  });
});
