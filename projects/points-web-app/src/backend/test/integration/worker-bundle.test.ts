import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

/**
 * `vp build`が出力するWorkerのコードの置き場所。
 */
const WORKER_OUTPUT = "./.cloudflare/output/v1/workers/default/bundle";

/**
 * Better Authのプラグインの`id`を、ビルドしたWorkerのコードから探す正規表現を作る。
 */
function pluginIdPattern(id: string): RegExp {
  return new RegExp(`id:\\s*"${id}"`);
}

/**
 * `vp build`が出力したWorkerのコード（分割したチャンクを含む）に、テスト専用のプラグインが入らないことを確かめる。
 * E2EのSessionはPlaywrightのプロセスのTest Utilsで作り、ローカル・staging・本番のどのWorkerにも入れない。
 * Workerのコードは環境によらず同じ入口から作るため、ローカルのビルドで確かめる。
 * @see ../../../shared/test/support/e2e-database.ts
 */
describe("ビルドしたWorkerのコード", () => {
  it("Better AuthのTest Utilsを含めない", async () => {
    const files = (await readdir(WORKER_OUTPUT, { recursive: true })).filter((file) =>
      file.endsWith(".js"),
    );
    const workerCode = (
      await Promise.all(files.map((file) => readFile(join(WORKER_OUTPUT, file), "utf8")))
    ).join("\n");

    // 探し方が正しいことを、Workerで使うプラグインが見つかることで確かめる。
    expect(workerCode).toMatch(pluginIdPattern("oauth-proxy"));
    expect(workerCode).not.toMatch(pluginIdPattern("test-utils"));
  });
});
