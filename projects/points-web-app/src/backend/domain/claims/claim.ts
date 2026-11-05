import BigNumber from "bignumber.js";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import type { ExternalAccount } from "../accounts-links/external-account";
import {
  type ClosureAxis,
  comparePositions,
  type LedgerPosition,
} from "../distribution/correction-closure";
import { recipientKeyOf } from "../distribution/recipient-key";
import { formatAmount } from "../money/amount";
import type { MonthlyEvaluationMode } from "../monthly-evaluation-settings/monthly-evaluation-setting";
import type { LedgerEntryType } from "../points/point-ledger-entry";
import { normalizeProfileUrl } from "../recipients/profile-url";
import { isProviderId, normalizeProviderUsername } from "../recipients/providers";
import {
  appliedVersionAt,
  isDirectEvaluationAdopted,
} from "../substitution/monthly-evaluation-adoption";

/**
 * 受領対象の区分。
 * `EVALUATION`は元評価（直接評価・代用評価）、`DISTRIBUTION`は分配待ち額とする。
 */
export type ClaimKind = "EVALUATION" | "DISTRIBUTION";

/**
 * 連携とAccountsの最新の一覧から作った、受領で照合する宛先。
 * `recipientKeys`はURL以外の受取先キー、`profileUrls`は正規化したURLとする。
 */
export interface ClaimRecipients {
  recipientKeys: string[];
  profileUrls: string[];
}

/**
 * 受領の判定に使う、付与先の月の月別設定のバージョン。
 */
export interface ClaimMonthVersion {
  evaluationMode: MonthlyEvaluationMode;
  sourceEvaluationCriterionId: string | null;
  effectiveAt: number;
}

/**
 * 宛先が一致した、未受領の対象の初回行。
 * `currentAmount`は対象の全行の合計、`lastLedgerEntryId`は読んだ時点の対象の末尾の行とする。
 * `origin`は対象の元取引の位置、`substitutionSourceCriterionId`は代用評価の組の元評価の軸（代用評価でなければ`null`）とする。
 * `monthVersions`は、元評価の付与先の軸・対象月の月別設定のバージョンとし、分配待ち額では空とする。
 */
export interface ClaimTarget {
  id: string;
  entryType: LedgerEntryType;
  evaluationCriterionId: string;
  evaluationCriterionName: string;
  evaluationMonth: string;
  createdAt: number;
  version: number;
  affectsEvaluationTotal: boolean;
  origin: LedgerPosition;
  substitutionSourceCriterionId: string | null;
  currentAmount: BigNumber;
  lastLedgerEntryId: string;
  monthVersions: ClaimMonthVersion[];
}

/**
 * 評価軸ごとの受領の集計。
 * 0の対象は`totalCount`だけに数える。
 */
export interface ClaimSummary {
  evaluationCriterionId: string;
  claimAmount: BigNumber;
  positiveCount: number;
  negativeCount: number;
  totalCount: number;
}

/**
 * Accountsの最新の一覧と連携から、受領で照合する宛先を作る。
 * 検証済み（`verified`）の外部アカウントの識別子だけを使い、所有を確認できない識別子では受領しない。
 * Provider指定は、Provider表にないProviderを除き、ユーザー名はProvider表の規則で正規化する。
 * URLはAccountsと同じ規則で正規化し、受け付けないURLは除く。
 * 連携したAccountsユーザー自身は、AccountsユーザーID指定の宛先として加える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#受領資格とaccounts一覧の照合
 * @see ./claim.test.ts
 */
export function claimRecipientsOf(
  externalAccounts: readonly ExternalAccount[],
  { accountsOrigin, accountsUserId }: { accountsOrigin: string; accountsUserId: string },
): ClaimRecipients {
  const recipientKeys = new Set([
    recipientKeyOf({ type: "ACCOUNTS_USER", accountsOrigin, accountsUserId }),
  ]);
  const profileUrls = new Set<string>();
  const identifiers = externalAccounts
    .filter(({ verificationStatus }) => verificationStatus === "verified")
    .flatMap(({ identifiers }) => identifiers);
  for (const identifier of identifiers) {
    if (identifier.type === "url") {
      const url = normalizeProfileUrl(identifier.url);
      if (url !== null) profileUrls.add(url);
    } else if (isProviderId(identifier.provider)) {
      recipientKeys.add(
        identifier.type === "provider_account"
          ? recipientKeyOf({
              type: "PROVIDER_ACCOUNT",
              provider: identifier.provider,
              providerAccountId: identifier.accountId,
            })
          : recipientKeyOf({
              type: "PROVIDER_USERNAME",
              provider: identifier.provider,
              providerUsername: normalizeProviderUsername(identifier.provider, identifier.username),
            }),
      );
    }
  }
  return { recipientKeys: [...recipientKeys], profileUrls: [...profileUrls] };
}

