import { expect, it, vi } from "vite-plus/test";

import licenses from "../content/licenses.json";
import { collectLicenses } from "./collect-licenses.ts";

it("OSSライセンスの一覧は、画面で配信するライブラリと一致する", async () => {
  // 配信するコードと同じ分岐を取り込む。
  vi.stubEnv("NODE_ENV", "production");
  expect(licenses, "`pnpm run licenses:generate`で一覧を作り直してください。").toEqual(
    await collectLicenses(),
  );
  expect(licenses.filter(({ license, text }) => !license || !text)).toEqual([]);
});
