import { createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";

import pointsLicenseText from "../../../../../LICENSE?raw";
import { PageLayout } from "../components/page-layout";
import { EmptyNotice, RowList } from "../components/row-list";
import { ProfileSection } from "../components/target-display";
import { formatMessage, useMessages } from "../i18n/messages";
import type { LicenseEntry } from "../scripts/document-assets";

/**
 * 画面に掲載する依存の1件。
 * ライセンス本文を取得できた依存だけを掲載する。
 */
type ListedLicense = LicenseEntry & { text: string };

/**
 * Points自身のソースコードの場所。
 */
const SOURCE_CODE_URL = "https://github.com/yuichisugio/freeism";

// ビルド時に静的生成するため、サーバーで描画する。
// 一覧は静的生成のときにサーバーで取得し、HTMLへ含める。
export const Route = createFileRoute("/licenses")({
  ssr: true,
  loader: async ({ context }) =>
    toListedLicenses(await context.fetchStaticJson<LicenseEntry[]>("/licenses.json")),
  // ビルドごとに変わらないため、画面の中の移動で取得し直さない。
  staleTime: Number.POSITIVE_INFINITY,
  component: LicensesPage,
  errorComponent: LicensesLoadFailedPage,
});

/**
 * 原文のある依存を、パッケージ名、バージョンの順に並べる。
 * 同じ名前でもバージョンが異なる項目は、別々に掲載する。
 */
function toListedLicenses(entries: LicenseEntry[]): ListedLicense[] {
  return entries
    .filter((entry): entry is ListedLicense => entry.text !== undefined && entry.text !== "")
    .toSorted(
      (left, right) =>
        left.name.localeCompare(right.name, "en") ||
        left.version.localeCompare(right.version, "en", { numeric: true }),
    );
}

// --------------------------------------------------

/**
 * OSSライセンスの画面。
 * Points自身のライセンスと、画面に含まれる依存のライセンスを、別の区画に表示する。
 * 原文の開閉には、HTML標準の`details`を使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ossライセンス画面
 * @see ./licenses.test.tsx
 */
function LicensesPage() {
  const messages = useMessages();
  const licenses = Route.useLoaderData();
  return (
    <LicensesLayout>
      {licenses.length === 0 ? (
        <EmptyNotice>{messages.licenses.empty}</EmptyNotice>
      ) : (
        <DependencyLicenseList licenses={licenses} />
      )}
    </LicensesLayout>
  );
}

/**
 * 依存の一覧を取得できなかった場合の画面。
 * 0件とは区別して、取得の失敗を表示する。
 */
function LicensesLoadFailedPage() {
  const messages = useMessages();
  return (
    <LicensesLayout>
      <p role="alert" className="text-danger">
        {messages.licenses.loadFailed}
      </p>
    </LicensesLayout>
  );
}

/**
 * 画面の見出しと、Points自身のライセンスの区画と、依存の区画の枠。
 */
function LicensesLayout({ children }: Readonly<{ children: ReactNode }>) {
  const messages = useMessages();
  return (
    <PageLayout title={messages.staticPages.licenses} width="narrow">
      <ProfileSection title={messages.licenses.pointsTitle}>
        <RowList>
          <LicenseRow
            name="Freeism Points"
            license="Apache-2.0"
            link={
              <a href={SOURCE_CODE_URL} className="underline">
                {messages.licenses.sourceCode}
              </a>
            }
            text={pointsLicenseText}
          />
        </RowList>
      </ProfileSection>
      <ProfileSection title={messages.licenses.dependenciesTitle}>{children}</ProfileSection>
    </PageLayout>
  );
}

/**
 * 依存の一覧。
 * パッケージ名・バージョン・ライセンス名・npmのパッケージページへのリンクと、開閉できる原文を表示する。
 */
function DependencyLicenseList({ licenses }: Readonly<{ licenses: ListedLicense[] }>) {
  const messages = useMessages();
  return (
    <RowList label={messages.licenses.dependenciesTitle}>
      {licenses.map(({ name, version, identifier, text }) => (
        <LicenseRow
          key={`${name}@${version}`}
          name={name}
          version={version}
          license={identifier ?? messages.licenses.unknownLicense}
          link={
            <a
              href={`https://www.npmjs.com/package/${name}/v/${version}`}
              aria-label={formatMessage(messages.licenses.npmPage, {
                package: `${name} ${version}`,
              })}
              className="underline"
            >
              npm
            </a>
          }
          text={text}
        />
      ))}
    </RowList>
  );
}

/**
 * ライセンスの1件。
 * 名前の右にリンクを、下にライセンス名と、HTML標準の`details`で開閉する原文を置く。
 */
function LicenseRow({
  name,
  version,
  license,
  link,
  text,
}: Readonly<{
  name: string;
  version?: string;
  license: string;
  link: ReactNode;
  text: string;
}>) {
  const messages = useMessages();
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 font-semibold break-all">
          {name}
          {version !== undefined && (
            <span className="font-normal text-muted tabular-nums"> {version}</span>
          )}
        </h3>
        {link}
      </div>
      <p className="text-[13px] text-muted">{license}</p>
      <details className="mt-1">
        <summary className="cursor-pointer text-[13px]">{messages.licenses.licenseText}</summary>
        <pre className="mt-2 overflow-x-auto rounded-3xl bg-surface-secondary p-3.5 text-xs whitespace-pre-wrap">
          {text}
        </pre>
      </details>
    </li>
  );
}
