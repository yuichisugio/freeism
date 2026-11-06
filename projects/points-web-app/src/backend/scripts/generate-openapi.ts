import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { createApp } from "../app";
import { generateOpenApiDocument } from "../http/openapi";

/**
 * OpenAPIの文書の出力先。
 * ビルドの出力と同じく、Gitで管理しない`dist/`へ置く。
 */
const OUTPUT_URL = new URL("../../../dist/openapi.json", import.meta.url);

/**
 * Points APIのOpenAPI 3.2の文書を、Honoの経路とValibotの定義から生成して`dist/openapi.json`へ書き出す。
 * `pnpm run openapi:generate`で実行する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpリクエストhttpレスポンス
 * @see ../http/openapi.test.ts
 */
const document = await generateOpenApiDocument(createApp());
await mkdir(new URL(".", OUTPUT_URL), { recursive: true });
await writeFile(OUTPUT_URL, `${JSON.stringify(document, null, 2)}\n`);
console.info(`Generated ${fileURLToPath(OUTPUT_URL)}`);
