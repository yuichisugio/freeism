import { Factory } from "fishery";

import type { EvaluationCriterionDetail } from "../../../shared/contracts/evaluation-criterion";
import type { ExchangeRate } from "../../../shared/contracts/exchange-rates";
import type { PointHistoryItem } from "../../../shared/contracts/point-history";
import type { PointPackageDetail } from "../../../shared/contracts/point-package";
import type { SearchResultItem } from "../../../shared/contracts/search";
import type { UserProfile } from "../../../shared/contracts/user-profile";

/**
 * 公開画面と検索のテストで使う、APIの応答の値。
 * 既定はすべての区画・項目を公開した値とし、各テストで確かめる項目だけを上書きする。
 */

// --------------------------------------------------

/**
 * 利用者の詳細を作る。
 */
export const userProfileFactory = Factory.define<UserProfile>(({ sequence }) => ({
  id: `user_${sequence}`,
  isPublic: true,
  basicInfo: { isPublic: true, name: "山田", description: "開発をしています" },
  points: {
    isPublic: true,
    items: [
      {
        evaluationCriterionId: "criterion_1",
        name: "開発",
        status: "ACTIVE",
        isBalancePublic: true,
        isEvaluationTotalPublic: true,
        balance: "1234.5",
        evaluationTotal: "2000",
        minimumUnit: "1",
      },
    ],
  },
  pointPackages: {
    isPublic: true,
    autoDistributionEnabled: true,
    distributionBasis: "PERCENT",
    distributionValue: "10",
    effectiveAt: "2026-11-01T00:00:00.000Z",
    items: [{ pointPackageId: "package_1", anonymized: false, name: "公開パッケージ", weight: 1 }],
  },
  connections: {
    isPublic: true,
    items: [
      {
        accountsOrigin: "https://accounts.example.com",
        accountsServiceName: "Freeism Accounts",
        accountsUserId: "accounts_user_1",
        accountsProfileUrl: "https://accounts.example.com/users/accounts_user_1",
        externalAccounts: [],
      },
    ],
  },
  history: { isPublic: true },
}));

/**
 * 評価軸の詳細を作る。
 */
export const evaluationCriterionFactory = Factory.define<EvaluationCriterionDetail>(
  ({ sequence }) => ({
    type: "EVALUATION_CRITERION",
    id: `criterion_${sequence}`,
    name: "開発",
    description: "開発への貢献",
    relatedUrl: [],
    isPublic: true,
    status: "ACTIVE",
    editable: false,
    transferEnabled: true,
    exchangeEnabled: true,
    buyNowEnabled: true,
    autoDistributionMode: "OWN_SHARE",
    minimumUnit: "1",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
    version: 3,
    admins: [
      { hidden: false, userId: "user_admin", name: "管理者", addedAt: "2026-01-01T00:00:00.000Z" },
    ],
    updatedBy: { hidden: false, userId: "user_admin", name: "管理者" },
    statusChangedBy: null,
    statusChangedAt: null,
    monthlyEvaluationSettings: [],
    calculation: [],
  }),
);

/**
 * パッケージの詳細を作る。
 */
export const pointPackageFactory = Factory.define<PointPackageDetail>(({ sequence }) => ({
  type: "POINT_PACKAGE",
  id: `package_${sequence}`,
  name: "公開パッケージ",
  description: null,
  relatedUrl: [],
  isPublic: true,
  status: "ACTIVE",
  editable: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-02-01T00:00:00.000Z",
  version: 1,
  admins: [],
  updatedBy: { hidden: true },
  totalWeight: 1,
  components: [],
  calculation: [],
}));

/**
 * 検索結果の1件を作る。
 */
export const searchResultFactory = Factory.define<SearchResultItem>(({ sequence }) => ({
  type: "EVALUATION_CRITERION",
  id: `criterion_${sequence}`,
  name: `評価軸${sequence}`,
  isPublic: true,
  status: "ACTIVE",
  editable: false,
  description: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  minimumUnit: "1",
  transferEnabled: true,
  exchangeEnabled: true,
  buyNowEnabled: false,
  autoDistributionMode: "OWN_SHARE",
}));

/**
 * 履歴の1件を作る。
 */
export const pointHistoryItemFactory = Factory.define<PointHistoryItem>(({ sequence }) => ({
  kind: "DIRECT_EVALUATION",
  isCorrection: false,
  occurredAt: "2026-11-01T00:00:00.000Z",
  evaluationMonth: "2026-10",
  evaluationAt: null,
  changes: [
    {
      evaluationCriterionId: "criterion_1",
      name: "開発",
      deltaAmount: "100",
      firstLedgerEntryId: `ledger_${sequence}`,
    },
  ],
}));

/**
 * 交換倍率の1件を作る。
 */
export const exchangeRateFactory = Factory.define<ExchangeRate>(() => ({
  source: { evaluationCriterionId: "criterion_1", name: "開発" },
  target: { evaluationCriterionId: "criterion_2", name: "翻訳" },
  multiplier: "1.5",
  status: "ACTIVE",
  version: 1,
  exchangeAvailable: true,
  unavailableReasons: [],
  editable: false,
}));
