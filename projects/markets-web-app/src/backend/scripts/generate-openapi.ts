import { mkdir, writeFile } from "node:fs/promises";

import { createApp } from "../app.ts";
import { createOpenApiDocument } from "../http/openapi.ts";

/**
 * Markets独自APIのOpenAPIの文書を、`dist/openapi.json`へ出力する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpとapi
 */
const document = await createOpenApiDocument(createApp());
await mkdir("dist", { recursive: true });
await writeFile("dist/openapi.json", `${JSON.stringify(document, null, 2)}\n`);
