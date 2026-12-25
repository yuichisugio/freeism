import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import type { ExternalAccount } from "../accounts-links/external-account";
import { recipientKeyOf } from "../distribution/recipient-key";
import {
  type ClaimTarget,
  claimRecipientsOf,
  claimSeedsOf,
  claimValidationHashOf,
  isClaimable,
  summarizeClaim,
} from "./claim";

const ORIGIN = "https://accounts.example.com";

/**
 * 識別子を持つ外部アカウントを作る。
 */
function externalAccount(
  identifiers: ExternalAccount["identifiers"],
  verificationStatus: ExternalAccount["verificationStatus"] = "verified",
): ExternalAccount {
  return {
    service: null,
    displayName: null,
    identifiers,
    linkedAt: null,
    verificationStatus,
    verifications: [],
  };
}

/**
 * 指定した項目を持つ対象を作る。
 */
function target(overrides: Partial<ClaimTarget> = {}): ClaimTarget {
  return {
    id: "ledger_1",
    entryType: "DIRECT_EVALUATION",
    evaluationCriterionId: "X",
    evaluationCriterionName: "X軸",
    evaluationMonth: "2026-09",
    createdAt: 100,
    version: 1,
    affectsEvaluationTotal: true,
    origin: { at: 100, id: "ledger_1" },
    substitutionSourceCriterionId: null,
    currentAmount: new BigNumber(0),
    lastLedgerEntryId: "ledger_1",
    monthVersions: [],
    ...overrides,
  };
}

/**
 * 受領で照合する宛先を、Accountsの一覧と連携から作ることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#受領資格とaccounts一覧の照合
 */
describe("受領で照合する宛先", () => {
  it("検証済みの外部アカウントの識別子と、連携したAccountsユーザーを宛先にする", () => {
    const recipients = claimRecipientsOf(
      [
        externalAccount([
          { type: "provider_account", provider: "github", accountId: "123" },
          { type: "provider_username", provider: "github", username: "Alice" },
          { type: "url", url: "HTTPS://GitHub.COM/Alice#top" },
        ]),
      ],
      { accountsOrigin: ORIGIN, accountsUserId: "user-1" },
    );
    expect(recipients).toEqual({
      recipientKeys: [
        recipientKeyOf({ type: "ACCOUNTS_USER", accountsOrigin: ORIGIN, accountsUserId: "user-1" }),
        recipientKeyOf({ type: "PROVIDER_ACCOUNT", provider: "github", providerAccountId: "123" }),
        recipientKeyOf({
          type: "PROVIDER_USERNAME",
          provider: "github",
          providerUsername: "alice",
        }),
      ],
      profileUrls: ["https://github.com/Alice"],
    });
  });

  it("未検証の外部アカウント、Provider表にないProvider、受け付けないURLは宛先にしない", () => {
    const recipients = claimRecipientsOf(
      [
        externalAccount([{ type: "url", url: "https://example.org/unverified" }], "unverified"),
        externalAccount([
          { type: "provider_account", provider: "unknown", accountId: "1" },
          { type: "url", url: "http://example.org/insecure" },
        ]),
      ],
      { accountsOrigin: ORIGIN, accountsUserId: "user-1" },
    );
    expect(recipients).toEqual({
      recipientKeys: [
        recipientKeyOf({ type: "ACCOUNTS_USER", accountsOrigin: ORIGIN, accountsUserId: "user-1" }),
      ],
      profileUrls: [],
    });
  });
});

/**
 * 採用されていない直接入力と、今は採用されていない代用評価の組を受領しないことを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#自動受領と再実行
 */
