import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach } from "vite-plus/test";

import { server } from "./mock-api.ts";

// 現地時刻の表示を、実行する場所によらず同じにする。
process.env.TZ = "Asia/Tokyo";

// 並列に実行して遅くなったときも、描画と応答を待てるようにする。
// 1つのテストの制限時間は、これより長くする。
configure({ asyncUtilTimeout: 5_000 });

// Better Authのクライアントは読み込んだときの`fetch`を持ち続けるため、テストのファイルを読む前に置き換える。
server.listen({ onUnhandledFrame: "error" });

beforeEach(() => {
  document.documentElement.lang = "ja";
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  localStorage.clear();
  sessionStorage.clear();
});
