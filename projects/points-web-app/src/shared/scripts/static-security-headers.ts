import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { Plugin } from "vite";

import { createSecureHeadersOptions } from "../utils/security-headers";

/**
 * 最終HTMLのうち、`src`を持たないインラインスクリプトの本文。
 */
const INLINE_SCRIPT = /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;

/**
 * 静的配信の`_headers`を、ビルドの最後に静的ファイルの出力先へ書くViteのプラグイン。
 * SPAの初期HTMLを含む全HTMLの出力が確定してから、インラインスクリプトのSHA-256をCSPの`script-src`へ集める。
 * ヘッダーと値は、WorkerのHono標準の`secureHeaders()`に同じ設定を渡して作り、デフォルトのヘッダーも含める。
 * CSPの接続先のホストは、Cloudflare Vite pluginが出力したWorkerの設定の`APP_HOST`を使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#セキュリティヘッダー
 * @see ../../backend/test/integration/static-security-headers.test.ts
 */
export function staticSecurityHeaders(): Plugin {
  return {
    name: "points:static-security-headers",
    enforce: "post",
    buildApp: {
      // TanStack StartがSPAの初期HTMLを生成する、同じ順序のbuildAppの後に動かす。
      order: "post",
      async handler(builder) {
        const { client, ssr } = builder.environments;
        if (client === undefined || ssr === undefined) {
          throw new Error("The client and ssr environments are required to write _headers");
        }
        const clientDirectory = path.resolve(builder.config.root, client.config.build.outDir);
        const workerConfigPath = path.resolve(
          builder.config.root,
          ssr.config.build.outDir,
          "wrangler.json",
        );
        const { vars } = JSON.parse(await readFile(workerConfigPath, "utf8")) as {
          vars: { APP_HOST: string };
        };
        const headers = await renderSecureHeaders(
          createSecureHeadersOptions({
            appHost: vars.APP_HOST,
            inlineScriptHashes: await collectInlineScriptHashes(clientDirectory),
          }),
        );
        const lines = ["/*", ...headers.map(([name, value]) => `  ${name}: ${value}`), ""];
        await writeFile(path.join(clientDirectory, "_headers"), lines.join("\n"));
      },
    },
  };
}

// --------------------------------------------------

/**
 * 出力先の全HTMLから、インラインスクリプトのCSPのハッシュを重複なく集める。
 */
async function collectInlineScriptHashes(directory: string): Promise<string[]> {
  const htmlFiles = (await readdir(directory, { recursive: true })).filter((file) =>
    file.endsWith(".html"),
  );
  const hashes = new Set<string>();
  for (const file of htmlFiles) {
    const html = await readFile(path.join(directory, file), "utf8");
    for (const [, script = ""] of html.matchAll(INLINE_SCRIPT)) {
      if (script === "") continue;
      hashes.add(`'sha256-${createHash("sha256").update(script).digest("base64")}'`);
    }
  }
  return [...hashes].sort();
}

/**
 * Hono標準の`secureHeaders()`が付けるヘッダーと値を返す。
 */
async function renderSecureHeaders(
  options: ReturnType<typeof createSecureHeadersOptions>,
): Promise<[string, string][]> {
  const app = new Hono().use(secureHeaders(options)).get("/", (c) => c.body(null));
  const response = await app.request("/");
  return [...response.headers];
}
