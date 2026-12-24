import { readFile } from "node:fs/promises";

import type { Plugin } from "vite-plus";

/**
 * `openapi:generate`が作った文書を、画面のビルドで静的ファイルの`/openapi.json`へ出力する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpとapi
 */
export function openApiAsset(): Plugin {
  return {
    name: "markets-openapi-asset",
    apply: "build",
    applyToEnvironment: ({ name }) => name === "client",
    async generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "openapi.json",
        source: await readFile("dist/openapi.json", "utf8"),
      });
    },
  };
}
