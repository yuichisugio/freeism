import { Chip } from "@heroui/react";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";

import type { Person } from "../../shared/contracts/person";
import { displayUserName } from "../i18n/display-names";
import { formatMessage, type Messages, useMessages } from "../i18n/messages";

/**
 * 利用者・評価軸・パッケージの公開画面で共通に使う表示。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#評価軸のプロフィール画面
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#パッケージのプロフィール画面
 */

// --------------------------------------------------

/**
 * 管理者・更新者などの人物。
 * 表示できる人物は名前・ユーザーID・プロフィールへのリンクを、隠す人物は「非公開のユーザー」だけを示す。
 */
export function PersonName({ person }: Readonly<{ person: Person }>) {
  const messages = useMessages();
  if (person.hidden) return <span>{messages.targets.privateUser}</span>;
  return (
    <TargetLink id={person.userId}>
      <Link to="/user-profile/$userId" params={{ userId: person.userId }} className="underline">
        {displayUserName(person.name, messages)}
      </Link>
    </TargetLink>
  );
}

/**
 * 評価軸の名前・IDと、プロフィールへのリンク。
 */
export function CriterionLink({ id, name }: Readonly<{ id: string; name: string }>) {
  return (
    <TargetLink id={id}>
      <Link
        to="/criteria/$evaluationCriterionId"
        params={{ evaluationCriterionId: id }}
        className="underline"
      >
        {name}
      </Link>
    </TargetLink>
  );
}

/**
 * パッケージの名前・IDと、プロフィールへのリンク。
 */
export function PackageLink({ id, name }: Readonly<{ id: string; name: string }>) {
  return (
    <TargetLink id={id}>
      <Link to="/package/$pointPackageId" params={{ pointPackageId: id }} className="underline">
        {name}
      </Link>
    </TargetLink>
  );
}

/**
 * 対象へのリンクと、その後ろのID。
 */
function TargetLink({ id, children }: Readonly<{ id: string; children: ReactNode }>) {
  const messages = useMessages();
  return (
    <span>
      {children}{" "}
      <span className="text-xs text-muted">{formatMessage(messages.targets.id, { id })}</span>
    </span>
  );
}

/**
 * 対象の公開状態・利用状態・編集できるかのバッジ。
 * 該当する状態だけを表示する。
 */
export function TargetBadges({
  isPublic = true,
  status,
  editable = false,
}: Readonly<{ isPublic?: boolean; status: "ACTIVE" | "INACTIVE"; editable?: boolean }>) {
  const messages = useMessages();
  return (
    <>
      {!isPublic && <Chip size="sm">{messages.targets.private}</Chip>}
      {status === "INACTIVE" && (
        <Chip size="sm" color="warning">
          {messages.targets.inactive}
        </Chip>
      )}
      {editable && (
        <Chip size="sm" color="accent">
          {messages.targets.editable}
        </Chip>
      )}
    </>
  );
}

/**
 * 公開画面の区画。
 * 見出しと内容を持ち、公開項目がない区画にも見出しを表示する。
 * 見出しを区画の名前とし、支援技術のランドマーク（`region`）として移動できるようにする。
 */
export function ProfileSection({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="mt-6 flex flex-col gap-2">
      <h2 id={headingId} className="text-lg font-bold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * 項目名と値の一覧。
 * 値が`null`の項目は表示しない。
 */
export function FieldList({
  fields,
}: Readonly<{ fields: readonly (readonly [label: string, value: ReactNode | null])[] }>) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
      {fields
        .filter(([, value]) => value !== null)
        .map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="font-bold">{label}</dt>
            <dd className="break-all">{value}</dd>
          </div>
        ))}
    </dl>
  );
}

/**
 * 公開していない区画の案内。
 */
export function HiddenNotice() {
  return <p className="text-sm text-muted">{useMessages().targets.hidden}</p>;
}

/**
 * 外部のURLへのリンク。
 * 新しいタブで開き、開いた先へ参照元を渡さない。
 * 文言を渡さなければ、URLを示す。
 */
export function ExternalLink({
  href,
  children = href,
}: Readonly<{ href: string; children?: ReactNode }>) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="break-all underline">
      {children}
    </a>
  );
}

/**
 * 選択肢に、一覧にないID（URLで受け取ったIDなど）を「ID：…」の選択肢として加える。
 * URLの値を名前の位置に出さず、細工したリンクで任意の文を名前のように見せない。
 */
export function withUnlistedIdOptions(
  options: readonly { value: string; label: string }[],
  ids: readonly (string | undefined)[],
  messages: Messages,
): { value: string; label: string }[] {
  const listed = new Set(options.map((option) => option.value));
  const unlisted = [...new Set(ids)].filter(
    (id): id is string => id !== undefined && id !== "" && !listed.has(id),
  );
  return [
    ...options,
    ...unlisted.map((id) => ({ value: id, label: formatMessage(messages.targets.id, { id }) })),
  ];
}