describe("受領できる対象", () => {
  const substitutionY = {
    evaluationMode: "SUBSTITUTION" as const,
    sourceEvaluationCriterionId: "Y",
    effectiveAt: 200,
  };
  const direct = { evaluationMode: "DIRECT" as const, sourceEvaluationCriterionId: null };

  it("代用評価へ切り替える前に登録した直接評価は、直接評価へ戻した後も受領しない", () => {
    const versions = [substitutionY, { ...direct, effectiveAt: 300 }];
    expect(isClaimable(target({ createdAt: 100, monthVersions: versions }), 400)).toBe(false);
    expect(isClaimable(target({ createdAt: 350, monthVersions: versions }), 400)).toBe(true);
    expect(isClaimable(target({ createdAt: 100, monthVersions: versions }), 150)).toBe(true);
  });

  it("代用評価の組は、今の設定が同じ代用元の代用評価のときだけ受領する", () => {
    const substitution = target({
      entryType: "SUBSTITUTION_EVALUATION",
      substitutionSourceCriterionId: "Y",
    });
    const zSource = { ...substitutionY, sourceEvaluationCriterionId: "Z", effectiveAt: 300 };
    expect(isClaimable({ ...substitution, monthVersions: [substitutionY] }, 250)).toBe(true);
    expect(isClaimable({ ...substitution, monthVersions: [substitutionY, zSource] }, 350)).toBe(
      false,
    );
    expect(
      isClaimable(
        { ...substitution, monthVersions: [substitutionY, { ...direct, effectiveAt: 300 }] },
        350,
      ),
    ).toBe(false);
  });

  it("分配待ち額は月別設定によらず受領する", () => {
    expect(
      isClaimable(
        target({ entryType: "DISTRIBUTION_CREDIT", monthVersions: [substitutionY] }),
        400,
      ),
    ).toBe(true);
  });
});

/**
 * 評価軸ごとの集計・検証値・契機の種を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#受領のapi
 */
describe("受領の集計", () => {
  const targets = [
    target({ id: "a", evaluationCriterionId: "Y", currentAmount: new BigNumber("15") }),
    target({ id: "b", evaluationCriterionId: "X", currentAmount: new BigNumber("100") }),
    target({ id: "c", evaluationCriterionId: "X", currentAmount: new BigNumber("-100") }),
    target({ id: "d", evaluationCriterionId: "X", currentAmount: new BigNumber("0") }),
  ];

  it("正・負・0の件数と正味の受領額を、評価軸が最初に現れた順に返す", () => {
    expect(
      summarizeClaim(targets).map(({ claimAmount, ...summary }) => ({
        ...summary,
        claimAmount: claimAmount.toFixed(),
      })),
    ).toEqual([
      {
        evaluationCriterionId: "Y",
        claimAmount: "15",
        positiveCount: 1,
        negativeCount: 0,
        totalCount: 1,
      },
      {
        evaluationCriterionId: "X",
        claimAmount: "0",
        positiveCount: 1,
        negativeCount: 1,
        totalCount: 3,
      },
    ]);
  });

  it("検証値は、対象の額か区分が変われば変わり、残高に関係する項目では変わらない", async () => {
    const hash = await claimValidationHashOf(targets, summarizeClaim(targets));
    const changed = targets.with(0, { ...targets[0]!, currentAmount: new BigNumber("16") });
    const distribution = targets.with(0, { ...targets[0]!, entryType: "DISTRIBUTION_CREDIT" });
    const otherVersion = targets.with(0, { ...targets[0]!, version: 2 });
    expect(await claimValidationHashOf(changed, summarizeClaim(changed))).not.toBe(hash);
    expect(await claimValidationHashOf(distribution, summarizeClaim(distribution))).not.toBe(hash);
    expect(await claimValidationHashOf(otherVersion, summarizeClaim(otherVersion))).toBe(hash);
  });

  it("契機の種は、累計評価額へ反映する対象の軸ごとに、元取引の位置が最も前のものとする", () => {
    expect(
      claimSeedsOf([
        target({ evaluationCriterionId: "Y", origin: { at: 300, id: "o3" } }),
        target({ evaluationCriterionId: "X", origin: { at: 200, id: "o2b" } }),
        target({ evaluationCriterionId: "X", origin: { at: 200, id: "o2a" } }),
        target({ evaluationCriterionId: "Z", affectsEvaluationTotal: false }),
      ]),
    ).toEqual([
      { evaluationCriterionId: "X", from: { at: 200, id: "o2a" } },
      { evaluationCriterionId: "Y", from: { at: 300, id: "o3" } },
    ]);
  });
});
