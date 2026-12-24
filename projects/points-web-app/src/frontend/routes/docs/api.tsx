import { createFileRoute } from "@tanstack/react-router";

import apiEn from "../../content/docs/api.en.md?raw";
import apiJa from "../../content/docs/api.ja.md?raw";
import { DocsPage } from "../../components/document-page";
import { Row, RowList } from "../../components/row-list";
import { formatMessage, useMessages } from "../../i18n/messages";

/**
 * OpenAPIの文書のうち、操作の一覧に使う項目。
 */
interface OpenApiDocument {
  paths: Record<string, Record<string, OpenApiOperation>>;
}

/**
 * OpenAPIの文書の1つの操作のうち、操作の一覧に使う項目。
 */
interface OpenApiOperation {
  operationId: string;
  summary?: string;
  security: Record<string, string[]>[];
}

/**
 * 操作の認証の区別。
 * OpenAPIのsecurity要件から決める。
 */
type ApiAccess =
  | { kind: "none" }
  | { kind: "optional" }
  | { kind: "cookieSession" }
  | { kind: "scope"; scope: string };

/**
 * 操作の一覧の1件。
 */
interface ApiOperation {
  method: string;
  path: string;
  operationId: string;
  summary: string;
  access: ApiAccess;
}

/**
 * APIの説明の日英の本文。
 */
const API_MARKDOWN = { ja: apiJa, en: apiEn };

// ビルド時に静的生成するため、サーバーで描画する。
// 操作の一覧は、静的生成のときに`/openapi.json`から作り、HTMLへ含める。
export const Route = createFileRoute("/docs/api")({
  ssr: true,
  loader: async ({ context }) =>
    toApiOperations(await context.fetchStaticJson<OpenApiDocument>("/openapi.json")),
  // ビルドごとに変わらないため、画面の中の移動で取得し直さない。
  staleTime: Number.POSITIVE_INFINITY,
  component: DocsApiPage,
  errorComponent: DocsApiLoadFailedPage,
});

/**
 * OpenAPIの文書から、文書の順に操作の一覧を作る。
 */
function toApiOperations(document: OpenApiDocument): ApiOperation[] {
  return Object.entries(document.paths).flatMap(([path, item]) =>
    Object.entries(item).map(([method, operation]) => ({
      method: method.toUpperCase(),
      path,
      operationId: operation.operationId,
      summary: operation.summary ?? "",
      access: toApiAccess(operation.security),
    })),
  );
}

/**
 * security要件から、操作の認証の区別を決める。
 * 空の要件を含む公開の取得、Cookieセッションだけの操作、OAuthのscopeを求める操作、AuthorizationヘッダーとCookieを使わない操作に分ける。
 * @see ../../../backend/http/openapi.ts
 */
function toApiAccess(security: OpenApiOperation["security"]): ApiAccess {
  if (security.length === 0) return { kind: "none" };
  if (security.some((requirement) => Object.keys(requirement).length === 0)) {
    return { kind: "optional" };
  }
  const scope = security.find((requirement) => requirement.oauth !== undefined)?.oauth?.[0];
  return scope === undefined ? { kind: "cookieSession" } : { kind: "scope", scope };
}

// --------------------------------------------------

/**
 * 外部連携用APIを説明する画面。
 * 手書きの説明の後に、OpenAPIの文書から作った操作の一覧を表示する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ページと掲載内容
 * @see ./docs.test.tsx
 */
function DocsApiPage() {
  return (
    <DocsPage page="api" markdown={API_MARKDOWN}>
      <ApiOperationList operations={Route.useLoaderData()} />
    </DocsPage>
  );
}

/**
 * 操作の一覧を取得できなかった場合の画面。
 */
function DocsApiLoadFailedPage() {
  const messages = useMessages();
  return (
    <DocsPage page="api" markdown={API_MARKDOWN}>
      <p role="alert" className="mt-7 text-danger">
        {messages.documents.apiOperationsFailed}
      </p>
    </DocsPage>
  );
}

/**
 * 操作の一覧。
 * メソッドとパス、OpenAPIの`summary`と`operationId`、認証の区別を表示する。
 */
function ApiOperationList({ operations }: Readonly<{ operations: ApiOperation[] }>) {
  const messages = useMessages();
  const accessLabelOf = (access: ApiAccess) =>
    access.kind === "scope"
      ? formatMessage(messages.documents.apiAccess.scope, { scope: access.scope })
      : messages.documents.apiAccess[access.kind];
  return (
    <section aria-labelledby="api-operations" className="mt-8 flex flex-col gap-2.5">
      <h2 id="api-operations" className="text-lg font-bold">
        {messages.documents.apiOperationsTitle}
      </h2>
      <p>
        {messages.documents.apiOperationsDescription}{" "}
        <a href="/openapi.json" className="underline">
          /openapi.json
        </a>
      </p>
      <RowList label={messages.documents.apiOperationsTitle}>
        {operations.map((operation) => (
          <Row
            key={`${operation.method} ${operation.path}`}
            detail={
              <>
                <p>{operation.summary}</p>
                <p className="font-mono text-xs">{operation.operationId}</p>
                <p>{accessLabelOf(operation.access)}</p>
              </>
            }
          >
            <code className="font-mono text-[13px] font-semibold break-all">
              {`${operation.method} ${operation.path}`}
            </code>
          </Row>
        ))}
      </RowList>
    </section>
  );
}
