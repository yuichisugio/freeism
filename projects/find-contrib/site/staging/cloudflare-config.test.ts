import { describe, expect, it } from "vite-plus/test";

import cloudflareConfig from "../../cloudflare.config.ts";

const resolveWorker = (mode: string) => cloudflareConfig({ mode, isPreview: false }).worker;

describe("Cloudflareの構成", () => {
  it("stagingは、すべての要求を認証のWorkerへ通す", () => {
    const worker = resolveWorker("staging");

    expect(worker.entrypoint).toBeDefined();
    expect(worker.assets.runWorkerFirst).toBe(true);
    expect(Object.keys(worker.env ?? {})).toEqual(
      expect.arrayContaining(["BASIC_AUTH_USERNAME", "BASIC_AUTH_PASSWORD"]),
    );
  });

  it("本番は、静的ファイルだけを配信する", () => {
    const worker = resolveWorker("production");

    expect(worker.entrypoint).toBeUndefined();
    expect(worker.env).toBeUndefined();
  });
});
