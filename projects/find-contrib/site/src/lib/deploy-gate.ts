import { readdir, readFile } from "node:fs/promises";
import type { AstroIntegration } from "astro";

import type { Summary } from "./data.ts";

/**
 * 配信する前に、運営者が確定した値へ置き換える仮の値。
 * stagingにも実在の人の結果が載るので、非表示の依頼先のメールアドレスは、どちらの配信先でも確かめる。
 * 施行日は、本番だけで確かめる。
 * @see ../content/privacy.ja.md
 */
const PLACEHOLDERS: Record<string, string[]> = {
  staging: ["privacy@example.invalid"],
  production: ["privacy@example.invalid", "YYYY-MM-DD"],
};

/**
 * 配信できない理由を返す。
 * targetは配信先（stagingかproduction）で、手元のビルドではundefinedになり、何も止めない。
 * @see ./deploy-gate.test.ts
 */
export function deployFailures(
  target: string | undefined,
  { publishable, documents }: { publishable: boolean; documents: Record<string, string> },
): string[] {
  if (!target) return [];

  const failures = publishable
    ? []
    : ["公開前の確認に合格していないデータです（summary.jsonのpublishableがtrueでない）"];
  const remaining = PLACEHOLDERS[target]!.flatMap((placeholder) =>
    Object.entries(documents)
      .filter(([, content]) => content.includes(placeholder))
      .map(([file]) => `仮の値 ${placeholder} が残っています：${file}`),
  );
  return [...failures, ...remaining];
}

/**
 * 配信用のビルドを、配信できない理由があれば、始める前に失敗にする。
 * site:deploy:stagingとsite:deploy:productionが、環境変数RANKING_SITE_DEPLOYで配信先を渡す。
 * @see ../../astro.config.mjs
 * @see ../build-contract.test.ts
 */
export function deployGate(target: string | undefined): AstroIntegration {
  let publicDir: URL;
  let contentDir: URL;

  return {
    name: "deploy-gate",
    hooks: {
      "astro:config:done": ({ config }) => {
        publicDir = config.publicDir;
        contentDir = new URL("content/", config.srcDir);
      },
      "astro:build:start": async () => {
        const summary = JSON.parse(
          await readFile(new URL("data/summary.json", publicDir), "utf8"),
        ) as Summary;
        const files = await readdir(contentDir);
        const documents = Object.fromEntries(
          await Promise.all(
            files.map(async (file) => [file, await readFile(new URL(file, contentDir), "utf8")] as const),
          ),
        );

        const failures = deployFailures(target, { publishable: summary.publishable, documents });
        if (failures.length > 0) throw new Error(["配信用のビルドを止めました", ...failures].join("\n"));
      },
    },
  };
}
