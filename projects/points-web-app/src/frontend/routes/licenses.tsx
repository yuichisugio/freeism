import { createFileRoute } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";

import pointsLicenseText from "../../../../../LICENSE?raw";
import { PageLayout } from "../components/page-layout";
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
        <p className="mt-2">{messages.licenses.empty}</p>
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
      <p role="alert" className="mt-2 text-danger">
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
  const pointsHeadingId = useId();
  const dependenciesHeadingId = useId();
  return (
    <PageLayout title={messages.staticPages.licenses}>
      <section aria-labelledby={pointsHeadingId} className="mt-6">
        <h2 id={pointsHeadingId} className="text-xl font-bold">
          {messages.licenses.pointsTitle}
        </h2>
        <p className="mt-2">{messages.licenses.pointsDescription}</p>
        <a href={SOURCE_CODE_URL} className="mt-2 inline-block underline">
          {messages.licenses.sourceCode}
        </a>
        <LicenseText summary={messages.licenses.licenseText} text={pointsLicenseText} />
      </section>
      <section aria-labelledby={dependenciesHeadingId} className="mt-8">
        <h2 id={dependenciesHeadingId} className="text-xl font-bold">
          {messages.licenses.dependenciesTitle}
        </h2>
        <p className="mt-2">{messages.licenses.dependenciesDescription}</p>
        {children}
      </section>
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
    <ul aria-label={messages.licenses.dependenciesTitle} className="mt-4 divide-y divide-separator">
      {licenses.map(({ name, version, identifier, text }) => {
        const packageName = `${name} ${version}`;
        return (
          <li key={`${name}@${version}`} className="py-3">
            <h3 className="font-bold break-all">{packageName}</h3>
            <p>{identifier ?? messages.licenses.unknownLicense}</p>
            <a
              href={`https://www.npmjs.com/package/${name}/v/${version}`}
              aria-label={formatMessage(messages.licenses.npmPage, { package: packageName })}
              className="underline"
            >
              npm
            </a>
            <LicenseText summary={messages.licenses.licenseText} text={text} />
          </li>
        );
      })}
    </ul>
  );
}

/**
 * HTML標準の`details`で開閉する、ライセンスの原文。
 */
function LicenseText({ summary, text }: Readonly<{ summary: string; text: string }>) {
  return (
    <details className="mt-2">
      <summary className="cursor-pointer">{summary}</summary>
      <pre className="mt-2 overflow-x-auto text-sm whitespace-pre-wrap">{text}</pre>
    </details>
  );
}
