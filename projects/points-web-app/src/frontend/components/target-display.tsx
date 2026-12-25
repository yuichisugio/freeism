import { Chip } from "@heroui/react";
import { Link } from "@tanstack/react-router";
import { type ComponentProps, type ReactNode, useId } from "react";

import type { Person } from "../../shared/contracts/person";
import { displayUserName } from "../i18n/display-names";
import { formatMessage, type Messages, useMessages } from "../i18n/messages";
import { TargetMark } from "./target-mark";

/**
 * 利用者・評価軸・パッケージの公開画面で共通に使う表示。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#評価軸のプロフィール画面
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#パッケージのプロフィール画面
 */

// --------------------------------------------------

/**
 * 対象の名前のリンクの見た目。
 */
const LINK_CLASS = "font-semibold hover:underline";

/**
 * 管理者・更新者などの人物。
 * 表示できる人物は名前・ユーザーID・プロフィールへのリンクを、隠す人物は「非公開のユーザー」だけを示す。
 */
export function PersonName({ person }: Readonly<{ person: Person }>) {
  const messages = useMessages();
  if (person.hidden) return <span>{messages.targets.privateUser}</span>;
  const name = displayUserName(person.name, messages);
  return (
    <TargetLink type="user" id={person.userId} name={name}>
      <Link to="/user-profile/$userId" params={{ userId: person.userId }} className={LINK_CLASS}>
        {name}
      </Link>
    </TargetLink>
  );
}

/**
 * 評価軸の名前・IDと、プロフィールへのリンク。
 * 表のように名前だけで足りる場所では、`hasId`を`false`にする。
 */
export function CriterionLink({
  id,
  name,
  hasId = true,
}: Readonly<{ id: string; name: string; hasId?: boolean }>) {
  return (
    <TargetLink type="criterion" id={id} name={name} hasId={hasId}>
      <Link
        to="/criteria/$evaluationCriterionId"
        params={{ evaluationCriterionId: id }}
        className={LINK_CLASS}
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
    <TargetLink type="package" id={id} name={name}>
      <Link to="/package/$pointPackageId" params={{ pointPackageId: id }} className={LINK_CLASS}>
        {name}
      </Link>
    </TargetLink>
  );
}

/**
 * 対象の印と、対象へのリンクと、その下のID。
 */
function TargetLink({
  type,
  id,
  name,
  hasId = true,
  children,
}: Readonly<{
  type: ComponentProps<typeof TargetMark>["type"];
  id: string;
  name: string;
  hasId?: boolean;
  children: ReactNode;
}>) {
  const messages = useMessages();
  return (
    <span className="inline-flex max-w-full items-center gap-2.25 align-middle">
      <TargetMark type={type} id={id} name={name} size="sm" />
      <span className="min-w-0">
        {children}
        {hasId && (
          <span className="block text-xs wrap-anywhere text-muted">
            {formatMessage(messages.targets.id, { id })}
          </span>
        )}
      </span>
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
 * `action`は、見出しの右端に置く操作とする。
 * 見出しを区画の名前とし、支援技術のランドマーク（`region`）として移動できるようにする。
 */
export function ProfileSection({
  title,
  action,
  children,
}: Readonly<{ title: string; action?: ReactNode; children: ReactNode }>) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2.5">
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        <h2 id={headingId} className="mr-auto font-semibold">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * 項目名と値の一覧の、並べ方ごとの見た目。
 */
const FIELD_LIST_CLASS = {
  description: {
    list: "grid gap-x-6 gap-y-2 md:grid-cols-[max-content_minmax(0,1fr)]",
    item: "md:contents",
    label: "",
    value: "",
  },
  summary: {
    list: "divide-y divide-separator",
    item: "flex justify-between gap-4 py-2.5",
    label: "",
    value: "text-right font-semibold",
  },
  facts: {
    list: "grid grid-cols-2 overflow-hidden rounded-3xl border border-border lg:grid-cols-4",
    item: "px-4 py-3 shadow-[1px_1px_0_var(--separator)]",
    label: "text-[13px]",
    value: "font-semibold",
  },
};

/**
 * 項目名と値の一覧。
 * 値が`null`の項目は表示しない。
 * `summary`は、確認と完了の内容とし、値を右に寄せて区切り線を引く。
 * `facts`は、値の短い項目とし、枠の中の升目に並べる。
 */
export function FieldList({
  fields,
  layout = "description",
}: Readonly<{
  fields: readonly (readonly [label: string, value: ReactNode | null])[];
  layout?: keyof typeof FIELD_LIST_CLASS;
}>) {
  const classNames = FIELD_LIST_CLASS[layout];
  return (
    <dl className={classNames.list}>
      {fields
        .filter(([, value]) => value !== null)
        .map(([label, value]) => (
          <div key={label} className={classNames.item}>
            <dt className={`shrink-0 text-muted ${classNames.label}`}>{label}</dt>
            <dd className={`min-w-0 wrap-anywhere ${classNames.value}`}>{value}</dd>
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
