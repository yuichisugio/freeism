import type { AccountsConnectionStatus } from "../../domain/accounts-connections/accounts-connection";
import type {
  AccountsConnectionKeys,
  AccountsConnectionSecret,
  AccountsPublicJwk,
} from "./accounts-gateway";

/**
 * 一覧と応答に使う接続先。
 * `origin`はURL Standardで直列化した値とし、`clientId`は登録待ちでは`null`とする。
 */
export interface AccountsConnection {
  id: string;
  origin: string;
  displayName: string;
  clientId: string | null;
  status: AccountsConnectionStatus;
  signingPublicJwk: AccountsPublicJwk;
  version: number;
  createdAt: number;
  updatedAt: number;
}

/**
 * 保存した接続先の全体。
 * 秘密鍵の暗号文は、取り下げた接続先では`null`とする。
 */
export interface StoredAccountsConnection extends AccountsConnection {
  dpopPublicJwk: AccountsPublicJwk;
  signingPrivateKeyCiphertext: string | null;
  dpopPrivateKeyCiphertext: string | null;
}

/**
 * 作成する登録待ちの接続先。
 */
export type NewAccountsConnection = AccountsConnection & AccountsConnectionKeys;

/**
 * 接続先の状態の変更の条件。
 * `expectedVersion`が現在の`version`と同じ場合だけ変更し、`version`を1増やす。
 * `now`は更新日時（Unixミリ秒）とする。
 */
export interface AccountsConnectionChange {
  id: string;
  expectedVersion: number;
  now: number;
}

/**
 * 接続先Accountsの保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */
export interface AccountsConnectionRepository {
  /**
   * 接続先を返す。
   * 存在しなければ`null`を返す。
   */
  find(id: string): Promise<StoredAccountsConnection | null>;

  /**
   * 指定したoriginの、取り下げていない接続先を返す。
   * なければ`null`を返す。
   */
  findOpenByOrigin(origin: string): Promise<AccountsConnection | null>;

  /**
   * 利用可能（`ACTIVE`）な接続先を、要求に使う鍵とともに返す。
   * 利用可能でないか存在しなければ`null`を返す。
   */
  findActiveSecret(id: string): Promise<AccountsConnectionSecret | null>;

  /**
   * 利用可能（`ACTIVE`）な接続先を、要求に使う鍵とともに作成日時・IDの昇順で返す。
   */
  listActiveSecrets(): Promise<AccountsConnectionSecret[]>;

  /**
   * 指定した状態の接続先を、表示名・作成日時・IDの昇順で`offset`から`limit`件返す。
   */
  listPage(query: {
    statuses: readonly AccountsConnectionStatus[];
    offset: number;
    limit: number;
  }): Promise<AccountsConnection[]>;

  /**
   * 登録待ちの接続先を作成する。
   * 同じoriginの取り下げていない接続先があれば作成せず、`ORIGIN_DUPLICATED`を返す。
   */
  create(connection: NewAccountsConnection): Promise<"CREATED" | "ORIGIN_DUPLICATED">;

  /**
   * 登録待ちの接続先へClient IDを保存し、利用可能にする。
   * 登録待ちでないか`version`が違えば変更せず、`false`を返す。
   */
  activate(change: AccountsConnectionChange & { clientId: string }): Promise<boolean>;

  /**
   * 取り下げていない接続先を取り下げ、秘密鍵の暗号文を消し、その接続先のユーザー連携を同じ原子処理で削除する。
   * 削除したユーザー連携の件数を返す。
   * 取り下げ済みか`version`が違えば何も変えず、`null`を返す。
   */
  withdraw(change: AccountsConnectionChange): Promise<number | null>;
}
