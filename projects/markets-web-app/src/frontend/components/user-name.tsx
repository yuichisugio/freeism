import { PROVISIONAL_USER_NAME } from "../../shared/contracts/auth.ts";
import { useMessages } from "../i18n/language.ts";
import { commonMessages } from "../i18n/messages/common-messages.ts";
import { AppLink } from "./app-link.tsx";
import { IdentityMark } from "./identity-mark.tsx";

/**
 * 利用者の表示名を、表示言語に合わせる関数を使う。
 * 初回登録と退会の「仮ユーザー」だけを翻訳し、ほかの名前は登録された内容のまま表示する。
 */
export function useDisplayName(): (name: string) => string {
  const { provisionalUser } = useMessages(commonMessages);
  return (name) => (name === PROVISIONAL_USER_NAME ? provisionalUser : name);
}

/** 利用者の印と、公開プロフィールへのリンク。 */
export function UserLink({ userId, name }: { userId: string; name: string }) {
  const displayName = useDisplayName()(name);
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <IdentityMark id={userId} name={displayName} size="sm" />
      <AppLink
        className="font-semibold wrap-anywhere"
        href={`/users/${encodeURIComponent(userId)}`}
      >
        {displayName}
      </AppLink>
    </span>
  );
}
