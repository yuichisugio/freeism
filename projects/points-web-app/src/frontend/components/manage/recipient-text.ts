import type { RecipientInput } from "../../../shared/contracts/recipient";
import type { Messages } from "../../i18n/messages";

/**
 * 評価の宛先として入力した値を、1行の文にする。
 * URL候補はカンマで並べ、Accountsの利用者はoriginとユーザーID、Providerの指定はProviderと固有ID・ユーザー名で示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先の指定
 */
export function recipientTextOf(recipient: RecipientInput): string {
  switch (recipient.type) {
    case "URL":
      return recipient.profileUrls.join(", ");
    case "ACCOUNTS_USER":
      return `${recipient.accountsOrigin} / ${recipient.accountsUserId}`;
    case "PROVIDER_ACCOUNT":
      return `${recipient.provider}: ${recipient.providerAccountId}`;
    case "PROVIDER_USERNAME":
      return `${recipient.provider}: @${recipient.providerUsername}`;
  }
}

/**
 * 宛先の照合の結果を、1行の文にする。
 * 人物を選べた場合は、選んだAccountsのoriginとユーザーIDを示す。
 */
export function resolutionTextOf(
  resolution: {
    result: "MATCHED" | "NO_MATCH";
    accountsOrigin: string | null;
    accountsUserId: string | null;
  },
  messages: Messages,
): string {
  return resolution.result === "MATCHED"
    ? `${messages.directEvaluations.matched} ${resolution.accountsOrigin ?? ""} / ${resolution.accountsUserId ?? ""}`
    : messages.directEvaluations.noMatch;
}
