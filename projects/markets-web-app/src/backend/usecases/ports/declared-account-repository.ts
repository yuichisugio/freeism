import type { ExternalAccount } from "./user-repository.ts";

/** 本人がプロフィールに登録した、外部サービスのアカウント名の読み取り。 */
export interface DeclaredAccountRepository {
  listByUser(userId: string): Promise<ExternalAccount[]>;
}