/**
 * 対象が、時点`at`で受領できるかを判定する。
 * 直接評価は、その時点で採用中のものだけとし、代用評価へ切り替えた月の切替前の直接入力は除く。
 * 代用評価は、その時点で適用する月別設定が同じ代用元の軸の代用評価である組だけとする。
 * 分配待ち額は、常に受領できる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#自動受領と再実行
 * @see ./claim.test.ts
 */
export function isClaimable(target: ClaimTarget, at: number): boolean {
  switch (target.entryType) {
    case "DIRECT_EVALUATION":
      return isDirectEvaluationAdopted(target.createdAt, target.monthVersions, at);
    case "SUBSTITUTION_EVALUATION": {
      const applied = appliedVersionAt(target.monthVersions, at);
      return (
        applied?.evaluationMode === "SUBSTITUTION" &&
        applied.sourceEvaluationCriterionId === target.substitutionSourceCriterionId
      );
    }
    default:
      return true;
  }
}

/**
 * 対象の初回行の種別から、受領対象の区分を返す。
 */
export function claimKindOf(entryType: LedgerEntryType): ClaimKind {
  return entryType === "DIRECT_EVALUATION" || entryType === "SUBSTITUTION_EVALUATION"
    ? "EVALUATION"
    : "DISTRIBUTION";
}

/**
 * 対象を評価軸ごとに集計し、評価軸が最初に現れた対象の順に返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#受領のapi
 * @see ./claim.test.ts
 */
export function summarizeClaim(
  targets: readonly Pick<ClaimTarget, "evaluationCriterionId" | "currentAmount">[],
): ClaimSummary[] {
  const summaries = new Map<string, ClaimSummary>();
  for (const { evaluationCriterionId, currentAmount } of targets) {
    const summary = summaries.get(evaluationCriterionId) ?? {
      evaluationCriterionId,
      claimAmount: new BigNumber(0),
      positiveCount: 0,
      negativeCount: 0,
      totalCount: 0,
    };
    summaries.set(evaluationCriterionId, {
      evaluationCriterionId,
      claimAmount: summary.claimAmount.plus(currentAmount),
      positiveCount: summary.positiveCount + (currentAmount.isGreaterThan(0) ? 1 : 0),
      negativeCount: summary.negativeCount + (currentAmount.isLessThan(0) ? 1 : 0),
      totalCount: summary.totalCount + 1,
    });
  }
  return [...summaries.values()];
}

/**
 * 確認内容の検証値を求める。
 * 受領対象の初回履歴ID・区分・現在額と、評価軸別の正味の受領額から求め、残高は含めない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meclaimspreview
 * @see ./claim.test.ts
 */
export function claimValidationHashOf(
  targets: readonly Pick<ClaimTarget, "id" | "entryType" | "currentAmount">[],
  summaries: readonly ClaimSummary[],
): Promise<string> {
  return hashCanonicalJson({
    items: targets.map(({ id, entryType, currentAmount }) => ({
      firstLedgerEntryId: id,
      kind: claimKindOf(entryType),
      currentAmount: formatAmount(currentAmount),
    })),
    byEvaluationCriterion: summaries.map(({ evaluationCriterionId, claimAmount }) => ({
      evaluationCriterionId,
      claimAmount: formatAmount(claimAmount),
    })),
  });
}

/**
 * 受領の契機の閉包の種を、評価軸IDの順に返す。
 * 累計評価額へ反映する対象の軸ごとに、元取引の位置が最も前のものとし、譲渡が起点の受取（反映しない対象）は種にしない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#帰属統合と訂正対象
 * @see ./claim.test.ts
 */
export function claimSeedsOf(
  targets: readonly Pick<
    ClaimTarget,
    "evaluationCriterionId" | "affectsEvaluationTotal" | "origin"
  >[],
): ClosureAxis[] {
  const seeds = new Map<string, ClosureAxis>();
  for (const { evaluationCriterionId, affectsEvaluationTotal, origin } of targets) {
    if (!affectsEvaluationTotal) continue;
    const seed = seeds.get(evaluationCriterionId);
    if (seed === undefined || comparePositions(origin, seed.from) < 0) {
      seeds.set(evaluationCriterionId, { evaluationCriterionId, from: origin });
    }
  }
  return [...seeds.values()].toSorted((left, right) =>
    left.evaluationCriterionId < right.evaluationCriterionId ? -1 : 1,
  );
}
