import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import cloudflareConfig from "../../cloudflare.config.ts";

// 構成の値だけを確かめるため、Workerの中でしか読み込めない入口は読み込まない。
vi.mock("./server.ts", () => ({}));

afterEach(() => vi.unstubAllEnvs());

/** 構成の関数が返す、Workerの構成。 */
function resolveWorker(mode: string | undefined, isPreview = false) {
  return cloudflareConfig({ mode, isPreview }).worker;
}

/** PR番号を渡して作る、PRプレビューのWorkerの構成。 */
function resolvePreviewWorker(mode?: string) {
  vi.stubEnv("PR_NUMBER", "123");
  return resolveWorker(mode, true);
}

/**
 * 環境ごとの構成を確かめる。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#環境と配信先
 */
describe("環境ごとの構成", () => {
  it.each([
    [undefined, "development", "markets-worker", "http://localhost:3001", []],
    ["test", "development", "markets-worker", "http://localhost:3001", []],
    ["development", "development", "markets-worker", "http://localhost:3001", []],
    [
      "staging",
      "staging",
      "markets-worker-staging",
      "https://staging.markets.freeism.app",
      ["staging.markets.freeism.app"],
    ],
    [
      "production",
      "production",
      "markets-worker-production",
      "https://markets.freeism.app",
      ["markets.freeism.app"],
    ],
  ])("modeが%sなら、%sの配信先にする", (mode, appEnv, name, origin, domains) => {
    const worker = resolveWorker(mode);

    expect(worker).toMatchObject({ name, domains, workersDev: false });
    expect(worker.env).toMatchObject({
      APP_ENV: { value: appEnv },
      APP_ORIGIN: { value: origin },
      APP_HOST: { value: new URL(origin).host },
      OAUTH_PROXY_PRODUCTION_URL: { value: origin },
      AUCTION_ROOMS: { worker: name, exportName: "AuctionRoom" },
    });
  });

  it("BASIC認証のsecretはstagingだけに宣言し、stagingだけが静的ファイルの前にWorkerを動かす", () => {
    const staging = resolveWorker("staging");
    expect(staging.env).toMatchObject({
      BASIC_AUTH_USERNAME: { type: "secret" },
      BASIC_AUTH_PASSWORD: { type: "secret" },
    });
    expect(staging.assets.runWorkerFirst).toBe(true);

    for (const mode of ["development", "production"]) {
      const worker = resolveWorker(mode);
      expect(Object.keys(worker.env).filter((name) => name.startsWith("BASIC_AUTH_"))).toEqual([]);
      expect(worker.assets.runWorkerFirst).toEqual(["/api/*"]);
    }
  });

  it("回数制限の枠を、ローカル・staging・本番で分ける", () => {
    const namespaces = ["development", "staging", "production"].map(
      (mode) => resolveWorker(mode).env.RATE_LIMITER.namespace,
    );
    expect(new Set(namespaces).size).toBe(3);
  });
});

/** @see ../../docs/specification/v0.2.1/details/all.ja.md#テスト環境の認証とprプレビュー */
describe("PRプレビューの構成", () => {
  it.each([undefined, "development", "production"])(
    "modeが%sでも、画面のURLをプレビュー自身にし、Cronを外し、ほかはstagingと同じにする",
    (mode) => {
      const preview = resolvePreviewWorker(mode);
      const staging = resolveWorker("staging");

      const host = "markets-pr-123-markets-worker-staging.kyogoku.workers.dev";
      expect(preview).toEqual({
        ...staging,
        env: {
          ...staging.env,
          APP_ORIGIN: { type: "text", value: `https://${host}` },
          APP_HOST: { type: "text", value: host },
        },
        // `cf previews deploy`は、Cronのあるプレビューを受け付けない。
        triggers: [],
      });
    },
  );
});
