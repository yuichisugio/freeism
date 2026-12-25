import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { type AccountState, accountKeyOf } from "../points/point-account-plan";
import {
  judgeSettlement,
  normalizeSettlementWinners,
  planSettlementCommit,
  type SettlementPayer,
  type SettlementState,
  type SettlementWinner,
} from "./settlement";

const AXIS_A = "axis-a";
const AXIS_B = "axis-b";

/**
 * 落札者を、評価軸IDと必要額の文字列の組から作る。
 */
function winner(userId: string, components: Record<string, string>): SettlementWinner {
  return {
    userId,
    components: Object.entries(components).map(([evaluationCriterionId, requiredAmount]) => ({
      evaluationCriterionId,
      requiredAmount: new BigNumber(requiredAmount),
    })),
  };
}

/**
 * 精算できる支払名義（利用中・停止なし・`points:edit`を含む同意あり）。
 */
const PAYABLE: SettlementPayer = {
  pointsStatus: "ACTIVE",
  banned: false,
  consentScopes: ["openid", "points:edit"],
};

/**
 * 口座の残高（`user:axis`をキーとする）と、評価軸・支払名義の状態から、精算が読む状態を作る。
 * 指定しない評価軸は両方とも利用中、指定しない本人は精算できる名義とする。
 */
function stateOf({
  balances = {},
  criteria = { [AXIS_A]: "ACTIVE", [AXIS_B]: "ACTIVE" },
  payers = {},
  users = ["u1", "u2", "u3"],
}: {
  balances?: Record<string, string>;
  criteria?: Record<string, "ACTIVE" | "INACTIVE">;
  payers?: Record<string, SettlementPayer>;
  users?: string[];
}): SettlementState {
  const accounts = new Map<string, AccountState>(
    Object.entries(balances).map(([key, balance]) => {
      const [userId = "", axis = ""] = key.split(":");
      return [
        accountKeyOf(userId, axis),
        { balance: new BigNumber(balance), evaluationTotal: new BigNumber(7), version: 3 },
      ];
    }),
  );
  return {
    criterionStatuses: new Map(Object.entries(criteria)),
    payers: new Map(users.map((userId) => [userId, payers[userId] ?? PAYABLE])),
    accounts,
  };
}

/**
 * 精算の判定と計画の、正規化・合算・拒否・行の作り方を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#落札精算の引き落とし
 */
describe("精算の正規化", () => {
  it("落札者の順を保ち、明細を評価軸ID順へそろえ、金額の表記を統一する", () => {
    const normalized = normalizeSettlementWinners([
      winner("u2", { [AXIS_B]: "10.50", [AXIS_A]: "0020" }),
      winner("u1", { [AXIS_A]: "0.0" }),
    ]);

    expect(normalized).toEqual([
      {
        userId: "u2",
        components: [
          { evaluationCriterionId: AXIS_A, requiredAmount: "20" },
          { evaluationCriterionId: AXIS_B, requiredAmount: "10.5" },
        ],
      },
      { userId: "u1", components: [{ evaluationCriterionId: AXIS_A, requiredAmount: "0" }] },
    ]);
  });
});

