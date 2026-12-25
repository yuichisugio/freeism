import type {
  OAuthClient,
  OAuthClientPatch,
  OAuthClientSettings,
  OAuthClientStatus,
} from "../../domain/oauth-clients/oauth-client";
import type { TargetStatus } from "../../domain/notifications/notification";

/**
 * OAuthクライアントの1ページと、次のページの有無。
 */
export interface OAuthClientPage {
  items: OAuthClient[];
  hasNext: boolean;
}

/**
 * OAuthクライアントと、管理者の所属を表すOrganizationのD1の保存先。
 * クライアントの行は、Better Authの標準の`oauth_client`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアント管理のapi
 */
export interface OAuthClientRepository {
  /**
   * 本人が管理者として所属するクライアントの件数を数える。
   * クライアントと結び付いた所属と、時刻`now`の直前に登録を始めた所属だけのOrganizationを数える。
   */
  countManagedClients(userId: string, now: number): Promise<number>;

  /**
   * 本人の管理件数が上限未満の場合だけ、登録に使うOrganizationと本人の管理者所属を1つの原子処理で作り、OrganizationのIDを返す。
   * 上限に達していれば何も作らずに`null`を返す。
   */
  reserveOrganization(userId: string, now: number): Promise<string | null>;

  /**
   * 登録に失敗したOrganizationを、管理者所属とともに削除する。
   */
  releaseOrganization(organizationId: string): Promise<void>;

  /**
   * クライアントを、指定したOrganizationに結び付け直す。
   */
  attachOrganization(clientId: string, organizationId: string): Promise<void>;

  /**
   * クライアントを返す。
   * なければ`null`を返す。
   */
  find(clientId: string): Promise<OAuthClient | null>;

  /**
   * 閲覧者が管理できる（所属する管理者か`appAdmin`の）クライアントを、登録日時の新しい順、同じ時刻はClient IDの順に並べ、指定したページを返す。
   */
  list(viewerId: string, page: { page: number; pageSize: number }): Promise<OAuthClientPage>;

  /**
   * クライアントの利用状態だけを変える。
   * `notify`が`true`なら、共同管理者と関係ユーザーへの通知も同じ原子処理で保存する。
   */
  saveStatus(
    clientId: string,
    status: OAuthClientStatus,
    now: number,
    notify: boolean,
  ): Promise<void>;

  /**
   * クライアントの状態の変更を、共同管理者と関係ユーザーへ通知する。
   * Better Authの標準のAPIで確定した変更の後に呼ぶ。
   */
  saveStatusNotification(clientId: string, status: TargetStatus, now: number): Promise<void>;

  /**
   * 削除の直前の関係で状態の変更を通知し、クライアント・Organization・管理者所属を1つの原子処理で削除し、削除したかを返す。
   * 同意とTokenは、外部キーの`CASCADE`で削除される。
   */
  delete(client: OAuthClient, now: number): Promise<boolean>;
}

/**
 * 操作者のセッションで、Better Authの標準のクライアント管理のAPIを呼ぶ登録先。
 * 呼ぶ前に、対象のOrganizationを操作者のセッションのactive organizationにする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアント管理のapi
 */
export interface OAuthClientRegistry {
  /**
   * Organizationに結び付けてクライアントを登録し、Client IDと、標準の処理が結び付けたOrganizationのIDを返す。
   * 同じセッションの別の要求がactive organizationを選び直すと、結び付けたOrganizationが指定と違うことがある。
   * 標準の登録規則で拒否されたら`INVALID`を返す。
   */
  register(
    organizationId: string,
    settings: OAuthClientSettings,
  ): Promise<{ clientId: string; referenceId: string | null } | "INVALID">;

  /**
   * クライアントの指定した項目を更新する。
   * 標準の登録規則で拒否されたら`INVALID`を返す。
   */
  update(client: OAuthClient, patch: OAuthClientPatch): Promise<"UPDATED" | "INVALID">;
}
