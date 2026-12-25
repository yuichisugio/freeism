import { setupNetwork } from "@msw/cloudflare";

/**
 * Workersのテストで、Workerから外部への通信をテスト用の応答へ置き換える。
 * 応答を決めていない外部への通信は、実際の通信へ流さずにエラーにする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
export const outboundNetwork = setupNetwork();

outboundNetwork.configure({ onUnhandledFrame: "error" });