describe("精算の判定", () => {
  it("全員の合算した必要額を実残高が満たせば、本人・評価軸ごとの合計を、正規化した順に返す", () => {
    const judgement = judgeSettlement(
      [winner("u1", { [AXIS_B]: "5", [AXIS_A]: "60" }), winner("u2", { [AXIS_A]: "30" })],
      stateOf({ balances: { "u1:axis-a": "60", "u1:axis-b": "5", "u2:axis-a": "30" } }),
    );

    expect(judgement.ok).toBe(true);
    if (!judgement.ok) return;
    expect(
      judgement.debits.map(({ userId, evaluationCriterionId, amount }) => [
        userId,
        evaluationCriterionId,
        amount.toFixed(),
      ]),
    ).toEqual([
      ["u1", AXIS_A, "60"],
      ["u1", AXIS_B, "5"],
      ["u2", AXIS_A, "30"],
    ]);
  });

  it("同じ本人の複数の名義の必要額を合算し、残高100に60と50なら両方の名義を残高不足にする", () => {
    const judgement = judgeSettlement(
      [
        winner("u1", { [AXIS_A]: "60" }),
        winner("u2", { [AXIS_A]: "1" }),
        winner("u1", { [AXIS_A]: "50" }),
      ],
      stateOf({ balances: { "u1:axis-a": "100", "u2:axis-a": "1" } }),
    );

    expect(judgement).toEqual({
      ok: false,
      reason: "INSUFFICIENT_BALANCE",
      rejectedWinners: [
        { index: 0, reason: "INSUFFICIENT_BALANCE" },
        { index: 2, reason: "INSUFFICIENT_BALANCE" },
      ],
    });
  });

  it("現在の単位へ丸めず、0.03と0.07の合計0.1を実残高0.1と比べて受け付ける", () => {
    const judgement = judgeSettlement(
      [winner("u1", { [AXIS_A]: "0.03" }), winner("u1", { [AXIS_A]: "0.07" })],
      stateOf({ balances: { "u1:axis-a": "0.1" } }),
    );

    expect(judgement.ok).toBe(true);
  });

  it("口座がない組は残高0とし、負の残高は必要額0でも残高不足にする", () => {
    const judgement = judgeSettlement(
      [
        winner("u1", { [AXIS_A]: "1" }),
        winner("u2", { [AXIS_A]: "0" }),
        winner("u3", { [AXIS_A]: "0" }),
      ],
      stateOf({ balances: { "u2:axis-a": "-1" } }),
    );

    expect(judgement).toEqual({
      ok: false,
      reason: "INSUFFICIENT_BALANCE",
      rejectedWinners: [
        { index: 0, reason: "INSUFFICIENT_BALANCE" },
        { index: 1, reason: "INSUFFICIENT_BALANCE" },
      ],
    });
  });

  it("退会済み・ログイン停止中・同意なし・同意に`points:edit`がない本人は認可なしとし、残高不足と両方いれば認可の理由を全体の理由にする", () => {
    const judgement = judgeSettlement(
      [
        winner("closed", { [AXIS_A]: "1" }),
        winner("u1", { [AXIS_A]: "1" }),
        winner("banned", { [AXIS_A]: "0" }),
        winner("noConsent", { [AXIS_A]: "0" }),
        winner("readOnly", { [AXIS_A]: "0" }),
        winner("closed", { [AXIS_A]: "0" }),
      ],
      stateOf({
        users: ["closed", "u1", "banned", "noConsent", "readOnly"],
        payers: {
          closed: { ...PAYABLE, pointsStatus: "CLOSED" },
          banned: { ...PAYABLE, banned: true },
          noConsent: { ...PAYABLE, consentScopes: null },
          readOnly: { ...PAYABLE, consentScopes: ["points:read"] },
        },
        balances: { "closed:axis-a": "10" },
      }),
    );

    expect(judgement).toEqual({
      ok: false,
      reason: "AUTHORIZATION_UNAVAILABLE",
      rejectedWinners: [
        { index: 0, reason: "AUTHORIZATION_UNAVAILABLE" },
        { index: 1, reason: "INSUFFICIENT_BALANCE" },
        { index: 2, reason: "AUTHORIZATION_UNAVAILABLE" },
        { index: 3, reason: "AUTHORIZATION_UNAVAILABLE" },
        { index: 4, reason: "AUTHORIZATION_UNAVAILABLE" },
        { index: 5, reason: "AUTHORIZATION_UNAVAILABLE" },
      ],
    });
  });

  it("存在しない評価軸は、停止中の評価軸と落札者ごとの理由より先に要求全体の`RESOURCE_NOT_FOUND`にする", () => {
    const judgement = judgeSettlement(
      [winner("u1", { [AXIS_B]: "1" }), winner("u2", { missing: "0" })],
      stateOf({ criteria: { [AXIS_A]: "ACTIVE", [AXIS_B]: "INACTIVE" } }),
    );

    expect(judgement).toEqual({ ok: false, reason: "RESOURCE_NOT_FOUND" });
  });

  it("必要額0の明細の評価軸も含め、停止中の評価軸は落札者ごとの理由より先に要求全体の`EVALUATION_CRITERION_INACTIVE`にする", () => {
    const judgement = judgeSettlement(
      [winner("u1", { [AXIS_A]: "1" }), winner("u2", { [AXIS_B]: "0" })],
      stateOf({
        criteria: { [AXIS_A]: "ACTIVE", [AXIS_B]: "INACTIVE" },
        payers: { u2: { ...PAYABLE, banned: true } },
      }),
    );

    expect(judgement).toEqual({ ok: false, reason: "EVALUATION_CRITERION_INACTIVE" });
  });
});

