import { afterAll, afterEach, beforeAll } from "vite-plus/test";

import { outboundNetwork } from "./outbound-network";

// Workersのテストファイルごとに外部通信の置き換えを有効にし、テストごとに応答の設定を戻す。
beforeAll(() => outboundNetwork.enable());
afterEach(() => outboundNetwork.resetHandlers());
afterAll(() => outboundNetwork.disable());
