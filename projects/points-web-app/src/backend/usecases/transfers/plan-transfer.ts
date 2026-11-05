import type BigNumber from "bignumber.js";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { formatAmount, isMultipleOfUnit } from "../../domain/money/amount";
import {
  accountKeyOf,
  type AccountWrite,
  planAccountChanges,
} from "../../domain/points/point-account-plan";
import { describePerson } from "../../domain/users/points-user";
import type {
  TransferCriterion,
  TransferRepository,
  TransferState,
} from "../ports/transfer-repository";
import { UsecaseError } from "../usecase-error";

/**
 * 譲渡の要求。
 */
export interface TransferRequest {
  evaluationCriterionId: string;
  amount: BigNumber;
  recipientUserId: string;
}

/**
 * 譲渡の確認の応答の項目。
 * 宛先の名前は、送信者が宛先の公開プロフィールで基本情報を閲覧できる場合だけ返す。
 * 受取人の自動分配・非公開の設定・分配先・残高は返さない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1metransferspreview
 */
export interface TransferView {
  recipient: { userId: string; name: string | null };
  evaluationCriterion: { evaluationCriterionId: string; name: string; minimumUnit: string };
  amount: string;
  balanceAfter: string;
}

/**
 * 計画した譲渡。
 * 確定は、`criterion`の`version`・口座の`version`・宛先の利用状態を照らして、`accountWrites`を保存する。
 */
export interface PlannedTransfer {
  criterion: TransferCriterion;
  accountWrites: AccountWrite[];
  view: TransferView;
  validationHash: string;
}

/**
 * 本人の譲渡を、現在の評価軸・宛先・口座から検証して計算する。
 * 検査は、閲覧できない軸と譲渡額の単位（422）、自己宛てと受け取れない宛先（422）、譲渡の許可（409 `TRANSFER_DISABLED`）、残高（409 `INSUFFICIENT_BALANCE`）の順とする。
 * 閲覧できる軸は、公開の軸、本人が管理者か`appAdmin`の軸、本人が口座を持つ軸とし、存在しない軸と区別しない。
 * 退会済みの宛先は存在しない宛先と区別せず、ログイン停止中の宛先は受け取れる。
 * 何も書かない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント譲渡する機能
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント譲渡のapi
 * @see ../../http/routes/transfer-routes.worker.test.ts
 */
export async function planTransfer(
  transfers: Pick<TransferRepository, "readState">,
  { senderId, request }: { senderId: string; request: TransferRequest },
): Promise<PlannedTransfer> {
  const state = await transfers.readState({
    senderId,
    evaluationCriterionId: request.evaluationCriterionId,
    recipientUserId: request.recipientUserId,
  });
  const criterion = viewableCriterionOf(state, senderId);
  if (!isMultipleOfUnit(request.amount, criterion.minimumUnit)) {
    throw fieldError(
      "amount",
      "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT",
      "Enter a multiple of the minimum unit.",
    );
  }
  if (request.recipientUserId === senderId) {
    throw fieldError("recipientUserId", "TRANSFER_RECIPIENT_SELF", "Choose another user.");
  }
  const { recipient } = state;
  if (recipient === null || recipient.pointsStatus !== "ACTIVE") {
    throw fieldError(
      "recipientUserId",
      "TRANSFER_RECIPIENT_UNAVAILABLE",
      "Choose a user who can receive points.",
    );
  }
  if (!criterion.transferEnabled) throw new UsecaseError("TRANSFER_DISABLED");
  const accountPlan = planAccountChanges(state.accounts, [
    {
      userId: senderId,
      evaluationCriterionId: criterion.id,
      deltaAmount: request.amount.negated(),
      affectsEvaluationTotal: false,
      requiresSufficientBalance: true,
    },
    {
      userId: recipient.userId,
      evaluationCriterionId: criterion.id,
      deltaAmount: request.amount,
      affectsEvaluationTotal: false,
      requiresSufficientBalance: false,
    },
  ]);
  if (!accountPlan.ok) {
    if (accountPlan.reason === "INSUFFICIENT_BALANCE") {
      throw new UsecaseError("INSUFFICIENT_BALANCE");
    }
    throw fieldError("amount", "AMOUNT_OUT_OF_RANGE", "The amount exceeds the amount limit.");
  }
  const person = describePerson(recipient, false);
  const view: TransferView = {
    recipient: { userId: recipient.userId, name: person.hidden ? null : person.name },
    evaluationCriterion: {
      evaluationCriterionId: criterion.id,
      name: criterion.name,
      minimumUnit: formatAmount(criterion.minimumUnit),
    },
    amount: formatAmount(request.amount),
    balanceAfter: formatAmount(
      accountPlan.writes.find(({ userId }) => userId === senderId)!.balance,
    ),
  };
  return {
    criterion,
    accountWrites: accountPlan.writes,
    view,
    validationHash: await validationHashOf(view),
  };
}

// --------------------------------------------------

/**
 * 評価軸を、送信者が閲覧できることを確かめて返す。
 * 閲覧できない軸は、存在しない軸と同じく項目の`EVALUATION_CRITERION_UNAVAILABLE`とする。
 */
function viewableCriterionOf(
  { criterion, accounts }: TransferState,
  senderId: string,
): TransferCriterion {
  if (
    criterion !== null &&
    (criterion.isPublic ||
      criterion.manageable ||
      accounts.has(accountKeyOf(senderId, criterion.id)))
  ) {
    return criterion;
  }
  throw fieldError(
    "evaluationCriterionId",
    "EVALUATION_CRITERION_UNAVAILABLE",
    "Choose an evaluation criterion you can view.",
  );
}

/**
 * 1項目の入力エラーを作る。
 */
function fieldError(field: string, code: string, message: string): UsecaseError {
  return new UsecaseError("VALIDATION_FAILED", { errors: [{ field, code, message }] });
}

/**
 * 利用者が確認した項目から、`validationHash`を求める。
 * 対象は、評価軸ID・譲渡額・宛先ID・表示した宛先の名前とする。
 * 送信者の確定後の残高は、確定までに変わり得るため含めない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1metransfers
 */
function validationHashOf(view: TransferView): Promise<string> {
  return hashCanonicalJson({
    evaluationCriterionId: view.evaluationCriterion.evaluationCriterionId,
    amount: view.amount,
    recipientUserId: view.recipient.userId,
    recipientName: view.recipient.name,
  });
}