describe("精算の確定の計画", () => {
  it("必要額0でない合計ごとに引き落としの行を作り、最初の行を元取引の初回行として、呼び出し元と通信IDを最初の行だけに入れる", () => {
    const state = stateOf({ balances: { "u1:axis-a": "60", "u2:axis-a": "30", "u2:axis-b": "5" } });
    const judgement = judgeSettlement(
      [
        winner("u1", { [AXIS_B]: "0", [AXIS_A]: "60" }),
        winner("u2", { [AXIS_A]: "20", [AXIS_B]: "0.5" }),
        winner("u2", { [AXIS_A]: "10" }),
      ],
      state,
    );
    if (!judgement.ok) throw new Error("精算できる要求のはずです");

    const { entries, accountWrites } = planSettlementCommit(judgement.debits, state.accounts, {
      clientId: "client-1",
      requestId: "req_1",
      committedAt: 1_000,
    });

    const first = entries[0]!;
    expect(
      entries.map(({ id, deltaAmount, ...entry }) => ({
        ...entry,
        isOwnTarget: entry.targetLedgerEntryId === id,
        deltaAmount: deltaAmount.toFixed(),
      })),
    ).toEqual([
      {
        entryType: "SETTLEMENT_DEBIT",
        evaluationCriterionId: AXIS_A,
        deltaAmount: "-60",
        affectsEvaluationTotal: false,
        originLedgerEntryId: first.id,
        targetLedgerEntryId: first.id,
        isOwnTarget: true,
        recipientKey: "USER:u1",
        userId: "u1",
        receivedAt: 1_000,
        requestId: "req_1",
        settlementClientId: "client-1",
      },
      {
        entryType: "SETTLEMENT_DEBIT",
        evaluationCriterionId: AXIS_A,
        deltaAmount: "-30",
        affectsEvaluationTotal: false,
        originLedgerEntryId: first.id,
        targetLedgerEntryId: entries[1]!.id,
        isOwnTarget: true,
        recipientKey: "USER:u2",
        userId: "u2",
        receivedAt: 1_000,
      },
      {
        entryType: "SETTLEMENT_DEBIT",
        evaluationCriterionId: AXIS_B,
        deltaAmount: "-0.5",
        affectsEvaluationTotal: false,
        originLedgerEntryId: first.id,
        targetLedgerEntryId: entries[2]!.id,
        isOwnTarget: true,
        recipientKey: "USER:u2",
        userId: "u2",
        receivedAt: 1_000,
      },
    ]);
    expect(
      accountWrites.map(({ balance, evaluationTotal, ...write }) => ({
        ...write,
        balance: balance.toFixed(),
        evaluationTotal: evaluationTotal.toFixed(),
      })),
    ).toEqual([
      {
        userId: "u1",
        evaluationCriterionId: AXIS_A,
        expectedVersion: 3,
        balance: "0",
        evaluationTotal: "7",
      },
      {
        userId: "u2",
        evaluationCriterionId: AXIS_A,
        expectedVersion: 3,
        balance: "0",
        evaluationTotal: "7",
      },
      {
        userId: "u2",
        evaluationCriterionId: AXIS_B,
        expectedVersion: 3,
        balance: "4.5",
        evaluationTotal: "7",
      },
    ]);
  });

  it("全員の必要額が0なら、行も口座の書き込みも作らない", () => {
    const state = stateOf({});
    const judgement = judgeSettlement([winner("u1", { [AXIS_A]: "0" })], state);
    if (!judgement.ok) throw new Error("精算できる要求のはずです");

    const plan = planSettlementCommit(judgement.debits, state.accounts, {
      clientId: "client-1",
      requestId: "req_1",
      committedAt: 1_000,
    });

    expect(plan).toEqual({ entries: [], accountWrites: [] });
  });
});
