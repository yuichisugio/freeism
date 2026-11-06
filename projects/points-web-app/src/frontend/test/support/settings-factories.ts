import { Factory } from "fishery";

import type { ExchangePreview } from "../../../shared/contracts/exchange";
import type { TransferPreview } from "../../../shared/contracts/transfer";
import type { UserProfile } from "../../../shared/contracts/user-profile";

/**
 * 本人の設定の画面のテストで使う、APIの応答の値。
 * 本人の取得の応答とし、各テストで確かめる項目だけを上書きする。
 */

// --------------------------------------------------

/**
 * 本人のプロフィールの取得の応答を作る。
 * 既定は、プロフィール全体を非公開にした登録直後に近い本人とする。
 */
export const ownProfileFactory = Factory.define<UserProfile>(() => ({
  id: "user_1",
  isPublic: false,
  basicInfo: { isPublic: false, name: "山田", description: "" },
  points: {
    isPublic: false,
    items: [
      {
        evaluationCriterionId: "criterion_1",
        name: "開発",
        status: "ACTIVE",
        isBalancePublic: false,
        isEvaluationTotalPublic: false,
        balance: "100.5",
        evaluationTotal: "200",
        minimumUnit: "0.5",
        spendableBalance: "100.5",
      },
      {
        evaluationCriterionId: "criterion_2",
        name: "翻訳",
        status: "INACTIVE",
        isBalancePublic: true,
        isEvaluationTotalPublic: false,
        balance: "-3",
        evaluationTotal: "0",
        minimumUnit: "1",
        spendableBalance: "0",
      },
    ],
  },
  pointPackages: {
    isPublic: false,
    autoDistributionEnabled: null,
    distributionBasis: null,
    distributionValue: null,
    effectiveAt: null,
    items: [],
  },
  connections: { isPublic: false, items: [] },
  history: { isPublic: false },
}));

/**
 * 交換の確認の応答を作る。
 * 仕様の例の、元の単位1・先の単位0.1・倍率0.35で上限3を指定した交換とする。
 */
export const exchangePreviewFactory = Factory.define<ExchangePreview>(() => ({
  source: {
    evaluationCriterionId: "criterion_1",
    name: "開発",
    minimumUnit: "1",
    balanceAfter: "98.5",
  },
  target: {
    evaluationCriterionId: "criterion_2",
    name: "翻訳",
    minimumUnit: "0.1",
    balanceAfter: "-2.3",
  },
  sourceAmount: "3",
  consumedAmount: "2",
  receivedAmount: "0.7",
  multiplier: "0.35",
  unusedSourceAmount: "1",
  validationHash: "a".repeat(64),
}));

/**
 * 譲渡の確認の応答を作る。
 */
export const transferPreviewFactory = Factory.define<TransferPreview>(() => ({
  recipient: { userId: "user_2", name: "佐藤" },
  evaluationCriterion: { evaluationCriterionId: "criterion_1", name: "開発", minimumUnit: "0.5" },
  amount: "10",
  balanceAfter: "90.5",
  validationHash: "b".repeat(64),
}));
