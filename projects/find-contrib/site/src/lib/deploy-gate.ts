import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { AstroIntegration } from "astro";

import type { Summary } from "./data.ts";

/**
 * 公開前の確認に合格していない順位のデータがあれば、配信用のビルドを始める前に失敗にする。
 * 順位のデータがなければ、スクリプトの説明だけのサイトとして通す。
 * targetは配信先で、site:deploy:stagingとsite:deploy:productionが環境変数RANKING_SITE_DEPLOYで渡す。
 * @see ../../astro.config.mjs
 * @see ../build-contract.test.ts
 */
export function deployGate(target: string | undefined): AstroIntegration {
  let publicDir: URL;

  return {
    name: "deploy-gate",
    hooks: {
      "astro:config:done": ({ config }) => {
        publicDir = config.publicDir;
      },
      "astro:build:start": async () => {
        const path = new URL("data/summary.json", publicDir);
        if (!target || !existsSync(path)) return;

        const { id, publishable } = JSON.parse(await readFile(path, "utf8")) as Summary;
        if (!publishable) {
          throw new Error(
            `配信用のビルドを止めました：公開前の確認に合格していないデータです（${id}のpublishableがtrueでない）`,
          );
        }
      },
    },
  };
}
