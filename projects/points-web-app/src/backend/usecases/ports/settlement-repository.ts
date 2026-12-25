import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import type { AccountRef, AccountWrite } from "../../domain/points/point-account-plan";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";
import type { SettlementState } from "../../domain/settlements/settlement";

/**
 * 精算の判定に読む対象。
 * 呼び出し元のClient IDと、指定された全評価軸・全支払名義・本人と評価軸の組を重複なく並べたものとする。
 */
export interface SettlementReadRequest {
  clientId: string;
  criterionIds: readonly string[];
  userIds: readonly string[];
  accounts: readonly AccountRef[];
}

/**
 * 精算の1回の確定。
 * 判定の前提を照らすため、読み取りの対象のうち口座以外を持つ。
 * `entries`は最初の行を元取引の初回行とする引き落としの行、`accountWrites`はその口座の最終値とする。
 * 必要額がすべて0の精算は、どちらも空にして結果だけを保存する。
 */
export interface SettlementCommit<TData> extends Omit<SettlementReadRequest, "accounts"> {
  committedAt: number;
  entries: readonly NewLedgerEntry[];
  accountWrites: readonly AccountWrite[];
  result: IdempotencyResult<TData>;
}

/**
 * 確定の結果。
 * `PRECONDITION_CHANGED`は、読んだ後に口座・評価軸・支払名義の状態か同意が変わったか、位置が後の元取引か訂正の契機が先に確定したために、何も確定しなかった場合とする。
 * `DUPLICATE_RESULT`は、同じキーの結果が先に確定していた場合とする。
 */
export type SettlementCommitOutcome = "COMMITTED" | "PRECONDITION_CHANGED" | "DUPLICATE_RESULT";

/**
 * 精算が読む状態と、確定の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#落札精算の引き落とし
 */
export interface SettlementRepository {
  /**
   * 評価軸の状態・支払名義の状態と呼び出し元への同意・口座を、1回の読み取り用のbatchで返す。
   */
  readState(request: SettlementReadRequest): Promise<SettlementState>;

  /**
   * 引き落としの履歴・口座・通知・冪等性の結果を、判定の前提を照らす1回のbatchで確定する。
   */
  commit<TData>(commit: SettlementCommit<TData>): Promise<SettlementCommitOutcome>;
}
